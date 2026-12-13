import test from 'node:test';
import assert from 'node:assert/strict';
import {createApp} from '../src/server.mjs';
const image=n=>{const b=Buffer.alloc(33,n);Buffer.from('89504e470d0a1a0a','hex').copy(b);b.write('IHDR',12);b.writeUInt32BE(1,16);b.writeUInt32BE(1,20);return 'data:image/png;base64,'+b.toString('base64');};
test('HTTP photo collections preserve ownership, ordering and concurrency',async()=>{
 const calls=[],app=createApp({dbPath:':memory:',ai:{configured:true,identify:async x=>{calls.push(x);return {draft:{}};}},mailer:{configured:false}});await new Promise(r=>app.listen(0,'127.0.0.1',r));
 const base='http://127.0.0.1:'+app.address().port;
 const request=async(path,token,body,method='POST')=>{const r=await fetch(base+path,{method,headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});return {status:r.status,data:(r.headers.get('content-type')||'').includes('application/json')?await r.json():Buffer.from(await r.arrayBuffer())};};
 try{const a=(await request('/api/session')).data.token,b=(await request('/api/session')).data.token;
 const created=await request('/api/items',a,{name:'milk',photos:[{imageDataUrl:image(0)},{imageDataUrl:image(1)}]});assert.equal(created.status,201);let item=created.data.item;assert.equal(item.photos.length,2);assert.equal(item.hasPhoto,true);
 assert.equal((await request(`/api/items/${item.id}/photos/${item.photos[1].id}`,b,undefined,'GET')).status,404);
 const changed=await request('/api/items/'+item.id,a,{photos:[item.photos[1]],photoRevision:item.photoRevision},'PATCH');assert.equal(changed.status,200);assert.equal(changed.data.item.photos[0].id,item.photos[1].id);
 assert.equal((await request('/api/items/'+item.id,a,{photos:[],photoRevision:item.photoRevision},'PATCH')).status,409);
 assert.equal((await request('/api/identify',a,{itemId:item.id,photos:changed.data.item.photos,photoRevision:changed.data.item.photoRevision})).status,200);assert.equal(calls[0].length,1);
 }finally{await new Promise(r=>app.close(r));}
});
async function fixture(options={}){
 const app=createApp({dbPath:':memory:',ai:{configured:true,identify:async()=>({draft:{}})},mailer:{configured:false},...options});await new Promise(r=>app.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+app.address().port;
 const request=async(path,token,body,method='POST')=>{const r=await fetch(base+path,{method,headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});return {status:r.status,data:(r.headers.get('content-type')||'').includes('application/json')?await r.json():Buffer.from(await r.arrayBuffer())};};
 return {request,close:()=>new Promise(r=>app.close(r)),token:(await request('/api/session')).data.token};
}
test('legacy first-photo edits preserve remaining photos, omitted photos and raw aliases',async()=>{
 const f=await fixture(),{request:r,token:t}=f;
 try{let item=(await r('/api/items',t,{name:'milk',productionDateRaw:'生产日期20261006',photos:[{imageDataUrl:image(0)},{imageDataUrl:image(1)}]})).data.item;assert.equal(item.productionRaw,'生产日期20261006');assert.equal(item.productionDateRaw,item.productionRaw);
 const evidence='标签'.repeat(3000);item=(await r('/api/items/'+item.id,t,{productionDateRaw:evidence,storageHint:evidence,openedAdvice:evidence},'PATCH')).data.item;assert.equal(item.productionRaw,evidence);assert.equal(item.storageHint,evidence);assert.equal(item.openedAdvice,evidence);
 const second=item.photos[1].id,revision=item.photoRevision;
 item=(await r('/api/items/'+item.id,t,{name:'new name'},'PATCH')).data.item;assert.equal(item.photoRevision,revision);
 item=(await r('/api/items/'+item.id,t,{imageDataUrl:image(2)},'PATCH')).data.item;assert.equal(item.photos[1].id,second);assert.notEqual(item.photoRevision,revision);
 assert.deepEqual((await r('/api/items/'+item.id+'/photo',t,undefined,'GET')).data,Buffer.from(image(2).split(',')[1],'base64'));
 item=(await r('/api/items/'+item.id,t,{imageDataUrl:null},'PATCH')).data.item;assert.deepEqual(item.photos,[{id:second}]);
 assert.equal((await r('/api/items/'+item.id,t,{productionRaw:'a',productionDateRaw:'b'},'PATCH')).status,400);
 await r('/api/items/'+item.id,t,undefined,'DELETE');assert.equal((await r('/api/items/'+item.id+'/photos/'+second,t,undefined,'GET')).status,200);
 }finally{await f.close();}
});
test('photo payload validation is atomic, deduplicates bytes and covers create request replay',async()=>{
 const f=await fixture(),{request:r,token:t}=f;
 try{const requestId='12345678-1234-1234-1234-123456789abc',body={requestId,name:'milk',photos:[{imageDataUrl:image(0)},{imageDataUrl:image(0)}]};let saved=await r('/api/items',t,body);assert.equal(saved.status,201);const item=saved.data.item;assert.equal(item.photos.length,1);
 assert.equal((await r('/api/items',t,body)).status,200);assert.equal((await r('/api/items',t,{...body,photos:[{imageDataUrl:image(1)}]})).status,409);
 for(const photos of [[...item.photos,{imageDataUrl:'bad'}],[{id:'not-owned'}],Array.from({length:6},()=>({imageDataUrl:image(0)}))])assert.equal((await r('/api/items/'+item.id,t,{name:'bad',photos,photoRevision:item.photoRevision},'PATCH')).status,400);
 assert.equal((await r('/api/items/'+item.id,t,{photos:[],imageDataUrl:null,photoRevision:item.photoRevision},'PATCH')).status,400);
 const unchanged=(await r('/api/items/'+item.id,t,undefined,'GET')).data.item;assert.equal(unchanged.name,'milk');assert.equal(unchanged.photoRevision,item.photoRevision);
 assert.equal((await r('/api/identify',t,{imageDataUrls:[]})).status,400);assert.equal((await r('/api/identify',t,{imageDataUrls:[image(0)],imageDataUrl:image(0)})).status,400);
 }finally{await f.close();}
});

test('legacy blobs upgrade on edit and all photos survive restart and expire with removed inventory',async()=>{
 const {mkdtemp,rm}=await import('node:fs/promises'),{tmpdir}=await import('node:os'),{join}=await import('node:path'),{Store}=await import('../src/store.mjs');const dir=await mkdtemp(join(tmpdir(),'photos-')),dbPath=join(dir,'inventory.sqlite');let now=new Date('2026-10-27T00:00Z');const store=new Store(dbPath,now),session=store.createSession(now),id='12345678-1234-1234-1234-123456789abc';store.run('INSERT INTO items(id,userId,data,photo,mime) VALUES(?,?,?,?,?)',id,session.user.id,JSON.stringify({id,name:'legacy',createdAt:now.toISOString(),productionRaw:'旧原文'}),Buffer.from(image(0).split(',')[1],'base64'),'image/png');store.close();let f;
 try{f=await fixture({dbPath,now:()=>now});let item=(await f.request('/api/items/'+id,session.token,undefined,'GET')).data.item;assert.deepEqual(item.photos,[{id}]);assert.equal(item.productionDateRaw,'旧原文');assert.equal((await f.request('/api/items/'+id,session.token,{photos:[{id},{imageDataUrl:'bad'}],photoRevision:item.photoRevision},'PATCH')).status,400);assert.equal((await f.request('/api/items/'+id+'/photo',session.token,undefined,'GET')).status,200);
 item=(await f.request('/api/items/'+id,session.token,{photos:[{id},{imageDataUrl:image(1)}],photoRevision:item.photoRevision},'PATCH')).data.item;assert.equal(item.photos[0].id,id);const saved=item;await f.close();f=await fixture({dbPath,now:()=>now});item=(await f.request('/api/items/'+id,session.token,undefined,'GET')).data.item;assert.deepEqual(item.photos,saved.photos);assert.equal(item.photoRevision,saved.photoRevision);
 await f.request('/api/items/'+id,session.token,undefined,'DELETE');assert.equal((await f.request('/api/items/'+id+'/photos/'+item.photos[1].id,session.token,undefined,'GET')).status,200);await f.close();now=new Date('2026-11-27T00:00Z');f=await fixture({dbPath,now:()=>now});assert.equal((await f.request('/api/items/'+id+'/photos/'+item.photos[1].id,session.token,undefined,'GET')).status,404);
 }finally{if(f)await f.close();await rm(dir,{recursive:true,force:true});}
});
test('concurrent photo edits admit only one revision and photo references stay within item',async()=>{
 const f=await fixture(),{request:r,token:t}=f;
 try{const a=(await r('/api/items',t,{name:'a',photos:[{imageDataUrl:image(0)}]})).data.item,b=(await r('/api/items',t,{name:'b',photos:[{imageDataUrl:image(1)}]})).data.item;
 assert.equal((await r('/api/items/'+a.id,t,{photos:b.photos,photoRevision:a.photoRevision},'PATCH')).status,400);
 const edits=await Promise.all([1,2].map(n=>r('/api/items/'+a.id,t,{photos:[{imageDataUrl:image(n)}],photoRevision:a.photoRevision},'PATCH')));assert.deepEqual(edits.map(x=>x.status).sort(),[200,409]);
 const large=n=>{const bytes=Buffer.alloc(4200000,n),head=Buffer.from(image(n).split(',')[1],'base64');head.copy(bytes);return 'data:image/png;base64,'+bytes.toString('base64');};
 assert.equal((await r('/api/items',t,{name:'large',photos:[0,1,2].map(n=>({imageDataUrl:large(n)}))})).status,400);
 }finally{await f.close();}
});

