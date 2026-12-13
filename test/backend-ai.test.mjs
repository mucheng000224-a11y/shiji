import test from 'node:test';
import assert from 'node:assert/strict';
import {createAI, normalizeDraft} from '../src/ai.mjs';
import http from 'node:http';
test('extraction retains partial evidence and only computes complete facts',()=>{
 assert.equal(normalizeDraft({name:'奶',expiryDate:'10月30日',expiryRaw:'10月30日'}).draft.expiryDate,null);
 const complete=normalizeDraft({name:'奶',productionDate:'2026-01-31',productionRaw:'生产日期2026.01.31',shelfLife:{value:1,unit:'months'},shelfLifeRaw:'保质期1个月'});
 assert.equal(complete.draft.expiryDate,'2026-02-28');assert.equal(complete.requiresConfirmation,true);
 assert.equal(complete.draft.expirySource,'computed');
 assert.equal(normalizeDraft({expiryDate:'2026-04-05',expiryRaw:'到期2026.04.05',productionDate:'2026-01-31',productionRaw:'生产2026.01.31',shelfLife:{value:1,unit:'months'},shelfLifeRaw:'保质期1个月'}).draft.expirySource,'label');
 assert.equal(normalizeDraft({productionDate:'2026-01',shelfLife:{value:1,unit:'months'}}).draft.expiryDate,null);
});
test('real local HTTP transport rejects oversized or malformed provider results and throttles callers',async()=>{
 let mode='oversized',calls=0;const server=http.createServer(async(req,res)=>{for await(const _chunk of req){}calls++;res.setHeader('Content-Type','application/json');res.end(mode==='oversized'?'x'.repeat(70000):JSON.stringify({choices:[{message:{content:'not json'}}]}));});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 try{
  const transport=(_url,options)=>fetch(`http://127.0.0.1:${server.address().port}`,options);
  const ai=createAI({apiKey:'fake',store:{reserveAI:()=>true},fetch:transport});
  await assert.rejects(ai.identify('x','a'),e=>e.code==='AI_RESPONSE_INVALID');mode='bad';
  await assert.rejects(ai.identify('x','b'),e=>e.code==='AI_RESPONSE_INVALID');assert.equal(calls,2);
  const throttled=createAI({apiKey:'fake',store:{limit:()=>false,reserveAI:()=>{throw Error('must not reserve');}},fetch:transport});
  await assert.rejects(throttled.identify('x','a'),e=>e.code==='AI_RATE_LIMIT');assert.equal(calls,2);
 }finally{await new Promise(r=>server.close(r));}
});
test('provider bounds requests, budget, timeout, bad JSON and never retries',async()=>{
 let calls=0;const ledger={reserveAI:(amount)=>{if(ledger.used+amount>0.4)return false;ledger.used+=amount;return true;},used:0};
 const ai=createAI({apiKey:'private-test',store:ledger,reserveCny:0.2,fetch:async()=>{calls++;return new Response(JSON.stringify({choices:[{message:{content:'{"name":"牛奶","expiryDate":null}'}}],usage:{prompt_tokens:10,completion_tokens:10}}));}});
 assert.equal((await ai.identify('data:image/png;base64,AA==','a')).draft.expiryDate,null);
 await ai.identify('x','b');await assert.rejects(ai.identify('x','c'),e=>e.code==='AI_BUDGET_EXCEEDED');assert.equal(calls,2);
 assert.throws(()=>createAI({apiKey:'x',baseURL:'http://169.254.169.254',store:ledger}),/endpoint/i);
 const bad=createAI({apiKey:'x',store:{reserveAI:()=>true},fetch:async()=>{calls++;return new Response('{broken');}});
 await assert.rejects(bad.identify('x','a'),e=>e.code==='AI_RESPONSE_INVALID');assert.equal(calls,3);
 const timeout=createAI({apiKey:'x',store:{reserveAI:()=>true},timeoutMs:10,fetch:async(_u,{signal})=>new Promise((_r,reject)=>signal.addEventListener('abort',()=>reject(signal.reason)))});
 await assert.rejects(timeout.identify('x','a'),e=>e.code==='AI_UNAVAILABLE');
});
