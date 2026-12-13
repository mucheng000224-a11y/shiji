import test from 'node:test';
import assert from 'node:assert/strict';
import {createAI,normalizePhotoDrafts} from '../src/ai.mjs';

test('multi-photo facts agree or remain pending; blank views do not invent facts',()=>{
  let result=normalizePhotoDrafts([{name:'牛奶',productionDateRaw:'20261006'}, {productionDate:'2026-10-06',productionRaw:'生产日期2026年10月6日'}]);
  assert.equal(result.draft.name,'牛奶');assert.equal(result.draft.productionDate,'2026-10-06');
  assert.match(result.draft.productionDateRaw,/20261006/);assert.match(result.draft.productionDateRaw,/2026年10月6日/);
  result=normalizePhotoDrafts([{productionRaw:'20261006',shelfLife:{value:7,unit:'days'},shelfLifeRaw:'7天'}, {productionRaw:'20261007'}]);
  assert.equal(result.draft.productionDate,null);assert.equal(result.draft.expiryDate,null);assert.ok(result.warnings.some(w=>w.includes('冲突')));
  result=normalizePhotoDrafts([{productionRaw:'20261006',shelfLife:{value:7,unit:'days'},shelfLifeRaw:'7天',expiryDate:'2026-10-13',expiryRaw:'20261013'}, {expiryDate:'2026-10-14',expiryRaw:'20261014'}]);
  assert.equal(result.draft.expiryDate,null,'conflicting explicit expiry must not fall back to a computed date');
  result=normalizePhotoDrafts([{productionRaw:'20261006'}, {productionRaw:'2026.10'}]);
  assert.equal(result.draft.productionDate,null);assert.match(result.draft.productionRaw,/2026.10/);
  assert.equal(normalizePhotoDrafts([{},{}]).draft.productionDate,null);
  assert.equal(normalizePhotoDrafts([{name:'牛奶'},{name:'面包'}]).draft.name,'');
});

test('joint images use one request and deduplicate in-flight/completed image sets per user',async()=>{
  let calls=0,reservations=0,release,body;
  const waiting=new Promise(r=>release=r);
  const ai=createAI({apiKey:'test-only',store:{reserveAI:()=>{reservations++;return true;}},fetch:async(_url,options)=>{
    calls++;body=JSON.parse(options.body);await waiting;
    return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({photoDrafts:[{name:'牛奶',productionRaw:'20261006'}, {productionRaw:'2026-10-06'}]})}}]}));
  }});
  const first=ai.identify(['image-a','image-b'],'one'),second=ai.identify(['image-b','image-a'],'one');release();
  const [a,b]=await Promise.all([first,second]);
  assert.equal(calls,1);assert.equal(reservations,1);assert.equal(a.draft.productionDate,'2026-10-06');assert.deepEqual(a.draft,b.draft);
  assert.deepEqual(b.evidence.map(row=>row.production),['2026-10-06','20261006']);
  const repeated=await ai.identify(['image-a','image-b','image-a'],'one');
  assert.deepEqual(repeated.evidence.map(row=>row.production),['20261006','2026-10-06','20261006']);
  assert.equal(body.messages[1].content.filter(c=>c.type==='image_url').length,2);
  await ai.identify(['image-a','image-b'],'one');assert.equal(calls,1);
  await ai.identify(['image-a','image-b'],'two');assert.equal(calls,2,'cache is private to the user');
});

test('failed multi-photo calls are not retried and malformed per-photo output cannot be trusted',async()=>{
  let calls=0;
  const ai=createAI({apiKey:'test-only',store:{reserveAI:()=>true},fetch:async()=>{calls++;return new Response('{bad');}});
  await assert.rejects(ai.identify(['a','b'],'one'),{code:'AI_RESPONSE_INVALID'});
  await assert.rejects(ai.identify(['a','b'],'one'),{code:'AI_RESPONSE_INVALID'});assert.equal(calls,1);
  const wrong=createAI({apiKey:'test-only',store:{reserveAI:()=>true},fetch:async()=>new Response(JSON.stringify({choices:[{message:{content:'{"photoDrafts":[{}]}'}}]}))});
  await assert.rejects(wrong.identify(['a','b'],'one'),{code:'AI_RESPONSE_INVALID'});
});
