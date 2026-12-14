import * as model from '../public/model.js';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import {createAppController} from '../public/app.js';
import {ApiClient} from '../public/api.js';
import * as buildConfig from '../public/build-config.js';

const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
function app(storage=new Map(),platform={}){
  const nodes=new Map();
  class Node {
    constructor(){this.value='';this.children=[];this.events={};this.checked=false;this.disabled=false;this.open=false;this.isConnected=true;this.dataset={};this.classList={contains:()=>false,toggle(){}};this.elements={namedItem:name=>node(`field:${name}`)};}
    addEventListener(name,fn){(this.events[name]??=[]).push(fn);}
    removeEventListener(name,fn){this.events[name]=(this.events[name]||[]).filter(callback=>callback!==fn);}
    async dispatch(name,extra={}){await Promise.all((this.events[name]||[]).map(fn=>fn({target:this,currentTarget:this,preventDefault(){},...extra})));}
    dispatchEvent(event){for(const fn of this.events[event.type]||[])fn({target:this,currentTarget:this,preventDefault(){}});return true;}
    click(){if(this.disabled)return;this.clicks=(this.clicks||0)+1;for(const fn of this.events.click||[])fn({target:this,currentTarget:this,preventDefault(){}});}
    setAttribute(name,value){(this.attributes??={})[name]=value;} getAttribute(name){return this.attributes?.[name]??null;} removeAttribute(name){if(this.attributes)delete this.attributes[name];} append(...items){this.children.push(...items);} contains(){return false;} replaceChildren(...items){this.children=items;} insertBefore(item){this.children.push(item);} scrollIntoView(){} focus(){} closest(){return null;} reset(){} showModal(){this.open=true;} close(){this.open=false;for(const callback of this.events.close||[])callback();} reportValidity(){return true;}
  }
  function node(id){if(!nodes.has(id)){const n=new Node();n.id=id;if(['editor-back','editor-cancel'].includes(id))n.closest=()=>node('editor-dialog');nodes.set(id,n);}return nodes.get(id);}
  let cleared=0,timerId=0,keyboardInstalls=0;const timers=new Map(),windowEvents={},documentEvents={};
  const context={...buildConfig,ApiClient,getNativeSpeechRecognition:()=>null,Event,crypto:webcrypto,console,URL,Intl,Date,Map,Set,WeakMap,Number,String,Object,AbortController,FormData:class {constructor(){return Object.entries(Object.fromEntries([...nodes].filter(([key])=>key.startsWith('field:')).map(([key,n])=>[key.slice(6),n.value])))[Symbol.iterator]();}},setTimeout:(fn,ms)=>{timers.set(++timerId,{fn,ms});return timerId;},clearTimeout:id=>timers.delete(id),
    document:{getElementById:node,querySelectorAll:selector=>selector==='dialog'?['editor-dialog','detail-dialog','confirm-dialog','search-voice-dialog','unsaved-dialog','profile-dialog','profile-discard-dialog'].map(node):selector==='[data-close]'?['editor-back','editor-cancel'].map(node):[],createElement:tag=>{const n=new Node();if(tag==='canvas'){n.getContext=()=>({fillRect(){},drawImage(bitmap){n.image=bitmap.image;}});n.toDataURL=()=>n.image;}return n;},createElementNS:()=>new Node(),documentElement:new Node(),addEventListener(name,fn){documentEvents[name]=fn;},activeElement:null},
    window:{location:{hash:'#inventory'},history:{state:null,replaceState(state,unused,hash){context.window.location.hash=hash;this.state=state;},pushState(state,unused,hash){context.window.location.hash=hash;this.state=state;}},addEventListener(name,fn){windowEvents[name]=fn;},...platform},localStorage:{setItem(key,value){storage.set(key,value);},getItem(key){return storage.get(key)??null;},removeItem(key){storage.delete(key);}},
    installDatePicker:()=>({close(){}}),installKeyboardAvoidance:()=>{keyboardInstalls++;},initNative:async()=>{},getNativeConfig:async()=>({}),nativeStatus:()=>({isNative:false}),clearNativeNotifications:async()=>{cleared++;},syncNativeNotifications:async()=>{},setNativeConfig:async()=>{},
  };
  context.ui=createAppController(context,context);
  return {...context.ui,node,context,timers,windowEvents,documentEvents,cleared:()=>cleared,keyboardInstalls:()=>keyboardInstalls};
}
test('profile preview requires save; failure retains edits and success updates the account immediately',async()=>{
 const ui=app();let calls=0,fail=true;ui.setClient({token:'p',request:async(path,options)=>{calls++;assert.equal(path,'/api/profile');assert.deepEqual(options.body,{avatarId:'fox',nickname:'小狐狸'});if(fail)throw Error('暂时离线');return {user:{id:'p',avatarId:'fox',nickname:'小狐狸'}};}});ui.state.user={id:'p'};
 await ui.node('edit-avatar').dispatch('click');assert.equal(ui.node('avatar-grid').children.length,6);await ui.node('avatar-grid').children.find(n=>n.dataset.avatarId==='fox').dispatch('click');ui.node('profile-nickname').value='小狐狸';await ui.node('profile-nickname').dispatch('input');assert.equal(calls,0);assert.equal(ui.state.user.nickname,undefined);
 await ui.node('profile-form').dispatch('submit');assert.equal(ui.node('profile-dialog').open,true);assert.equal(ui.node('profile-nickname').value,'小狐狸');assert.match(ui.node('profile-error').textContent,/离线/);
 fail=false;await ui.node('profile-form').dispatch('submit');assert.equal(ui.node('profile-dialog').open,false);assert.equal(ui.node('account-nickname').textContent,'小狐狸');assert.match(ui.node('account-avatar').src,/fox.webp$/);
});
test('profile cancel offers continue editing or discard, and stale saves cannot affect a different account',async()=>{
 const ui=app(),save=deferred();ui.setClient({token:'p',request:()=>save.promise});ui.state.user={id:'p'};await ui.node('edit-nickname').dispatch('click');ui.node('profile-nickname').value='修改中';
 const cancel=ui.node('profile-cancel').dispatch('click');assert.equal(ui.node('profile-discard-dialog').open,true);await ui.node('profile-discard-no').dispatch('click');await cancel;assert.equal(ui.node('profile-dialog').open,true);assert.equal(ui.node('profile-nickname').value,'修改中');
 const discard=ui.node('profile-cancel').dispatch('click');await ui.node('profile-discard-yes').dispatch('click');await discard;assert.equal(ui.node('profile-dialog').open,false);
 await ui.node('edit-nickname').dispatch('click');ui.node('profile-nickname').value='旧资料';const pending=ui.node('profile-form').dispatch('submit');ui.state.epoch++;ui.clearPrivateViews();ui.state.user={id:'new'};save.resolve({user:{id:'p',nickname:'旧资料'}});await pending;assert.equal(ui.state.user.id,'new');assert.equal(ui.node('profile-dialog').open,false);
});
test('real application startup installs keyboard avoidance for every page',async()=>{
 const ui=app();await ui.boot();assert.equal(ui.keyboardInstalls(),1);assert.equal(ui.node('welcome-view').hidden,false);
});
test('editor keeps an incomplete printed expiry pending and explains the evidence gap',async()=>{
 const ui=app();ui.setClient({token:'t'});ui.state.user={id:'u'};
 await ui.openEditor({id:'saved',name:'食品',expiryPending:true,expiryRaw:'2026.10',productionDate:'2026-10-20',shelfLife:{value:7,unit:'days'}});
 assert.equal(ui.readDraft().expiryDate,null);
 assert.equal(ui.readDraft().expiryPending,true);
 assert.match(ui.node('date-preview').textContent,/不完整/);
 assert.match(ui.node('date-preview').textContent,/暂不自动计算/);
});
test('manual entry starts with fields while the photo entry opens the retained photo controls',async()=>{
 const ui=app();ui.setClient({token:'t'});ui.state.user={id:'u'};
 await ui.node('add-manual').dispatch('click');assert.equal(ui.node('editor-photos').open,false);assert.equal(ui.node('editor-title').textContent,'手动录入食品');assert.equal(ui.node('confirm-draft').checked,false);
 await ui.node('editor-cancel').dispatch('click');await ui.node('add-photo').dispatch('click');assert.equal(ui.node('editor-photos').open,true);assert.equal(ui.node('camera-input').clicks,1);assert.equal(ui.node('editor-title').textContent,'核对包装信息');
});

test('home voice disclosure preserves the draft and can still generate an unconfirmed record',async()=>{
 const ui=app();ui.setClient({token:'t'});ui.state.user={id:'u'};ui.node('home-voice-composer').hidden=true;
 await ui.node('toggle-home-voice').dispatch('click');assert.equal(ui.node('home-voice-composer').hidden,false);assert.equal(ui.node('toggle-home-voice').getAttribute('aria-expanded'),'true');
 ui.node('home-voice-text').value='牛奶，两瓶';await ui.node('home-voice-text').dispatch('input');
 await ui.node('toggle-home-voice').dispatch('click');assert.equal(ui.node('home-voice-composer').hidden,true);assert.match(ui.node('home-voice-toggle-label').textContent,/有草稿/);
 await ui.node('toggle-home-voice').dispatch('click');assert.equal(ui.node('home-voice-text').value,'牛奶，两瓶');
 await ui.node('generate-voice-draft').dispatch('click');assert.equal(ui.readDraft().name,'牛奶');assert.equal(ui.readDraft().quantity,2);assert.equal(ui.node('confirm-draft').checked,false);
});

test('switching accounts clears and closes the home voice draft',async()=>{
 const ui=app();ui.setClient({token:'t'});ui.state.user={id:'u'};ui.node('home-voice-composer').hidden=true;
 await ui.node('toggle-home-voice').dispatch('click');ui.node('home-voice-text').value='私人草稿';await ui.node('home-voice-text').dispatch('input');
 ui.clearPrivateViews();assert.equal(ui.node('home-voice-composer').hidden,true);assert.equal(ui.node('home-voice-text').value,'');assert.equal(ui.node('toggle-home-voice').getAttribute('aria-expanded'),'false');assert.equal(ui.node('home-voice-toggle-label').textContent,'语音录入');
});

test('a new editor collapses the previous review summary without losing pending evidence or confirmation',async()=>{
 const ui=app();ui.setClient({token:'t'});ui.state.user={id:'u'};await ui.openEditor();ui.node('review-details').open=true;
 await ui.node('editor-cancel').dispatch('click');await ui.openEditor({name:'标签未完整',expiryRaw:'2026.11',expiryPending:true});
 assert.equal(ui.node('review-details').open,false);assert.match(summaryText(ui,'expiryDate'),/待确认/);assert.equal(ui.readDraft().expiryRaw,'2026.11');assert.equal(ui.node('confirm-draft').checked,false);assert.equal(ui.readDraft().expiryDate,null);
});

test('collapsed packaging does not clear existing private photos when saving an edit',async()=>{
 const ui=app();let payload;const record={id:'kept',name:'原味酸奶',hasPhoto:true,photos:[{id:'photo-one'}],photoRevision:2};
 ui.setClient({token:'t',photo:async()=>new Blob(['synthetic']),request:async(path,options)=>{if(options?.method==='PATCH'){payload=options.body;return {item:record};}return path==='/api/session'?{user:{id:'u'}}:path==='/api/items'?{items:[record]}:{};}});ui.state.user={id:'u'};
 await ui.openEditor(record);assert.equal(ui.node('editor-photos').open,false);assert.match(ui.node('photo-summary').textContent,/1 张/);
 await confirmOnce(ui);await ui.node('food-form').dispatch('submit');assert.ok(payload);assert.equal(Object.hasOwn(payload,'photos'),false,'unchanged server photos must not be replaced with an empty collection');
});

test('successful recognition moves from photos to verification without dropping the photo or confirming the draft',async()=>{
 const ui=app();ui.setClient({token:'t',request:async()=>({draft:{name:'识别食品',expiryRaw:'2026.11',expiryPending:true}})});ui.state.user={id:'u'};ui.state.capabilities.aiConfigured=true;
 await ui.openEditor(null,true);await attachPhoto(ui,'synthetic-photo');
 await beginIdentify(ui);
 assert.equal(ui.node('editor-photos').open,false);assert.equal(ui.node('editor-title').textContent,'核对包装信息');assert.equal(ui.node('field:name').value,'识别食品');assert.equal(ui.state.photos.at(-1)?.imageDataUrl,'synthetic-photo');assert.equal(ui.node('confirm-draft').checked,false);assert.equal(ui.readDraft().expiryDate,null);
});

test('home photo chooser launches before asynchronous saved-request reconciliation',async()=>{
 const storage=new Map([['shiji.pendingCreate::current','c56a4180-65aa-42ec-a945-5fd21dec0538']]),ui=app(storage),lookup=deferred();ui.setClient({token:'current',request:()=>lookup.promise});ui.state.user={id:'current'};
 const pending=ui.node('add-photo').dispatch('click');assert.equal(ui.node('editor-dialog').open,true);assert.equal(ui.node('camera-input').clicks,1);lookup.reject(Object.assign(Error('missing'),{status:404}));await pending;
});
test('photo re-entry, cancellation and supplemental capture preserve the existing draft and photos',async()=>{
 const ui=app();ui.setClient({token:'t'});ui.state.user={id:'u'};await ui.openEditor({name:'保留食品',quantity:3});ui.state.photos=[{id:'old-photo'}];const version=ui.state.editorVersion;
 await ui.node('add-photo').dispatch('click');await ui.node('add-photo').dispatch('click');assert.equal(ui.state.editorVersion,version);assert.equal(ui.readDraft().name,'保留食品');assert.equal(ui.readDraft().quantity,3);assert.equal(ui.state.photos[0].id,'old-photo');assert.equal(ui.node('camera-input').clicks,1);
 await ui.node('camera-input').dispatch('cancel');ui.node('camera-input').value='same-photo.jpg';await ui.node('take-photo').dispatch('click');assert.equal(ui.node('camera-input').clicks,2);assert.equal(ui.node('camera-input').value,'');
 ui.context.createImageBitmap=async()=>bitmap('supplemental-photo');ui.node('camera-input').files=[file];await ui.node('camera-input').dispatch('change');assert.equal(ui.state.photos.length,2);assert.equal(ui.readDraft().name,'保留食品');assert.equal(ui.readDraft().quantity,3);
});
test('old mutation 401 cannot erase a new account or display its error in a new editor',async()=>{
  const ui=app(),old=deferred();
  ui.setClient({token:'old'});ui.state.user={id:'old'};
  const pending=ui.attempt(()=>old.promise,null,'food-error');
  ui.state.epoch++;ui.setClient({token:'new',request:async path=>path==='/api/session'?{user:{id:'new'}}:path==='/api/items'?{items:[{id:'new-item',name:'new'}]}:{}});await ui.refresh();
  old.reject(Object.assign(new Error('old unauthorized'),{status:401}));await pending;
  assert.equal(ui.state.user.id,'new');assert.equal(ui.state.items[0].id,'new-item');
  assert.equal(ui.cleared(),0);assert.equal(ui.node('food-error').textContent,undefined);
});
test('same-client token replacement also isolates old non-401 feedback',async()=>{
  const ui=app(),old=deferred(),client={token:'old'};ui.setClient(client);
  const pending=ui.attempt(()=>old.promise,null,'email-feedback');client.token='new';
  old.reject(new Error('old mail failed'));await pending;
  assert.equal(ui.node('email-feedback').textContent,undefined);
});
test('current account unauthorized failure still expires its inventory',async()=>{
  const ui=app();ui.setClient({token:'current'});ui.state.user={id:'current'};
  await ui.attempt(async()=>{throw Object.assign(new Error('unauthorized'),{status:401});});
  assert.equal(ui.state.user,null);assert.equal(ui.cleared(),1);
});
test('concurrent startup and refresh share guest establishment and its inventory refresh',async()=>{
  const ui=app(),session=deferred();let creates=0,refreshes=0;
  const client={token:'',createSession:async()=>{creates++;const result=await session.promise;client.token='guest';return result;},request:async path=>{if(path==='/api/session'){refreshes++;return {user:{id:'guest'}};}return path==='/api/items'?{items:[]}:{};}};
  ui.setClient(client);const first=ui.startGuest(),second=ui.startGuest();
  assert.equal(creates,1);session.resolve({user:{id:'guest'}});await Promise.all([first,second]);
  assert.equal(refreshes,1);
});
test('editor previews computed expiry before save and invalidates confirmation on date edits',async()=>{
  const ui=app();ui.setClient({token:'current'});ui.state.user={id:'current'};
  await ui.openEditor();
  ui.node('field:productionDate').value='2026-01-31';await ui.node('field:productionDate').dispatch('input');ui.node('field:shelfLifeValue').value='1';await ui.node('field:shelfLifeValue').dispatch('input');ui.node('field:shelfLifeUnit').value='months';await ui.node('field:shelfLifeUnit').dispatch('change');
  await ui.node('field:shelfLifeValue').dispatch('input');
  assert.match(ui.node('date-preview').textContent,/2026-01-31.*2026-02-28.*推算/);
  assert.equal(ui.node('field:expiryDate').value,'');assert.equal(ui.state.expirySource,null);
  ui.node('confirm-draft').checked=true;ui.node('field:productionDate').value='2026-02-01';await ui.node('field:productionDate').dispatch('input');
  assert.equal(ui.node('confirm-draft').checked,false);assert.match(ui.node('date-preview').textContent,/2026-03-01/);
  ui.node('field:expiryDate').value='2026-05-01';await ui.node('field:expiryDate').dispatch('input');
  ui.node('field:productionDate').value='2026-03-01';await ui.node('field:productionDate').dispatch('input');
  assert.equal(ui.node('field:expiryDate').value,'2026-05-01');assert.equal(ui.state.expirySource,'manual');
});
test('editing computed inputs clears stale server expiry while unrelated edits preserve its provenance',async()=>{
  for(const field of ['productionDate','shelfLifeValue','shelfLifeUnit']){
    const ui=app();ui.setClient({token:'current'});ui.state.user={id:'current'};
    await ui.openEditor({name:'食品',expiryDate:'2026-02-28',expirySource:'computed',productionDate:'2026-01-31',shelfLife:{value:1,unit:'months'}});
    assert.equal(ui.state.expirySource,'computed');assert.equal(ui.node('field:expiryDate').value,'2026-02-28');
    assert.match(ui.node('date-preview').textContent,/2026-02-28.*推算/);
    ui.node('field:name').value='保留日期的名称修改';await ui.node('field:name').dispatch('input');
    assert.equal(ui.state.expirySource,'computed');assert.equal(ui.node('field:expiryDate').value,'2026-02-28');
    ui.node('confirm-draft').checked=true;ui.node(`field:${field}`).value=field==='productionDate'?'2026-02-01':field==='shelfLifeValue'?'2':'years';
    await ui.node(`field:${field}`).dispatch('input');
    assert.equal(ui.node('confirm-draft').checked,false);assert.equal(ui.node('field:expiryDate').value,'');assert.equal(ui.state.expirySource,null);
    assert.match(ui.node('date-preview').textContent,/系统推算/);assert.doesNotMatch(ui.node('date-preview').textContent,/2026-02-28/);
  }
});
const bitmap=image=>({width:100,height:100,image,close(){}});
async function attachPhoto(ui, value) {
  ui.context.createImageBitmap=async()=>bitmap(value);
  ui.node('photo-input').files=[file];
  await ui.node('photo-input').dispatch('change');
}
const file={type:'image/jpeg',size:10};
test('queued photo selections append in order and save waits for all preparation',async()=>{
 const ui=app(),first=deferred(),second=deferred();ui.setClient({token:'current'});ui.state.user={id:'current'};ui.state.capabilities.aiConfigured=true;await ui.openEditor();let calls=0;ui.context.createImageBitmap=()=>++calls===1?first.promise:second.promise;
 ui.node('photo-input').files=[file];const earlier=ui.node('photo-input').dispatch('change');const later=ui.node('photo-input').dispatch('change');assert.equal(ui.node('save-food').disabled,true);first.resolve(bitmap('first'));await earlier;assert.equal(ui.node('save-food').disabled,true);second.resolve(bitmap('second'));await later;assert.deepEqual(ui.state.photos.map(p=>p.imageDataUrl),['first','second']);assert.equal(ui.node('photo-thumbnails').children.length,2);
});
test('AI result for a replaced photo cannot overwrite the current editor',async()=>{
  const ui=app(),recognition=deferred();ui.setClient({token:'current',request:()=>recognition.promise});ui.state.user={id:'current'};ui.state.capabilities.aiConfigured=true;await ui.openEditor();await attachPhoto(ui,'old-photo');
  const pending=beginIdentify(ui);await settle();ui.context.createImageBitmap=async()=>bitmap('new-photo');ui.node('photo-input').files=[file];await ui.node('photo-input').dispatch('change');
  recognition.resolve({draft:{name:'old AI result'}});await pending;
  assert.equal(ui.node('field:name').value,'');assert.equal(ui.state.photos.at(-1)?.imageDataUrl,'new-photo');
});
test('old AI failure cannot alter the status of a new account editor',async()=>{
  const ui=app(),recognition=deferred();ui.setClient({token:'old',request:()=>recognition.promise});ui.state.user={id:'old'};ui.state.capabilities.aiConfigured=true;await ui.openEditor();await attachPhoto(ui,'old-photo');
  const pending=beginIdentify(ui);await settle();ui.state.epoch++;ui.setClient({token:'new'});ui.state.user={id:'new'};await ui.openEditor();const status=ui.node('ai-status').textContent;
  recognition.reject(Object.assign(new Error('old unauthorized'),{status:401}));await pending;
  assert.equal(ui.node('ai-status').textContent,status);assert.equal(ui.state.user.id,'new');
});
test('refresh moves focus from a replaced inventory row to its stable heading before removal',async()=>{
  const ui=app(),focusedRow={},calls=[];ui.context.document.activeElement=focusedRow;ui.node('inventory').contains=element=>element===focusedRow;
  ui.node('inventory-title').focus=()=>calls.push('focus');ui.node('inventory').replaceChildren=()=>calls.push('replace');
  ui.setClient({token:'current',request:async path=>path==='/api/session'?{user:{id:'current'}}:path==='/api/items'?{items:[]}:{}});
  await ui.refresh();assert.deepEqual(calls.slice(0,2),['focus','replace']);
  calls.length=0;ui.context.document.activeElement={};await ui.refresh();assert.equal(calls.includes('focus'),false,'refresh must not steal focus from outside inventory');
});
test('computed provenance is displayed in details instead of presenting the calculation as a label date',async()=>{
  const ui=app();await ui.openDetail({name:'食品',category:'other',expiryDate:'2026-02-28',expirySource:'computed',status:'later',daysLeft:30});
  const flatten=node=>[node.textContent,...node.children.map(flatten)].filter(Boolean).join(' ');
  assert.match(flatten(ui.node('detail-body')),/计算到期日期 2026-02-28/);
  assert.doesNotMatch(flatten(ui.node('detail-body')),/包装到期日期/);
});

test('editor and details retain raw label evidence as text',async()=>{
  const ui=app();let payload;ui.setClient({token:'current',request:async(path,options)=>{
    if(options?.method==='POST'){payload=options.body;return {item:{id:'saved'}};}
    return path==='/api/session'?{user:{id:'current'}}:path==='/api/items'?{items:[]}:{};
  }});ui.state.user={id:'current'};
  const item={name:'包装',category:'other',productionRaw:' 生产日期\n2026.10 ',shelfLifeRaw:'保质期见封口',quantityRaw:'<img>净含量200g'};
  await ui.openEditor(item);
  for(const key of ['productionRaw','shelfLifeRaw','quantityRaw'])assert.equal(ui.node(`field:${key}`).value,item[key]);
  assert.equal(ui.node('label-evidence').open,false);
  await ui.openDetail(item);const flatten=node=>[node.textContent,...node.children.map(flatten)].filter(Boolean).join(' ');
  for(const key of ['productionRaw','shelfLifeRaw','quantityRaw'])assert.ok(flatten(ui.node('detail-body')).includes(item[key]));
  await ui.openEditor(item);await confirmOnce(ui);await ui.node('food-form').dispatch('submit');
  for(const key of ['productionRaw','shelfLifeRaw','quantityRaw'])assert.equal(payload[key],item[key]);
});

