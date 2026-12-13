import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createApp} from '../src/server.mjs';

async function fixture(run){
 const app=createApp({dbPath:':memory:',now:()=>new Date('2026-10-28T00:00:00Z'),ai:{configured:false}});
 await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
 let token;
 const request=async(path,method='GET',body)=>{
  const response=await fetch(`http://127.0.0.1:${app.address().port}${path}`,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:`Bearer ${token}`}:{})},...(body?{body:JSON.stringify(body)}:{})});
  return {status:response.status,...await response.json()};
 };
 try{token=(await request('/api/session','POST',{})).token;const item=(await request('/api/items','POST',{name:'测试牛奶',quantity:2})).item;await run(request,`/api/items/${item.id}`);}
 finally{await new Promise(resolve=>app.close(resolve));}
}

test('consumption undo is one-shot and rejects the old operation even at the same timestamp',()=>fixture(async(request,path)=>{
 const first=(await request(`${path}/consume`,'POST',{})).item;
 const guard={expectedConsumedAt:first.consumedAt,expectedConsumedOperationId:first.consumedOperationId};
 assert.ok(first.consumedOperationId);
 assert.equal((await request(`${path}/restore`,'POST',guard)).status,200);
 assert.equal((await request(`${path}/restore`,'POST',guard)).status,409);
 const second=(await request(`${path}/consume`,'POST',{})).item;
 assert.equal(first.consumedAt,second.consumedAt);
 assert.notEqual(first.consumedOperationId,second.consumedOperationId);
 assert.equal((await request(`${path}/restore`,'POST',guard)).status,409);
 assert.equal((await request(path)).item.consumedOperationId,second.consumedOperationId);
}));
test('stale consumption undo never restores a removed record or a different record',()=>fixture(async(request,path)=>{
 const first=(await request(`${path}/consume`,'POST',{})).item;
 const guard={expectedConsumedAt:first.consumedAt,expectedConsumedOperationId:first.consumedOperationId};
 const other=(await request('/api/items','POST',{name:'苹果'})).item;
 await request(`/api/items/${other.id}/consume`,'POST',{});
 assert.equal((await request(`/api/items/${other.id}/restore`,'POST',guard)).status,409);
 await request(path,'DELETE');assert.equal((await request(`${path}/restore`,'POST',guard)).status,409);
 assert.equal((await request(path)).item.isRemoved,true);
 // Explicit archive restoration remains available.
 assert.equal((await request(`${path}/restore`,'POST',{})).status,200);
}));
test('concurrent duplicate undo restores once and rejects the second request',()=>fixture(async(request,path)=>{
 const item=(await request(`${path}/consume`,'POST',{})).item;
 const guard={expectedConsumedAt:item.consumedAt,expectedConsumedOperationId:item.consumedOperationId};
 const responses=await Promise.all([request(`${path}/restore`,'POST',guard),request(`${path}/restore`,'POST',guard)]);
 assert.deepEqual(responses.map(r=>r.status).sort(),[200,409]);
}));
test('opening undo rejects a replaced same-day opening and a consumed record',()=>fixture(async(request,path)=>{
 const first=(await request(`${path}/open`,'POST',{})).item;
 const guard={openedAt:first.openedAt,expectedOpenedOperationId:first.openedOperationId};
 assert.equal((await request(`${path}/unopen`,'POST',guard)).status,200);
 const second=(await request(`${path}/open`,'POST',{})).item;
 assert.notEqual(first.openedOperationId,second.openedOperationId);
 assert.equal((await request(`${path}/unopen`,'POST',guard)).status,409);
 await request(`${path}/consume`,'POST',{});
 assert.equal((await request(`${path}/unopen`,'POST',{openedAt:second.openedAt,expectedOpenedOperationId:second.openedOperationId})).status,409);
}));
test('editing an opening date changes its operation even when edited back to the same day',()=>fixture(async(request,path)=>{
 const first=(await request(path+'/open','POST',{})).item;
 const changed=(await request(path,'PATCH',{openedAt:'2026-10-27'})).item;
 assert.notEqual(changed.openedOperationId,first.openedOperationId);
 const latest=(await request(path,'PATCH',{openedAt:first.openedAt})).item;
 assert.notEqual(latest.openedOperationId,changed.openedOperationId);
 assert.equal((await request(path+'/unopen','POST',{openedAt:first.openedAt,expectedOpenedOperationId:first.openedOperationId})).status,409);
 const renamed=(await request(path,'PATCH',{name:'名称修改'})).item;
 assert.equal(renamed.openedOperationId,latest.openedOperationId);
 assert.equal((await request(path+'/unopen','POST',{openedAt:latest.openedAt,expectedOpenedOperationId:latest.openedOperationId})).status,200);
 const cleared=(await request(path,'PATCH',{openedAt:null})).item;
 assert.equal(cleared.openedOperationId,null);
}));
test('creating an already opened item stays idempotent and clearing its date clears the operation',()=>fixture(async(request)=>{
 const payload={requestId:randomUUID(),name:'已开封牛奶',openedAt:'2026-10-28'};
 const first=await request('/api/items','POST',payload);
 assert.equal(first.status,201);assert.ok(first.item.openedOperationId);
 const replay=await request('/api/items','POST',payload);
 assert.equal(replay.status,200);assert.equal(replay.item.id,first.item.id);
 assert.equal(replay.item.openedOperationId,first.item.openedOperationId);
 const cleared=(await request('/api/items/'+first.item.id,'PATCH',{openedAt:null})).item;
 assert.equal(cleared.openedAt,null);assert.equal(cleared.openedOperationId,null);
}));
test('removal undo requires its unique operation and rejects duplicates same-time replacements and other records',()=>fixture(async(request,path)=>{
 const first=(await request(path,'DELETE')).item;assert.ok(first?.removedOperationId);assert.ok(first.isRemoved);
 const duplicate=await request(path,'DELETE');assert.equal(duplicate.didRemove,false);assert.equal(duplicate.item.removedOperationId,first.removedOperationId);assert.equal(duplicate.item.removedAt,first.removedAt);
 const guard={expectedRemovedAt:first.removedAt,expectedRemovedOperationId:first.removedOperationId};
 const other=(await request('/api/items','POST',{name:'另一份'})).item;await request(`/api/items/${other.id}`,'DELETE');
 assert.equal((await request(`/api/items/${other.id}/restore`,'POST',guard)).status,409);
 assert.equal((await request(`${path}/restore`,'POST',{expectedRemovedAt:first.removedAt})).status,409);
 assert.equal((await request(`${path}/restore`,'POST',guard)).status,200);assert.equal((await request(`${path}/restore`,'POST',guard)).status,409);
 const second=(await request(path,'DELETE')).item;assert.equal(second.removedAt,first.removedAt);assert.notEqual(second.removedOperationId,first.removedOperationId);
 assert.equal((await request(`${path}/restore`,'POST',guard)).status,409);assert.equal((await request(path)).item.isRemoved,true);
 const responses=await Promise.all([request(`${path}/restore`,'POST',{expectedRemovedAt:second.removedAt,expectedRemovedOperationId:second.removedOperationId}),request(`${path}/restore`,'POST',{expectedRemovedAt:second.removedAt,expectedRemovedOperationId:second.removedOperationId})]);assert.deepEqual(responses.map(response=>response.status).sort(),[200,409]);
}));
test('undo removal of a consumed record returns it to consumed archive rather than changing its consumption',()=>fixture(async(request,path)=>{
 const consumed=(await request(`${path}/consume`,'POST',{})).item,removed=(await request(path,'DELETE')).item;assert.ok(removed?.removedOperationId);
 const restored=(await request(`${path}/restore`,'POST',{expectedRemovedAt:removed.removedAt,expectedRemovedOperationId:removed.removedOperationId})).item;
 assert.equal(restored.isRemoved,false);assert.equal(restored.consumedAt,consumed.consumedAt);assert.equal(restored.consumedOperationId,consumed.consumedOperationId);assert.equal(restored.removedOperationId,null);
}));
