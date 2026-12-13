import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveExpiryFacts} from '../shared/date-facts.mjs';
import {createApp} from '../src/server.mjs';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

test('date facts preserve label precedence and recompute or clear derived expiry',()=>{
 const facts={productionDate:'2026-01-31',shelfLife:{value:1,unit:'months'}};
 assert.deepEqual(resolveExpiryFacts(facts),{expiryDate:'2026-02-28',expirySource:'computed'});
 assert.deepEqual(resolveExpiryFacts({...facts,expiryDate:'2026-03-05'}),{expiryDate:'2026-03-05',expirySource:'label'});
 assert.deepEqual(resolveExpiryFacts({...facts,productionDate:'2026-02-01',expiryDate:'2026-02-28',expirySource:'computed'}),{expiryDate:'2026-03-01',expirySource:'computed'});
 assert.deepEqual(resolveExpiryFacts({...facts,productionDate:'2026-01',expiryDate:'2026-02-28',expirySource:'computed'}),{expiryDate:null,expirySource:null});
 assert.deepEqual(resolveExpiryFacts({productionDate:'2026-02-31',shelfLife:facts.shelfLife}),{expiryDate:null,expirySource:null});
 assert.deepEqual(resolveExpiryFacts({productionDate:'2026-01-31'}),{expiryDate:null,expirySource:null});
});

test('manual create and edit persist identical derived expiry facts and clear stale values',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'food-facts-'));let app,base,token;
 const start=async()=>{app=createApp({dbPath:join(dir,'db'),now:()=>new Date('2026-10-24T03:00Z')});await new Promise(r=>app.listen(0,'127.0.0.1',r));base=`http://127.0.0.1:${app.address().port}`;};
 const request=async(path,method='GET',body)=>{const r=await fetch(base+path,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:`Bearer ${token}`}:{})},body:body?JSON.stringify(body):undefined});assert.ok(r.ok,`HTTP ${r.status}`);return r.json();};
 try{
  await start();
  const helper=await fetch(base+'/shared/date-facts.mjs');assert.equal(helper.status,200);assert.match(helper.headers.get('content-type'),/javascript/);assert.match(await helper.text(),/export function resolveExpiryFacts/);
  token=(await request('/api/session','POST')).token;
  let item=(await request('/api/items','POST',{name:'手动面包',productionDate:'2026-01-31',shelfLife:{value:1,unit:'months'},expiryDate:null})).item;
  assert.equal(item.expiryDate,'2026-02-28');assert.equal(item.expirySource,'computed');
  await new Promise(r=>app.close(r));await start();const persisted=(await request('/api/items')).items[0];assert.equal(persisted.expiryDate,'2026-02-28');assert.equal(persisted.expirySource,'computed');
  item=(await request(`/api/items/${item.id}`,'PATCH',{productionDate:'2026-02-01'})).item;
  assert.equal(item.expiryDate,'2026-03-01');assert.equal(item.expirySource,'computed');
  item=(await request(`/api/items/${item.id}`,'PATCH',{shelfLife:null})).item;assert.equal(item.expiryDate,null);assert.equal(item.expirySource,null);assert.equal(item.status,'unknown');
  item=(await request(`/api/items/${item.id}`,'PATCH',{shelfLife:{value:2,unit:'months'}})).item;assert.equal(item.expiryDate,'2026-04-01');
  item=(await request(`/api/items/${item.id}`,'PATCH',{expiryDate:'2026-05-08'})).item;assert.equal(item.expirySource,'label');
  item=(await request(`/api/items/${item.id}`,'PATCH',{productionDate:'2026-03-01'})).item;assert.equal(item.expiryDate,'2026-05-08');assert.equal(item.expirySource,'label');
  const unknown=(await request('/api/items','POST',{name:'年月不完整',productionDate:null,shelfLife:{value:1,unit:'months'},expiryRaw:'生产日期2026年1月'})).item;
  assert.equal(unknown.expiryDate,null);assert.equal(unknown.expirySource,null);assert.equal(unknown.status,'unknown');assert.equal(unknown.expiryRaw,'生产日期2026年1月');
  const list=(await request('/api/items')).items;assert.equal(list.find(x=>x.id===item.id).expirySource,'label');
 }finally{if(app?.listening)await new Promise(r=>app.close(r));await rm(dir,{recursive:true,force:true});}
});