async function confirmOnce(ui){const pending=Object.keys(ui.state.draft.fields).filter(key=>key!=='expirySource').map(key=>[key,ui.node(`field:${key}`).value]).filter(([key,value])=>String(value)!==String(ui.state.draft.fields[key].value??''));for(const [key,value] of pending){ui.node(`field:${key}`).value=value;await ui.node(`field:${key}`).dispatch('input');}if(!ui.node('review-check').hidden){ui.node('confirm-draft').checked=true;await ui.node('confirm-draft').dispatch('change');}}
test('save acknowledgement appears before refresh and the next home photo entry is usable',async()=>{
 const ui=app(),inventory=deferred(),saved={id:'saved',name:'牛奶',quantity:1,unit:'瓶',status:'unknown'};ui.setClient({token:'t',request:async(path,options)=>options?.method==='POST'?{item:saved}:path==='/api/items'?inventory.promise:path==='/api/session'?{user:{id:'u'}}:{}});ui.state.user={id:'u'};await ui.openEditor();ui.node('field:name').value='牛奶';await confirmOnce(ui);const saving=ui.node('food-form').dispatch('submit');await settle();
 assert.equal(ui.node('editor-dialog').open,false);assert.equal(ui.state.items[0].id,'saved');assert.match(ui.node('toast-text').textContent,/已放/);assert.equal(ui.node('add-photo').disabled,false);await ui.node('add-photo').dispatch('click');assert.equal(ui.node('camera-input').clicks,1);assert.equal(ui.node('field:name').value,'');inventory.resolve({items:[saved]});await saving;
});
test('a photo chooser opened in an older private inventory cannot append to a replacement editor',async()=>{
 const ui=app();ui.setClient({token:'old'});ui.state.user={id:'old'};await ui.openEditor();await ui.node('take-photo').dispatch('click');ui.clearPrivateViews();ui.setClient({token:'new'});ui.state.user={id:'new'};await ui.openEditor({name:'新食品'});let decoded=0;ui.context.createImageBitmap=async()=>{decoded++;return bitmap('old-private-photo');};ui.node('camera-input').files=[file];await ui.node('camera-input').dispatch('change');assert.equal(decoded,0);assert.equal(ui.state.photos.length,0);assert.equal(ui.node('field:name').value,'新食品');
});

const settle=()=>new Promise(setImmediate);
function beginIdentify(ui){const pending=ui.node('identify').dispatch('click');void ui.node('confirm-yes').dispatch('click');return pending;}
async function replaceEditor(ui,item){const replacing=ui.openEditor(item);if(ui.node('unsaved-dialog').open)await ui.node('unsaved-yes').dispatch('click');return replacing;}
async function discardEditor(ui){const leaving=ui.node('editor-cancel').dispatch('click');if(ui.node('unsaved-dialog').open)await ui.node('unsaved-yes').dispatch('click');return leaving;}
for(const outcome of ['success','failure'])test(`old save ${outcome} preserves a replacement unsaved editor`,async()=>{
  const ui=app(),save=deferred(),entered=deferred();let savedName='';
  ui.setClient({token:'current',request:async(path,options)=>{
    if(path==='/api/items'&&options?.method==='POST'){savedName=options.body.name;entered.resolve();return save.promise;}
    return path==='/api/session'?{user:{id:'current'}}:path==='/api/items'?{items:[{id:'saved-a',name:savedName}]}:{};
  }});ui.state.user={id:'current'};
  await ui.openEditor();ui.node('field:name').value='draft A';await confirmOnce(ui);
  const pending=ui.node('food-form').dispatch('submit');await entered.promise;
  ui.node('editor-dialog').close();await ui.openEditor();ui.node('field:name').value='new unsaved draft B';
  ui.node('food-error').textContent='B feedback';ui.state.photoPending=true;ui.node('save-food').disabled=true;
  if(outcome==='success')save.resolve({item:{id:'saved-a',name:savedName}});else save.reject(new Error('A save failed'));
  await pending;await settle();
  assert.equal(ui.node('editor-dialog').open,true);assert.equal(ui.node('field:name').value,'new unsaved draft B');
  assert.equal(ui.node('food-error').textContent,'B feedback');assert.equal(ui.node('save-food').disabled,true);
  if(outcome==='success'){assert.equal(ui.state.items[0].name,'draft A');assert.match(ui.node('toast-text').textContent,/draft A/);}
});

test('old save completion cannot refresh or announce in a replacement account',async()=>{
  const ui=app(),save=deferred(),entered=deferred();
  ui.setClient({token:'old',request:async()=>{entered.resolve();return save.promise;}});ui.state.user={id:'old'};
  await ui.openEditor();ui.node('field:name').value='old draft';await confirmOnce(ui);
  const pending=ui.node('food-form').dispatch('submit');await entered.promise;
  ui.state.epoch++;ui.setClient({token:'new',request:async()=>assert.fail('obsolete save must not refresh new account')});ui.state.user={id:'new'};
  await ui.openEditor();ui.node('field:name').value='new account draft';
  save.resolve({item:{id:'old'}});await pending;await settle();
  assert.equal(ui.node('editor-dialog').open,true);assert.equal(ui.node('field:name').value,'new account draft');assert.equal(ui.node('toast-text').textContent,undefined);
});

for(const transition of ['server','account','recovery','verification'])test(`${transition} transition owns delayed persistence failure and presents a working retry`,async()=>{
  const ui=app(),persistence=deferred(),entered=deferred();let persists=0;
  ui.context.nativeStatus=()=>({isNative:true,available:true,permission:'granted'});
  ui.context.setNativeConfig=async patch=>{persists++;entered.resolve(patch);if(persists===1)return persistence.promise;};
  ui.context.fetch=async(url,init)=>Response.json(init.method==='POST'?{token:'retry-token',user:{id:'retry-user'}}:url.endsWith('/api/session')?{user:{id:'retry-user'}}:url.endsWith('/api/items')?{items:[]}:{});
  // New ApiClients use globalThis.fetch; this injected constructor uses the same real transport with the test network boundary.
  ui.context.ApiClient=class extends ApiClient{constructor(options){super({...options,fetchFn:ui.context.fetch});}};
  ui.setClient({base:'https://old.example',token:'old-token',request:async path=>path==='/api/email/verify'?{token:'verified-token',user:{id:'verified-user'}}:path==='/api/session'?{user:{id:'retry-user'}}:path==='/api/items'?{items:[]}: {}});ui.state.user={id:'old-user'};ui.state.loading=false;
  if(transition==='server'){ui.context.DEVELOPER_SERVER_CONFIG=true;ui.node('server-url').value='https://new.example';await ui.node('server-form').dispatch('submit');}
  else if(transition==='verification'){ui.node('email-input').value='a@example.com';ui.node('email-code').value='123456';await ui.node('verify-form').dispatch('submit');}
  else {if(transition==='account')void ui.node('logout').dispatch('click');else void ui.attempt(ui.recoverSession);await ui.node('confirm-yes').dispatch('click');}
  await entered.promise;
  persistence.reject(new Error('设备设置保存失败'));await settle();
  assert.equal(ui.state.loading,false,'owned transition failure must stop the loading state');
  assert.match(ui.state.error,/设备设置保存失败/);
  const flatten=node=>[node.textContent,...node.children.map(flatten)].filter(Boolean).join(' ');
  assert.match(flatten(ui.node('connection-notice')),/设备设置保存失败/);
  const retry=ui.node('connection-notice').children.find(node=>node.textContent==='重试连接');assert.ok(retry,'failed transition exposes persistence retry');
  await retry.dispatch('click');await settle();
  assert.ok(persists>=2,'retry persists the intended current connection');
  assert.equal(ui.state.user.id,'retry-user');assert.equal(ui.state.loading,false);assert.equal(ui.state.error,'');
});
test('superseded transition persistence failure does not replace the newer account error state',async()=>{
  const ui=app(),entered=deferred(),persistence=deferred();ui.context.nativeStatus=()=>({isNative:true});ui.context.setNativeConfig=async()=>{entered.resolve();return persistence.promise;};
  ui.context.DEVELOPER_SERVER_CONFIG=true;ui.setClient({base:'https://old.example',token:'old'});ui.node('server-url').value='https://new.example';await ui.node('server-form').dispatch('submit');await entered.promise;
  ui.state.epoch++;ui.setClient({token:'latest'});ui.state.user={id:'latest'};ui.state.loading=false;ui.state.error='';
  persistence.reject(Object.assign(new Error('obsolete transition'),{status:401}));await settle();
  assert.equal(ui.state.user.id,'latest');assert.equal(ui.state.error,'');assert.equal(ui.node('server-feedback').textContent,'');
});

test('search waits 200ms, clear cancels it, and counts follow the location/search scope',async()=>{
  const ui=app();ui.state.loading=false;ui.state.items=[{id:'a',name:'牛奶',location:'fridge',status:'today'},{id:'b',name:'牛奶',location:'pantry',status:'unknown'},{id:'c',name:'面包',location:'fridge',status:'later'}];
  ui.state.location='fridge';ui.node('search').value='牛奶';await ui.node('search').dispatch('input');
  assert.equal(ui.state.query,'');const searchTimer=[...ui.timers.values()].find(t=>t.ms===200);assert.ok(searchTimer);searchTimer.fn();
  assert.equal(ui.state.query,'牛奶');assert.equal(ui.node('count-all').textContent,1);assert.equal(ui.node('count-soon').textContent,1);assert.equal(ui.node('count-unknown').textContent,0);
  ui.node('search').value='面包';await ui.node('search').dispatch('input');await ui.node('search-clear').dispatch('click');assert.equal(ui.state.query,'');assert.equal([...ui.timers.values()].filter(t=>t.ms===200).length,0);
});
test('each change to a photo-entry payload invalidates its final confirmation',async()=>{
 const ui=app();ui.setClient({token:'current'});ui.state.user={id:'current'};await ui.openEditor(null,true);
 const changes={name:'牛奶',brand:'品牌',category:'dairy',expiryDate:'2026-11-01',productionDate:'2026-10-01',shelfLifeValue:'30',shelfLifeUnit:'months',quantity:'2',unit:'盒',location:'fridge',openedAt:'2026-10-27',barcode:'00123456',expiryRaw:'到期见封口',productionRaw:'2026.10.01',shelfLifeRaw:'30天',quantityRaw:'2盒',storageHint:'冷藏',openedAdvice:'开封后尽快食用'};
 for(const [field,value] of Object.entries(changes)){await confirmOnce(ui);ui.node(`field:${field}`).value=value;await ui.node(`field:${field}`).dispatch('input');assert.equal(ui.node('confirm-draft').checked,false,field);assert.equal(ui.node('save-food').disabled,true,field);}
});
test('a camera draft still requires review, even on direct form submit',async()=>{
 const ui=app();ui.setClient({token:'current',request:()=>assert.fail('unchecked draft must not save')});
 ui.state.user={id:'current'};await ui.openEditor(null,true);
 ui.node('field:name').value='待核对';await ui.node('field:name').dispatch('input');
 assert.equal(ui.node('review-check').hidden,false);assert.equal(ui.node('confirm-draft').required,true);
 await ui.node('food-form').dispatch('submit');
 assert.match(ui.node('food-error').textContent,/勾选确认/);assert.equal(ui.node('save-food').disabled,true);
});
test('manual submit cannot bypass validation or save stale controls',async()=>{
 const ui=app();let writes=0;
 ui.setClient({token:'t',request:async()=>{writes++;throw Error('unexpected request')}});
 ui.state.user={id:'u'};await ui.openEditor();
 ui.node('field:name').value='   ';await ui.node('field:name').dispatch('input');
 await ui.node('food-form').dispatch('submit');assert.match(ui.node('food-error').textContent,/名称/);
 ui.node('field:name').value='手动';await ui.node('field:name').dispatch('input');
 ui.node('field:brand').value='没有同步';await ui.node('food-form').dispatch('submit');
 assert.match(ui.node('food-error').textContent,/内容已修改/);assert.equal(writes,0);
});
test('cancel stops AI waiting and ignores late result without replacing the edited draft',async()=>{
  const ui=app(),pending=deferred();let signal;ui.setClient({token:'current',request:(path,options)=>{signal=options.signal;return pending.promise;}});ui.state.user={id:'current'};ui.state.capabilities.aiConfigured=true;await ui.openEditor();await attachPhoto(ui,'photo');
  const running=beginIdentify(ui);await settle();await ui.node('cancel-identify').dispatch('click');assert.equal(signal?.aborted,true);assert.equal(ui.node('save-food').disabled,true);ui.node('field:name').value='保留输入';await ui.node('field:name').dispatch('input');await confirmOnce(ui);assert.equal(ui.node('save-food').disabled,false);pending.resolve({draft:{name:'过时草稿'}});await running;assert.equal(ui.node('field:name').value,'保留输入');assert.match(ui.node('ai-status').textContent,/停止等待/);
});
test('reminder input survives background refresh and failed save',async()=>{
  const ui=app();ui.setClient({token:'current',request:async(path,options)=>{if(options?.method==='PATCH')throw new Error('离线保存失败');return path==='/api/session'?{user:{id:'current'}}:path==='/api/items'?{items:[]}:{time:'09:00',daysBefore:3};}});ui.state.user={id:'current'};ui.openSettings();ui.node('reminder-time').value='11:30';await ui.node('reminder-time').dispatch('input');await ui.refresh();assert.equal(ui.node('reminder-time').value,'11:30');await ui.node('reminder-form').dispatch('submit');await settle();assert.equal(ui.node('reminder-time').value,'11:30');assert.match(ui.node('reminder-feedback').textContent,/失败/);
});
test('delayed reminder save cannot replace a newer settings draft',async()=>{
  const ui=app(),save=deferred();ui.setClient({token:'current',request:()=>save.promise});ui.state.user={id:'current'};ui.openSettings();ui.node('reminder-time').value='11:30';await ui.node('reminder-time').dispatch('input');await ui.node('reminder-form').dispatch('submit');ui.node('reminder-time').value='12:45';await ui.node('reminder-time').dispatch('input');save.resolve({time:'11:30',daysBefore:3});await settle();assert.equal(ui.node('reminder-time').value,'12:45');assert.match(ui.node('reminder-feedback').textContent,/未保存/);
});
test('routed editor, Escape and browser hash restore inventory and focus',async()=>{
  const ui=app();ui.setClient({token:'current'});ui.state.user={id:'current'};let focused=0;const trigger=ui.node('add-manual');trigger.focus=()=>focused++;ui.context.document.activeElement=trigger;await ui.openEditor();assert.equal(ui.context.window.location.hash,'#capture');await ui.node('editor-dialog').dispatch('cancel');assert.equal(ui.node('editor-dialog').open,false);assert.equal(ui.context.window.location.hash,'#inventory');assert.equal(focused,1);
  ui.context.window.location.hash='#settings';await ui.windowEvents.hashchange();assert.equal(ui.node('settings-view').hidden,false);assert.equal(ui.node('inventory-view').hidden,true);ui.context.window.location.hash='#inventory';await ui.windowEvents.hashchange();assert.equal(ui.node('settings-view').hidden,true);assert.equal(ui.node('inventory-view').hidden,false);
});
test('only newly saved item receives one entry animation; filtering and refresh do not replay it',async()=>{
  const ui=app();ui.state.loading=false;ui.state.items=[{id:'old',name:'旧食品',status:'later'},{id:'new',name:'新食品',status:'unknown'}];ui.state.freshItemId='new';ui.render();const rows=ui.node('inventory').children.filter(n=>n.className?.includes('food-row'));assert.equal(rows[0].className.includes('new-entry'),false);assert.equal(rows[1].className.includes('new-entry'),true);ui.render();assert.equal(ui.node('inventory').children.some(n=>n.className?.includes('new-entry')),false);
});

test('pending records group after known records and date classes depend only on their status',()=>{
 const ui=app();ui.state.loading=false;ui.state.items=[{id:'p',name:'待定',status:'unknown'},{id:'e',name:'过期',status:'expired',expiryDate:'2026-10-01',daysLeft:-24},{id:'n',name:'近期',status:'later',expiryDate:'2026-11-01',daysLeft:7},{id:'b',name:'之后',status:'later',expiryDate:'2026-12-01',daysLeft:37}];ui.render();
 const nodes=ui.node('inventory').children,rows=nodes.filter(n=>n.className?.includes('food-row'));
 assert.deepEqual(rows.map(n=>n.dataset.itemId),['e','n','b','p']);
 assert.equal(rows[0].children[2].className,'food-date due-expired');assert.equal(rows[1].children[2].className,'food-date due-later');assert.equal(rows[2].children[2].className,'food-date due-later');
 assert.equal(rows[1].children[2].children[0].textContent,'7 天后到期');assert.equal(nodes[nodes.length-2].textContent,'日期待确认');
});
test('search location and date filtering cannot change a record color class while its server status is unchanged',()=>{
 const ui=app();ui.state.loading=false;ui.state.items=[{id:'early',name:'面包',location:'pantry',status:'soon',expiryDate:'2026-11-01',daysLeft:1},{id:'milk',name:'牛奶',location:'fridge',status:'later',expiryDate:'2026-11-06',daysLeft:6}];ui.render();
 const color=()=>ui.node('inventory').children.find(row=>row.dataset.itemId==='milk').children[2].className,original=color();ui.state.query='牛奶';ui.render();assert.equal(color(),original);ui.state.location='fridge';ui.render();assert.equal(color(),original);assert.equal(original,'food-date due-later');
});
test('overview keeps search and location totals available when the date filter has no matches',()=>{
 const ui=app();ui.state.loading=false;ui.state.location='fridge';ui.state.filter='soon';ui.state.items=[{id:'milk',name:'牛奶',location:'fridge',status:'later',expiryDate:'2026-11-06',daysLeft:6}];ui.render();
 assert.equal(ui.node('inventory-count').textContent,0);assert.equal(ui.node('scope-count').textContent,1);assert.equal(ui.node('upcoming-count').textContent,0);assert.equal(ui.node('expired-count').textContent,0);assert.equal(ui.node('count-soon').textContent,0);assert.equal(ui.node('count-all').textContent,1);assert.match(ui.node('inventory-scope-note').textContent,/搜索.*位置/);
});
test('name and brand searches plus location update the upcoming preview, counters and inventory together',async()=>{
 const ui=app();ui.state.loading=false;ui.state.items=[{id:'milk',name:'牛奶',brand:'晨光',location:'fridge',status:'today',quantity:1,unit:'瓶'},{id:'bread',name:'面包',brand:'麦香',location:'fridge',status:'soon',quantity:1,unit:'袋'},{id:'other',name:'牛奶饮品',brand:'晨光',location:'pantry',status:'soon'},{id:'expired',name:'酸奶',brand:'晨光',location:'fridge',status:'expired'},{id:'consumed',name:'牛奶',brand:'晨光',location:'fridge',status:'soon',consumedAt:'2026-10-01'}];
 for(const [query,expectedTotal,expectedUpcoming,expectedId] of [['晨光',2,1,'milk'],['面包',1,1,'bread'],['不存在',0,0,null]]){
  ui.node('search').value=query;await ui.node('search').dispatch('input');const debounce=[...ui.timers.values()].find(timer=>timer.ms===200);debounce.fn();ui.node('location').value='fridge';await ui.node('location').dispatch('change');
  assert.equal(ui.node('scope-count').textContent,expectedTotal);assert.equal(ui.node('inventory-count').textContent,expectedTotal);assert.equal(ui.node('upcoming-count').textContent,expectedUpcoming);
  const rows=ui.node('upcoming-list').children.filter(row=>row.className==='upcoming-row');assert.equal(rows.length,expectedUpcoming);if(expectedId)assert.equal(rows[0].children[1].children[0].textContent,expectedId==='milk'?'牛奶':'面包');
 }
});
test('unknown private route replaces the previous detail with an unavailable message',async()=>{
 const ui=app();ui.state.loading=false;await ui.openDetail({id:'one',name:'之前记录',status:'unknown'});ui.context.window.location.hash='#food/unavailable';await ui.windowEvents.hashchange();assert.equal(ui.node('detail-title').textContent,'记录不可用');assert.ok(ui.node('detail-actions').children.length>0);
});

test('queued close from a previous view cannot change the newly opened route',async()=>{
 const ui=app();ui.setClient({token:'current'});ui.state.user={id:'current'};ui.state.loading=false;await ui.openDetail({id:'a',name:'详情',status:'unknown'});const old=ui.node('detail-dialog');old.close=()=>{old.open=false;};await ui.openEditor();await old.dispatch('close');assert.equal(ui.context.window.location.hash,'#capture');assert.equal(ui.node('editor-dialog').open,true);
});
test('typing during inference cancels waiting and preserves the new field',async()=>{
 const ui=app(),pending=deferred();ui.setClient({token:'current',request:()=>pending.promise});ui.state.user={id:'current'};ui.state.capabilities.aiConfigured=true;await ui.openEditor();await attachPhoto(ui,'photo');const running=beginIdentify(ui);await settle();ui.node('field:name').value='正在填写';await ui.node('field:name').dispatch('input');pending.resolve({draft:{name:'旧识别'}});await running;assert.equal(ui.node('field:name').value,'正在填写');assert.equal(ui.state.identifyPending,null);
});

test('account cleanup removes reminder and email drafts from the previous account',()=>{
 const ui=app();ui.state.settings={email:'private@example.test',enabled:true,time:'13:00'};ui.node('email-input').value='private@example.test';ui.node('email-code').value='123456';ui.node('verify-form').hidden=false;ui.state.settingsDirty=true;ui.clearPrivateViews();assert.equal(ui.node('email-input').value,'');assert.equal(ui.node('email-code').value,'');assert.equal(ui.node('verify-form').hidden,true);assert.equal(ui.state.settings.enabled,false);assert.equal(ui.state.settings.email,undefined);
});
test('obsolete private thumbnail never enters the refreshed inventory',async()=>{
 const ui=app(),photo=deferred();ui.setClient({token:'current',photo:()=>photo.promise});ui.state.loading=false;ui.state.items=[{id:'one',name:'食品',status:'unknown',hasPhoto:true}];ui.render();const oldDrawing=ui.node('inventory').children.find(n=>n.dataset.itemId==='one').children[0];ui.state.items=[];ui.render();photo.resolve(new Blob(['fake'],{type:'image/png'}));await settle();assert.equal(oldDrawing.children[0].className,undefined);
});

test('missing final confirmation focuses its checkbox instead of an already filled field',async()=>{const ui=app();ui.setClient({token:'current'});ui.state.user={id:'current'};await ui.openEditor(null,true);ui.node('field:name').value='名称已填';await ui.node('field:name').dispatch('input');let focused='';ui.node('confirm-draft').focus=()=>focused='confirm-draft';ui.node('field:name').focus=()=>focused='name';await ui.node('food-form').dispatch('submit');assert.equal(focused,'confirm-draft');});

