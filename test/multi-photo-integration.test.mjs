import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createApp} from '../src/server.mjs';
import {createAI} from '../src/ai.mjs';
import {normalizePhotoDrafts} from '../src/ai.mjs';
import {createDraftState,mergeDraft,serializeDraft,editField} from '../public/draft-state.js';
import {validateDraft} from '../public/model.js';

test('HTTP photo references round-trip through real recognition normalization with one provider call per changed set',async()=>{
  let calls=0;
  const ai=createAI({apiKey:'test-only',store:{reserveAI:()=>true},fetch:async(_url,options)=>{
    calls++;const body=JSON.parse(options.body),count=body.messages[1].content.filter(c=>c.type==='image_url').length;
    return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({photoDrafts:Array.from({length:count},()=>({name:'酸奶',productionDateRaw:'20261006',expiryDate:'2026-10-20',expiryRaw:'20261020'}))})}}]}));
  }});
  const app=createApp({dbPath:':memory:',ai,mailer:{configured:false}});await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
  const base=`http://127.0.0.1:${app.address().port}`;
  const request=async(path,method='GET',body,token)=>{const response=await fetch(base+path,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:`Bearer ${token}`}:{})},body:body===undefined?undefined:JSON.stringify(body)});assert.ok(response.ok,`${method} ${path}: ${response.status}`);return response.json();};
  try {
    const {token}=await request('/api/session','POST');
    const images=await Promise.all(['stat-calendar.png','stat-storage.png'].map(async name=>'data:image/png;base64,'+(await readFile(new URL(`fixtures/${name}`,import.meta.url))).toString('base64')));
    const recognized=await request('/api/identify','POST',{imageDataUrls:images},token);
    assert.equal(recognized.draft.productionDate,'2026-10-06');assert.equal(recognized.draft.productionDateRaw,'20261006');
    let {item}=await request('/api/items','POST',{...recognized.draft,photos:images.map(imageDataUrl=>({imageDataUrl}))},token);
    assert.equal(item.photos.length,2);assert.equal(item.productionDate,'2026-10-06');assert.equal(item.productionRaw,item.productionDateRaw);
    const repeated=await request('/api/identify','POST',{itemId:item.id,photos:item.photos,photoRevision:item.photoRevision},token);
    assert.equal(repeated.reused,true);assert.equal(repeated.usage.reservedCny,0);assert.equal(calls,1);
    const retained=item.photos[1].id;
    ({item}=await request(`/api/items/${item.id}`,'PATCH',{photos:[item.photos[1]],photoRevision:item.photoRevision},token));
    assert.deepEqual(item.photos,[{id:retained}]);
    await request('/api/identify','POST',{itemId:item.id,photos:item.photos,photoRevision:item.photoRevision},token);
    assert.equal(calls,2);
    const reread=await request(`/api/items/${item.id}`,'GET',undefined,token);
    assert.equal(reread.item.productionDate,'2026-10-06');assert.equal(reread.item.productionDateRaw,'20261006');
  }finally{await new Promise(resolve=>app.close(resolve));}
});

test('expiry conflict survives confirmation, save and reopen without being silently computed',async()=>{
  const app=createApp({dbPath:':memory:',ai:{configured:false},mailer:{configured:false}});await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
  const base=`http://127.0.0.1:${app.address().port}`;
  const request=async(path,method,body,token)=>{const r=await fetch(base+path,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:`Bearer ${token}`}:{})},body:body?JSON.stringify(body):undefined});assert.ok(r.ok,`${path} ${r.status}`);return r.json();};
  try {
    const {token}=await request('/api/session','POST');
    const result=normalizePhotoDrafts([{name:'牛奶',productionRaw:'20261006',shelfLife:{value:7,unit:'days'},shelfLifeRaw:'7天',expiryDate:'2026-10-13',expiryRaw:'20261013'},{name:'牛奶',expiryDate:'2026-10-14',expiryRaw:'20261014'}]);
    const context={identity:'one',editorVersion:1,photoVersion:1};
    const state=mergeDraft(createDraftState({}, {context}),result.draft,context).state;
    let {item}=await request('/api/items','POST',validateDraft(serializeDraft(state)).value,token);
    assert.equal(item.expiryDate,null);assert.equal(item.expiryPending,true);
    ({item}=await request(`/api/items/${item.id}`,'PATCH',{name:'核对中的牛奶'},token));
    assert.equal(item.expiryDate,null);
    const manual=editField(createDraftState(item,{origin:'saved',context}),'expiryDate','2026-10-15').state;
    ({item}=await request(`/api/items/${item.id}`,'PATCH',validateDraft(serializeDraft(manual)).value,token));
    assert.equal(item.expiryDate,'2026-10-15');assert.equal(item.expiryPending,false);
  }finally{await new Promise(resolve=>app.close(resolve));}
});
