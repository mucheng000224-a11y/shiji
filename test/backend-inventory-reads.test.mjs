import test from 'node:test';
import assert from 'node:assert/strict';
import {Store} from '../src/store.mjs';

test('batched list matches individual projections across mixed legacy, archived and pending rows',()=>{
  const store=new Store(':memory:');
  const now=new Date('2026-12-12T02:00Z'),day='2026-12-12';
  try{
    const user=store.createSession(now).user.id,other=store.createSession(now).user.id;
    const direct=new Map(),archived={consumed:[],removed:[]};
    store.write(other,{id:'other',name:'隔离',expiryDate:day,createdAt:now.toISOString()},
      {bytes:Buffer.from('other'),mime:'image/png'});
    const methods=['one','all','run'];
    let reads=0;
    for(const name of methods){
      const original=store[name].bind(store);
      store[name]=(...args)=>{reads++;return original(...args);};
    }
    for(let index=0;index<=1000;index++){
      if(index>0){
        const id='item'+String(index).padStart(4,'0'),consumed=index%13===0,removed=index%17===0;
        const expiryDate=index%3===0?null:day;
        store.write(user,{id,name:id,expiryDate,expiryPending:!expiryDate,createdAt:now.toISOString(),
          ...(consumed?{consumedAt:now.toISOString()}:{})},index%3===1?{bytes:Buffer.from(id),mime:'image/png'}:undefined);
        if(index%3===2)store.run('UPDATE items SET photo=?,mime=? WHERE id=?',Buffer.from(id),'image/jpeg',id);
        if(removed)store.remove(user,id,now);
        const item=store.item(user,id,day);
        if(removed||consumed)archived[removed?'removed':'consumed'].push(item);
        else direct.set(id,item);
      }
      if(![0,1,100,1000].includes(index))continue;
      reads=0;
      const rows=store.items(user,day);
      assert.ok(reads<=4);
      assert.deepEqual(rows,[...direct.values()].sort((a,b)=>(a.expiryDate||'9999').localeCompare(b.expiryDate||'9999')));
      for(const kind of ['consumed','removed']){
        reads=0;
        assert.deepEqual(store.archive(user,kind,day),archived[kind]);
        assert.ok(reads<=4);
      }
    }
  }finally{store.close();}
});