function detailAction(ui,label){
  const find=node=>node.textContent===label?node:node.children.map(find).find(Boolean);
  const button=find(ui.node('detail-actions'));assert.ok(button,`missing action: ${label}`);return button;
}
const mutationActions=[['opening','记录开封','/api/items/a/open'],['consumption','吃完了','/api/items/a/consume'],['removal','移除记录','/api/items/a']];
test('opening acknowledges immediately, blocks duplicate actions and allows undo during a slow inventory refresh',async()=>{
 const ui=app(),opening=deferred(),inventory=deferred(),a={id:'a',name:'牛奶',status:'unknown',quantity:1,unit:'瓶'},calls=[];
 ui.setClient({token:'current',request:async(path,options)=>{calls.push(path);if(path.endsWith('/unopen'))return {item:a};if(path.endsWith('/open'))return opening.promise;return path==='/api/items'?inventory.promise:path==='/api/session'?{user:{id:'current'}}:{};}});ui.state.user={id:'current'};ui.state.items=[a];ui.state.loading=false;await ui.openDetail(a);
 const first=detailAction(ui,'记录开封').dispatch('click');await ui.openDetail(a);const duplicate=detailAction(ui,'记录开封').dispatch('click');await settle();assert.equal(calls.filter(path=>path.endsWith('/open')).length,1);
 opening.resolve({item:{...a,openedAt:'2026-10-28',openedOperationId:'open-a'}});await settle();assert.equal(ui.state.items[0].openedAt,'2026-10-28');assert.match(ui.node('toast-text').textContent,/已记录/);assert.equal(ui.node('toast-action').hidden,false);
 const undo=ui.node('toast-action').dispatch('click');await settle();assert.ok(calls.some(path=>path.endsWith('/unopen')));assert.equal(ui.state.items[0].openedAt,undefined);inventory.resolve({items:[a]});await Promise.all([first,duplicate,undo]);
});
test('consumption updates its list immediately and its undo does not expire before user action',async()=>{
 const ui=app(),inventory=deferred(),a={id:'a',name:'牛奶',status:'unknown'};ui.state.user={id:'u'};ui.state.items=[a];ui.state.loading=false;ui.setClient({token:'t',request:async(path,options)=>options?{item:{...a,consumedAt:'2026-10-28T01:00:00Z',consumedOperationId:'consume-test'}}:path==='/api/items'?inventory.promise:path==='/api/session'?{user:{id:'u'}}:{}});await ui.openDetail(a);
 const pending=detailAction(ui,'吃完了').dispatch('click');await settle();assert.equal(ui.state.items.length,0);assert.equal(ui.node('toast-action').hidden,false);assert.equal([...ui.timers.values()].some(task=>task.ms===15000),false);inventory.resolve({items:[]});await pending;
});
test('closing a pending edit cannot allow a second mutation to overtake its save',async()=>{
 const ui=app(),write=deferred(),a={id:'a',name:'牛奶',status:'unknown'};let consumes=0;ui.setClient({token:'t',request:async(path,options)=>{if(options?.method==='PATCH')return write.promise;if(path.endsWith('/consume')){consumes++;return {item:{...a,consumedAt:'2026-10-28T01:00:00Z',consumedOperationId:'consume-test'}};}throw new Error('refresh offline');}});ui.state.user={id:'u'};ui.state.items=[a];await ui.openEditor(a);await confirmOnce(ui);const save=ui.node('food-form').dispatch('submit');await settle();ui.node('editor-dialog').close();await ui.openDetail(a);await detailAction(ui,'吃完了').dispatch('click');assert.equal(consumes,0,'a save keeps its item lock after editor closure');write.resolve({item:{...a,name:'已编辑牛奶'}});await save;await ui.openDetail(ui.state.items[0]);await detailAction(ui,'吃完了').dispatch('click');assert.equal(consumes,1);assert.equal(ui.state.items.length,0);
});
test('background notification failure preserves valid undo and account switch clears both notices',async()=>{
 const ui=app(),a={id:'a',name:'牛奶',status:'unknown'};ui.state.user={id:'u'};ui.state.items=[a];ui.state.nativeEnabled=true;ui.context.syncNativeNotifications=async()=>{throw Error('native denied');};ui.setClient({token:'t',request:async(path,options)=>options?{item:{...a,consumedAt:'2026-10-28T01:00:00Z',consumedOperationId:'consume-test'}}:path==='/api/session'?{user:{id:'u'}}:path==='/api/items'?{items:[]}:{} });await ui.openDetail(a);await detailAction(ui,'吃完了').dispatch('click');await settle();assert.equal(ui.node('toast-action').hidden,false);assert.match(ui.node('toast-notice').textContent,/同步/);ui.clearPrivateViews();assert.equal(ui.node('toast').hidden,true);assert.equal(ui.node('toast-text').textContent,'');assert.equal(ui.node('toast-notice').textContent,'');
});
test('removal shares the save lock, including after closing the pending editor',async()=>{
 const ui=app(),write=deferred(),a={id:'a',name:'牛奶',status:'unknown'};let deletes=0;ui.setClient({token:'t',request:async(path,options)=>{if(options?.method==='PATCH')return write.promise;if(options?.method==='DELETE'){deletes++;return {};}throw Error('refresh offline');}});ui.state.user={id:'u'};ui.state.items=[a];await ui.openEditor(a);await confirmOnce(ui);const save=ui.node('food-form').dispatch('submit');await settle();ui.node('editor-dialog').close();await ui.openDetail(a);await detailAction(ui,'移除记录').dispatch('click');assert.equal(deletes,0);assert.equal(ui.node('confirm-dialog').open,false);write.resolve({item:a});await save;await ui.openDetail(a);const remove=detailAction(ui,'移除记录').dispatch('click');await ui.node('confirm-yes').dispatch('click');await remove;assert.equal(deletes,1);assert.equal(ui.state.items.length,0);
});
test('a pending reminder request from an old session cannot suppress an identical new-session save',async()=>{
 const ui=app(),old=deferred(),next=deferred();let writes=0;const client={token:'old',request:async(path,options)=>options?(++writes===1?old.promise:next.promise):{items:[]}};ui.setClient(client);ui.openSettings();await ui.node('reminder-form').dispatch('submit');await settle();client.token='new';ui.state.epoch++;ui.clearPrivateViews();ui.openSettings();await ui.node('reminder-form').dispatch('submit');await settle();assert.equal(writes,2);next.resolve({enabled:false,time:'09:00',daysBefore:3});old.reject(Error('old session'));await settle();assert.match(ui.node('reminder-feedback').textContent,/已保存/);
});
test('reminder acknowledgement is visible before inventory reload and identical submissions are coalesced',async()=>{
 const ui=app(),write=deferred(),inventory=deferred();let writes=0;ui.setClient({token:'t',request:async(path,options)=>{if(options){writes++;return write.promise;}return inventory.promise;}});ui.openSettings();
 await ui.node('reminder-form').dispatch('submit');await ui.node('reminder-form').dispatch('submit');await settle();assert.equal(writes,1);write.resolve({enabled:false,time:'09:00',daysBefore:3});await settle();assert.match(ui.node('reminder-feedback').textContent,/已保存/);inventory.resolve({items:[]});await settle();
});
for(const [kind,label,path] of mutationActions){
  for(const newerView of [false,true])test(`delayed ${kind} completes inventory mutation and closes only its originating detail (${newerView?'replacement':'original'} view)`,async()=>{
    const ui=app(),mutation=deferred(),entered=deferred(),calls=[];
    const a={id:'a',name:'食品 A',status:'unknown'},b={id:'b',name:'食品 B',status:'unknown'};
    ui.setClient({token:'current',request:async(url,options)=>{
      calls.push(url);
      if(url===path&&options){entered.resolve();return mutation.promise;}
      return url==='/api/session'?{user:{id:'current'}}:url==='/api/items'?{items:[b]}:{};
    }});ui.state.user={id:'current'};ui.state.loading=false;await ui.openDetail(a);
    const pending=detailAction(ui,label).dispatch('click');
    if(kind==='removal')await ui.node('confirm-yes').dispatch('click');
    await entered.promise;if(newerView)await ui.openDetail(b);
    mutation.resolve(kind==='consumption'?{item:{...a,consumedAt:'2026-10-28T01:00:00Z',consumedOperationId:'consume-test'}}:{});await pending;
    assert.equal(ui.node('detail-dialog').open,newerView);
    assert.equal(ui.context.window.location.hash,newerView?'#food/b':'#inventory');
    assert.equal(ui.state.items[0].id,'b','successful mutation still refreshes inventory');
    if(newerView)assert.equal(ui.node('detail-title').textContent,'食品 B');
    if(kind==='consumption'){
      assert.equal(ui.node('toast-action').hidden,false,'consumption keeps its undo');
      await ui.node('toast-action').dispatch('click');assert.ok(calls.includes('/api/items/a/restore'));
    }
  });
  test(`delayed ${kind} cannot refresh or announce after same-client token replacement`,async()=>{
    const ui=app(),mutation=deferred(),entered=deferred();let refreshes=0;
    const client={token:'old',request:async(url,options)=>{if(options){entered.resolve();return mutation.promise;}refreshes++;return url==='/api/session'?{user:{id:'new'}}:url==='/api/items'?{items:[]}:{};}};
    ui.setClient(client);await ui.openDetail({id:'a',name:'旧记录',status:'unknown'});
    const pending=detailAction(ui,label).dispatch('click');if(kind==='removal')await ui.node('confirm-yes').dispatch('click');await entered.promise;
    client.token='new';await ui.openDetail({id:'b',name:'新记录',status:'unknown'});mutation.resolve({});await pending;
    assert.equal(refreshes,0);assert.equal(ui.node('detail-dialog').open,true);assert.equal(ui.node('toast-text').textContent,undefined);
  });
}

test('removal confirmation cannot send an old record to a replacement account',async()=>{
  const ui=app();let writes=0;const client={token:'old',request:async()=>{writes++;return {};}};ui.setClient(client);
  await ui.openDetail({id:'a',name:'旧记录',status:'unknown'});const pending=detailAction(ui,'移除记录').dispatch('click');
  client.token='new';await ui.node('confirm-yes').dispatch('click');await pending;assert.equal(writes,0);
});

test('email reminder switch keeps an unsaved draft until explicit Save',async()=>{
  const ui=app();let writes=0;ui.setClient({token:'current',request:async()=>{writes++;return {};}});ui.state.user={id:'current',emailVerified:true};ui.state.capabilities.smtpConfigured=true;ui.openSettings();
  ui.node('email-enabled').checked=true;await ui.node('email-enabled').dispatch('change');await settle();
  assert.equal(writes,0);assert.equal(ui.state.settingsDirty,true);assert.match(ui.node('reminder-feedback').textContent,/未保存/);
});

test('reminder saves serialize writes and suppress older failures while preserving latest success',async()=>{
  const ui=app(),first=deferred(),second=deferred(),writes=[];
  ui.setClient({token:'current',request:async(path,options)=>{writes.push(options.body);return writes.length===1?first.promise:second.promise;}});ui.openSettings();
  ui.node('reminder-time').value='11:30';await ui.node('reminder-time').dispatch('input');await ui.node('reminder-form').dispatch('submit');await settle();
  ui.node('reminder-time').value='12:45';await ui.node('reminder-time').dispatch('input');await ui.node('reminder-form').dispatch('submit');await settle();
  assert.equal(writes.length,1,'second write waits so an older server write cannot win');
  second.resolve({time:'12:45',daysBefore:3});first.reject(new Error('旧保存失败'));await settle();await settle();
  assert.equal(writes.length,2);assert.equal(ui.state.settings.time,'12:45');assert.equal(ui.state.settingsDirty,false);
  assert.match(ui.node('reminder-feedback').textContent,/已保存/);assert.doesNotMatch(ui.node('reminder-feedback').textContent,/失败/);
});

test('older reminder failure cannot replace newer unsaved feedback while latest write is pending',async()=>{
  const ui=app(),first=deferred(),second=deferred();let writes=0;
  ui.setClient({token:'current',request:async()=>++writes===1?first.promise:second.promise});ui.openSettings();
  ui.node('reminder-time').value='11:30';await ui.node('reminder-time').dispatch('input');await ui.node('reminder-form').dispatch('submit');await settle();
  ui.node('reminder-time').value='12:45';await ui.node('reminder-time').dispatch('input');await ui.node('reminder-form').dispatch('submit');
  first.reject(new Error('旧保存失败'));await settle();assert.match(ui.node('reminder-feedback').textContent,/未保存/);
  second.reject(new Error('当前保存失败'));await settle();assert.match(ui.node('reminder-feedback').textContent,/当前保存失败/);
  assert.equal(ui.node('reminder-time').value,'12:45');assert.equal(ui.state.settingsDirty,true);
});

test('older reminder rejection cannot overwrite a newer successful save',async()=>{
  const ui=app(),first=deferred();let writes=0;
  ui.setClient({token:'current',request:async()=>++writes===1?first.promise:{time:'12:45',daysBefore:3}});ui.openSettings();
  ui.node('reminder-time').value='11:30';await ui.node('reminder-time').dispatch('input');await ui.node('reminder-form').dispatch('submit');await settle();
  ui.node('reminder-time').value='12:45';await ui.node('reminder-time').dispatch('input');await ui.node('reminder-form').dispatch('submit');await settle();
  first.reject(new Error('旧保存失败'));await settle();await settle();
  assert.match(ui.node('reminder-feedback').textContent,/已保存/);assert.doesNotMatch(ui.node('reminder-feedback').textContent,/失败/);
  assert.equal(ui.state.settings.time,'12:45');
});

test('queued reminder draft is never sent after same-client account token replacement',async()=>{
  const ui=app(),first=deferred();let writes=0;
  const client={token:'old',request:async()=>{writes++;return first.promise;}};ui.setClient(client);ui.openSettings();
  ui.node('reminder-time').value='11:30';await ui.node('reminder-time').dispatch('input');await ui.node('reminder-form').dispatch('submit');await settle();
  ui.node('reminder-time').value='12:45';await ui.node('reminder-time').dispatch('input');await ui.node('reminder-form').dispatch('submit');
  client.token='new';ui.clearPrivateViews();ui.node('reminder-feedback').textContent='新账号';first.resolve({time:'11:30'});await settle();await settle();
  assert.equal(writes,1);assert.equal(ui.node('reminder-feedback').textContent,'新账号');
});

for(const readTiming of ['before save','during save'])test(`delayed reminder read started ${readTiming} cannot replace a completed save or native sync settings`,async()=>{
  const ui=app(),read=deferred(),save=deferred(),syncs=[];let serverTime='09:00';
  ui.context.syncNativeNotifications=async snapshot=>syncs.push({time:snapshot.settings.time,enabled:snapshot.settings.enabled,items:snapshot.items.map(item=>item.id)});
  ui.setClient({token:'current',request:async(path,options)=>{
    if(options?.method==='PATCH'){await save.promise;serverTime=options.body.time;return {time:serverTime,daysBefore:3};}
    return path==='/api/session'?{user:{id:'current'}}:path==='/api/items'?{items:[{id:'fresh',name:'新库存',status:'unknown'}]}:read.promise;
  }});ui.state.user={id:'current'};ui.state.nativeEnabled=true;ui.openSettings();
  let refreshing;if(readTiming==='before save')refreshing=ui.refresh();
  ui.node('reminder-time').value='11:30';await ui.node('reminder-time').dispatch('input');await ui.node('reminder-form').dispatch('submit');await settle();
  if(readTiming==='during save')refreshing=ui.refresh();
  save.resolve();await settle();assert.equal(ui.state.settings.time,'11:30');assert.equal(ui.state.settingsDirty,false);
  read.resolve({time:'09:00',daysBefore:3});await refreshing;
  assert.equal(serverTime,'11:30');assert.equal(ui.state.settings.time,'11:30');assert.equal(ui.node('reminder-time').value,'11:30');
  assert.equal(ui.state.items[0].id,'fresh','stale reminder snapshot must not discard the fresh inventory');
  assert.equal(syncs.at(-1).time,'11:30');assert.equal(syncs.at(-1).enabled,true);assert.deepEqual(syncs.at(-1).items,['fresh']);
});

test('refresh during a pending reminder write retains saved settings for native sync and preserves its draft after failure',async()=>{
  const ui=app(),save=deferred(),syncs=[];let readTime='08:00';
  ui.context.syncNativeNotifications=async snapshot=>syncs.push(snapshot.settings.time);
  ui.setClient({token:'current',request:async(path,options)=>{
    if(options?.method==='PATCH')return save.promise;
    return path==='/api/session'?{user:{id:'current'}}:path==='/api/items'?{items:[]}:{time:readTime,daysBefore:3};
  }});ui.state.user={id:'current'};ui.openSettings();
  ui.node('reminder-time').value='11:30';await ui.node('reminder-time').dispatch('input');await ui.node('reminder-form').dispatch('submit');await settle();
  await ui.refresh();assert.equal(ui.state.settings.time,'09:00');assert.equal(syncs.at(-1),'09:00');
  save.reject(new Error('保存失败'));await settle();assert.equal(ui.node('reminder-time').value,'11:30');assert.equal(ui.state.settingsDirty,true);assert.match(ui.node('reminder-feedback').textContent,/保存失败/);
  readTime='13:00';await ui.refresh();assert.equal(ui.state.settings.time,'13:00','new reads after failure can reconcile saved settings');assert.equal(syncs.at(-1),'13:00');assert.equal(ui.node('reminder-time').value,'11:30');
});

