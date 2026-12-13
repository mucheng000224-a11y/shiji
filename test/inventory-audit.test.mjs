import test from 'node:test';
import assert from 'node:assert/strict';
import {Store} from '../src/store.mjs';

for(const kind of ['removed','consumed'])test(`${kind} archive is newest first, with stable equal-time order and one settings read`,()=>{
 const store=new Store(':memory:'),now=new Date('2026-10-31T04:00:00Z'),user=store.createSession(now).user;
 try{
  const stamps=[['old','2026-10-27T01:00:00Z'],['tie-b','2026-10-30T01:00:00Z'],['middle','2026-10-28T12:00:00Z'],['tie-a','2026-10-30T01:00:00Z']];
  for(const [id,at] of stamps){store.write(user.id,{id,name:id,createdAt:'2026-10-01T00:00:00Z',expiryDate:null,consumedAt:kind==='consumed'?at:null});if(kind==='removed')store.remove(user.id,id,new Date(at));}
  const original=store.settings.bind(store);let reads=0;store.settings=(...args)=>{reads++;return original(...args);};
  assert.deepEqual(store.archive(user.id,kind,'2026-10-31').map(item=>item.id),['tie-a','tie-b','middle','old']);assert.equal(reads,1);
  assert.deepEqual(store.archive(user.id,kind,'2026-10-31').map(item=>item.id),['tie-a','tie-b','middle','old']);
 }finally{store.close();}
});
