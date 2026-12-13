import test from 'node:test';
import assert from 'node:assert/strict';
import {startLocalApp} from '../tests/local-app.mjs';

async function fixture(t) {
  const app=await startLocalApp({now:()=>new Date('2026-12-13T02:00:00Z')});
  t.after(app.close);
  const {token}=await (await fetch(app.origin+'/api/session',{method:'POST'})).json();
  async function request(path,method='POST',body={}) {
    const res=await fetch(app.origin+'/api/items'+path,{
      method,headers:{'content-type':'application/json',authorization:'Bearer '+token},
      body:method==='GET'?undefined:JSON.stringify(body)
    });
    return {status:res.status,...await res.json()};
  }
  const {item}=await request('','POST',{name:'牛奶',quantity:1,unit:'瓶',expiryDate:'2026-12-17'});
  return {item,call:(suffix,...args)=>request('/'+item.id+suffix,...args)};
}

test('undoing an opening invalidates a second device’s outstanding edit',async t=>{
  const {call}=await fixture(t);
  const {item}=await call('/open');
  const result=await call('/unopen','POST',{openedAt:item.openedAt,expectedOpenedOperationId:item.openedOperationId});
  assert.equal(result.status,200);
  assert.notEqual(result.item.revision,item.revision);
  const stale=await call('','PATCH',{expectedRevision:item.revision,openedAt:item.openedAt,name:'旧草稿'});
  assert.equal(stale.status,409);
  assert.equal((await call('','GET')).item.openedAt,null);
});

for(const [suffix,method] of [['/open','POST'],['','DELETE'],['/restore','POST'],['/consume','POST']]){
  test('stale '+method+' '+suffix+' leaves current quantity and state intact',async t=>{
    const {call,item}=await fixture(t);
    const guard={expectedRevision:item.revision};
    const portion=await call('/portion','POST',{...guard,amount:0.25});
    assert.equal(portion.item.quantity,0.75);
    assert.equal((await call(suffix,method,guard)).status,409);
    const current=(await call('','GET')).item;
    assert.equal(current.revision,portion.item.revision);
    assert.equal(current.quantity,0.75);
    assert.equal(current.isRemoved,false);
    assert.equal(current.openedAt,null);
  });
}

test('invalid or repeated partial uses cannot silently archive or round away stock',async t=>{
  const {call,item}=await fixture(t);
  const expectedRevision=item.revision;
  for(const amount of [null,'0.5',0,-1,0.001,1,1.1]){
    assert.equal((await call('/portion','POST',{amount,expectedRevision})).status,400);
  }
  const results=await Promise.all([1,2].map(()=>call('/portion','POST',{amount:0.99,expectedRevision})));
  assert.deepEqual(results.map(x=>x.status).sort(),[200,409]);
  const remaining=results.find(x=>x.status===200).item;
  assert.equal(remaining.quantity,0.01);
  const undo=await call('/portion','POST',{undo:true,expectedRevision:remaining.revision});
  assert.equal(undo.item.quantity,1);
  assert.equal(undo.item.expiryDate,item.expiryDate);
  assert.equal((await call('/portion','POST',{undo:true,expectedRevision:undo.item.revision})).status,409);
});
