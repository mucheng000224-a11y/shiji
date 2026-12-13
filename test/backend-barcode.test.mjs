import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Store} from '../src/store.mjs';
import {createApp} from '../src/server.mjs';
const now=new Date('2026-10-26T10:00:00.000Z');
test('private lookup groups records, selects latest metadata and truncates groups',()=>{
 const s=new Store(':memory:');try{
 const a=s.createSession(now).user.id,b=s.createSession(now).user.id;
 const put=(id,extra={},user=a)=>s.write(user,{id,name:'Milk',brand:'Brand',barcode:'00012345',quantity:99,category:'dairy',unit:'盒',createdAt:'2026-10-01T00:00:00.000Z',...extra},null);
 put('a');put('b',{consumedAt:'2026-10-25',createdAt:'2026-10-02T00:00:00.000Z',category:'drink',unit:'瓶'});put('c',{createdAt:'2026-10-02T00:00:00.000Z',category:'other',unit:'份'});put('private',{},b);put('deleted');s.run('UPDATE items SET deleted=1 WHERE id=?','deleted');
 const expected={barcode:'00012345',name:'Milk',brand:'Brand',category:'drink',unit:'瓶',activeCount:2,consumedCount:1,lastSeenAt:'2026-10-02T00:00:00.000Z'};
 assert.deepEqual(s.barcodeLookup(a,'00012345'),{mode:'exact',matches:[expected],truncated:false});
 assert.deepEqual(s.barcodeLookup(a,'12345').matches,[expected]);
 assert.deepEqual(s.barcodeLookup(b,'00012345').matches.map(x=>x.activeCount),[1]);
 put('legacy',{barcode:null});put('missing-time',{name:'Unknown',createdAt:undefined});
 assert.equal(s.barcodeLookup(a,'12345').matches.find(x=>x.name==='Unknown').lastSeenAt,null);
 for(let i=0;i<18;i++)put(`group-${i}`,{name:`Group ${i}`});
 assert.equal(s.barcodeLookup(a,'12345').matches.length,20);assert.equal(s.barcodeLookup(a,'12345').truncated,false);
 put('group-21',{name:'Group 21'});const result=s.barcodeLookup(a,'12345');assert.equal(result.matches.length,20);assert.equal(result.truncated,true);assert.deepEqual(s.barcodeLookup(a,'12345'),result);
 }finally{s.close();}
});
test('HTTP validation, auth, lifecycle, legacy and restart preservation',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'barcode-')),dbPath=join(dir,'inventory.sqlite');let app;
 const start=async()=>{app=createApp({dbPath,now:()=>now,ai:{configured:false},mailer:{configured:false},staticDir:join(process.cwd(),'public')});await new Promise(r=>app.listen(0,'127.0.0.1',r));return `http://127.0.0.1:${app.address().port}`;};
 let base=await start(),token;
 const request=async(path,method='GET',body,auth=token)=>{const r=await fetch(base+path,{method,headers:{...(auth?{Authorization:`Bearer ${auth}`}:{ }),'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});return {status:r.status,body:(r.headers.get('content-type')||'').includes('application/json')?await r.json():await r.text()};};
 try{
 assert.equal((await request('/api/items/barcode-lookup?barcode=00012345')).status,401);
 token=(await request('/api/session','POST')).body.token;
 for(const barcode of ['12345','1234','abc',12345678,{},false]){const r=await request('/api/items','POST',{name:'Milk',barcode});assert.equal(r.status,400);assert.equal(r.body.error.code,'INVALID_BARCODE');}
 for(const barcode of ['', '1234','abc']){const r=await request(`/api/items/barcode-lookup?barcode=${barcode}`);assert.equal(r.status,400);assert.equal(r.body.error.code,'INVALID_BARCODE');}
 const made=await request('/api/items','POST',{name:'Milk',barcode:' 00012345 '});assert.equal(made.status,201);const id=made.body.item.id;assert.equal(made.body.item.barcode,'00012345');
 const other=(await request('/api/items','POST',{name:'Milk',barcode:'00012345'})).body.item;
 assert.equal((await request(`/api/items/${id}`,'PATCH',{quantity:7})).body.item.barcode,'00012345');
 for(const action of ['open','consume','restore'])assert.equal((await request(`/api/items/${id}/${action}`,'POST',{})).body.item.barcode,'00012345');
 const foreign=(await request('/api/session','POST')).body.token;
 assert.deepEqual((await request('/api/items/barcode-lookup?barcode=12345','GET',undefined,foreign)).body,{mode:'suffix',matches:[],truncated:false});
 assert.equal((await request(`/api/items/${other.id}/consume`,'POST',{})).body.item.barcode,'00012345');
 let lookup=(await request('/api/items/barcode-lookup?barcode=00012345')).body.matches[0];assert.equal(lookup.activeCount,1);assert.equal(lookup.consumedCount,1);
 assert.deepEqual(Object.keys(lookup).sort(),['barcode','name','brand','category','unit','activeCount','consumedCount','lastSeenAt'].sort());
 await request(`/api/items/${other.id}/restore`,'POST',{});
 for(const barcode of ['96385074','036000291452','4006381333931','10012345000017'])assert.equal((await request('/api/items','POST',{name:'Other',barcode})).body.item.barcode,barcode);
 assert.equal((await request('/api/items','POST',{name:'Empty'})).body.item.barcode,null);
 assert.equal((await request(`/api/items/${id}`,'PATCH',{barcode:'12345'})).body.error.code,'INVALID_BARCODE');
 assert.equal((await request('/api/items')).body.items.find(x=>x.id===other.id).openedAt,null);
 assert.equal((await request('/api/items/barcode-lookup?barcode=12345')).body.matches[0].activeCount,2);
 await new Promise(r=>app.close(r));base=await start();assert.equal((await request('/api/items')).body.items.find(x=>x.id===id).barcode,'00012345');
 for(const barcode of ['',null])assert.equal((await request(`/api/items/${id}`,'PATCH',{barcode})).body.item.barcode,null);
 const legacy=new Store(dbPath);const row=legacy.one('SELECT data FROM items WHERE id=?',id);const data=JSON.parse(row.data);delete data.barcode;legacy.run('UPDATE items SET data=? WHERE id=?',JSON.stringify(data),id);legacy.close();
 assert.equal((await request('/api/items')).body.items.find(x=>x.id===id).barcode,null);
 await request(`/api/items/${other.id}`,'DELETE');assert.deepEqual((await request('/api/items/barcode-lookup?barcode=00012345')).body.matches,[]);
 assert.equal((await request('/shared/barcode.mjs')).status,200);assert.equal((await request('/shared/not-public.mjs')).status,404);
 }finally{await new Promise(r=>app.close(r));rmSync(dir,{recursive:true,force:true});}
});
