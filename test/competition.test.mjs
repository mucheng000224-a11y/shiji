import test from 'node:test';
import assert from 'node:assert/strict';
import {startLocalApp} from '../tests/local-app.mjs';
import {normalizeDraft,normalizePhotoDrafts} from '../src/ai.mjs';
import {planNotifications} from '../public/native-planner.js';
import {validateDraft} from '../public/model.js';
const now=new Date('2026-12-13T00:00:00Z');
const sample={name:'酸奶',quantity:3,unit:'盒',expiryDate:'2026-12-14'};
async function setup(t){
 const local=await startLocalApp({now:()=>now}); t.after(local.close);
 const base=local.origin+'/api/';
 const {token}=await (await fetch(base+'session',{method:'POST'})).json();
 const request=async(path,body,method=body?'POST':'GET')=>{
  const res=await fetch(base+'items'+path,{method,headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:body&&JSON.stringify(body)});
  return {status:res.status,...await res.json()};
 };
 request.other=async path=>{
  const session=await (await fetch(base+'session',{method:'POST'})).json();
  return fetch(base+'items'+path,{headers:{authorization:'Bearer '+session.token}});
 };
 return request;
}
test('date order conflicts cannot enter reminders or confirmed records',async t=>{
 const request=await setup(t);
 const invalid={...sample,productionDate:'2026-12-15',productionRaw:'20261215',expiryRaw:'20261214'};
 assert.equal((await request('',invalid)).status,400);
 assert.ok(validateDraft(invalid).errors.length);
 for(const {draft} of [normalizeDraft(invalid),normalizePhotoDrafts([invalid,{}])]){
  assert.equal(draft.expiryPending,true);assert.equal(draft.expiryDate,null);assert.equal(draft.expiryRaw,'20261214');
 }
});
test('per-package opening, quantity undo and concurrent edit guard',async t=>{
 const req=await setup(t);let {item}=await req('',sample);
 const act=async(action,body={})=>{
  const res=await req('/'+item.id+'/'+action,{expectedRevision:item.revision,...body});
  assert.equal(res.status,200,JSON.stringify(res));item=res.item;
 };
 await act('open',{amount:1});assert.equal(item.openedQuantity,1);
 const prior=item.revision;
 await act('portion',{amount:1});assert.equal(item.quantity,2);assert.equal(item.openedAt,null);
 assert.equal((await req('/'+item.id+'/open',{amount:1,expectedRevision:prior})).status,409);
 await act('portion',{undo:true});assert.equal(item.openedQuantity,1);assert.equal(item.quantity,3);
 await act('open',{amount:1});assert.equal(item.openedQuantity,2);
 await act('unopen',{openedAt:item.openedAt,expectedOpenedOperationId:item.openedOperationId});
 assert.equal(item.openedQuantity,1);
});
test('discard is reversible and distinct from consumption and removal',async t=>{
 const req=await setup(t);const {item}=await req('',sample);
 const result=await req('/'+item.id+'/discard',{reason:'忘记使用',expectedRevision:item.revision});
 assert.equal(result.status,200);assert.equal((await req('')).items.length,0);
 assert.equal((await req('/archive?state=consumed')).items.length,0);
 assert.equal((await req('/archive?state=discarded')).items.length,1);
 assert.equal((await req('/report?month=2026-12')).report.discarded,1);
 await req('/'+item.id+'/restore',{expectedRevision:result.item.revision});
 assert.equal((await req('/report?month=2026-12')).report.discarded,0);
 assert.equal((await req('')).items.length,1);
});
test('snooze suppresses the first three local days',async t=>{
 const req=await setup(t);const {item}=await req('',sample);
 const result=await req('/'+item.id+'/snooze',{days:3,expectedRevision:item.revision});
 assert.equal(result.status,200);
 assert.equal(planNotifications({accountId:'guest',items:[result.item],now})[0].extra.date,'2026-12-16');
});