for(const replacement of ['epoch','client','token'])for(const failure of [false,true])test(`old refresh ${failure?'failure':'success'} cannot cross ${replacement} replacement`,async()=>{
  const ui=app(),read=deferred(),syncs=[];const client={token:'old',request:async()=>read.promise};ui.setClient(client);
  ui.context.syncNativeNotifications=async snapshot=>syncs.push(snapshot);
  const refreshing=ui.refresh();
  if(replacement==='epoch')ui.state.epoch++;
  else if(replacement==='client')ui.setClient({token:'new'});
  else client.token='new';
  ui.state.user={id:'new'};ui.state.items=[{id:'new-item'}];ui.state.settings={time:'15:00'};ui.state.error='new account';ui.state.loading=false;
  if(failure)read.reject(Object.assign(new Error('old unauthorized'),{status:401}));else read.resolve({user:{id:'old'},items:[{id:'old-item'}],time:'09:00'});
  await refreshing;assert.equal(ui.state.user.id,'new');assert.equal(ui.state.items[0].id,'new-item');assert.equal(ui.state.settings.time,'15:00');assert.equal(ui.state.error,'new account');assert.equal(ui.cleared(),0);assert.equal(syncs.length,0);
});
const barcodeCandidate={barcode:'00123456',name:'历史牛奶',brand:'晨光',category:'dairy',unit:'盒',activeCount:2,consumedCount:1,expiryDate:'2000-01-01',quantity:99};
async function scanUi({results=[{format:'ean_8',rawValue:'00123456'}],detect,permission,request=async()=>({matches:[barcodeCandidate]})}={}){
 let stopped=0,cameras=0;
 const stream={getTracks:()=>[{stop(){stopped++;}}]};
 class Detector{static async getSupportedFormats(){return ['ean_8','upc_a','ean_13','itf'];}async detect(){return detect?detect():results;}}
 const ui=app(new Map(),{isSecureContext:true,BarcodeDetector:Detector,navigator:{mediaDevices:{getUserMedia:async()=>{cameras++;return permission?permission():stream;}}}});
 ui.node('barcode-scan-video').readyState=4;ui.node('barcode-scan-video').play=async()=>{};ui.node('barcode-scan-video').pause=()=>{};
 ui.setClient({token:'current',request});ui.state.user={id:'current'};await ui.openEditor();
 return {...ui,stream,stopped:()=>stopped,cameras:()=>cameras};
}
test('scan fills only barcode, resets final confirmation and looks up private inventory once',async()=>{
 const calls=[],ui=await scanUi({request:async(path,options)=>{assert.equal(ui.stopped(),1,'camera closes before lookup');calls.push({path,options});return {matches:[barcodeCandidate]};}});
 for(const [name,value] of Object.entries({name:'当前食品',expiryDate:'2026-12-01',quantity:'3',location:'freezer'})){ui.node(`field:${name}`).value=value;await ui.node(`field:${name}`).dispatch('input');}
 ui.state.photos=[{imageDataUrl:'existing-private-photo'}];await confirmOnce(ui);const photos=JSON.stringify(ui.state.photos);
 await ui.node('barcode-scan').dispatch('click');await runBarcodeTimers(ui);
 assert.equal(ui.node('field:barcode').value,'00123456');assert.equal(ui.node('confirm-draft').checked,false);assert.equal(ui.state.confirmedSnapshot,null);assert.equal(calls.length,1);assert.match(calls[0].path,/^\/api\/items\/barcode-lookup\?barcode=00123456$/);assert.equal(calls[0].options.method,undefined);assert.equal(JSON.stringify(ui.state.photos),photos);
 const candidate=ui.node('barcode-results').children[0].children.at(-1);await candidate.dispatch('click');
 assert.equal(ui.node('field:name').value,'历史牛奶');assert.equal(ui.node('field:brand').value,'晨光');assert.equal(ui.node('field:category').value,'dairy');assert.equal(ui.node('field:unit').value,'盒');
 assert.equal(ui.node('field:barcode').value,'00123456');assert.equal(ui.node('field:quantity').value,'3');assert.equal(ui.node('field:expiryDate').value,'2026-12-01');assert.equal(ui.node('field:location').value,'freezer');assert.equal(JSON.stringify(ui.state.photos),photos);
});
test('scan without history preserves barcode and requests manual product facts, never AI/save',async()=>{
 const calls=[],ui=await scanUi({request:async(path,options)=>{calls.push({path,options});return {matches:[]};}});
 await ui.node('barcode-scan').dispatch('click');assert.equal(calls.length,1);assert.equal(ui.node('field:barcode').value,'00123456');assert.equal(ui.node('field:name').value,'');assert.match(ui.node('barcode-status').textContent,/未找到同款.*手动/);assert.equal(ui.node('barcode-results').children.length,0);
});
test('native scanner unsupported keeps manual suffix queries usable and never calls camera',async()=>{
 const calls=[],ui=await barcodeUi(async path=>{calls.push(path);return {matches:[]};});await settle();
 assert.equal(ui.node('barcode-scan').disabled,true);assert.match(ui.node('barcode-scan-status').textContent,/手动输入/);assert.equal(ui.node('field:barcode').disabled,false);
 await barcodeInput(ui,'23456');await ui.node('barcode-lookup').dispatch('click');assert.equal(calls.length,1);assert.match(calls[0],/barcode=23456/);
});
test('scan checksum mismatch is advisory and scan entry retains existing edit-only manual rule',async()=>{
 const ui=await scanUi({results:[{format:'ean_8',rawValue:'00000001'}]});await ui.node('barcode-scan').dispatch('click');assert.equal(ui.node('field:barcode').value,'00000001');assert.match(ui.node('barcode-warning').textContent,/校验位/);
 const replacing=ui.openEditor({id:'existing',barcode:'00123456'});await ui.node('unsaved-yes').dispatch('click');await replacing;await settle();assert.equal(ui.node('barcode-scan').disabled,true);await ui.node('barcode-scan').dispatch('click');assert.equal(ui.cameras(),1);assert.match(ui.node('barcode-scan-status').textContent,/编辑已有记录.*手动/);
});
for(const transition of ['stop','close','editor','identity','manual','pagehide','background'])test(`late scan permission cannot fill after ${transition}`,async()=>{
 const permission=deferred(),calls=[],ui=await scanUi({permission:()=>permission.promise,request:async path=>{calls.push(path);return {matches:[]};}});
 const opening=ui.node('barcode-scan').dispatch('click');await settle();assert.equal(ui.cameras(),1);
 if(transition==='stop')await ui.node('barcode-scan-stop').dispatch('click');
 else if(transition==='close')ui.node('editor-dialog').close();
 else if(transition==='editor')await ui.openEditor();
 else if(transition==='identity'){ui.state.epoch++;ui.clearPrivateViews();}
 else if(transition==='manual')await barcodeInput(ui,'23456');
 else if(transition==='background'){ui.context.document.visibilityState='hidden';await ui.documentEvents.visibilitychange();}
 else await ui.windowEvents.pagehide();
 permission.resolve(ui.stream);await opening;assert.equal(ui.stopped(),1);assert.equal(calls.length,0);assert.notEqual(ui.node('field:barcode').value,'00123456');assert.equal(ui.node('barcode-scan-video').srcObject,null);
});
for(const transition of ['native-close','delete-photo'])test(`active camera stops immediately on ${transition}, before decode settles`,async()=>{
 const decode=deferred(),calls=[],ui=await scanUi({detect:()=>decode.promise,request:async path=>{calls.push(path);return {matches:[]};}});
 if(transition==='delete-photo'){ui.context.createImageBitmap=async()=>bitmap('fixture-photo');ui.node('photo-input').files=[file];await ui.node('photo-input').dispatch('change');}
 const reading=ui.node('barcode-scan').dispatch('click');await settle();assert.equal(ui.cameras(),1);assert.ok(ui.node('barcode-scan-video').srcObject);
 if(transition==='native-close')ui.node('editor-dialog').close();else await ui.node('photo-thumbnails').children[0].children.at(-1).dispatch('click');
 assert.equal(ui.stopped(),1);assert.equal(ui.node('barcode-scan-video').srcObject,null);
 decode.resolve([{format:'ean_8',rawValue:'00123456'}]);await reading;assert.equal(calls.length,0);assert.notEqual(ui.node('field:barcode').value,'00123456');
});
async function barcodeUi(request){const ui=app();ui.setClient({token:'current',request});ui.state.user={id:'current'};await ui.openEditor();return ui;}
async function barcodeInput(ui,value){ui.node('field:barcode').value=value;await ui.node('field:barcode').dispatch('input');}
async function runBarcodeTimers(ui){for(const [id,timer] of [...ui.timers])if(timer.ms===300){ui.timers.delete(id);timer.fn();}await settle();}
test('barcode suffix waits for explicit lookup while complete input debounces',async()=>{
 const calls=[],ui=await barcodeUi(async(path,options)=>{calls.push({path,options});return {matches:[]};});
 await barcodeInput(ui,'12345');await runBarcodeTimers(ui);assert.equal(calls.length,0);await ui.node('barcode-lookup').dispatch('click');assert.equal(calls.length,1);assert.match(calls[0].path,/barcode=12345/);
 await barcodeInput(ui,'00123456');assert.equal(calls.length,1);await runBarcodeTimers(ui);assert.equal(calls.length,2);assert.match(calls[1].path,/barcode=00123456/);
});
test('barcode reuse is explicit, POST-free, whitelisted and retains suffix query',async()=>{
 const calls=[],ui=await barcodeUi(async(path,options)=>{calls.push({path,options});return {matches:[barcodeCandidate],truncated:true};});
 for(const [field,value] of Object.entries({quantity:'3',expiryDate:'2026-12-01',expiryRaw:'原文',location:'freezer',storageHint:'原说明'})){ui.node(`field:${field}`).value=value;await ui.node(`field:${field}`).dispatch('input');}
 await barcodeInput(ui,'23456');await ui.node('barcode-lookup').dispatch('click');assert.equal(ui.node('field:name').value,'');
 await confirmOnce(ui);
 const button=ui.node('barcode-results').children[0].children.at(-1);await button.dispatch('click');
 assert.equal(ui.node('field:name').value,'历史牛奶');assert.equal(ui.node('field:barcode').value,'23456');assert.equal(ui.node('field:quantity').value,'3');assert.equal(ui.node('field:expiryDate').value,'2026-12-01');assert.equal(ui.node('field:expiryRaw').value,'原文');assert.equal(ui.node('field:location').value,'freezer');assert.equal(ui.node('field:storageHint').value,'原说明');
 assert.equal(ui.state.fieldSources.name.channel,'barcode');assert.equal(ui.state.fieldSources.unit.channel,'barcode');assert.equal(ui.node('field:expiryDate').value,'2026-12-01');assert.equal(ui.node('confirm-draft').checked,false);assert.equal(model.reviewSummary(ui.readDraft(),ui.state.fieldSources)[0].source,'历史同款 · 待核对');assert.equal(calls.length,1);assert.equal(calls[0].options.method,undefined);
 await barcodeInput(ui,'00123456');await ui.node('barcode-lookup').dispatch('click');await ui.node('barcode-results').children[0].children.at(-1).dispatch('click');assert.equal(ui.node('field:barcode').value,'00123456');
});
for(const transition of ['input','invalid','empty','editor','close','epoch','client','token'])for(const failure of [false,true])test(`barcode stale ${failure?'error':'result'} excluded after ${transition}`,async()=>{
 const pending=deferred();let signal;const ui=await barcodeUi((path,options)=>{signal=options.signal;return pending.promise;});await barcodeInput(ui,'23456');const running=ui.node('barcode-lookup').dispatch('click');
 if(['input','invalid','empty'].includes(transition))await barcodeInput(ui,transition==='input'?'99999':transition==='invalid'?'abc':'');
 else if(transition==='editor')await replaceEditor(ui);else if(transition==='close')await discardEditor(ui);else if(transition==='epoch')ui.state.epoch++;else if(transition==='client')ui.setClient({token:'new'});else ui.getClient().token='new';
 const status=ui.node('barcode-status').textContent;if(failure)pending.reject(new Error('旧查询失败'));else pending.resolve({matches:[barcodeCandidate]});await running;
 assert.equal(ui.node('barcode-results').children.length,0);assert.equal(ui.node('barcode-status').textContent,status);if(['input','invalid','empty','editor','close'].includes(transition))assert.equal(signal.aborted,true);
});
test('barcode edit initializes explicitly and never queries history',async()=>{let calls=0;const ui=await barcodeUi(async()=>{calls++;return {matches:[barcodeCandidate]};});await ui.openEditor({id:'a',barcode:'00123456'});assert.equal(ui.node('field:barcode').value,'00123456');await barcodeInput(ui,'12345678');await runBarcodeTimers(ui);await ui.node('barcode-lookup').dispatch('click');assert.equal(calls,0);assert.equal(ui.node('barcode-lookup').hidden,true);await replaceEditor(ui,{id:'b'});assert.equal(ui.node('field:barcode').value,'');});
test('barcode query failure permits manual entry and clear resets final confirmation',async()=>{const ui=await barcodeUi(async()=>{throw new Error('离线');});await barcodeInput(ui,'23456');await ui.node('barcode-lookup').dispatch('click');assert.match(ui.node('barcode-status').textContent,/手动/);ui.node('confirm-draft').checked=true;await barcodeInput(ui,'');assert.equal(ui.node('confirm-draft').checked,false);assert.equal(ui.node('field:barcode').value,'');});
for(const outcome of ['success','failure','cancel','photo'])test(`AI ${outcome} preserves barcode and invalidates history`,async()=>{
 const pending=deferred(),ui=await barcodeUi((path)=>path==='/api/identify'?pending.promise:Promise.resolve({matches:[barcodeCandidate]}));ui.state.capabilities.aiConfigured=true;ui.node('identify').disabled=false;await attachPhoto(ui,'photo');await barcodeInput(ui,'00123456');await ui.node('barcode-lookup').dispatch('click');assert.equal(ui.node('barcode-results').children.length,1);
 const running=beginIdentify(ui);await settle();if(outcome==='cancel')await ui.node('cancel-identify').dispatch('click');if(outcome==='photo'){ui.node('photo-input').files=[{type:'bad',size:1}];await ui.node('photo-input').dispatch('change');}
 if(outcome==='failure')pending.reject(new Error('识别失败'));else pending.resolve({draft:{name:'AI名称'}});await running;assert.equal(ui.node('field:barcode').value,'00123456');assert.equal(ui.node('barcode-results').children.length,0);
});
test('saving invalidates in-flight lookup and freezes barcode selection',async()=>{
 const query=deferred(),save=deferred();let payload;const ui=await barcodeUi((path,options)=>{if(path.includes('barcode-lookup'))return query.promise;if(options?.method==='POST'){payload=options.body;return save.promise;}return Promise.resolve(path==='/api/session'?{user:{id:'current'}}:path==='/api/items'?{items:[]}:{});});await barcodeInput(ui,'00123456');const lookup=ui.node('barcode-lookup').dispatch('click');ui.node('field:name').value='当前';await confirmOnce(ui);
 const saving=ui.node('food-form').dispatch('submit');assert.equal(ui.node('field:barcode').disabled,true);query.resolve({matches:[barcodeCandidate]});await lookup;assert.equal(ui.node('barcode-results').children.length,0);assert.equal(payload.barcode,'00123456');save.reject(new Error('保存失败'));await saving;assert.equal(ui.node('field:barcode').disabled,false);
});
test('suffix save focuses barcode and sends no request',async()=>{let calls=0;const ui=await barcodeUi(async()=>{calls++;});await barcodeInput(ui,'23456');ui.node('field:name').value='名称';let focused=false;ui.node('field:barcode').focus=()=>focused=true;await ui.node('food-form').dispatch('submit');assert.equal(focused,true);assert.equal(calls,0);});
test('detached candidate buttons cannot mutate after input, token, AI or saving changes',async()=>{
 for(const change of ['input','token','AI','saving']){
  const ui=await barcodeUi(async()=>({matches:[barcodeCandidate]}));await barcodeInput(ui,'23456');await ui.node('barcode-lookup').dispatch('click');const button=ui.node('barcode-results').children[0].children.at(-1);
  if(change==='input')await barcodeInput(ui,'99999');else if(change==='token')ui.getClient().token='new';else if(change==='AI')ui.state.identifyPending=1;else ui.state.savePending=1;
  ui.node('field:name').value='保留';await button.dispatch('click');assert.equal(ui.node('field:name').value,'保留');
 }
});
test('late history cannot override AI fields and pending history is aborted when AI begins',async()=>{
 const query=deferred(),ai=deferred();let signal;const ui=await barcodeUi((path,options)=>{if(path==='/api/identify')return ai.promise;signal=options.signal;return query.promise;});ui.state.capabilities.aiConfigured=true;ui.node('identify').disabled=false;await attachPhoto(ui,'photo');await barcodeInput(ui,'00123456');const lookup=ui.node('barcode-lookup').dispatch('click');const identifying=beginIdentify(ui);await settle();assert.equal(signal.aborted,true);ai.resolve({draft:{name:'AI名称'}});await identifying;query.resolve({matches:[barcodeCandidate]});await lookup;assert.equal(ui.node('field:name').value,'AI名称');assert.equal(ui.node('barcode-results').children.length,0);assert.equal(ui.node('field:barcode').value,'00123456');
});
test('input removes displayed candidates immediately and resets final verification',async()=>{
 const ui=await barcodeUi(async()=>({matches:[barcodeCandidate]}));await barcodeInput(ui,'23456');await ui.node('barcode-lookup').dispatch('click');ui.node('confirm-draft').checked=true;await barcodeInput(ui,'abc');assert.equal(ui.node('barcode-results').children.length,0);assert.equal(ui.node('confirm-draft').checked,false);
});


test('typed expiry is user confirmed and independent near filter excludes already expired records',async()=>{
 const ui=app();ui.setClient({token:'t'});ui.state.user={id:'u'};await ui.openEditor();ui.node('field:expiryDate').value='2026-12-01';await ui.node('field:expiryDate').dispatch('input');assert.equal(ui.state.expirySource,'manual');assert.match(ui.node('date-preview').textContent,/用户确认/);
 assert.deepEqual(model.filterItems([{id:'x',status:'expired'},{id:'n',status:'soon'},{id:'t',status:'today'}],{filter:'near'}).map(x=>x.id),['n']);
});


test('each AI upload waits for explicit consent even with an empty draft and unavailable AI stays manual',async()=>{
 const ui=app();let uploads=0;ui.setClient({token:'t',request:async()=>{uploads++;return {draft:{name:'茶'}};}});ui.state.user={id:'u'};ui.state.capabilities={aiConfigured:true};await ui.openEditor();await attachPhoto(ui,'photo');
 const pending=ui.node('identify').dispatch('click');assert.equal(uploads,0);assert.match(ui.node('confirm-message').textContent,/阿里云百炼/);await ui.node('confirm-no').dispatch('click');await pending;assert.equal(uploads,0);
 ui.state.capabilities={aiConfigured:true,aiAvailable:false,aiUnavailableReason:'预算额度已耗尽'};await replaceEditor(ui);assert.equal(ui.node('identify').disabled,true);assert.match(ui.node('ai-status').textContent,/识别暂不可用.*手动/);assert.equal(ui.node('save-food').disabled,true);ui.node('field:name').value='手动食品';await confirmOnce(ui);assert.equal(ui.node('save-food').disabled,false);
});


test('archive route loads removed records, deep link fetches private detail, restore refreshes active inventory',async()=>{
 const ui=app(),calls=[];const item={id:'gone',name:'旧牛奶',category:'dairy',isRemoved:true,removedAt:'2026-10-26',status:'expired'};
 ui.setClient({token:'t',request:async(path,options)=>{calls.push([path,options]);if(path.includes('/archive?'))return {items:[item]};if(path==='/api/items/gone')return {item};if(path==='/api/session')return {user:{id:'u'}};if(path==='/api/items')return {items:[]};return {};}});ui.state.user={id:'u'};ui.state.loading=false;
 ui.context.window.location.hash='#archive/removed';await ui.windowEvents.hashchange();await settle();assert.equal(ui.node('detail-dialog').open,true);assert.ok(calls.some(([p])=>p==='/api/items/archive?state=removed'));
 const flatten=n=>[n.textContent,...n.children.map(flatten)].filter(Boolean).join(' ');assert.match(flatten(ui.node('detail-body')),/旧牛奶/);
 ui.context.window.location.hash='#food/gone';await ui.windowEvents.hashchange();await settle();assert.match(flatten(ui.node('detail-body')),/已移除.*30 天/);assert.doesNotMatch(flatten(ui.node('detail-actions')),/编辑|吃完了/);
 const restore=ui.node('detail-actions').children.find(n=>n.textContent==='恢复到食品架');assert.ok(restore);await restore.dispatch('click');assert.ok(calls.some(([p,o])=>p==='/api/items/gone/restore'&&o.method==='POST'));assert.ok(calls.some(([p])=>p==='/api/items'));
});


test('uncertain create reconciles one server record and preserves draft for explicit PATCH',async()=>{
 const ui=app(),calls=[];let record;
 ui.setClient({base:'',token:'t',request:async(path,options)=>{calls.push([path,options]);if(path==='/api/items'&&options?.method==='POST'){record={...options.body,id:'saved'};throw new Error('连接中断');}if(path.startsWith('/api/items/requests/'))return {item:record};if(options?.method==='PATCH')return {item:{...record,...options.body}};return path==='/api/session'?{user:{id:'u'}}:path==='/api/items'?{items:[record]}:{};}});ui.state.user={id:'u'};
 await ui.openEditor();ui.node('field:name').value='牛奶';await confirmOnce(ui);await ui.node('food-form').dispatch('submit');
 assert.equal(ui.state.editId,'saved');assert.equal(ui.node('field:name').value,'牛奶');assert.equal(ui.node('editor-dialog').open,true);assert.equal(ui.node('confirm-draft').checked,false);assert.match(ui.node('food-error').textContent,/已.*保存|已.*入架/);
 ui.node('field:name').value='改名';await confirmOnce(ui);await ui.node('food-form').dispatch('submit');assert.equal(calls.filter(([p,o])=>p==='/api/items'&&o?.method==='POST').length,1);assert.equal(calls.some(([p,o])=>p==='/api/items/saved'&&o?.method==='PATCH'),true);
});
test('unknown create retains identifier across retries reload and account boundaries',async()=>{
 const storage=new Map(),ids=[],ui=app(storage);let lookups=0;
 const client={base:'',token:'t',request:async(path,options)=>{if(path.startsWith('/api/items/requests/')){lookups++;throw Object.assign(new Error('未找到'),{status:404});}if(options?.method==='POST'){ids.push(options.body.requestId);throw new Error('超时');}return {};}};
 ui.setClient(client);ui.state.user={id:'u'};await ui.openEditor();ui.node('field:name').value='面包';await confirmOnce(ui);await ui.node('food-form').dispatch('submit');assert.match(ui.node('food-error').textContent,/结果.*不确定|尚未确认/);assert.equal(ui.node('field:name').value,'面包');
 await confirmOnce(ui);await ui.node('food-form').dispatch('submit');assert.ok(ids[0]);assert.equal(ids[0],ids[1]);
 const reloaded=app(storage);reloaded.setClient(client);reloaded.state.user={id:'u'};await reloaded.openEditor();assert.ok(lookups>=3);
 const before=lookups;const other=app(storage);other.setClient(client);other.state.user={id:'another'};await other.openEditor();assert.equal(lookups,before);assert.ok([...storage.values()].every(value=>!value.includes('面包')));
});
test('existing mailbox requires confirmation and cancellation preserves current guest',async()=>{
 const ui=app(),calls=[];ui.setClient({token:'guest',request:async(path)=>{calls.push(path);return {requiresMergeConfirmation:true,mergeToken:'challenge',email:'a@example.test',guestCount:1,targetCount:2};}});ui.state.user={id:'guest'};await ui.node('verify-form').dispatch('submit');await settle();assert.equal(ui.getClient().token,'guest');assert.match(ui.node('confirm-message').textContent,/1.*其他设备/);await ui.node('confirm-no').dispatch('click');await settle();assert.equal(calls.length,1);assert.equal(ui.state.user.id,'guest');assert.match(ui.node('email-feedback').textContent,/取消/);
});

test('reload reconciliation never replaces input typed while request lookup waits',async()=>{
 const storage=new Map(),first=app(storage);first.setClient({base:'',token:'t',request:async(path)=>{throw Object.assign(new Error('not found'),{status:path.includes('/requests/')?404:503});}});first.state.user={id:'u'};await first.openEditor();first.node('field:name').value='old';await confirmOnce(first);await first.node('food-form').dispatch('submit');
 const lookup=deferred(),ui=app(storage);ui.setClient({base:'',token:'t',request:()=>lookup.promise});ui.state.user={id:'u'};const opening=ui.openEditor();ui.node('field:name').value='typed during lookup';await ui.node('field:name').dispatch('input');lookup.resolve({item:{id:'saved',name:'server original'}});await opening;assert.equal(ui.state.editId,'saved');assert.equal(ui.node('field:name').value,'typed during lookup');assert.equal(ui.node('confirm-draft').checked,false);
});
test('mailbox merge adopts a token only after explicit confirmation',async()=>{
 const ui=app(),calls=[];ui.setClient({token:'guest',request:async(path)=>{calls.push(path);if(path==='/api/email/verify')return {requiresMergeConfirmation:true,mergeToken:'challenge',email:'a@example.test',guestCount:1,targetCount:2};if(path==='/api/email/confirm-merge')return {user:{id:'target'},token:'merged'};return path==='/api/session'?{user:{id:'target'}}:path==='/api/items'?{items:[]}:{};}});ui.state.user={id:'guest'};await ui.node('verify-form').dispatch('submit');await settle();assert.equal(ui.getClient().token,'guest');await ui.node('confirm-yes').dispatch('click');await settle();assert.ok(calls.includes('/api/email/confirm-merge'));assert.equal(ui.getClient().token,'merged');assert.equal(ui.state.user.id,'target');
});
test('opening undo sends displayed opening date and retains changed-record feedback',async()=>{
 const ui=app(),calls=[];ui.setClient({token:'t',request:async(path,options)=>{calls.push([path,options]);throw Object.assign(new Error('记录已变化，请刷新后核对'),{status:409});}});ui.state.user={id:'u'};await ui.openDetail({id:'a',name:'milk',openedAt:'2026-10-25',status:'later'});const right=ui.node('detail-actions').children[1],undo=right.children.find(n=>n.textContent==='撤销开封');await undo.dispatch('click');assert.deepEqual(calls[0][1].body.openedAt,'2026-10-25');assert.equal(ui.node('detail-dialog').open,true);assert.match(ui.node('toast-text').textContent,/刷新/);
});

test('reload recovers a saved barcode before an explicit subsequent edit',async()=>{
 const key='shiji.pendingCreate::u',id='11111111-1111-4111-8111-111111111111',ui=app(new Map([[key,id]]));let patch;
 ui.setClient({base:'',token:'t',request:async(path,options)=>{if(path.startsWith('/api/items/requests/'))return {item:{id:'saved',name:'milk',barcode:'6901234567892'}};if(options?.method==='PATCH'){patch=options.body;return {item:{id:'saved'}};}return path==='/api/session'?{user:{id:'u'}}:path==='/api/items'?{items:[]}:{};}});ui.state.user={id:'u'};await ui.openEditor();assert.equal(ui.node('field:barcode').value,'6901234567892');await confirmOnce(ui);await ui.node('food-form').dispatch('submit');assert.equal(patch.barcode,'6901234567892');
});


function entryApp(storage=new Map()){
 const ui=app(storage),calls=[];
 ui.context.ApiClient=class extends ApiClient{constructor(options){super({...options,fetchFn:async(url,init)=>{calls.push([url,init]);if(init.method==='POST'&&url.endsWith('/api/session'))return Response.json({token:'guest-token',user:{id:'guest-user'}});return Response.json(url.endsWith('/api/session')?{user:{id:'guest-user'},capabilities:{smtpConfigured:true}}:url.endsWith('/api/items')?{items:[],today:'2026-10-26'}:{enabled:false,time:'09:00',daysBefore:3,smtpConfigured:true});}});}};
 return {ui,calls};
}
test('first entry waits for an explicit guest choice and then opens inventory',async()=>{
 const {ui,calls}=entryApp();await ui.boot();assert.equal(calls.length,0);assert.equal(ui.node('welcome-view').hidden,false);assert.equal(ui.context.window.location.hash,'#welcome');await ui.node('welcome-guest').dispatch('click');assert.equal(calls.filter(([,o])=>o.method==='POST').length,1);assert.equal(ui.node('welcome-view').hidden,true);assert.equal(ui.state.user.id,'guest-user');assert.equal(ui.context.window.location.hash,'#inventory');
});
test('mailbox entry opens existing verification flow without subscribing to reminders',async()=>{
 const {ui,calls}=entryApp();await ui.boot();await ui.node('welcome-account').dispatch('click');assert.equal(calls.filter(([,o])=>o.method==='POST').length,1);assert.equal(ui.context.window.location.hash,'#account');assert.equal(ui.node('account-view').hidden,false);assert.equal(ui.node('settings-view').hidden,true);assert.equal(ui.node('email-enabled').checked,false);assert.equal(ui.state.settings.enabled,false);
});
test('returning saved session bypasses welcome and never creates a replacement inventory',async()=>{
 const {ui,calls}=entryApp(new Map([['shiji.session','saved-token']]));await ui.boot();assert.equal(calls.some(([,o])=>o.method==='POST'),false);assert.equal(ui.getClient().token,'saved-token');assert.notEqual(ui.node('welcome-view').hidden,false);assert.equal(ui.context.window.location.hash,'#inventory');
});

