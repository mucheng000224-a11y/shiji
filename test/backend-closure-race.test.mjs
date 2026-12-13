import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {createApp} from '../src/server.mjs';

for(const mutation of ['PATCH','open','consume'])test(`delayed ${mutation} cannot overwrite a removed record or its retained photo`,async()=>{
 const app=createApp({dbPath:':memory:',now:()=>new Date('2026-10-26T00:00Z'),ai:{configured:false},mailer:{configured:false}});
 await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
 const origin=`http://127.0.0.1:${app.address().port}`;
 const token=(await (await fetch(origin+'/api/session',{method:'POST'})).json()).token;
 const call=async(path,method='GET',body)=>{const response=await fetch(origin+path,{method,headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});return {status:response.status,body:await response.json()};};
 try{
  const imageDataUrl='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j2ioAAAAASUVORK5CYII=';
  const id=(await call('/api/items','POST',{name:'original',imageDataUrl})).body.item.id;
  const path=`/api/items/${id}`+(mutation==='PATCH'?'':`/${mutation}`);
  const payload=JSON.stringify(mutation==='PATCH'?{name:'changed',imageDataUrl:null}:{});
  let request;
  const entered=new Promise(resolve=>app.once('request',()=>resolve()));
  const response=new Promise((resolve,reject)=>{request=http.request(origin+path,{method:mutation==='PATCH'?'PATCH':'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json','Content-Length':Buffer.byteLength(payload)}},res=>{let text='';res.on('data',chunk=>text+=chunk);res.on('end',()=>resolve({status:res.statusCode,body:JSON.parse(text)}));});request.on('error',reject);request.write(payload[0]);});
  await entered;await call(`/api/items/${id}`,'DELETE');
  const removed=(await call(`/api/items/${id}`)).body.item;
  request.end(payload.slice(1));
  const result=await response;assert.equal(result.status,409);assert.equal(result.body.error.code,'ITEM_REMOVED');
  const after=(await call(`/api/items/${id}`)).body.item;
  assert.equal(after.removedAt,removed.removedAt);assert.equal(after.name,'original');assert.equal(after.hasPhoto,true);assert.equal(after.openedAt,null);assert.equal(after.consumedAt,null);
 }finally{await new Promise(resolve=>app.close(resolve));}
});