test('overdue email and Android schedules taper after day 3 and honor the resume day',async()=>{
 const {Store}=await import('../src/store.mjs');
 const {validateItem}=await import('../src/item-input.mjs');
 const store=new Store(':memory:',now);
 try{
  const {user}=store.createSession(now);
  const item=validateItem({...sample,expiryDate:'2026-12-13'},{},now);
  store.createItem(user.id,item,null,undefined,undefined,'2026-12-13');
  const days=planNotifications({accountId:user.id,items:[item],now}).map(n=>n.extra.date);
  assert.equal(days.length,8);
  for(let n=0;n<30;n++){
    const day=new Date(+now+n*86400000).toISOString().slice(0,10);
    assert.equal(store.reminderItems(user.id,day,3).length,Number(days.includes(day)));
  }
  item.snoozeUntil='2026-12-18';store.write(user.id,item);
  assert.equal(store.reminderItems(user.id,'2026-12-13',3).length,0);
  assert.equal(store.reminderItems(user.id,'2026-12-18',3).length,1);
  assert.equal(planNotifications({accountId:user.id,items:[item],now})[0].extra.date,'2026-12-18');
 }finally{store.close()}
});
test('reports and archives are private, stale actions and invalid choices cannot change stock',async t=>{
 const req=await setup(t);
 const {item}=await req('',sample);
 const path='/'+item.id,expectedRevision=item.revision;
 for(const [action,body] of [['snooze',{days:2}],['discard',{reason:'unknown'}],['open',{amount:4}]]){
   assert.equal((await req(path+'/'+action,{expectedRevision,...body})).status,400);
 }
 assert.equal((await req('/report?month=2026-13')).status,400);
 const discarded=await req(path+'/discard',{expectedRevision,reason:'买多了'});
 assert.equal(discarded.status,200);
 assert.equal((await req.other(path)).status,404);
 assert.equal((await (await req.other('/report?month=2026-12')).json()).report.discarded,0);
 assert.deepEqual((await (await req.other('/archive?state=discarded')).json()).items,[]);
 assert.equal((await req(path+'/discard',{expectedRevision})).status,409);
 assert.equal((await req(path+'/consume',{expectedRevision:discarded.item.revision})).status,409);
 assert.equal((await req(path+'/restore',{expectedRevision})).status,409);
 assert.equal((await req('/report?month=2026-12')).report.consumed,0);
});

test('opening undo survives an unrelated reminder change and a reverted portion but not a changed balance',async t=>{
 const request=await setup(t);
 let {item}=await request('',sample);
 const mutate=async (action,body={})=>{
   const result=await request('/'+item.id+action,{...body,expectedRevision:item.revision},action?'POST':'PATCH');
   assert.equal(result.status,200);
   item=result.item;
 };
 await mutate('/open',{amount:1});
 await mutate('/open',{amount:1});
 await mutate('/snooze',{days:1});
 await mutate('/portion',{amount:1});
 await mutate('/portion',{undo:true});
 await mutate('/unopen',{openedAt:item.openedAt,expectedOpenedOperationId:item.openedOperationId});
 assert.equal(item.openedQuantity,1);
 assert.equal(item.snoozeUntil,'2026-12-14');
 await mutate('/portion',{amount:1});
 await mutate('',{quantity:4});
 assert.equal((await request('/'+item.id+'/portion',{expectedRevision:item.revision,undo:true})).status,409);
});
test('a legacy opening has to be reconciled explicitly before additional packages are marked',async t=>{
 const request=await setup(t);
 const {item}=await request('',{...sample,openedAt:'2026-12-11'});
 const open=extra=>request('/'+item.id+'/open',{amount:1,expectedRevision:item.revision,...extra});
 assert.equal((await open({})).status,400);
 const {item:updated}=await open({reconcile:true});
 assert.equal(updated.openedQuantity,1);
 assert.equal(updated.openedAt,item.openedAt);
});

test('discarded barcode matches are excluded from consumed and active totals',async t=>{
 const req=await setup(t);
 const {item}=await req('',{...sample,barcode:'00012345'});
 const discarded=await req('/'+item.id+'/discard',{expectedRevision:item.revision});
 for(const code of ['00012345','12345']){
   const {matches:[group]}=await req('/barcode-lookup?barcode='+code);
   assert.equal(group.consumedCount,0);
   assert.equal(group.activeCount,0);
   assert.equal(group.discardedCount,1);
 }
 await req('/'+item.id+'/restore',{expectedRevision:discarded.item.revision});
 const {matches:[group]}=await req('/barcode-lookup?barcode=12345');
 assert.equal(group.activeCount,1);
 assert.equal(group.discardedCount??0,0);
});