test('welcome double click shares one pending connection and failure permits retry',async()=>{
 const {ui,calls}=entryApp();await ui.boot();const client=ui.getClient(),original=client.fetchFn,pending=deferred();client.fetchFn=(url,init)=>init.method==='POST'?pending.promise:original(url,init);
 const first=ui.node('welcome-guest').dispatch('click'),second=ui.node('welcome-account').dispatch('click');assert.equal(ui.node('welcome-guest').disabled,true);assert.equal(ui.node('welcome-account').disabled,true);
 pending.reject(new Error('offline'));await Promise.all([first,second]);assert.equal(ui.node('welcome-view').hidden,false);assert.equal(ui.node('welcome-guest').disabled,false);assert.match(ui.node('welcome-error').textContent,/连接失败/);
 client.fetchFn=original;await ui.node('welcome-account').dispatch('click');assert.equal(calls.filter(([,o])=>o.method==='POST').length,1);assert.equal(ui.context.window.location.hash,'#account');
});
test('welcome persistence retry reuses the created session instead of a second guest',async()=>{
 const {ui,calls}=entryApp();await ui.boot();const store=ui.context.localStorage.setItem;let fails=true;ui.context.localStorage.setItem=(key,value)=>{if(key==='shiji.session'&&fails){fails=false;throw new Error('存储失败');}store(key,value);};
 await ui.node('welcome-guest').dispatch('click');assert.equal(ui.node('welcome-view').hidden,false);assert.match(ui.node('welcome-error').textContent,/存储失败/);await ui.node('welcome-guest').dispatch('click');assert.equal(calls.filter(([,o])=>o.method==='POST').length,1);assert.equal(ui.node('welcome-view').hidden,true);
});
test('opening account preserves guest inventory and SMTP outage has a clear account explanation',async()=>{
 const ui=app(),items=[{id:'kept',name:'原食品'}];ui.setClient({token:'kept-token',request:async()=>assert.fail('opening account must not replace or mutate inventory')});ui.state.user={id:'guest'};ui.state.items=items;ui.state.capabilities={smtpConfigured:false};await ui.node('account-entry').dispatch('click');assert.equal(ui.context.window.location.hash,'#account');assert.equal(ui.state.items,items);assert.equal(ui.getClient().token,'kept-token');assert.equal(ui.node('email-form').hidden,false);assert.equal(ui.node('send-code').disabled,true);assert.match(ui.node('account-availability').textContent,/验证码.*邮件服务不可用/);
 ui.state.user={id:'guest',emailVerified:true,email:'a@example.test'};ui.renderSettings();assert.equal(ui.node('email-form').hidden,true);assert.equal(ui.node('account-label').textContent,'我的账号');assert.equal(ui.node('email-enabled').checked,false);
});
test('explicit mailbox verification does not enable email reminders',async()=>{
 const ui=app();ui.setClient({token:'guest',request:async path=>path==='/api/email/verify'?{token:'verified',user:{id:'u',emailVerified:true}}:path==='/api/session'?{user:{id:'u',emailVerified:true},capabilities:{smtpConfigured:true}}:path==='/api/items'?{items:[]}:{enabled:false,time:'09:00',daysBefore:3,smtpConfigured:true}});ui.state.user={id:'guest'};await ui.node('verify-form').dispatch('submit');await settle();assert.equal(ui.state.user.emailVerified,true);assert.equal(ui.state.settings.enabled,false);assert.equal(ui.node('email-enabled').checked,false);
});
test('Android fresh install connects the preset and enters inventory without setup',async()=>{
 const {ui,calls}=entryApp();ui.context.nativeStatus=()=>({isNative:true});let saved;
 ui.context.setNativeConfig=async config=>{saved=config;};ui.context.window.location.hash='#account';await ui.boot();
 assert.ok(calls.some(([url,o])=>url==='https://175.178.219.223/api/session'&&o.method==='POST'));
 assert.equal(ui.context.window.location.hash,'#inventory');assert.equal(ui.node('welcome-view').hidden,true);
 assert.equal(ui.node('server-setting').hidden,true);assert.equal(saved.apiBase,'https://175.178.219.223');assert.equal(saved.token,'guest-token');
});

test('Android restart restores the same server session without creating a new inventory',async()=>{
 const {ui,calls}=entryApp();ui.context.nativeStatus=()=>({isNative:true});ui.context.getNativeConfig=async()=>({apiBase:'https://175.178.219.223',token:'saved-native'});
 await ui.boot();assert.equal(ui.getClient().token,'saved-native');assert.equal(calls.some(([,o])=>o.method==='POST'),false);assert.equal(ui.node('server-setting').hidden,true);assert.equal(ui.context.window.location.hash,'#inventory');
});

test('Android offline first launch exposes retry without server input and retries one guest creation',async()=>{
 const {ui}=entryApp();ui.context.nativeStatus=()=>({isNative:true});const RealClient=ui.context.ApiClient;let offline=true,posts=0;
 ui.context.ApiClient=class extends RealClient{constructor(options){super(options);const transport=this.fetchFn;this.fetchFn=async(url,init)=>{if(offline)throw Error('offline');if(init.method==='POST')posts++;return transport(url,init);};}};
 await ui.boot();assert.equal(ui.state.error,'网络连接失败，请重试');assert.equal(ui.node('server-setting').hidden,true);assert.equal(ui.node('welcome-view').hidden,true);
 offline=false;await ui.node('refresh').dispatch('click');assert.equal(ui.state.error,'');assert.equal(ui.state.user.id,'guest-user');assert.equal(posts,1);
});

test('production Android ignores obsolete server settings and never reuses their token',async()=>{
 const {ui,calls}=entryApp();ui.context.nativeStatus=()=>({isNative:true});ui.context.getNativeConfig=async()=>({apiBase:'https://food.example.cn',token:'old-private',notificationsEnabled:true});
 await ui.boot();assert.equal(ui.getClient().base,'https://175.178.219.223');assert.equal(ui.getClient().token,'guest-token');assert.ok(calls.every(([url])=>url.startsWith('https://175.178.219.223/')));assert.equal(ui.state.nativeEnabled,false);
 const client=ui.getClient();ui.node('server-url').value='https://another.example';await ui.node('server-form').dispatch('submit');assert.equal(ui.getClient(),client);
});

test('logout from inline account returns to welcome and clears private form drafts',async()=>{
 const ui=app();ui.setClient({base:'',token:'guest',request:async()=>({ok:true})});ui.state.user={id:'guest'};await ui.node('account-entry').dispatch('click');ui.node('email-code').value='123456';void ui.node('logout').dispatch('click');await ui.node('confirm-yes').dispatch('click');await settle();assert.equal(ui.context.window.location.hash,'#welcome');assert.equal(ui.context.document.documentElement.dataset.view,'welcome');assert.equal(ui.node('welcome-view').hidden,false);assert.equal(ui.node('email-code').value,'');
});

test('AI merges latest untouched facts while user typing no longer cancels recognition',async()=>{
 const ui=app(),pending=deferred();let signal;ui.setClient({token:'t',request:(path,options)=>{signal=options.signal;return pending.promise;}});ui.state.user={id:'u'};ui.state.capabilities.aiConfigured=true;await ui.openEditor();await attachPhoto(ui,'photo');const running=beginIdentify(ui);await settle();ui.node('field:name').value='手填牛奶';await ui.node('field:name').dispatch('input');assert.equal(signal.aborted,false);
 pending.resolve({draft:{name:'AI牛奶',expiryDate:'2026-10-28',expiryRaw:'有效期至2026-10-28',expirySource:'label'}});await running;assert.equal(ui.node('field:name').value,'手填牛奶');assert.equal(ui.node('field:expiryDate').value,'2026-10-28');assert.equal(ui.node('confirm-draft').checked,false);
});

function summaryText(ui,field){return ui.node('review-summary-list').children.find(row=>row.dataset.reviewField===field)?.children.map(child=>child.textContent||'').join(' ');}
test('manual drafts save with a pending date without a confirmation snapshot',async()=>{
 const ui=app();let payload;ui.setClient({token:'t',request:async(path,options)=>{if(options?.method==='POST'){payload=options.body;return {item:{id:'saved'}};}return path==='/api/session'?{user:{id:'u'}}:{items:[]};}});ui.state.user={id:'u'};await ui.openEditor();assert.equal(ui.node('save-food').disabled,true);assert.match(ui.node('save-status').textContent,/名称/);ui.node('field:name').value='牛奶';await ui.node('field:name').dispatch('input');assert.match(summaryText(ui,'expiryDate'),/待确认/);assert.equal(ui.node('review-check').hidden,true);assert.equal(ui.node('confirm-draft').required,false);assert.equal(ui.node('confirm-draft').disabled,true);assert.equal(ui.node('save-food').disabled,false);assert.equal(ui.node('save-status').textContent,'');await ui.node('food-form').dispatch('submit');assert.equal(payload.name,'牛奶');assert.equal(payload.expiryDate,null);assert.ok(!Object.hasOwn(payload,'fieldSources'));assert.ok(!Object.hasOwn(payload,'fields'));
});
test('silent DOM mutation after final confirmation is rejected by the submit snapshot',async()=>{
 for(const field of ['brand','barcode','expiryRaw','storageHint']){const ui=app();let calls=0;ui.setClient({token:'t',request:async()=>{calls++;}});ui.state.user={id:'u'};await ui.openEditor({id:'saved',name:'旧名称'});await confirmOnce(ui);assert.equal(ui.node('save-food').disabled,false);ui.node(`field:${field}`).value='未派发事件的修改';ui.node('confirm-draft').checked=true;await ui.node('food-form').dispatch('submit');assert.equal(calls,0,field);assert.equal(ui.node('confirm-draft').checked,false,field);assert.match(ui.node('food-error').textContent,/内容已修改/);}
});
test('silent control divergence before confirmation never authorizes saving stale canonical values',async()=>{
 const ui=app();ui.setClient({token:'t',request:()=>assert.fail('must not submit divergent controls')});ui.state.user={id:'u'};await ui.openEditor({id:'saved',name:'原名称'});ui.node('field:name').value='界面上的新名称';ui.node('confirm-draft').checked=true;await ui.node('confirm-draft').dispatch('change');assert.equal(ui.node('confirm-draft').checked,false);assert.equal(ui.node('save-food').disabled,true);assert.match(ui.node('save-status').textContent,/内容已修改/);await ui.node('food-form').dispatch('submit');assert.match(ui.node('food-error').textContent,/重新核对/);
});
test('AI bulk fill invalidates final review and summary distinguishes label evidence from user input',async()=>{
 const pending=deferred(),ui=app();ui.setClient({token:'t',request:()=>pending.promise});ui.state.user={id:'u'};ui.state.capabilities.aiConfigured=true;await ui.openEditor();ui.node('field:name').value='手填牛奶';await ui.node('field:name').dispatch('input');await confirmOnce(ui);await attachPhoto(ui,'photo');const identifying=beginIdentify(ui);await settle();assert.equal(ui.node('confirm-draft').checked,false);assert.equal(ui.node('save-status').textContent,'正在识别包装…');pending.resolve({draft:{name:'识别名称',expiryDate:'2026-10-28',expirySource:'label',expiryRaw:'有效期至 2026-10-28',quantity:1,unit:'份',location:'pantry'}});await identifying;assert.equal(ui.node('confirm-draft').checked,false);assert.equal(ui.node('save-food').disabled,true);assert.match(summaryText(ui,'name'),/手填牛奶.*用户填写/);assert.match(summaryText(ui,'expiryDate'),/2026-10-28.*包装识别.*有效期至/);assert.match(summaryText(ui,'quantity'),/默认值/);assert.match(summaryText(ui,'location'),/默认值/);
});
test('folded optional record fields retain payloads and truthful record provenance',async()=>{
 const ui=app();let payload;ui.setClient({token:'t',request:async(path,options)=>{if(options?.method==='PATCH'){payload=options.body;return {item:{id:'saved'}};}return path==='/api/session'?{user:{id:'u'}}:{items:[]};}});ui.state.user={id:'u'};
 const record={id:'saved',name:'酸奶',brand:'品牌',barcode:'6901234567892',expiryDate:'2026-10-28',expirySource:'computed',productionDate:'2026-10-01',shelfLife:{value:27,unit:'days'},productionRaw:'生产：2026-10-01',shelfLifeRaw:'27天',expiryRaw:'日期见封口',quantityRaw:'净含量 200g',storageHint:'2–6℃',openedAdvice:'尽快食用',openedAt:'2026-10-26'};await ui.openEditor(record);for(const id of ['more-product','barcode-details','more-dates','more-details','label-evidence'])assert.equal(ui.node(id).open,false,id);assert.match(summaryText(ui,'expiryDate'),/已有记录 · 系统计算.*生产日期 \+ 保质期/);assert.doesNotMatch(summaryText(ui,'expiryDate'),/包装原文/);assert.equal(ui.node('save-food').textContent,'确认修改');await confirmOnce(ui);await ui.node('food-form').dispatch('submit');for(const key of ['brand','barcode','productionRaw','shelfLifeRaw','expiryRaw','quantityRaw','storageHint','openedAdvice','openedAt'])assert.equal(payload[key],record[key],key);assert.deepEqual(payload.shelfLife,record.shelfLife);
});
test('summary buttons focus actual fields and folded targets open all ancestor details',async()=>{
 const ui=app();ui.setClient({token:'t'});ui.state.user={id:'u'};await ui.openEditor();let focused='',scrolled=false;ui.node('field:quantity').focus=()=>focused='quantity';ui.node('field:quantity').scrollIntoView=()=>scrolled=true;await ui.node('review-summary-list').children.find(row=>row.dataset.reviewField==='quantity').dispatch('click');assert.equal(focused,'quantity');assert.equal(scrolled,true);
 const inner={open:false,parentElement:{closest:()=>outer}},outer={open:false,parentElement:null};ui.node('field:productionDate').closest=()=>inner;ui.node('field:productionDate').focus=()=>focused='productionDate';ui.focusEditorField('productionDate');assert.equal(inner.open,true);assert.equal(outer.open,true);assert.equal(focused,'productionDate');
});
test('saving failure retains fields provenance photo and clear status for retry',async()=>{
 const ui=app();ui.setClient({token:'t',request:async()=>{throw Object.assign(new Error('服务端拒绝本次修改，请核对'),{status:422});}});ui.state.user={id:'u'};await ui.openEditor({id:'saved',name:'旧食品'});ui.node('field:name').value='用户修改';await ui.node('field:name').dispatch('input');await attachPhoto(ui,'private-photo');await confirmOnce(ui);await ui.node('food-form').dispatch('submit');assert.equal(ui.node('field:name').value,'用户修改');assert.equal(ui.state.fieldSources.name.channel,'user');assert.equal(ui.state.photos.at(-1)?.imageDataUrl,'private-photo');assert.match(ui.node('food-error').textContent,/服务端拒绝/);assert.match(ui.node('save-status').textContent,/上次保存未完成/);assert.equal(ui.node('save-food').disabled,false);
});
test('editor markup has only final confirmation and keeps all optional controls mounted',async()=>{
 const html=await readFile(new URL('../public/index.html',import.meta.url),'utf8'),editor=html.slice(html.indexOf('<dialog id="editor-dialog"'),html.indexOf('</dialog>',html.indexOf('<dialog id="editor-dialog"')));assert.equal((editor.match(/type="checkbox"/g)||[]).length,1);assert.ok(!/id="check-(name|dates|quantity|storage)"/.test(editor));assert.ok(!editor.includes('supplement-'));assert.ok(editor.includes('我已核对以上信息，不确定的日期已留空。'));for(const name of ['brand','barcode','productionDate','shelfLifeValue','expiryRaw','productionRaw','shelfLifeRaw','quantityRaw','storageHint','openedAdvice','openedAt'])assert.ok(editor.includes(`name="${name}"`),name);assert.ok(editor.includes('识别需上传照片至阿里云百炼'));assert.ok(editor.includes('id="save-status"'));
});
test('cancelled upload restores keyboard focus only to its current editor',async()=>{
 for(const replace of [false,true]){const ui=app();ui.setClient({token:'t',request:()=>assert.fail('cancel must not upload')});ui.state.user={id:'u'};ui.state.capabilities.aiConfigured=true;await ui.openEditor();await attachPhoto(ui,'photo');let restored=0;ui.node('identify').focus=()=>restored++;const body={};ui.context.document.body=body;ui.context.document.activeElement=body;const pending=ui.node('identify').dispatch('click');if(replace){const leaving=ui.node('editor-cancel').dispatch('click');await ui.node('unsaved-yes').dispatch('click');await leaving;await ui.openEditor();}await ui.node('confirm-no').dispatch('click');await pending;for(const timer of ui.timers.values())if(timer.ms===0)timer.fn();assert.equal(restored,replace?0:1);}
});
test('a retained snapshot cannot authorize submission while the visible final checkbox is unchecked',async()=>{
 const ui=app();ui.setClient({token:'t',request:()=>assert.fail('unchecked confirmation must not submit')});ui.state.user={id:'u'};await ui.openEditor({id:'saved',name:'食品'});await confirmOnce(ui);ui.node('confirm-draft').checked=false;await ui.node('food-form').dispatch('submit');assert.match(ui.node('food-error').textContent,/勾选确认/);assert.equal(ui.node('save-food').disabled,true);
});

test('editing retains every saved reference despite preview failure and uploads only added photos',async()=>{
 const ui=app();let payload;ui.setClient({token:'t',photo:async()=>{throw Error('offline');},request:async(path,options)=>{if(options?.method==='PATCH'){payload=options.body;throw Error('keep editor');}return {};}});ui.state.user={id:'u'};await ui.openEditor({id:'saved',name:'包装',hasPhoto:true,photos:[{id:'p1'},{id:'p2'}],photoRevision:7});assert.equal(ui.state.photos.length,2);ui.context.createImageBitmap=async()=>bitmap('added');ui.node('camera-input').files=[file];await ui.node('camera-input').dispatch('change');await confirmOnce(ui);await ui.node('food-form').dispatch('submit');assert.deepEqual(payload.photos,[{id:'p1'},{id:'p2'},{imageDataUrl:'added'}]);assert.equal(payload.photoRevision,7);assert.equal(payload.imageDataUrl,undefined);
});
test('deleting a saved thumbnail invalidates review and persists only remaining references',async()=>{
 const ui=app();let payload;ui.setClient({token:'t',photo:async()=>new Blob(['fake']),request:async(path,options)=>{payload=options.body;throw Error('retain');}});ui.state.user={id:'u'};await ui.openEditor({id:'saved',name:'食品',photos:[{id:'p1'},{id:'p2'}],photoRevision:2});await confirmOnce(ui);await ui.node('photo-thumbnails').children[0].children.at(-1).dispatch('click');assert.equal(ui.node('confirm-draft').checked,false);assert.equal(ui.state.photos.length,1);await confirmOnce(ui);await ui.node('food-form').dispatch('submit');assert.deepEqual(payload.photos,[{id:'p2'}]);
});
test('one consent covers all photos and repeated identify clicks do not dismiss or duplicate it',async()=>{
 const ui=app();let payload,calls=0;ui.setClient({token:'t',request:async(path,options)=>{calls++;payload=options.body;return {draft:{name:'食品'}};}});ui.state.user={id:'u'};ui.state.capabilities.aiConfigured=true;await ui.openEditor();ui.context.createImageBitmap=async f=>bitmap(f.image);ui.node('photo-input').files=[{...file,image:'one'},{...file,image:'two'}];await ui.node('photo-input').dispatch('change');const first=ui.node('identify').dispatch('click');await ui.node('identify').dispatch('click');assert.equal(calls,0);assert.match(ui.node('confirm-message').textContent,/2 张照片.*阿里云百炼/);await ui.node('confirm-yes').dispatch('click');await first;assert.equal(calls,1);assert.deepEqual(payload.imageDataUrls,['one','two']);
});
test('multi-select failures and duplicate compressed photos preserve all successful additions',async()=>{
 const ui=app();ui.setClient({token:'t'});ui.state.user={id:'u'};await ui.openEditor();ui.context.createImageBitmap=async f=>bitmap(f.image);ui.node('photo-input').files=[{...file,image:'one'},{type:'bad',size:1},{...file,image:'one'},{...file,image:'two'}];await ui.node('photo-input').dispatch('change');assert.deepEqual(ui.state.photos.map(p=>p.imageDataUrl),['one','two']);assert.match(ui.node('food-error').textContent,/JPEG/);assert.equal(ui.state.photoPending,false);
});
test('queued preparation from an old editor cannot add photos into a replacement editor',async()=>{
 const ui=app(),pending=deferred();ui.setClient({token:'t'});ui.state.user={id:'u'};await ui.openEditor();ui.context.createImageBitmap=()=>pending.promise;ui.node('photo-input').files=[file,file];const preparing=ui.node('photo-input').dispatch('change');await settle();await ui.openEditor();pending.resolve(bitmap('private-old'));await preparing;assert.deepEqual(ui.state.photos,[]);assert.equal(ui.state.photoPending,false);
});

test('saved photos can be identified again without uploading preview blobs',async()=>{
 const ui=app();let payload;ui.setClient({token:'t',photo:async()=>new Blob(['private']),request:async(path,options)=>{payload=options.body;return {draft:{}};}});ui.state.user={id:'u'};ui.state.capabilities.aiConfigured=true;await ui.openEditor({id:'saved',name:'食品',photos:[{id:'a'},{id:'b'}],photoRevision:3});await beginIdentify(ui);assert.deepEqual(payload,{itemId:'saved',photos:[{id:'a'},{id:'b'}],photoRevision:3});assert.ok(!JSON.stringify(payload).includes('blob:'));
});
test('six selected photos keep the first five and explain the limit',async()=>{
 const ui=app();ui.setClient({token:'t'});ui.state.user={id:'u'};await ui.openEditor();ui.context.createImageBitmap=async f=>bitmap(f.image);ui.node('photo-input').files=Array.from({length:6},(_,i)=>({...file,image:String(i)}));await ui.node('photo-input').dispatch('change');assert.equal(ui.state.photos.length,5);assert.match(ui.node('food-error').textContent,/最多.*5/);assert.equal(ui.state.photoPending,false);
});

test('retained previews finish after appending while removed pending previews stay absent',async()=>{
 const ui=app(),first=deferred(),second=deferred();ui.setClient({token:'t',photo:async(id,photoId)=>photoId==='a'?first.promise:second.promise});ui.state.user={id:'u'};const opening=ui.openEditor({id:'saved',name:'食品',photos:[{id:'a'},{id:'b'}],photoRevision:'r'});ui.context.createImageBitmap=async()=>bitmap('added');ui.node('photo-input').files=[file];await ui.node('photo-input').dispatch('change');await ui.node('photo-thumbnails').children[1].children.at(-1).dispatch('click');first.resolve(new Blob(['a']));second.resolve(new Blob(['b']));await opening;assert.equal(ui.state.photos.length,2);assert.ok(ui.state.photos[0].preview?.startsWith('blob:'));assert.equal(ui.state.photos.some(p=>p.id==='b'),false);assert.equal(ui.node('photo-thumbnails').children.length,2);
});

test('thumbnail delete controls unlock after preparation without replacing the focused control',async()=>{
 const ui=app(),pending=deferred();ui.setClient({token:'t'});ui.state.user={id:'u'};await ui.openEditor();ui.context.createImageBitmap=async()=>bitmap('one');ui.node('photo-input').files=[file];await ui.node('photo-input').dispatch('change');const remove=ui.node('photo-thumbnails').children[0].children.at(-1);assert.equal(remove.disabled,false);ui.context.createImageBitmap=()=>pending.promise;ui.node('photo-input').files=[file];const preparing=ui.node('photo-input').dispatch('change');assert.equal(remove.disabled,true);pending.resolve(bitmap('one'));await preparing;assert.equal(ui.node('photo-thumbnails').children[0].children.at(-1),remove);assert.equal(remove.disabled,false);
});

test('AI production date displays explicit pending review status',async()=>{
 const ui=app();ui.setClient({token:'t',request:async()=>({draft:{productionDate:'2026-10-06',productionRaw:'20261006'}})});ui.state.user={id:'u'};ui.state.capabilities.aiConfigured=true;await ui.openEditor();await attachPhoto(ui,'photo');await beginIdentify(ui);assert.match(ui.node('production-date-status').textContent,/AI 草稿.*待核对/);
});

