import test from 'node:test';
import assert from 'node:assert/strict';
import {createApp} from '../src/server.mjs';
import {parseFoodSpeech} from '../shared/voice-food.mjs';
import {createDraftState,mergeDraft,mergeVoiceDraft,serializeDraft} from '../public/draft-state.js';
import {validateDraft} from '../public/model.js';

test('photo OCR plus spoken supplement saves a manual expiry through real HTTP and retains both photos',async()=>{
 const image=n=>{const data=Buffer.alloc(33,n);Buffer.from('89504e470d0a1a0a','hex').copy(data);data.write('IHDR',12);data.writeUInt32BE(1,16);data.writeUInt32BE(1,20);return 'data:image/png;base64,'+data.toString('base64');};
 let identifications=0;const app=createApp({dbPath:':memory:',now:()=>new Date('2026-10-31T04:00:00Z'),ai:{configured:true,identify:async()=>{identifications++;return {draft:{name:'酸奶',category:'dairy',productionDate:'2026-10-06',productionRaw:'20261006'}};}},mailer:{configured:false},speech:{configured:false}});
 await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));const base=`http://127.0.0.1:${app.address().port}`;let token;
 const request=async(path,method='GET',body)=>{const response=await fetch(base+path,{method,headers:{'content-type':'application/json',...(token?{authorization:`Bearer ${token}`}:{})},...(body?{body:JSON.stringify(body)}:{})});assert.ok(response.ok,`HTTP ${response.status} ${path}`);return response.json();};
 try{
  token=(await request('/api/session','POST')).token;const photos=[{imageDataUrl:image(1)},{imageDataUrl:image(2)}];const ocr=await request('/api/identify','POST',{imageDataUrls:photos.map(photo=>photo.imageDataUrl)}),context={identity:'new',editorVersion:1,photoVersion:1};
  const extracted=mergeDraft(createDraftState({}, {context}),ocr.draft,context).state,voice=mergeVoiceDraft(extracted,parseFoodSpeech('三盒酸奶放冰箱，五天后过期',{today:'2026-10-31'}),context),validated=validateDraft(serializeDraft(voice.state));assert.deepEqual(validated.errors,[]);assert.equal(identifications,1);
  const item=(await request('/api/items','POST',{...validated.value,photos})).item;assert.equal(item.expiryDate,'2026-11-05');assert.equal(item.expirySource,'manual');assert.equal(item.daysLeft,5);assert.equal(item.quantity,3);assert.equal(item.unit,'盒');assert.equal(item.location,'fridge');assert.equal(item.productionRaw,'20261006');assert.equal(item.photos.length,2);
  const reread=(await request(`/api/items/${item.id}`)).item;assert.equal(reread.expiryDate,'2026-11-05');assert.deepEqual(reread.photos,item.photos);assert.equal(identifications,1);
  const vague=mergeVoiceDraft(createDraftState({}, {context}),parseFoodSpeech('麻薯可以放个两三天',{today:'2026-10-31'}),context);const pending=(await request('/api/items','POST',validateDraft(serializeDraft(vague.state)).value)).item;assert.equal(pending.expiryDate,null);assert.equal(pending.status,'unknown');assert.equal(pending.shelfLife,null);assert.match(pending.shelfLifeRaw,/两三天/);
 }finally{await new Promise(resolve=>app.close(resolve));}
});
