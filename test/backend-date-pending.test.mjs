import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeDraft,normalizePhotoDrafts} from '../src/ai.mjs';
import {createApp} from '../src/server.mjs';

const facts={name:'待核对食品',productionDate:'2026-10-20',productionRaw:' 生产日期2026.10.20 ',shelfLife:{value:7,unit:'days'},shelfLifeRaw:'保质期7天'};
for(const expiryRaw of ['2026.10','2026-10-27 或 2026-10-28','2026-02-31'])test(`unresolved printed expiry ${expiryRaw} blocks computed fallback for single and multi-photo recognition`,()=>{
 for(const result of [normalizeDraft({...facts,expiryRaw}),normalizePhotoDrafts([{...facts,expiryRaw}])]){
  assert.equal(result.draft.expiryDate,null);
  assert.equal(result.draft.expirySource,null);
  assert.equal(result.draft.expiryPending,true);
  assert.ok(result.draft.pendingDates.includes('expiryDate'));
  assert.equal(result.draft.expiryRaw,expiryRaw);
  assert.equal(result.draft.productionRaw,facts.productionRaw);
  assert.deepEqual(result.draft.shelfLife,facts.shelfLife);
 }
});

test('pending single-photo expiry survives HTTP save and edit until the user supplies a date',async()=>{
 const app=createApp({dbPath:':memory:',ai:{configured:true,identify:async()=>normalizeDraft({...facts,expiryRaw:'2026.10'})},speech:{configured:false},mailer:{configured:false}});
 await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));let token;
 const request=async(path,method='GET',body)=>{
  const response=await fetch('http://127.0.0.1:'+app.address().port+path,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:body?JSON.stringify(body):undefined});
  assert.ok(response.ok,'HTTP '+response.status);return response.json();
 };
 try{
  token=(await request('/api/session','POST',{})).token;
  const imageDataUrl='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j2ioAAAAASUVORK5CYII=';
  const {draft}=await request('/api/identify','POST',{imageDataUrl});
  let {item}=await request('/api/items','POST',draft);
  assert.equal(item.status,'unknown');assert.equal(item.expiryPending,true);
  item=(await request('/api/items/'+item.id,'PATCH',{name:'已核对名称'})).item;
  assert.equal(item.expiryDate,null);assert.equal(item.expiryPending,true);assert.equal(item.expiryRaw,'2026.10');
  item=(await request('/api/items/'+item.id,'PATCH',{expiryDate:'2026-10-28',expirySource:'manual'})).item;
  assert.equal(item.expiryDate,'2026-10-28');assert.equal(item.expiryPending,false);assert.equal(item.expirySource,'manual');
 }finally{await new Promise(resolve=>app.close(resolve));}
});