test('uncertain photo create adopts saved revision while preserving newly prepared photos',async()=>{
 const ui=app();let patch;ui.setClient({base:'',token:'t',request:async(path,options)=>{if(options?.method==='POST')throw Error('connection lost');if(path.includes('/requests/'))return {item:{id:'saved',name:'食品',photos:[{id:'stored'}],photoRevision:'revision-2'}};if(options?.method==='PATCH'){patch=options.body;throw Object.assign(Error('keep editor'),{status:422});}return {};}});ui.state.user={id:'u'};await ui.openEditor();ui.node('field:name').value='食品';ui.context.createImageBitmap=async()=>bitmap('new');ui.node('photo-input').files=[file];await ui.node('photo-input').dispatch('change');await confirmOnce(ui);await ui.node('food-form').dispatch('submit');assert.equal(ui.state.photoRevision,'revision-2');assert.equal(ui.state.photos[0].imageDataUrl,'new');await confirmOnce(ui);await ui.node('food-form').dispatch('submit');assert.equal(patch.photoRevision,'revision-2');assert.deepEqual(patch.photos,[{imageDataUrl:'new'}]);
});

test('reload reconciliation restores saved photo references and previews in its editor only',async()=>{
 const storage=new Map(),first=app(storage);first.setClient({base:'',token:'t',request:async()=>{throw Object.assign(Error('unknown'),{status:503});}});first.state.user={id:'u'};await first.openEditor();first.node('field:name').value='食品';await confirmOnce(first);await first.node('food-form').dispatch('submit');
 const ui=app(storage);ui.setClient({base:'',token:'t',photo:async()=>new Blob(['private']),request:async()=>({item:{id:'saved',name:'食品',hasPhoto:true,photos:[{id:'stored'}],photoRevision:'r'}})});ui.state.user={id:'u'};await ui.openEditor();await settle();assert.equal(ui.state.photoRevision,'r');assert.equal(ui.state.photos[0].id,'stored');assert.ok(ui.state.photos[0].preview.startsWith('blob:'));assert.equal(ui.state.photosChanged,false);
});

test('conflicted expiry pending state saves without a hidden form control or calculation promise',async()=>{
 const ui=app();let payload;ui.setClient({token:'t',request:async(path,options)=>{payload=options.body;throw Object.assign(Error('keep editor'),{status:422});}});ui.state.user={id:'u'};await ui.openEditor({id:'saved',name:'食品',expiryPending:true,expiryRaw:'两张照片日期冲突',productionDate:'2026-10-06',shelfLife:{value:30,unit:'days'}});assert.match(ui.node('date-preview').textContent,/有冲突.*暂不自动计算/);assert.doesNotMatch(ui.node('date-preview').textContent,/保存后.*服务器.*计算/);assert.equal(ui.node('field:expiryPending').value,'');await confirmOnce(ui);assert.equal(ui.node('save-food').disabled,false);await ui.node('food-form').dispatch('submit');assert.equal(payload.expiryPending,true);assert.equal(payload.expiryDate,null);
});
function voicePlatform(){const sessions=[];class SpeechRecognition{constructor(){sessions.push(this);}start(){}abort(){this.aborted=true;}}return {sessions,SpeechRecognition,isSecureContext:true};}
function voiceResult(text){return {results:[Object.assign([{transcript:text}],{isFinal:true})]};}
test('voice food input requires consent and a differing existing name needs explicit adoption',async()=>{
 const platform=voicePlatform(),ui=app(new Map(),platform);ui.setClient({token:'current',request:()=>{throw Error('voice must not request server');}});ui.state.user={id:'current'};await ui.openEditor({name:'原味',brand:'原品牌',expiryDate:'2026-11-11',quantity:2,location:'fridge'});ui.node('confirm-draft').checked=true;
 const pending=ui.node('voice-name').dispatch('click');assert.equal(platform.sessions.length,0);assert.equal(ui.node('confirm-dialog').open,true);await ui.node('confirm-yes').dispatch('click');await pending;
 assert.equal(platform.sessions.length,1);platform.sessions[0].onstart();platform.sessions[0].onresult(voiceResult('牛奶'));
 assert.equal(ui.node('field:name').value,'原味');await voiceChoice(ui,'采用语音的食品名称').dispatch('click');assert.equal(ui.readDraft().name,'牛奶');assert.equal(ui.node('confirm-draft').checked,false);assert.equal(ui.node('field:expiryDate').value,'2026-11-11');assert.equal(ui.node('field:quantity').value,'2');assert.equal(ui.node('field:location').value,'fridge');assert.equal(ui.node('field:brand').value,'原品牌');assert.ok(platform.sessions[0].aborted);
});
async function beginVoice(ui,key='name'){const pending=ui.node(`voice-${key}`).dispatch('click');await ui.node(key==='search'?'search-voice-yes':'confirm-yes').dispatch('click');await pending;}
function voiceChoice(ui,label){const button=ui.node('voice-results').children.flatMap(row=>row.children||[]).find(node=>node.textContent===label);assert.ok(button,`missing ${label}`);return button;}
test('post-OCR food microphone parses all explicit facts using device day without overwriting the name with a sentence',async()=>{
 const platform=voicePlatform(),ui=app(new Map(),platform);const now=new Date(2026,9,31,12).valueOf();ui.context.Date=class extends Date{constructor(...args){super(...(args.length?args:[now]));}};
 ui.setClient({token:'t',request:async path=>{assert.equal(path,'/api/identify');return {draft:{name:'酸奶',category:'dairy'}};}});ui.state.user={id:'u'};ui.state.today='2020-01-01';ui.state.capabilities.aiConfigured=true;await ui.openEditor();await attachPhoto(ui,'photo');await beginIdentify(ui);
 await beginVoice(ui);platform.sessions[0].onresult(voiceResult('三盒酸奶放冰箱，五天后过期'));
 assert.equal(ui.readDraft().name,'酸奶');assert.equal(ui.readDraft().quantity,3);assert.equal(ui.readDraft().unit,'盒');assert.equal(ui.readDraft().location,'fridge');assert.equal(ui.readDraft().expiryDate,'2026-11-05');assert.equal(ui.node('confirm-draft').checked,false);assert.equal(ui.state.photos.at(-1)?.imageDataUrl,'photo');assert.equal(ui.state.items.length,0);
});
test('home generation and editor food speech use identical parsing and merge results',async()=>{
 const text='牛奶两瓶明天过期',homeUi=app(),platform=voicePlatform(),editorUi=app(new Map(),platform),now=new Date(2026,9,31,12).valueOf();
 for(const ui of [homeUi,editorUi]){ui.context.Date=class extends Date{constructor(...args){super(...(args.length?args:[now]));}};ui.setClient({token:'t',request:()=>assert.fail('speech parsing must not call a service')});ui.state.user={id:'u'};ui.state.today='2020-01-01';}
 homeUi.node('home-voice-text').value=text;await homeUi.node('generate-voice-draft').dispatch('click');await editorUi.openEditor();await beginVoice(editorUi);platform.sessions[0].onresult(voiceResult(text));
 assert.deepEqual(homeUi.readDraft(),editorUi.readDraft());assert.equal(homeUi.readDraft().expiryDate,'2026-11-01');assert.equal(editorUi.node('field:quantity').value,'2');assert.match(editorUi.node('date-preview').textContent,/剩余 1 天/);assert.match(summaryText(editorUi,'expiryDate'),/语音补充.*待核对/);
});
test('spoken pending-date summary and confirmed inventory date do not masquerade as packaging facts',async()=>{
 const ui=app();ui.setClient({token:'t'});ui.state.user={id:'u'};ui.node('home-voice-text').value='麻薯可以放个两三天';await ui.node('generate-voice-draft').dispatch('click');assert.match(summaryText(ui,'expiryDate'),/语音日期不明确/);assert.equal(ui.readDraft().expiryDate,null);await discardEditor(ui);
 ui.state.loading=false;ui.state.items=[{id:'milk',name:'牛奶',status:'soon',daysLeft:1,expiryDate:'2026-11-01',expirySource:'manual',quantity:2,unit:'瓶'}];ui.render();const flatten=node=>[node.textContent,...node.children.map(flatten)].filter(Boolean).join(' ');assert.match(flatten(ui.node('upcoming-list')),/用户确认到期/);assert.doesNotMatch(flatten(ui.node('upcoming-list')),/包装到期/);
});
test('spoken date conflict is selectable and saved only after final confirmation, retaining manual quantity and label text',async()=>{
 const platform=voicePlatform(),ui=app(new Map(),platform),now=new Date(2026,9,31,12).valueOf();let payload,saved;
 ui.context.Date=class extends Date{constructor(...args){super(...(args.length?args:[now]));}};
 ui.setClient({token:'t',request:async(path,options)=>{if(options?.method==='PATCH'){payload=options.body;saved={id:'a',...payload};return {item:saved};}return path==='/api/session'?{user:{id:'u'}}:path==='/api/items'?{items:[saved]}:{};}});ui.state.user={id:'u'};
 await ui.openEditor({id:'a',name:'麻薯',expiryDate:'2026-11-10',expirySource:'label',expiryRaw:'包装到期日2026-11-10',productionDate:'2026-10-06',photos:[{id:'kept-photo'}]});ui.node('field:quantity').value='4';await ui.node('field:quantity').dispatch('input');
 await beginVoice(ui);platform.sessions[0].onresult(voiceResult('麻薯两袋明天过期'));assert.equal(payload,undefined);assert.equal(ui.readDraft().expiryDate,'2026-11-10');assert.equal(ui.readDraft().quantity,4);
 await voiceChoice(ui,'保留已有数量与单位').dispatch('click');await voiceChoice(ui,'采用语音的到期日期').dispatch('click');assert.equal(ui.node('field:expiryDate').value,'2026-11-01');assert.equal(ui.readDraft().expiryPending,false);assert.equal(ui.readDraft().expirySource,'manual');assert.equal(ui.readDraft().expiryRaw,'包装到期日2026-11-10');assert.equal(ui.readDraft().productionDate,'2026-10-06');
 await ui.node('food-form').dispatch('submit');assert.equal(payload,undefined);await confirmOnce(ui);await ui.node('food-form').dispatch('submit');assert.equal(payload.expiryDate,'2026-11-01');assert.equal(payload.expirySource,'manual');assert.equal(payload.quantity,4);assert.equal(payload.photos,undefined);assert.equal(ui.state.items[0].expiryDate,'2026-11-01');
});
test('post-photo vague speech retains packaging facts and stale conflict buttons cannot overwrite manual edits',async()=>{
 const platform=voicePlatform(),ui=app(new Map(),platform);ui.setClient({token:'t'});ui.state.user={id:'u'};await ui.openEditor({id:'a',name:'麻薯',expiryDate:'2026-11-08',expirySource:'label',photos:[{id:'p1'}]});
 await beginVoice(ui);platform.sessions[0].onresult(voiceResult('麻薯可以放个两三天'));assert.equal(ui.readDraft().name,'麻薯');assert.equal(ui.readDraft().expiryDate,'2026-11-08');assert.equal(ui.readDraft().shelfLife,null);assert.match(ui.node('draft-notice').textContent,/2–3天/);assert.equal(ui.state.photos[0].id,'p1');
 await beginVoice(ui);platform.sessions[1].onresult(voiceResult('牛奶'));const old=voiceChoice(ui,'采用语音的食品名称');ui.node('field:name').value='用户最后修改';await ui.node('field:name').dispatch('input');await old.dispatch('click');assert.equal(ui.readDraft().name,'用户最后修改');assert.equal(ui.node('voice-results').hidden,true);
});
test('speech cannot project over a pending unsynchronized manual control value',async()=>{
 const platform=voicePlatform(),ui=app(new Map(),platform);ui.setClient({token:'t'});ui.state.user={id:'u'};await ui.openEditor({name:'酸奶'});await beginVoice(ui);ui.node('field:quantity').value='9';platform.sessions[0].onresult(voiceResult('酸奶两盒明天过期'));
 assert.equal(ui.node('field:quantity').value,'9');assert.equal(ui.node('field:name').value,'酸奶');assert.equal(ui.readDraft().expiryDate,null);assert.match(ui.node('draft-notice').textContent,/尚未同步.*未覆盖/);
});
test('speech preserves even default values that the user has already finally verified',async()=>{
 const platform=voicePlatform(),ui=app(new Map(),platform);ui.setClient({token:'t'});ui.state.user={id:'u'};await ui.openEditor(null,true);ui.node('field:name').value='牛奶';await ui.node('field:name').dispatch('input');await confirmOnce(ui);assert.ok(ui.state.confirmedSnapshot);
 await beginVoice(ui);platform.sessions[0].onresult(voiceResult('牛奶两瓶明天过期'));assert.equal(ui.readDraft().quantity,1);assert.equal(ui.readDraft().unit,'份');assert.equal(ui.readDraft().expiryDate,null);assert.equal(ui.node('confirm-draft').checked,false);assert.ok(voiceChoice(ui,'采用语音的数量与单位'));assert.ok(voiceChoice(ui,'采用语音的到期日期'));
});
test('starting packaging identification immediately cancels microphone and late text',async()=>{
 const platform=voicePlatform(),ui=app(new Map(),platform);ui.setClient({token:'current'});ui.state.user={id:'current'};await ui.openEditor({name:'原名'});await beginVoice(ui);const session=platform.sessions[0];await ui.node('identify').dispatch('click');assert.ok(session.aborted);session.onresult(voiceResult('迟到的名字'));assert.equal(ui.node('field:name').value,'原名');
});
test('voice privacy decline and unsupported device never activate microphone',async()=>{
 const platform=voicePlatform(),ui=app(new Map(),platform);ui.setClient({token:'current'});ui.state.user={id:'current'};await ui.openEditor();const pending=ui.node('voice-name').dispatch('click');await ui.node('confirm-no').dispatch('click');await pending;assert.equal(platform.sessions.length,0);assert.match(ui.node('voice-name-status').textContent,/取消/);
 const unsupported=app();unsupported.setClient({token:'current'});unsupported.state.user={id:'current'};await unsupported.openEditor();await unsupported.node('voice-name').dispatch('click');assert.match(unsupported.node('voice-name-status').textContent,/手动输入/);assert.equal(unsupported.node('confirm-dialog').open,false);
});
test('voice search uses existing debounce and never saves or calls AI',async()=>{
 const platform=voicePlatform(),ui=app(new Map(),platform);ui.state.loading=false;ui.setClient({token:'current',request:()=>assert.fail('unexpected network')});ui.state.user={id:'current'};
 await beginVoice(ui,'search');platform.sessions[0].onresult(voiceResult('牛奶'));assert.equal(ui.node('search').value,'牛奶');const delay=[...ui.timers.values()].find(t=>t.ms===200);assert.ok(delay);delay.fn();assert.equal(ui.state.query,'牛奶');assert.equal(ui.state.items.length,0);
});
test('home microphone transcribes into editable original text; generation opens an unconfirmed draft without saving',async()=>{
 const platform=voicePlatform(),ui=app(new Map(),platform);ui.setClient({token:'current',request:()=>assert.fail('unexpected save or packaging identify')});ui.state.user={id:'current'};
 const pending=ui.node('voice-entry').dispatch('click');for(let i=0;i<4;i++)await Promise.resolve();
 assert.equal(ui.node('editor-dialog').open,false);assert.equal(ui.node('confirm-dialog').open,true);assert.equal(platform.sessions.length,0);
 await ui.node('confirm-yes').dispatch('click');await pending;platform.sessions[0].onresult(voiceResult('苹果，两袋'));
 assert.equal(ui.node('home-voice-text').value,'苹果，两袋');assert.equal(ui.node('editor-dialog').open,false);assert.equal(ui.node('generate-voice-draft').disabled,false);
 await ui.node('generate-voice-draft').dispatch('click');
 assert.equal(ui.node('field:name').value,'苹果');assert.equal(ui.node('field:quantity').value,'2');assert.equal(ui.node('field:unit').value,'袋');assert.equal(ui.node('field:expiryDate').value,'');assert.equal(ui.node('confirm-draft').checked,false);assert.equal(ui.node('save-food').disabled,true);assert.equal(ui.node('editor-dialog').open,true);assert.equal(ui.state.items.length,0);
});
test('home retains original speech and uncertain quantity while a clear relative date uses the device day',async()=>{
 const ui=app();ui.setClient({token:'current',request:()=>assert.fail('unexpected request')});ui.state.user={id:'current'};ui.state.loading=false;
 const now=new Date(2026,9,31,12).valueOf();ui.context.Date=class extends Date{constructor(...args){super(...(args.length?args:[now]));}};
 ui.node('home-voice-text').value='牛奶，两瓶或三瓶，明天到期';await ui.node('home-voice-text').dispatch('input');ui.render();assert.equal(ui.node('home-voice-text').value,'牛奶，两瓶或三瓶，明天到期');
 await ui.node('generate-voice-draft').dispatch('click');assert.equal(ui.node('field:name').value,'牛奶');assert.equal(ui.node('field:quantity').value,'1');assert.equal(ui.node('field:expiryDate').value,'2026-11-01');assert.equal(ui.readDraft().expiryPending,false);assert.equal(ui.readDraft().expiryRaw,'明天到期');assert.equal(ui.node('confirm-draft').checked,false);
 ui.clearPrivateViews();assert.equal(ui.node('home-voice-text').value,'');assert.equal(ui.node('upcoming-list').children.length,0);
});
test('home microphone late result after leaving inventory is ignored and unknown date never enters upcoming',async()=>{
 const platform=voicePlatform(),ui=app(new Map(),platform);ui.setClient({token:'t'});ui.state.user={id:'u'};ui.state.loading=false;
 const pending=ui.node('voice-entry').dispatch('click');await ui.node('confirm-yes').dispatch('click');await pending;ui.openSettings();platform.sessions[0].onresult(voiceResult('迟到牛奶'));assert.equal(ui.node('home-voice-text').value,'');
 ui.state.items=[{id:'pending',name:'待确认',status:'unknown',expiryDate:'2026-01-01'},{id:'today',name:'牛奶',status:'today',quantity:2,unit:'瓶',daysLeft:0,expiryDate:'2026-10-28'}];ui.render();assert.equal(ui.node('upcoming-count').textContent,1);assert.equal(ui.node('upcoming-list').children.length,1);assert.equal(ui.node('scope-count').textContent,2);
});
test('upcoming preview and inventory share a private thumbnail request within one render',()=>{
 const ui=app();let calls=0;ui.setClient({token:'t',photo:()=>{calls++;return new Promise(()=>{});}});ui.state.user={id:'u'};ui.state.loading=false;ui.state.items=[{id:'photo',name:'照片记录',status:'today',hasPhoto:true,quantity:1,unit:'盒',daysLeft:0}];ui.render();assert.equal(calls,1);assert.equal(ui.node('upcoming-list').children.length,1);ui.clearPrivateViews();
});
test('overview shortcuts retain search and location while view all clears every condition',async()=>{
 const ui=app();ui.setClient({token:'t'});ui.state.user={id:'u'};ui.state.loading=false;ui.state.query='牛奶';ui.state.location='fridge';ui.state.filter='unknown';ui.node('search').value='牛奶';ui.node('location').value='fridge';ui.state.items=[{id:'milk',name:'牛奶',location:'fridge',status:'today',quantity:2,unit:'瓶',daysLeft:0},{id:'pending',name:'牛奶粉',location:'fridge',status:'unknown'},{id:'bread',name:'面包',location:'freezer',status:'today'}];ui.render();
 assert.equal(ui.node('scope-count').textContent,2);assert.equal(ui.node('inventory-count').textContent,1);assert.equal(ui.node('count-all').textContent,2);assert.equal(ui.node('count-soon').textContent,1);assert.equal(ui.node('count-unknown').textContent,1);assert.equal(ui.node('upcoming-count').textContent,1);assert.equal(ui.node('upcoming-list').children[0].className,'upcoming-row');assert.equal(ui.node('side-count').textContent,3);
 await ui.node('upcoming-all').dispatch('click');assert.equal(ui.state.query,'牛奶');assert.equal(ui.state.location,'fridge');assert.equal(ui.state.filter,'upcoming');assert.equal(ui.node('inventory').children.length,1);assert.equal(ui.node('inventory').children[0].dataset.itemId,'milk');
 await ui.node('overview-all').dispatch('click');assert.equal(ui.state.query,'');assert.equal(ui.state.location,'all');assert.equal(ui.state.filter,'all');assert.equal(ui.node('inventory-count').textContent,3);
});

test('stat card clicks select upcoming and opened inventory and announce the active scope',async()=>{
 const ui=app();ui.state.loading=false;ui.state.items=[{id:'today',name:'牛奶',status:'today'},{id:'opened',name:'酸奶',status:'later',openedAt:'2026-11-14'},{id:'expired',name:'面包',status:'expired'}];ui.render();
 await ui.node('stat-upcoming').dispatch('click');
 assert.equal(ui.state.filter,'upcoming');assert.equal(ui.node('inventory').children[0].dataset.itemId,'today');assert.equal(ui.node('scope-count').textContent,3);assert.equal(ui.node('stat-upcoming').getAttribute('aria-pressed'),'true');assert.match(ui.node('active-filter-label').textContent,/即将到期/);
 await ui.node('stat-opened').dispatch('click');
 assert.equal(ui.state.filter,'opened');assert.equal(ui.node('inventory').children[0].dataset.itemId,'opened');assert.equal(ui.node('stat-upcoming').getAttribute('aria-pressed'),'false');assert.match(ui.node('active-filter-label').textContent,/已开封/);
});

