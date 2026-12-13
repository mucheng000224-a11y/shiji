import test from 'node:test';
import assert from 'node:assert/strict';
import {createAI} from '../src/ai.mjs';
import {Store} from '../src/store.mjs';

const providerResponse=()=>new Response(JSON.stringify({choices:[{message:{content:'{"name":"牛奶","expiryDate":null}'}}],usage:{prompt_tokens:10,completion_tokens:5}}));

test('a higher total budget honors existing reservations and availability never reserves',async()=>{
 const store=new Store(':memory:');
 try{
  for(let i=0;i<5;i++)assert.equal(store.reserveAI(1),true);
  const ai=createAI({apiKey:'test-only',store,budgetCny:6,fetch:async()=>providerResponse()});
  for(let i=0;i<10;i++)assert.deepEqual(ai.availability(),{available:true,reason:null});
  const result=await ai.identify('data:image/png;base64,AA==','one');
  assert.equal(result.usage.reservedCny,1);
  assert.deepEqual(ai.availability(),{available:false,reason:'budget'});
  await assert.rejects(ai.identify('data:image/png;base64,AA==','two'),{code:'AI_BUDGET_EXCEEDED'});
  assert.equal(store.reserveAI(1,'after-raise',7),true);
  assert.equal(store.reserveAI(1,'over-raised-limit',7),false);
 }finally{store.close();}
});

test('unlimited total budget keeps reservations and caller rate limits',async()=>{
 const store=new Store(':memory:');
 try{
  for(let i=0;i<5;i++)assert.equal(store.reserveAI(1),true);
  const ai=createAI({apiKey:'test-only',store,budgetCny:'unlimited',fetch:async()=>providerResponse()});
  assert.deepEqual(ai.availability(),{available:true,reason:null});
  assert.equal((await ai.identify('data:image/png;base64,AA==','one')).usage.reservedCny,1);
  assert.deepEqual(createAI({apiKey:'test-only',store,budgetCny:6}).availability(),{available:false,reason:'budget'});
  await ai.identify('data:image/png;base64,AA==','one');
  await ai.identify('data:image/png;base64,AA==','one');
  await assert.rejects(ai.identify('data:image/png;base64,AA==','one'),{code:'AI_RATE_LIMIT'});
  assert.deepEqual(ai.availability(),{available:true,reason:null});
  assert.deepEqual(createAI({apiKey:'test-only',store,budgetCny:8}).availability(),{available:false,reason:'budget'});
 }finally{store.close();}
});

test('small positive total budgets remain caps while decimal reservations tolerate rounding',()=>{
 const small=new Store(':memory:'),decimal=new Store(':memory:');
 try{
  assert.equal(small.reserveAI(1e-9,'small',1e-9),true);
  assert.deepEqual(createAI({apiKey:'test-only',store:small,budgetCny:1e-9,reserveCny:1e-9}).availability(),{available:false,reason:'budget'});
  assert.equal(small.reserveAI(1e-9,'small-over',1e-9),false);
  for(let i=0;i<3;i++)assert.equal(decimal.reserveAI(0.1,'decimal-'+i,0.3),true);
  assert.equal(decimal.reserveAI(0.1,'decimal-over',0.3),false);
 }finally{small.close();decimal.close();}
});

test('the budget environment defaults to five and supports numeric and unlimited configuration',async t=>{
 const previous=process.env.AI_BUDGET_CNY;
 t.after(()=>{if(previous===undefined)delete process.env.AI_BUDGET_CNY;else process.env.AI_BUDGET_CNY=previous;});
 const store=new Store(':memory:');
 try{
  delete process.env.AI_BUDGET_CNY;
  for(let i=0;i<5;i++)assert.equal(store.reserveAI(1),true);
  assert.deepEqual(createAI({apiKey:'test-only',store}).availability(),{available:false,reason:'budget'});
  process.env.AI_BUDGET_CNY=' 6.5 ';
  const ai=createAI({apiKey:'test-only',store,fetch:async()=>providerResponse()});
  assert.deepEqual(ai.availability(),{available:true,reason:null});
  await ai.identify('data:image/png;base64,AA==','one');
  assert.deepEqual(ai.availability(),{available:false,reason:'budget'});
  assert.deepEqual(createAI({apiKey:'test-only',store,budgetCny:8}).availability(),{available:true,reason:null});
  process.env.AI_BUDGET_CNY='unlimited';
  assert.deepEqual(createAI({apiKey:'test-only',store}).availability(),{available:true,reason:null});
  process.env.AI_BUDGET_CNY='not-a-budget';
  assert.throws(()=>createAI({apiKey:'',store}),/Invalid AI_BUDGET_CNY/);
 }finally{store.close();}
});

test('invalid total budgets fail at configuration and unlimited keeps the per-request bound',()=>{
 for(const budgetCny of [0,-1,NaN,Infinity,-Infinity,'','  ','NaN','Infinity','-5','0','Unlimited',null,true,{},[]]){
  assert.throws(()=>createAI({apiKey:'',budgetCny}),/Invalid AI_BUDGET_CNY/);
 }
 assert.throws(()=>createAI({budgetCny:'unlimited',reserveCny:6}),/Invalid AI budget reservation/);
 const store=new Store(':memory:');
 try{
  for(const amount of [0,-1,NaN,Infinity,6])assert.equal(store.reserveAI(amount,'invalid','unlimited'),false);
  assert.throws(()=>store.reserveAI(1,'invalid-budget','invalid'),/Invalid AI_BUDGET_CNY/);
  assert.equal(store.reserveAI(5,'original-signature'),true);
  assert.equal(store.reserveAI(1),false);
 }finally{store.close();}
});

test('failed unlimited requests retain reservations and still enforce timeout and output bounds',async()=>{
 const store=new Store(':memory:');
 try{
  const timeout=createAI({apiKey:'test-only',store,budgetCny:'unlimited',timeoutMs:10,fetch:async(_url,{signal})=>new Promise((_resolve,reject)=>signal.addEventListener('abort',()=>reject(signal.reason)))});
  await assert.rejects(timeout.identify('data:image/png;base64,AA==','one'),{code:'AI_UNAVAILABLE'});
  assert.deepEqual(createAI({apiKey:'test-only',store,budgetCny:1}).availability(),{available:false,reason:'budget'});
  const oversized=createAI({apiKey:'test-only',store,budgetCny:'unlimited',fetch:async()=>new Response('x'.repeat(70000))});
  await assert.rejects(oversized.identify('data:image/png;base64,AA==','two'),{code:'AI_RESPONSE_INVALID'});
  assert.deepEqual(createAI({apiKey:'test-only',store,budgetCny:2}).availability(),{available:false,reason:'budget'});
  assert.deepEqual(oversized.availability(),{available:true,reason:null});
 }finally{store.close();}
});

test('simultaneous identifications can reserve only the remaining finite budget',async()=>{
 const store=new Store(':memory:');
 try{
  const ai=createAI({apiKey:'test-only',store,budgetCny:1,reserveCny:0.5,fetch:async()=>providerResponse()});
  const results=await Promise.allSettled(['one','two','three'].map(user=>ai.identify('data:image/png;base64,AA==',user)));
  assert.equal(results.filter(result=>result.status==='fulfilled').length,2);
  assert.deepEqual(results.filter(result=>result.status==='rejected').map(result=>result.reason.code),['AI_BUDGET_EXCEEDED']);
  assert.deepEqual(ai.availability(),{available:false,reason:'budget'});
 }finally{store.close();}
});