test('clear filters resets search, location and shortcut together and cancels a queued search',async()=>{
 const ui=app();ui.state.loading=false;ui.state.query='牛奶';ui.node('search').value='面包';ui.state.location='fridge';ui.node('location').value='fridge';ui.state.filter='opened';await ui.node('search').dispatch('input');ui.render();
 assert.equal(ui.node('active-filters').hidden,false);
 await ui.node('clear-filters').dispatch('click');
 assert.equal(ui.state.query,'');assert.equal(ui.state.location,'all');assert.equal(ui.state.filter,'all');assert.equal(ui.node('search').value,'');assert.equal(ui.node('location').value,'all');assert.equal(ui.node('active-filters').hidden,true);assert.equal([...ui.timers.values()].some(timer=>timer.ms===200),false);
});
for(const change of ['manual','cleared','photos','confirmation','saving','identifying'])test(`voice generation cannot replace editor changes during pending-create lookup: ${change}`,async()=>{
 const storage=new Map([['shiji.pendingCreate::current','c56a4180-65aa-42ec-a945-5fd21dec0538']]),ui=app(storage),lookup=deferred();ui.setClient({token:'current',request:()=>lookup.promise});ui.state.user={id:'current'};ui.node('home-voice-text').value='牛奶，两瓶';await ui.node('home-voice-text').dispatch('input');const pending=ui.node('generate-voice-draft').dispatch('click');assert.equal(ui.node('editor-dialog').open,true);
 if(change==='manual'||change==='cleared'){ui.node('field:name').value='用户手填苹果';await ui.node('field:name').dispatch('input');ui.node('field:quantity').value='5';await ui.node('field:quantity').dispatch('input');if(change==='cleared'){ui.node('field:name').value='';await ui.node('field:name').dispatch('input');}}
 if(change==='photos')ui.state.photoVersion++;if(change==='confirmation'){ui.node('confirm-draft').checked=true;await ui.node('confirm-draft').dispatch('change');}if(change==='saving')ui.state.savePending='saving';if(change==='identifying')ui.state.identifyPending='identifying';
 const before=ui.readDraft();lookup.reject(Object.assign(Error('missing'),{status:404}));await pending;assert.deepEqual(ui.readDraft(),before);assert.match(ui.node('draft-notice').textContent,/已更新.*未覆盖/);
});
for(const change of ['cancel','manual','close','account','background','pagehide','replace-editor'])test(`voice late result cannot fill after ${change}`,async()=>{
 const platform=voicePlatform(),ui=app(new Map(),platform);ui.setClient({token:'current'});ui.state.user={id:'current'};await ui.openEditor({name:'原名'});await beginVoice(ui);const session=platform.sessions[0];
 if(change==='cancel')await ui.node('voice-name').dispatch('click');
 if(change==='manual'){ui.node('field:name').value='手动修改';await ui.node('field:name').dispatch('input');}
 if(change==='close')ui.node('editor-dialog').close();
 if(change==='account')ui.clearPrivateViews();
 if(change==='background'){ui.context.document.visibilityState='hidden';ui.documentEvents.visibilitychange();}
 if(change==='pagehide')ui.windowEvents.pagehide();
 if(change==='replace-editor')await ui.openEditor({name:'新记录'});
 const before=ui.node('field:name').value;assert.ok(session.aborted);session.onresult(voiceResult('错误覆盖'));assert.equal(ui.node('field:name').value,before);
});
test('voice can replace text selection, respects length limit and permission denial preserves draft',async()=>{
 const platform=voicePlatform(),ui=app(new Map(),platform);ui.setClient({token:'current'});ui.state.user={id:'current'};await ui.openEditor({brand:'原品牌',name:'牛奶'});ui.node('field:brand').selectionStart=0;ui.node('field:brand').selectionEnd=1;await beginVoice(ui,'brand');platform.sessions[0].onresult(voiceResult('新'));assert.equal(ui.readDraft().brand,'新品牌');
 const longPlatform=voicePlatform(),long=app(new Map(),longPlatform);long.setClient({token:'current'});long.state.user={id:'current'};await long.openEditor({name:'原名'});long.node('field:name').maxLength=100;await beginVoice(long);longPlatform.sessions[0].onresult(voiceResult('长'.repeat(101)));assert.equal(long.readDraft().name,'原名');assert.match(long.node('voice-name-status').textContent,/超过 100/);
 const deniedPlatform=voicePlatform(),denied=app(new Map(),deniedPlatform);denied.setClient({token:'current'});denied.state.user={id:'current'};await denied.openEditor({name:'原名'});await beginVoice(denied);deniedPlatform.sessions[0].onerror({error:'not-allowed'});assert.equal(denied.readDraft().name,'原名');assert.match(denied.node('voice-name-status').textContent,/权限/);assert.equal(denied.node('voice-name').disabled,false);
});
for(const navigation of ['skip-main','same-inventory'])test(`search voice stops immediately on ${navigation} navigation`,async()=>{
 const platform=voicePlatform(),ui=app(new Map(),platform);ui.state.loading=false;ui.setClient({token:'current'});ui.state.user={id:'current'};await beginVoice(ui,'search');const session=platform.sessions[0];
 if(navigation==='skip-main'){ui.context.window.location.hash='#main';await ui.windowEvents.hashchange();}else await ui.node('nav-pantry').dispatch('click');assert.ok(session.aborted);session.onresult(voiceResult('迟到搜索'));assert.equal(ui.node('search').value,'');
});
test('compact photo area retains upload consent, warnings and visible asynchronous feedback',async()=>{
 const ui=app();let calls=0;ui.setClient({token:'current',request:async path=>{if(path==='/api/identify'){calls++;return {draft:{name:'牛奶',confidence:'low'},warnings:['日期不清楚','请补拍封口']};}return {};}});ui.state.user={id:'current'};ui.state.capabilities.aiConfigured=true;await ui.openEditor();assert.equal(ui.node('ai-status').hidden,true);assert.equal(ui.node('ai-status').textContent,'');await attachPhoto(ui,'photo');
 const pending=ui.node('identify').dispatch('click');await settle();assert.equal(calls,0);assert.equal(ui.node('confirm-dialog').open,true);assert.match(ui.node('confirm-message').textContent,/阿里云百炼/);assert.match(ui.node('confirm-message').textContent,/上传/);await ui.node('confirm-yes').dispatch('click');await pending;
 assert.equal(calls,1);assert.equal(ui.node('ai-status').hidden,false);assert.equal(ui.node('ai-status').textContent,'识别完成，部分信息待补充。');assert.equal(ui.node('draft-notice').textContent,'日期不清楚\n请补拍封口');assert.equal(ui.node('confirm-draft').checked,false);
});
test('account and reminders use independent inline content while pantry navigation preserves filters',async()=>{
 const ui=app();ui.setClient({token:'current'});ui.state.user={id:'guest'};ui.state.loading=false;ui.state.items=[{id:'one',name:'牛奶'}];ui.state.query='牛奶';ui.state.location='fridge';ui.state.filter='near';ui.node('search').value='牛奶';ui.node('location').value='fridge';
 await ui.node('account-entry').dispatch('click');assert.equal(ui.node('editor-dialog').open,false);assert.equal(ui.node('detail-dialog').open,false);assert.equal(ui.state.page,'account');assert.equal(ui.node('account-view').hidden,false);assert.equal(ui.node('inventory-view').hidden,true);assert.equal(ui.node('settings-view').hidden,true);
 ui.openSettings();assert.equal(ui.state.page,'settings');assert.equal(ui.node('account-view').hidden,true);assert.equal(ui.node('settings-view').hidden,false);
 await ui.node('nav-pantry').dispatch('click');assert.equal(ui.state.page,'inventory');assert.equal(ui.node('inventory-view').hidden,false);assert.equal(ui.state.query,'牛奶');assert.equal(ui.state.location,'fridge');assert.equal(ui.state.filter,'near');assert.equal(ui.node('search').value,'牛奶');assert.equal(ui.state.items.length,1);
});
test('all desktop and mobile page links have matching content, title and current navigation',async()=>{
 const ui=app();ui.state.user={id:'guest'};ui.setClient({token:'current'});ui.state.loading=false;
 for(const [id,page,title] of [['nav-account','account','我的账号'],['nav-settings','settings','提醒设置'],['mobile-pantry','inventory','我的食品'],['mobile-account','account','我的账号'],['mobile-settings','settings','提醒设置'],['nav-pantry','inventory','我的食品']]){
  await ui.node(id).dispatch('click');assert.equal(ui.context.window.location.hash,`#${page}`);assert.equal(ui.state.page,page);assert.match(ui.context.document.title,new RegExp(title));
  for(const name of ['inventory','account','settings']){assert.equal(ui.node(`${name}-view`).hidden,name!==page);assert.equal(ui.node({inventory:'nav-pantry',account:'nav-account',settings:'nav-settings'}[name]).getAttribute('aria-current'),name===page?'page':'false');}
 }
});
test('account verification and reminder drafts remain mounted across page navigation',async()=>{
 const ui=app();ui.setClient({token:'current'});ui.state.user={id:'guest'};ui.state.capabilities.smtpConfigured=true;
 await ui.node('nav-account').dispatch('click');ui.node('email-input').value='draft@example.test';await ui.node('email-input').dispatch('input');ui.node('email-code').value='123456';ui.node('verify-form').hidden=false;
 ui.openSettings();ui.node('reminder-time').value='13:30';await ui.node('reminder-time').dispatch('input');ui.node('reminder-days').value='7';await ui.node('reminder-days').dispatch('change');
 await ui.node('nav-pantry').dispatch('click');await ui.node('nav-account').dispatch('click');assert.equal(ui.node('email-input').value,'draft@example.test');assert.equal(ui.node('email-code').value,'123456');assert.equal(ui.node('verify-form').hidden,false);ui.openSettings();assert.equal(ui.node('reminder-time').value,'13:30');assert.equal(ui.node('reminder-days').value,'7');assert.match(ui.node('reminder-feedback').textContent,/未保存/);
});
test('hash navigation and skip-to-main preserve the chosen page without clearing filters',async()=>{
 const ui=app();ui.setClient({token:'current'});ui.state.user={id:'guest'};ui.state.query='牛奶';ui.state.filter='near';ui.context.window.location.hash='#account';await ui.windowEvents.hashchange();assert.equal(ui.state.page,'account');ui.context.window.location.hash='#main';await ui.windowEvents.hashchange();assert.equal(ui.state.page,'account');assert.equal(ui.node('account-view').hidden,false);ui.context.window.location.hash='#settings';await ui.windowEvents.hashchange();assert.equal(ui.state.page,'settings');ui.context.window.location.hash='#inventory';await ui.windowEvents.hashchange();assert.equal(ui.state.query,'牛奶');assert.equal(ui.state.filter,'near');
});
test('late editor close cannot replace a newly selected account or reminder page',async()=>{
 for(const page of ['account','settings']){const ui=app();ui.setClient({token:'current'});ui.state.user={id:'guest'};await ui.openEditor();const editor=ui.node('editor-dialog');editor.close=()=>{editor.open=false;};await ui.node(`nav-${page}`).dispatch('click');await editor.dispatch('close');assert.equal(ui.context.window.location.hash,`#${page}`);assert.equal(ui.state.page,page);assert.equal(ui.node(`${page}-view`).hidden,false);}
});
test('Android guest can save shared reminder time and lead days without enabling unavailable email',async()=>{
 const ui=app(),writes=[];ui.context.nativeStatus=()=>({isNative:true,available:true,permission:'granted',scheduled:0});ui.state.user={id:'guest'};ui.state.capabilities.smtpConfigured=false;ui.setClient({token:'guest',request:async(path,options)=>{writes.push([path,options]);return {enabled:false,time:'10:30',daysBefore:7};}});ui.openSettings();
 assert.equal(ui.node('reminder-time').disabled,false);assert.equal(ui.node('reminder-days').disabled,false);assert.equal(ui.node('save-reminders').disabled,false);assert.equal(ui.node('email-enabled').disabled,true);assert.equal(ui.node('native-actions').hidden,false);
 ui.node('reminder-time').value='10:30';ui.node('reminder-days').value='7';await ui.node('reminder-days').dispatch('change');await ui.node('reminder-form').dispatch('submit');await settle();assert.equal(writes[0][0],'/api/reminders');assert.deepEqual(writes[0][1].body,{enabled:false,time:'10:30',daysBefore:7});
});


for(const mode of ['new','edit'])test(`camera close and cancel preserve all draft fields and photos: ${mode}`,async()=>{
 const ui=app();ui.setClient({token:'t'});ui.state.user={id:'u'};
 await ui.openEditor(mode==='edit'?{id:'a',name:'旧名',quantity:1}:null);
 for(const [key,value] of Object.entries({name:'未保存牛奶',quantity:'3',expiryDate:'2026-11-05'})){ui.node(`field:${key}`).value=value;await ui.node(`field:${key}`).dispatch('input');}
 ui.state.photos=[{id:'existing-photo'}];const draft=ui.readDraft(),version=ui.state.editorVersion;
 await ui.node('take-photo').dispatch('click');ui.node('editor-dialog').close();
 assert.deepEqual(ui.readDraft(),draft);assert.deepEqual(ui.state.photos,[{id:'existing-photo'}]);assert.equal(ui.state.editorVersion,version);
 await ui.node('camera-input').dispatch('cancel');assert.equal(ui.node('editor-dialog').open,true);assert.deepEqual(ui.readDraft(),draft);
 await ui.node('take-photo').dispatch('click');ui.node('editor-dialog').close();ui.context.createImageBitmap=async()=>bitmap('new-photo');ui.node('camera-input').files=[file];await ui.node('camera-input').dispatch('change');
 assert.equal(ui.node('editor-dialog').open,true);assert.deepEqual(ui.readDraft(),draft);assert.equal(ui.state.photos.length,2);assert.equal(ui.state.photos[0].id,'existing-photo');
});
for(const mode of ['new','edit'])test(`camera route replay cannot recreate a suspended ${mode} editor`,async()=>{
 const ui=app();ui.setClient({token:'t',request:async()=>({item:{id:'a',name:'旧名'}})});ui.state.user={id:'u'};ui.state.loading=false;
 const item={id:'a',name:'旧名',quantity:1};ui.state.items=[item];await ui.openEditor(mode==='edit'?item:null);
 ui.node('field:name').value='尚未保存的新名称';await ui.node('field:name').dispatch('input');
 ui.node('field:quantity').value='4';await ui.node('field:quantity').dispatch('input');
 ui.state.photos=[{id:'previous-photo'}];const version=ui.state.editorVersion,route=ui.context.window.location.hash;
 await ui.node('take-photo').dispatch('click');ui.node('editor-dialog').close();
 await ui.windowEvents.hashchange();
 assert.equal(ui.state.editorVersion,version);assert.equal(ui.readDraft().name,'尚未保存的新名称');assert.equal(ui.readDraft().quantity,4);assert.equal(ui.context.window.location.hash,route);
 await ui.node('camera-input').dispatch('cancel');assert.equal(ui.node('editor-dialog').open,true);assert.equal(ui.state.photos[0].id,'previous-photo');
});
test('unsaved editor cancel offers continue editing and explicit discard without updating inventory',async()=>{
 const ui=app();ui.setClient({token:'t',request:()=>assert.fail('leaving must not save')});ui.state.user={id:'u'};
 const item={id:'a',name:'原名称',quantity:1};ui.state.items=[item];await ui.openEditor(item);
 ui.node('field:name').value='未保存名称';await ui.node('field:name').dispatch('input');
 const cancelling=ui.node('editor-dialog').dispatch('cancel');
 assert.equal(ui.node('editor-dialog').open,true);assert.equal(ui.node('unsaved-dialog').open,true);assert.match(ui.node('unsaved-message').textContent,/当前修改尚未保存，确定放弃吗/);
 assert.equal(ui.node('unsaved-no').textContent,'继续编辑');await ui.node('unsaved-no').dispatch('click');await cancelling;
 assert.equal(ui.readDraft().name,'未保存名称');assert.equal(ui.node('editor-dialog').open,true);assert.equal(item.name,'原名称');
 const leaving=ui.node('editor-dialog').dispatch('cancel');await ui.node('unsaved-yes').dispatch('click');await leaving;
 assert.equal(ui.node('editor-dialog').open,false);assert.equal(ui.state.draft,null);assert.equal(item.name,'原名称');
});
for(const exit of ['editor-back','editor-cancel','backdrop','inventory-route','account-route','account-nav','settings-nav','replace-editor'])test(`unsaved ${exit} retains edits until explicit discard`,async()=>{
 const ui=app();ui.setClient({token:'t'});ui.state.user={id:'u'};ui.state.loading=false;
 await ui.openEditor({id:'a',name:'原名',quantity:1});const route=ui.context.window.location.hash;
 ui.node('field:name').value='修改名称';await ui.node('field:name').dispatch('input');ui.node('field:quantity').value='6';await ui.node('field:quantity').dispatch('input');ui.state.photos=[{id:'kept'}];
 const leave=()=>{if(exit==='replace-editor')return ui.openEditor({id:'b',name:'另一份'});if(exit.endsWith('-route')){ui.context.window.location.hash=exit==='inventory-route'?'#inventory':'#account';return ui.windowEvents.hashchange();}if(exit==='account-nav'||exit==='settings-nav')return ui.node(exit==='account-nav'?'nav-account':'nav-settings').dispatch('click');if(exit==='backdrop'){ui.node('editor-dialog').getBoundingClientRect=()=>({left:0,top:0,right:100,bottom:100});return ui.node('editor-dialog').dispatch('click',{clientX:110,clientY:110});}return ui.node(exit).dispatch('click');};
 const first=leave();assert.equal(ui.node('unsaved-dialog').open,true);assert.equal(ui.context.window.location.hash,route);await ui.node('unsaved-no').dispatch('click');await first;
 assert.equal(ui.node('editor-dialog').open,true);assert.equal(ui.readDraft().name,'修改名称');assert.equal(ui.readDraft().quantity,6);assert.equal(ui.state.photos[0].id,'kept');
 const second=leave();await ui.node('unsaved-yes').dispatch('click');await second;
 if(exit==='replace-editor'){assert.equal(ui.state.editId,'b');assert.equal(ui.readDraft().name,'另一份');}else{assert.equal(ui.state.draft,null);assert.equal(ui.node('editor-dialog').open,false);}
});
test('unchanged editor closes normally and changing then restoring a value does not prompt',async()=>{
 for(const restore of [false,true]){const ui=app();ui.setClient({token:'t'});ui.state.user={id:'u'};await ui.openEditor({id:'a',name:'原名',quantity:1,photos:[{id:'p'}]});if(restore){ui.node('field:name').value='临时修改';await ui.node('field:name').dispatch('input');ui.node('field:name').value='原名';await ui.node('field:name').dispatch('input');}await ui.node('editor-cancel').dispatch('click');assert.equal(ui.node('unsaved-dialog').open,false);assert.equal(ui.node('editor-dialog').open,false);}
});
test('refresh unload and Android back protect unsaved edits without duplicate prompts',async()=>{
 const ui=app();let callbacks;ui.context.initNative=async options=>{callbacks=options;};await ui.boot();ui.state.welcome=false;ui.setClient({token:'t'});ui.state.user={id:'u'};await ui.openEditor({id:'a',name:'旧名'});ui.node('field:name').value='未保存';await ui.node('field:name').dispatch('input');
 const event={preventDefault(){this.prevented=true;}};ui.windowEvents.beforeunload(event);assert.equal(event.prevented,true);assert.equal(event.returnValue,'');
 assert.equal(callbacks.onBack(),true);assert.equal(ui.node('unsaved-dialog').open,true);assert.equal(callbacks.onBack(),true);await settle();assert.equal(ui.node('unsaved-dialog').open,false);assert.equal(ui.readDraft().name,'未保存');
 const first=ui.node('editor-cancel').dispatch('click'),second=ui.node('editor-back').dispatch('click');await ui.node('unsaved-yes').dispatch('click');await Promise.all([first,second]);assert.equal(ui.state.draft,null);assert.equal(ui.node('editor-dialog').open,false);
});
test('photo launch failure and repeated chooser return retain fields and allow retry',async()=>{
 const ui=app();ui.setClient({token:'t'});ui.state.user={id:'u'};await ui.openEditor({id:'a',name:'旧名'});ui.node('field:name').value='新名';await ui.node('field:name').dispatch('input');const camera=ui.node('camera-input'),original=camera.click;
 camera.click=()=>{throw Object.assign(Error('相机权限被拒绝，请从相册添加'),{name:'NotAllowedError'});};await ui.node('take-photo').dispatch('click');assert.match(ui.node('food-error').textContent,/权限/);assert.equal(ui.readDraft().name,'新名');assert.equal(ui.node('take-photo').disabled,false);
 camera.click=original;await ui.node('take-photo').dispatch('click');await ui.windowEvents.focus();for(const timer of ui.timers.values())if(timer.ms===250)timer.fn();assert.equal(ui.node('take-photo').disabled,true,'focus before leaving must not release the picker');
 ui.node('editor-dialog').close();await camera.dispatch('cancel');assert.equal(ui.node('editor-dialog').open,true);assert.equal(ui.readDraft().name,'新名');await ui.node('take-photo').dispatch('click');assert.equal(camera.clicks,2);await camera.dispatch('cancel');
});
test('pending save blocks user exits and rejection keeps edits and photos ready for retry',async()=>{
 const ui=app(),response=deferred();let writes=0;ui.setClient({token:'t',request:async()=>{writes++;return response.promise;}});ui.state.user={id:'u'};const saved={id:'a',name:'旧名',quantity:1,photos:[{id:'old-photo'}]};ui.state.items=[saved];await ui.openEditor(saved);
 ui.node('field:name').value='新名称';await ui.node('field:name').dispatch('input');await confirmOnce(ui);const saving=ui.node('food-form').dispatch('submit');
 await ui.node('editor-cancel').dispatch('click');await ui.node('food-form').dispatch('submit');assert.equal(writes,1);assert.equal(ui.node('editor-dialog').open,true);assert.equal(ui.node('unsaved-dialog').open,false);assert.match(ui.node('food-error').textContent,/正在保存/);
 response.reject(Object.assign(Error('服务端暂时无法保存'),{status:503}));await saving;assert.equal(ui.readDraft().name,'新名称');assert.equal(ui.state.photos[0].id,'old-photo');assert.equal(saved.name,'旧名');assert.match(ui.node('food-error').textContent,/无法保存/);assert.equal(ui.node('save-food').disabled,false);
 await discardEditor(ui);assert.equal(ui.node('editor-dialog').open,false);
});
test('successful pending-create recovery is clean and keeps an already open photo chooser associated',async()=>{
 const key='c56a4180-65aa-42ec-a945-5fd21dec0538',storage=new Map([['shiji.pendingCreate::u',key]]),ui=app(storage),lookup=deferred();ui.setClient({token:'t',request:()=>lookup.promise});ui.state.user={id:'u'};
 const opening=ui.node('add-photo').dispatch('click');ui.node('editor-dialog').close();lookup.resolve({item:{id:'saved',name:'已保存食品',quantity:2}});await opening;
 ui.context.createImageBitmap=async()=>bitmap('recovered-photo');ui.node('camera-input').files=[file];await ui.node('camera-input').dispatch('change');assert.equal(ui.node('editor-dialog').open,true);assert.equal(ui.state.editId,'saved');assert.equal(ui.readDraft().name,'已保存食品');assert.equal(ui.state.photos.length,1);
 const leaving=ui.node('editor-cancel').dispatch('click');assert.equal(ui.node('unsaved-dialog').open,true);await ui.node('unsaved-yes').dispatch('click');await leaving;
});
test('explicit navigation during camera invalidates its old draft and late photo',async()=>{
 const ui=app();ui.setClient({token:'t'});ui.state.user={id:'u'};await ui.openEditor({name:'private'});await ui.node('take-photo').dispatch('click');await ui.node('nav-account').dispatch('click');
 ui.context.createImageBitmap=async()=>bitmap('late');ui.node('camera-input').files=[file];await ui.node('camera-input').dispatch('change');
 assert.equal(ui.state.page,'account');assert.equal(ui.node('editor-dialog').open,false);assert.equal(ui.state.draft,null);assert.equal(ui.state.photos.length,0);
});
function mutationUi(){
 const ui=app(),a={id:'a',name:'牛奶',status:'unknown'},b={id:'b',name:'苹果',status:'unknown'},calls=[];let items=[a,b];
 ui.state.user={id:'u'};ui.state.loading=false;ui.state.items=items;
 ui.setClient({token:'t',request:async(path,options)=>{
  if(options){calls.push([path,options]);const id=path.split('/')[3],old=id==='a'?a:b;
   if(path.endsWith('/consume')){items=items.filter(x=>x.id!==id);return {item:{...old,consumedAt:`2026-10-28T01:00:0${calls.length}Z`,consumedOperationId:`consume-${calls.length}`}};}
   if(path.endsWith('/restore')){items=[...items,old];return {item:old};}
  }
  return path==='/api/session'?{user:{id:'u'}}:path==='/api/items'?{items}:{};
 }});return {ui,a,b,calls};
}
test('ordinary feedback replaces its own notice without destroying a valid undo',async()=>{
 const {ui,a,calls}=mutationUi();await ui.consumeItem(a);const operation=ui.node('toast-text').textContent;
 ui.announce('新的提示');ui.announce('最新普通提示');assert.equal(ui.node('toast-text').textContent,operation);assert.equal(ui.node('toast-notice').textContent,'最新普通提示');assert.equal(ui.node('toast-action').hidden,false);
 for(const timer of [...ui.timers.values()])if(timer.ms===6500)timer.fn();assert.equal(ui.node('toast-notice').hidden,true);assert.equal(ui.node('toast-action').hidden,false);
 await ui.node('toast-action').dispatch('click');assert.equal(calls.filter(([p])=>p.endsWith('/restore')).length,1);assert.equal(ui.node('toast-action').hidden,true);
});
test('removal offers a guarded one-shot undo and ordinary feedback cannot replace it',async()=>{
 const ui=app(),item={id:'a',name:'牛奶',status:'unknown'},removed={...item,isRemoved:true,removedAt:'2026-10-31T01:00:00Z',removedOperationId:'remove-one'};let items=[item],restores=0;
 ui.setClient({token:'t',request:async(path,options)=>{if(options?.method==='DELETE'){items=[];return {ok:true,didRemove:true,item:removed};}if(path.endsWith('/restore')){restores++;assert.deepEqual(options.body,{expectedRemovedAt:removed.removedAt,expectedRemovedOperationId:removed.removedOperationId});items=[item];return {item};}return path==='/api/session'?{user:{id:'u'}}:path==='/api/items'?{items}:{};}});ui.state.user={id:'u'};ui.state.items=[item];await ui.openDetail(item);
 const deleting=detailAction(ui,'移除记录').dispatch('click');await ui.node('confirm-yes').dispatch('click');await deleting;assert.equal(ui.node('toast-action').textContent,'撤销移除');assert.equal(ui.state.items.length,0);ui.announce('刷新已完成');assert.equal(ui.node('toast-action').hidden,false);
 await Promise.all([ui.node('toast-action').dispatch('click'),ui.node('toast-action').dispatch('click')]);assert.equal(restores,1);assert.equal(ui.state.items[0].id,item.id);assert.equal(ui.node('toast-action').hidden,true);
});
test('a repeated removal acknowledgement does not offer undo for an operation this request did not create',async()=>{
 const ui=app(),item={id:'a',name:'牛奶'},removed={...item,isRemoved:true,removedAt:'2026-10-31T01:00:00Z',removedOperationId:'another-device'};ui.setClient({token:'t',request:async(path,options)=>options?{ok:true,didRemove:false,item:removed}:path==='/api/session'?{user:{id:'u'}}:path==='/api/items'?{items:[]}:{} });ui.state.user={id:'u'};ui.state.items=[item];await ui.openDetail(item);const deleting=detailAction(ui,'移除记录').dispatch('click');await ui.node('confirm-yes').dispatch('click');await deleting;assert.equal(ui.node('toast-action').hidden,true);
});
test('inventory refresh is not held open by slow native notification scheduling',async()=>{
 const ui=app(),notifications=deferred();let done=false;ui.setClient({token:'t',request:async path=>path==='/api/session'?{user:{id:'u'}}:path==='/api/items'?{items:[{id:'a',name:'牛奶'}]}:{}});ui.context.syncNativeNotifications=()=>notifications.promise;
 const refreshing=ui.refresh().then(()=>{done=true;});try{await settle();assert.equal(ui.state.items[0].name,'牛奶');assert.equal(done,true);}finally{notifications.resolve();await refreshing;}
});
test('acknowledged mutation completes while its background inventory refresh is still pending',async()=>{
 const ui=app(),inventory=deferred(),a={id:'a',name:'牛奶'},consumed={...a,consumedAt:'2026-10-31T01:00:00Z',consumedOperationId:'consumed-one'};let done=false;ui.state.user={id:'u'};ui.state.items=[a];ui.setClient({token:'t',request:async(path,options)=>options?{item:consumed}:path==='/api/items'?inventory.promise:path==='/api/session'?{user:{id:'u'}}:{}});
 const mutation=ui.consumeItem(a).then(()=>{done=true;});try{await settle();assert.equal(ui.state.items.length,0);assert.equal(done,true);assert.equal(ui.node('toast-action').hidden,false);}finally{inventory.resolve({items:[]});await mutation;await settle();}
});
test('archive reentry shows scoped cached rows while revalidating instead of an empty loading page',async()=>{
 const ui=app(),reload=deferred(),record={id:'a',name:'已移除牛奶',removedAt:'2026-10-30T00:00:00Z',isRemoved:true};let reads=0;ui.state.user={id:'u'};ui.state.loading=false;ui.setClient({token:'t',request:async path=>path.includes('/archive?')?(++reads===1?{items:[record]}:reload.promise):{}});
 ui.context.window.location.hash='#archive/removed';await ui.windowEvents.hashchange();ui.node('detail-dialog').close();ui.context.window.location.hash='#archive/removed';const reopening=ui.windowEvents.hashchange();
 const flatten=node=>[node.textContent,...node.children.map(flatten)].filter(Boolean).join(' ');
 try{assert.match(flatten(ui.node('detail-body')),/已移除牛奶/);assert.match(flatten(ui.node('detail-body')),/正在更新/);}finally{reload.resolve({items:[]});await reopening;}
 assert.match(flatten(ui.node('detail-body')),/还没有归档/);assert.doesNotMatch(flatten(ui.node('detail-body')),/已移除牛奶/);
});
test('concurrent archive reads coalesce and a cached restore button remains inert until fresh data arrives',async()=>{
 const ui=app(),initial=deferred(),reload=deferred();let reads=0,writes=0;ui.state.user={id:'u'};ui.state.loading=false;ui.setClient({token:'t',request:(path,options)=>{if(options){writes++;return Promise.resolve({});}reads++;return reads===1?initial.promise:reload.promise;}});
 ui.context.window.location.hash='#archive/removed';const one=ui.windowEvents.hashchange(),two=ui.windowEvents.hashchange();assert.equal(reads,1);initial.resolve({items:[{id:'a',name:'归档牛奶',isRemoved:true,removedAt:'2026-10-30T00:00:00Z'}]});await Promise.all([one,two]);ui.node('detail-dialog').close();ui.context.window.location.hash='#archive/removed';const next=ui.windowEvents.hashchange();const row=ui.node('detail-body').children.find(node=>node.className==='archive-row'),restore=row.children.at(-1);assert.equal(restore.disabled,true);await restore.dispatch('click');assert.equal(writes,0);reload.resolve({items:[]});await next;await restore.dispatch('click');assert.equal(writes,0);
});
test('archive cache and old reads never cross a private inventory change',async()=>{
 const ui=app(),old=deferred(),next=deferred();ui.state.user={id:'a'};ui.state.loading=false;ui.setClient({token:'old',request:()=>old.promise});ui.context.window.location.hash='#archive/removed';const first=ui.windowEvents.hashchange();
 ui.state.epoch++;ui.clearPrivateViews();ui.state.user={id:'b'};ui.setClient({token:'new',request:()=>next.promise});ui.context.window.location.hash='#archive/removed';const second=ui.windowEvents.hashchange();old.resolve({items:[{id:'private-a',name:'旧账号秘密食品'}]});await first;
 const flatten=node=>[node.textContent,...node.children.map(flatten)].filter(Boolean).join(' ');assert.doesNotMatch(flatten(ui.node('detail-body')),/旧账号秘密食品/);next.resolve({items:[]});await second;assert.doesNotMatch(flatten(ui.node('detail-body')),/旧账号秘密食品/);
});
test('an acknowledged inventory mutation invalidates archive cache before a later reload',async()=>{
 const ui=app(),reload=deferred(),item={id:'active',name:'当前牛奶'};let archiveReads=0;ui.state.user={id:'u'};ui.state.loading=false;ui.setClient({token:'t',request:async(path,options)=>{if(path.includes('/archive?'))return ++archiveReads===1?{items:[{id:'old',name:'旧缓存记录',consumedAt:'2026-10-30T00:00:00Z'}]}:reload.promise;if(options)return {item:{...item,consumedAt:'2026-10-31T00:00:00Z',consumedOperationId:'consume-new'}};return path==='/api/session'?{user:{id:'u'}}:path==='/api/items'?{items:[]}:{};}});
 ui.context.window.location.hash='#archive/consumed';await ui.windowEvents.hashchange();ui.node('detail-dialog').close();await ui.consumeItem(item);ui.context.window.location.hash='#archive/consumed';const reopening=ui.windowEvents.hashchange();const flatten=node=>[node.textContent,...node.children.map(flatten)].filter(Boolean).join(' ');assert.doesNotMatch(flatten(ui.node('detail-body')),/旧缓存记录/);assert.match(flatten(ui.node('detail-body')),/正在读取/);reload.resolve({items:[]});await reopening;
});
test('consecutive consumption binds undo only to the latest record and ignores double clicks',async()=>{
 const {ui,a,b,calls}=mutationUi();await ui.consumeItem(a);await ui.consumeItem(b);assert.doesNotMatch(ui.node('toast-text').textContent,/牛奶/);
 const first=ui.node('toast-action').dispatch('click'),second=ui.node('toast-action').dispatch('click');await Promise.all([first,second]);
 assert.deepEqual(calls.filter(([p])=>p.endsWith('/restore')).map(([p])=>p),['/api/items/b/restore']);assert.equal(ui.node('toast-action').hidden,true);
 assert.equal(calls.at(-1)[1].body.expectedConsumedAt,'2026-10-28T01:00:02Z');
});
test('archive restore clears undo for that record before its request completes',async()=>{
 const {ui,a,calls}=mutationUi();await ui.consumeItem(a);await ui.restoreItem({...a,consumedAt:'2026-10-28T01:00:01Z'});assert.equal(ui.node('toast-text').textContent,'已恢复到食品架');assert.equal(ui.node('toast-action').hidden,true);
 await ui.node('toast-action').dispatch('click');assert.equal(calls.filter(([p])=>p.endsWith('/restore')).length,1);
});
test('refresh invalidates consume undo when the record is active again',async()=>{
 const {ui,a,calls}=mutationUi();await ui.consumeItem(a);ui.state.items=[a];ui.render();assert.equal(ui.node('toast-action').hidden,true);await ui.node('toast-action').dispatch('click');assert.equal(calls.filter(([p])=>p.endsWith('/restore')).length,0);
});
test('late undo success cannot overwrite a newer message or restore its button',async()=>{
 const {ui,a}=mutationUi();await ui.consumeItem(a);const restore=deferred();const client=ui.getClient(),request=client.request;client.request=(p,o)=>p.endsWith('/restore')?restore.promise:request(p,o);
 const undo=ui.node('toast-action').dispatch('click');await settle();ui.announce('另一条操作已完成');restore.resolve({item:a});await undo;
 assert.equal(ui.node('toast-text').textContent,'另一条操作已完成');assert.equal(ui.node('toast-action').hidden,true);
});
test('failed stale undo never resurrects a retry callback',async()=>{
 const {ui,a}=mutationUi();await ui.consumeItem(a);ui.getClient().request=async()=>{throw Object.assign(Error('记录已变化'),{status:409});};await ui.node('toast-action').dispatch('click');assert.equal(ui.node('toast-action').hidden,true);
});
test('filter title count and search survive detail return without jumping the list',async()=>{
 const ui=app(),a={id:'a',name:'牛奶',location:'fridge',status:'soon'};ui.setClient({token:'t'});ui.state.user={id:'u'};ui.state.loading=false;ui.state.items=[a,{id:'b',name:'面包',location:'pantry',status:'later'}];
 ui.state.query='牛奶';ui.node('search').value='牛奶';ui.state.location='fridge';ui.node('location').value='fridge';ui.selectInventoryFilter('soon');
 assert.equal(ui.node('inventory-title-label').textContent,'需关注');assert.equal(ui.node('inventory-count').textContent,1);
 ui.context.window.scrollY=420;ui.context.window.scrollTo=options=>ui.restoredScroll=options.top;await ui.openDetail(a);ui.context.window.scrollY=0;ui.node('detail-dialog').close();
 assert.equal(ui.state.filter,'soon');assert.equal(ui.state.query,'牛奶');assert.equal(ui.state.location,'fridge');assert.equal(ui.node('search').value,'牛奶');assert.equal(ui.restoredScroll,420);
});
test('voice search consent is separate from food-entry consent and cannot open an editor',async()=>{
 const platform=voicePlatform(),ui=app(new Map(),platform);ui.setClient({token:'t'});ui.state.user={id:'u'};ui.state.loading=false;
 const search=ui.node('voice-search').dispatch('click');assert.equal(ui.node('search-voice-title').textContent,'语音搜索');assert.match(ui.node('search-voice-message').textContent,/搜索/);assert.doesNotMatch(ui.node('search-voice-message').textContent,/生成.*食品记录/);
 assert.equal(ui.node('confirm-dialog').open,false);assert.equal(ui.node('search-voice-dialog').open,true);await ui.node('search-voice-yes').dispatch('click');await search;platform.sessions[0].onresult(voiceResult('牛奶'));assert.equal(ui.node('editor-dialog').open,false);assert.equal(ui.node('home-voice-text').value,'');
 const home=ui.node('voice-entry').dispatch('click');assert.equal(ui.node('confirm-title').textContent,'语音录入食品');assert.match(ui.node('confirm-message').textContent,/生成记录/);await ui.node('confirm-no').dispatch('click');await home;
});

test('navigation after camera suspends editor clears private draft and cannot reopen on cancel',async()=>{
 const ui=app();ui.setClient({token:'t'});ui.state.user={id:'u'};await ui.openEditor({name:'private',quantity:3});await ui.node('take-photo').dispatch('click');ui.node('editor-dialog').close();
 await ui.node('nav-account').dispatch('click');await ui.node('camera-input').dispatch('cancel');assert.equal(ui.state.draft,null);assert.equal(ui.state.photos.length,0);assert.equal(ui.node('editor-dialog').open,false);assert.equal(ui.context.window.location.hash,'#account');
});
test('late undo failure cannot replace new feedback or re-enable an older action',async()=>{
 const {ui,a}=mutationUi();await ui.consumeItem(a);const old=deferred();ui.getClient().request=()=>old.promise;const pending=ui.node('toast-action').dispatch('click');await settle();ui.announce('当前新提示');old.reject(Object.assign(Error('old conflict'),{status:409}));await pending;assert.equal(ui.node('toast-text').textContent,'当前新提示');assert.equal(ui.node('toast-action').hidden,true);
});
test('refresh hides opening undo when a same-day opening belongs to another operation',async()=>{
 const ui=app(),a={id:'a',name:'牛奶',status:'unknown'},opened={...a,openedAt:'2026-10-28',openedOperationId:'first'};ui.setClient({token:'t',request:async(p,o)=>o?{item:opened}:p==='/api/session'?{user:{id:'u'}}:p==='/api/items'?{items:[opened]}:{}});ui.state.user={id:'u'};ui.state.items=[a];await ui.openDetail(a);await detailAction(ui,'记录开封').dispatch('click');assert.equal(ui.node('toast-action').hidden,false);ui.state.items=[{...opened,openedOperationId:'second'}];ui.render();assert.equal(ui.node('toast-action').hidden,true);
});

test('empty active inventory never claims the user has no history',()=>{
 const ui=app();ui.state.loading=false;ui.state.items=[];ui.render();assert.match(ui.node('intro-sub').textContent,/当前食品架为空/);assert.doesNotMatch(ui.node('intro-sub').textContent,/第一/);const content=ui.node('inventory').children.flatMap(n=>n.children||[]).map(n=>n.textContent||'').join('');assert.match(content,/归档/);assert.doesNotMatch(content,/第一/);
});

test('legacy server without operation identifiers never offers unsafe shortcut undo',async()=>{
 const ui=app(),a={id:'a',name:'旧服务食品',status:'unknown'},calls=[];ui.setClient({token:'t',request:async(p,o)=>{if(o){calls.push(p);return {item:{...a,consumedAt:'2026-10-29T00:00:00Z'}};}return p==='/api/session'?{user:{id:'u'}}:p==='/api/items'?{items:[]}:{};}});ui.state.user={id:'u'};ui.state.items=[a];await ui.consumeItem(a);assert.equal(ui.node('toast-action').hidden,true);await ui.node('toast-action').dispatch('click');assert.equal(calls.filter(p=>p.endsWith('/restore')).length,0);
});


test('hidden new records offer a one-shot detail action without clearing retained filters',async()=>{
 for(const scope of [{filter:'soon'},{query:'牛奶'},{location:'fridge'}]){
  const ui=app(),item={id:'new-bread',name:'面包',status:'unknown',location:'pantry'};
  ui.setClient({token:'t',request:async()=>({item})});ui.state.user={id:'u'};ui.state.items=[item];Object.assign(ui.state,scope);
  ui.announceSavedItem(item);assert.match(ui.node('toast-text').textContent,/当前筛选隐藏了新记录/);assert.equal(ui.node('toast-action').textContent,'查看新记录');
  await ui.node('toast-action').dispatch('click');assert.equal(ui.context.window.location.hash,'#food/new-bread');assert.equal(ui.node('toast-action').hidden,true);
  for(const [key,value] of Object.entries(scope))assert.equal(ui.state[key],value);
 }
});

test('a hidden-record success shortcut cannot replace a valid undo',async()=>{
 const {ui,a,calls}=mutationUi();await ui.consumeItem(a);const prior=ui.node('toast-text').textContent;
 const item={id:'new-bread',name:'面包',status:'unknown',location:'pantry'};ui.state.items.push(item);ui.state.filter='soon';
 ui.announceSavedItem(item);assert.equal(ui.node('toast-text').textContent,prior);assert.match(ui.node('toast-notice').textContent,/当前筛选隐藏了新记录/);assert.equal(ui.node('toast-action').textContent,'撤销吃完');
 await ui.node('toast-action').dispatch('click');assert.equal(calls.filter(([p])=>p.endsWith('/restore')).length,1);assert.equal(ui.node('toast-action').hidden,true);
});
test('new record detail action expires after record changes or a newer message',async()=>{
 const ui=app(),item={id:'bread',name:'面包',status:'unknown'};ui.setClient({token:'t'});ui.state.items=[item];ui.state.filter='soon';
 ui.announceSavedItem(item);ui.state.items=[];await ui.node('toast-action').dispatch('click');assert.equal(ui.node('toast-action').hidden,true);assert.equal(ui.context.window.location.hash,'#inventory');
 ui.state.items=[item];ui.announceSavedItem(item);ui.announce('更新提示');await ui.node('toast-action').dispatch('click');assert.equal(ui.node('toast-text').textContent,'更新提示');assert.equal(ui.context.window.location.hash,'#inventory');
 ui.state.filter='all';ui.announceSavedItem(item);assert.equal(ui.node('toast-action').textContent,'查看新记录');assert.equal(ui.node('toast-action').hidden,false);assert.doesNotMatch(ui.node('toast-text').textContent,/筛选/);
 ui.state.filter='soon';ui.announceSavedItem(item,true);assert.match(ui.node('toast-text').textContent,/不符合当前筛选/);assert.equal(ui.node('toast-action').textContent,'查看记录');
});

test('saving a filtered-out food publishes its detail shortcut through the actual submit flow',async()=>{
 const ui=app(),item={id:'saved-bread',name:'面包',quantity:1,unit:'袋',location:'pantry',status:'unknown'};
 ui.setClient({token:'t',request:async(path,options)=>options?.method==='POST'?{item}:path==='/api/items'?{items:[item]}:path==='/api/session'?{user:{id:'u'}}:{}});
 ui.state.user={id:'u'};ui.state.filter='soon';await ui.openEditor();ui.node('field:name').value='面包';await confirmOnce(ui);await ui.node('food-form').dispatch('submit');
 assert.match(ui.node('toast-text').textContent,/当前筛选隐藏了新记录/);assert.equal(ui.node('toast-action').textContent,'查看新记录');assert.equal(ui.state.filter,'soon');
 await ui.node('toast-action').dispatch('click');assert.equal(ui.context.window.location.hash,'#food/saved-bread');
});

test('voice bottom sheet tracks listening, processing and success without cancelling result insertion',async()=>{
 const platform=voicePlatform(),ui=app(new Map(),platform);ui.setClient({token:'t'});ui.state.user={id:'u'};
 const pending=ui.node('voice-entry').dispatch('click');await settle();await ui.node('confirm-yes').dispatch('click');await pending;
 assert.equal(ui.node('voice-panel').open,true);assert.equal(ui.node('voice-panel').dataset.phase,'starting');
 platform.sessions[0].onstart();assert.equal(ui.node('voice-panel-title').textContent,'正在聆听');assert.equal(ui.node('voice-panel-finish').hidden,true,'system recognition finishes automatically');
 platform.sessions[0].onspeechend();assert.equal(ui.node('voice-panel').dataset.phase,'processing');
 platform.sessions[0].onresult(voiceResult('牛奶，两瓶'));assert.equal(ui.node('home-voice-text').value,'牛奶，两瓶');assert.equal(ui.node('voice-panel').open,false);
});
test('voice bottom sheet error stays visible and cancellation rejects late recognition',async()=>{
 const platform=voicePlatform(),ui=app(new Map(),platform);ui.setClient({token:'t'});ui.state.user={id:'u'};
 const pending=ui.node('voice-search').dispatch('click');await settle();await ui.node('search-voice-yes').dispatch('click');await pending;
 platform.sessions[0].onerror({error:'network'});assert.equal(ui.node('voice-panel').open,true);assert.equal(ui.node('voice-panel').dataset.phase,'error');assert.match(ui.node('voice-panel-message').textContent,/连接失败/);
 await ui.node('voice-panel-cancel').dispatch('click');assert.equal(ui.node('voice-panel').open,false);platform.sessions[0].onresult(voiceResult('迟到结果'));assert.equal(ui.node('search').value,'');
});


test('Android offline restart preserves its saved token and retries reads without a new guest',async()=>{
 const {ui,calls}=entryApp();ui.context.nativeStatus=()=>({isNative:true});ui.context.getNativeConfig=async()=>({apiBase:'https://175.178.219.223',token:'existing-token'});
 const RealClient=ui.context.ApiClient;let offline=true;
 ui.context.ApiClient=class extends RealClient{constructor(options){super(options);const transport=this.fetchFn;this.fetchFn=async(url,init)=>{if(offline)throw Error('offline');return transport(url,init);};}};
 await ui.boot();assert.equal(ui.state.error,'网络连接失败，请重试');assert.equal(ui.getClient().token,'existing-token');assert.equal(ui.node('server-setting').hidden,true);
 offline=false;await ui.node('refresh').dispatch('click');assert.equal(ui.state.error,'');assert.equal(ui.getClient().token,'existing-token');assert.equal(calls.some(([,o])=>o.method==='POST'),false);
});

test('Android saving a newly created session may be retried without creating another inventory',async()=>{
 const {ui,calls}=entryApp();ui.context.nativeStatus=()=>({isNative:true});let fail=true;
 ui.context.setNativeConfig=async()=>{if(fail)throw Error('设备存储失败');};await ui.boot();assert.equal(ui.getClient().token,'guest-token');assert.match(ui.state.error,/设备存储失败/);
 fail=false;await ui.node('refresh').dispatch('click');assert.equal(ui.state.error,'');assert.equal(calls.filter(([,o])=>o.method==='POST').length,1);
});

test('native notification permission rejection keeps the switch off',async()=>{
 const ui=app();
 ui.setClient({token:'sample'});ui.state.user={id:'guest'};ui.state.nativeEnabled=false;
 ui.context.nativeStatus=()=>({isNative:true,available:true,permission:'denied'});
 ui.context.requestNativeNotifications=async()=>{};
 ui.openSettings();
 const toggle=ui.node('native-enabled');
 toggle.checked=true;await toggle.dispatch('change');
 assert.equal(toggle.checked,false);assert.equal(toggle.disabled,false);
 assert.match(ui.node('delivery-summary').textContent,/暂不会收到提醒/);
 assert.match(ui.node('toast-text').textContent,/尚未获准/);
});
test('a failed local notification schedule rolls back this device preference',async()=>{
 const ui=app(),saved=[];
 ui.setClient({token:'sample'});ui.state.user={id:'guest'};ui.state.nativeEnabled=false;
 ui.context.nativeStatus=()=>({isNative:true,available:true,permission:'granted'});
 ui.context.requestNativeNotifications=async()=>{};
 ui.context.setNativeConfig=async data=>saved.push(data.notificationsEnabled);
 ui.context.syncNativeNotifications=async data=>{if(data.settings.enabled)throw Error('sync failed');};
 ui.openSettings();
 const toggle=ui.node('native-enabled');
 toggle.checked=true;await toggle.dispatch('change');
 assert.deepEqual(saved,[true,false]);assert.equal(ui.state.nativeEnabled,false);
 assert.equal(toggle.checked,false);assert.equal(toggle.disabled,false);
 assert.match(ui.node('toast-text').textContent,/更新失败/);
});
