import {recordTools,previewDate,openingText,upcomingText} from './record-tools.js';
import {createExpiryCalendar} from './expiry-calendar.js';
import {validDate} from '../shared/date-facts.mjs';
import {validQuantity,draftGroups} from '../shared/item-fields.mjs';
import {avatars,defaultAvatar,validateProfile} from '../shared/profile.mjs';
import * as buildConfig from './build-config.js';
import {createVoiceInput} from './speech.js';
import {installKeyboardAvoidance} from './keyboard.js';
import {installDatePicker} from './date-picker.js';
import {voiceEntryDraft,parseFoodSpeech,localToday,daysUntil} from './home.js';
import {createRecordedSpeech} from './recorded-speech.js';
import {createBarcodeScanner} from './barcode-scanner.js';
import {ApiClient as HttpClient} from './api.js';
import {createThumbnailLoader,thumbnailKey} from './thumbnails.js';
import {createDraftState,editField,mergeDraft,adoptDraftSuggestion,mergeVoiceDraft,adoptVoiceSuggestion,serializeDraft,withDraftContext} from './draft-state.js';
import {MAX_QUANTITY} from '../shared/item-fields.mjs';
import {editorSources,reviewSummary,filterItems,inventoryPresentation,validateDraft,normalizeServerUrl,categoryNames,locationNames,dueText,formatArchiveTimestamp,orderInventoryItems,nativeStatusDescription,classifyBarcode,barcodeIdentity} from './model.js';
import * as nativeBridge from './native.js';

export function createAppController(environment = globalThis, dependencies = {}) {
const {document,window,localStorage,FormData,Event,crypto,URL,Intl} = environment;
const setTimeout=environment.setTimeout.bind(environment);
const clearTimeout=environment.clearTimeout.bind(environment);

const deviceBridge = Object.fromEntries(Object.entries(nativeBridge).map(([name,fn])=>[name,(...args)=>(dependencies[name]??fn)(...args)]));
const $=id=>document.getElementById(id);
const state={page:'inventory',items:[],user:null,capabilities:{},today:'',settings:{enabled:false,time:'09:00',daysBefore:3},filter:'all',location:'all',query:'',loading:true,error:'',epoch:0,photos:[],photoRevision:null,photosChanged:false,legacyPhoto:false,photoVersion:0,photoPending:false,identifyPending:null,savePending:null,editId:null,editorVersion:0,nativeEnabled:false,settingsDirty:false,settingsVersion:0,freshItemId:null};
let api=new (dependencies.ApiClient??HttpClient)();
let profileDraft=null,profileBaseline=null,profileOwner=null,profilePending=false,profileClosing=null;
let toastVersion=0,toastTimer,toastAction,toastNoticeTimer,toastNoticeVersion=0,searchTimer,refreshVersion=0,detailVersion=0,inventoryVersion=0,identifyVersion=0,identifyController=null,routeTransition=false,entryVersion=0;
const dialogFocus=new WeakMap();
const photoScopes=new Map(),photoReadScopes=new Map();
const thumbnails=createThumbnailLoader({Observer:environment.IntersectionObserver,urls:URL});
const itemMutations=new Map(),reminderRequests=new WeakMap();
let photoPicker=null,photoPickerTimer,datePicker,inventoryReturn=null;
let editorBaseline=null,editorOwner=null,editorRoute='',editorLeave=null,allowEditorLeave=false,editorCloseAllowed=false;
const photoPickerSessions=new WeakMap();
let photoRemoveButtons=[];
const guestRequests=new WeakMap();
const archiveCache=new Map(),archiveFlights=new Map();let archiveRevision=0;
function element(tag,className,text){const node=document.createElement(tag);if(className)node.className=className;if(text!==undefined)node.textContent=text;return node;}
function icon(name){const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');const use=document.createElementNS('http://www.w3.org/2000/svg','use');use.setAttribute('href',`#i-${name}`);svg.append(use);svg.setAttribute('aria-hidden','true');return svg;}
function action(label,handler,className='secondary'){const button=element('button',className,label);button.type='button';button.addEventListener('click',handler);return button;}
function text(id,value){$(id).textContent=value;}
function message(id,value){text(id,value);$(id).hidden=!value;}
function clearToast(){clearTimeout(toastTimer);clearTimeout(toastNoticeTimer);toastNoticeVersion++;toastVersion++;toastAction=null;text('toast-text','');text('toast-notice','');$('toast-notice').hidden=true;$('toast').hidden=true;$('toast-action').hidden=true;$('toast-action').textContent='';}
function invalidateUndo(id){if(toastAction&&(!id||toastAction.itemId===id)){toastVersion++;toastAction=null;$('toast-action').hidden=true;$('toast-action').textContent='';}}
function undoValid(operation){return operation&&isCurrent(operation.context)&&!itemPending({id:operation.itemId})&&operation.valid();}
function announce(value,undo,label='撤销本次操作',guard){
 if(!guard?.isUndo&&toastAction?.isUndo&&undoValid(toastAction)){clearTimeout(toastNoticeTimer);const version=++toastNoticeVersion;message('toast-notice',value);toastNoticeTimer=setTimeout(()=>{if(version===toastNoticeVersion)message('toast-notice','');},6500);return;}
 clearToast();const version=toastVersion;text('toast-text',value);$('toast').hidden=false;
 if(undo&&guard){toastAction={version,run:undo,context:requestContext(),...guard};const button=$('toast-action');button.hidden=false;button.disabled=false;button.textContent=label;}
 else toastTimer=setTimeout(()=>{if(toastVersion===version)clearToast();},6500);
}
function toastName(name){
 const chars=Array.from(name);
 return chars.length>12?chars.slice(0,11).join('')+'…':name;
}
function announceSavedItem(item,editing=false){
 const value=`“${toastName(item.name)}”${editing?'的食品记录已更新':'已放到食品架'}`;
 const hidden=!filterItems([item],{filter:state.filter,location:state.location,query:state.query}).length;
 if(editing&&!hidden){announce(value);return;}
 announce(hidden?value+(editing?'；已不符合当前筛选':'；当前筛选隐藏了新记录'):value,async()=>{
  const current=state.items.find(record=>record.id===item.id);
  if(current)await openDetail(current);
 },editing?'查看记录':'查看新记录',{itemId:item.id,valid:()=>state.items.some(record=>record.id===item.id&&!record.consumedAt&&!record.removedAt)});
}
function photoSignal(scope){
  if(!photoReadScopes.has(scope))photoReadScopes.set(scope,new AbortController());
  return photoReadScopes.get(scope).signal;
}
function releasePrivatePhoto(url,scope){
  if(!photoScopes.get(scope)?.delete(url))return;
  URL.revokeObjectURL(url);
}
function revokePhotos(scope){
  photoReadScopes.get(scope)?.abort();
  photoReadScopes.delete(scope);
  for(const url of photoScopes.get(scope)||[])releasePrivatePhoto(url,scope);
  photoScopes.delete(scope);
}
function privatePhoto(blob,scope){const url=URL.createObjectURL(blob);if(!photoScopes.has(scope))photoScopes.set(scope,new Set());photoScopes.get(scope).add(url);return url;}
function showDialog(dialog){if(dialog.open)return;dialogFocus.set(dialog,document.activeElement);dialog.showModal();}
function editorSnapshot(){return JSON.stringify({fields:Object.fromEntries(Object.keys(state.draft?.fields||{}).filter(name=>!['expirySource','expiryPending'].includes(name)).map(name=>[name,String(formValue(name).value??'')])),photos:photoPayload()});}
function editorDirty(){return !!state.draft&&editorBaseline!==null&&editorSnapshot()!==editorBaseline;}
function editorActive(){return !!state.draft&&($('editor-dialog').open||photoPicker?.suspended);}
function requestEditorLeave(leave){
 const run=()=>{allowEditorLeave=true;try{return leave();}finally{allowEditorLeave=false;}};
 if(!editorActive()||!editorOwner||!isCurrent(editorOwner))return run();
 if(state.savePending!==null){message('food-error','正在保存，请等待保存结果；当前内容已保留。');return false;}
 if(editorLeave)return editorLeave.promise;
 if(!editorDirty())return run();
 const pending={context:requestContext(),version:state.editorVersion,identity:state.editorIdentity};editorLeave=pending;
 text('unsaved-no','继续编辑');
 pending.promise=confirmAction('放弃未保存的修改？','当前修改尚未保存，确定放弃吗？','放弃修改','unsaved').then(confirmed=>{
  if(editorLeave===pending)editorLeave=null;
  if(!confirmed||!isCurrent(pending.context)||pending.version!==state.editorVersion||pending.identity!==state.editorIdentity||state.savePending!==null)return false;
  return run();
 }).finally(()=>{if(editorLeave===pending)editorLeave=null;});
 return pending.promise;
}
function requestCloseDialog(dialog){if(dialog===$('profile-dialog'))return closeProfile();return dialog===$('editor-dialog')?requestEditorLeave(()=>closeDialog(dialog)):closeDialog(dialog);}
function discardEditorDraft(){editorBaseline=null;editorRoute='';datePicker?.close(false);releasePhotoPicker();stopVoice('');barcodeScanner.stop();clearReview();state.draft=null;state.editorIdentity=null;clearBarcodeLookup();cancelIdentify(false);state.editorVersion++;state.photoVersion++;if($('confirm-dialog').open)closeDialog($('confirm-dialog'),false);state.photos=[];state.photoPending=false;state.savePending=null;$('save-food').removeAttribute('aria-busy');revokePhotos('editor');setPreview(null);updateEditorControls();}
function closeDialog(dialog,restore=true){if(dialog===$('editor-dialog')){editorCloseAllowed=dialog.open;datePicker?.close(false);releasePhotoPicker(false);stopVoice('');barcodeScanner.stop();if(!dialog.open&&state.draft)discardEditorDraft();}dialog.close();const previous=dialogFocus.get(dialog);if(restore&&document.activeElement!==previous){if(previous?.isConnected&&!previous.closest('dialog:not([open])'))previous.focus();else $('inventory-title').focus({preventScroll:true});}}
function writeRoute(hash,replace=false){if(window.location.hash===hash)return;window.history[replace?'replaceState':'pushState']({shiji:true},'',hash);}
function enterView(dialog,hash){closeShelfPanels();if(!inventoryReturn&&state.page==='inventory'&&!$('editor-dialog').open&&!$('detail-dialog').open)inventoryReturn={top:window.scrollY||0,focus:document.activeElement,context:requestContext()};stopVoice('');renderPage('inventory');routeTransition=true;for(const id of ['editor-dialog','detail-dialog'])if($(id)!==dialog&&$(id).open)closeDialog($(id),false);routeTransition=false;writeRoute(hash);document.documentElement.dataset.view=hash.slice(1).split('/')[0];showDialog(dialog);}
const pageNavigation=[['nav-pantry','inventory'],['mobile-pantry','inventory'],['nav-account','account'],['mobile-account','account'],['nav-settings','settings'],['mobile-settings','settings']];
function renderPage(page){
 if(page!=='inventory')closeShelfPanels();
 if(state.page==='account'&&page!=='account')renderAccountEmail();
 $('open-archive').hidden=page!=='inventory';
 state.page=page;for(const name of ['inventory','account','settings'])$(`${name}-view`).hidden=name!==page;
 for(const [id,name] of pageNavigation){const active=name===page;$(id).classList.toggle('active',active);$(id).setAttribute('aria-current',active?'page':'false');}
 document.documentElement.dataset.view=page;document.title=`${{inventory:'我的食品',account:'我的账号',settings:'提醒设置'}[page]} · 食记`;
}
function showPage(page,{route=true,focus=true}={}){
 if(editorActive()&&!allowEditorLeave)return requestEditorLeave(()=>showPage(page,{route,focus}));
 const changed=state.page!==page;if(photoPicker?.suspended){releasePhotoPicker(false);discardEditorDraft();}if(page!=='inventory')inventoryReturn=null;stopVoice('');barcodeScanner.stop();renderPage(page);routeTransition=true;for(const id of ['source-dialog','report-dialog','editor-dialog','detail-dialog'])if($(id).open)closeDialog($(id),false);routeTransition=false;
 if(route)writeRoute(`#${page}`);if(changed&&focus)$(page==='account'?'app-shell':'main').scrollIntoView({behavior:'auto',block:'start'});if(focus)$(page==='inventory'?'page-title':page==='account'?'account-title':'settings-title').focus({preventScroll:true});
}
function hideWelcome(){state.welcome=false;$('welcome-view').hidden=true;$('app-shell').hidden=false;$('skip-link').setAttribute('href','#main');}
function showWelcome(notice=''){
  state.welcome=true;state.loading=false;document.title='食记 · 食品库存与日期助手';routeTransition=true;for(const id of ['source-dialog','report-dialog','editor-dialog','detail-dialog'])if($(id).open)closeDialog($(id),false);routeTransition=false;
  for(const id of ['welcome-guest','welcome-account']){$(id).disabled=!!state.entryPending;if(!state.entryPending)$(id).removeAttribute('aria-busy');}
  $('skip-link').setAttribute('href','#welcome-title');$('welcome-view').hidden=false;$('app-shell').hidden=true;document.documentElement.dataset.view='welcome';writeRoute('#welcome',true);if(notice)message('welcome-error',notice);$('welcome-title').focus({preventScroll:true});
}
async function beginEntry(mode){
  if(state.entryPending)return;const epoch=state.epoch,client=api,version=++entryVersion;const current=()=>epoch===state.epoch&&client===api&&version===entryVersion;
  state.entryPending=true;for(const id of ['welcome-guest','welcome-account']){$(id).disabled=true;$(id).setAttribute('aria-busy','true');}message('welcome-error','');text('welcome-progress','正在连接你的食品架…');
  try{if(!client.token)await startGuest();else{await persistToken();if(!current())return;await refresh();}if(!current())return;hideWelcome();if(mode==='account')openAccount();else{showPage('inventory');}}
  catch(error){if(current()){showWelcome(error.message||'连接暂未完成，请检查网络后重试。');}}
  finally{if(current()){state.entryPending=false;text('welcome-progress','');for(const id of ['welcome-guest','welcome-account']){$(id).disabled=false;$(id).removeAttribute('aria-busy');}}}
}
$('welcome-guest').addEventListener('click',()=>beginEntry('guest'));
$('welcome-account').addEventListener('click',()=>beginEntry('account'));
async function applyRoute(){
  closeShelfPanels();
  if($('profile-dialog').open&&!(await closeProfile())){writeRoute('#account',true);return;}
  const hash=window.location.hash||'#inventory';
  // A native file chooser can temporarily close the dialog. Replaying its
  // existing route must not construct a fresh editor over the retained draft.
  if(photoPicker&&hash===photoPicker.route&&isCurrent(photoPicker.context)&&photoPicker.editor===state.editorVersion)return;
  if(editorActive()&&!allowEditorLeave&&hash!==editorRoute){
    writeRoute(editorRoute,true);
    return requestEditorLeave(()=>{const previous=routeTransition;routeTransition=true;closeDialog($('editor-dialog'),false);routeTransition=previous;writeRoute(hash,true);return applyRoute();});
  }
  if(state.welcome){showWelcome();return;}
  if(hash==='#attention'&&!state.loading){showPage('inventory',{route:false});writeRoute('#inventory',true);resetFilters({renderNow:false});selectInventoryFilter('soon');return;}
  if(hash==='#account'){openAccount();return;}
  if(hash==='#settings'){openSettings();return;}
  if(state.loading&&(hash==='#capture'||hash.startsWith('#food/')||hash.startsWith('#archive/')))return;
  if(hash==='#archive/discarded'||hash==='#archive/consumed'||hash==='#archive/removed'){await openArchive(hash.slice(9));return;}
  if(hash==='#capture'){if(!$('editor-dialog').open)await openEditor();return;}
  if(hash.startsWith('#food/')){
    const parts=hash.slice(6).split('/');let id;try{id=decodeURIComponent(parts[0]);}catch{id='';}
    let item=state.items.find(item=>item.id===id);const context=requestContext(),version=++detailVersion;
    if(!item&&api.token){try{const data=await context.client.request(`/api/items/${encodeURIComponent(id)}`);if(!isCurrent(context)||version!==detailVersion||window.location.hash!==hash)return;item=data.item;}catch(error){if(!isCurrent(context)||version!==detailVersion||window.location.hash!==hash)return;if(error.status===401)errorMessage(error);}}
    if(!item){detailVersion++;revokePhotos('detail');const body=$('detail-body');body.replaceChildren(element('p','empty-state','这份记录不可用。它可能已移除，或不属于当前食品架。'));text('detail-title','记录不可用');$('detail-actions').replaceChildren(action('返回我的食品',()=>closeDialog($('detail-dialog'))));enterView($('detail-dialog'),hash);return;}
    if(parts[1]==='edit'&&!item.isRemoved&&!item.consumedAt){if(!$('editor-dialog').open||state.editId!==id)await openEditor(item);}else await openDetail(item);return;
  }
  showPage(hash==='#main'?state.page:'inventory',{route:false,focus:false});if(hash!=='#main')writeRoute('#inventory',true);
}
window.addEventListener('hashchange',()=>{stopVoice('');for(const id of ['confirm-dialog','search-voice-dialog'])if($(id).open)closeDialog($(id),false);return applyRoute();});
document.querySelectorAll('[data-close]').forEach(button=>button.addEventListener('click',event=>{event.preventDefault();return requestCloseDialog(button.closest('dialog'));}));
document.querySelectorAll('dialog').forEach(dialog=>{
  if(['date-dialog','voice-panel'].includes(dialog.id))return;
  if(['date-filters','inventory-overview','expiry-calendar'].includes(dialog.id)){
    const handle=dialog.querySelector('.panel-title');let start;
    handle.addEventListener('pointerdown',e=>{if(e.pointerType==='touch'&&!e.target.closest('button')){start=e.clientY;handle.setPointerCapture(e.pointerId);}});
    handle.addEventListener('pointerup',e=>{if(start!=null&&e.clientY-start>60)closeDialog(dialog);start=null;});
    handle.addEventListener('pointercancel',()=>{start=null;});
  }
  dialog.addEventListener('click',event=>{if(dialog===$('editor-dialog')&&photoPicker)return;if(event.target===dialog){const rect=dialog.getBoundingClientRect();if(event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom)return requestCloseDialog(dialog);}});
  dialog.addEventListener('cancel',event=>{event.preventDefault();if(dialog===$('editor-dialog')&&photoPicker)return;return requestCloseDialog(dialog);});
  dialog.addEventListener('close',()=>{
    if(['date-filters','inventory-overview','expiry-calendar'].includes(dialog.id))return;
    if(dialog.open){if(dialog===$('editor-dialog'))editorCloseAllowed=false;return;}
    if(dialog===$('editor-dialog')&&photoPicker){photoPicker.suspended=true;return;}
    if(dialog===$('editor-dialog')){const allowed=editorCloseAllowed;editorCloseAllowed=false;if(!allowed&&!routeTransition&&state.savePending===null&&editorDirty()){showDialog(dialog);return requestCloseDialog(dialog);}}
    if(dialog===$('detail-dialog')){detailVersion++;revokePhotos('detail');}
    if(dialog===$('editor-dialog'))discardEditorDraft();
    if(!['confirm-dialog','search-voice-dialog','unsaved-dialog'].includes(dialog.id)&&!routeTransition&&!state.welcome&&state.page==='inventory'&&!['editor-dialog','detail-dialog'].some(id=>$(id).open)){writeRoute('#inventory',true);renderPage('inventory');const back=inventoryReturn;inventoryReturn=null;if(back&&isCurrent(back.context)){if(back.focus?.isConnected)back.focus.focus({preventScroll:true});window.scrollTo?.({top:back.top,behavior:'instant'});}}
  });
});
window.addEventListener('beforeunload',event=>{if(editorDirty()||state.savePending!==null||profileDirty()){event.preventDefault();event.returnValue='';}});
$('toast-close').addEventListener('click',clearToast);
$('toast-action').addEventListener('click',async()=>{
 const operation=toastAction;if(!operation)return;
 if(!undoValid(operation)){invalidateUndo();return;}
 // Consume the action before any await. Old completions cannot publish over a newer message.
 toastAction=null;$('toast-action').hidden=true;$('toast-action').textContent='';
 const current=()=>toastVersion===operation.version&&isCurrent(operation.context);
 try{await operation.run(current);}catch(error){if(current())announce(errorMessage(error));}
});
function confirmAction(title,body,label='确认',prefix='confirm'){
  text(`${prefix}-title`,title);text(`${prefix}-message`,body);text(`${prefix}-yes`,label);
  const dialog=$(`${prefix}-dialog`);showDialog(dialog);
  return new Promise(resolve=>{
    let result=false;
    const yes=()=>{result=true;closeDialog(dialog);};const no=()=>closeDialog(dialog);
    const closed=()=>{$(`${prefix}-yes`).removeEventListener('click',yes);$(`${prefix}-no`).removeEventListener('click',no);dialog.removeEventListener('close',closed);resolve(result);};
    $(`${prefix}-yes`).addEventListener('click',yes);$(`${prefix}-no`).addEventListener('click',no);dialog.addEventListener('close',closed);
  });
}
async function busy(button,fn){if(button?.disabled)return;const label=button?.textContent;if(button){button.disabled=true;button.setAttribute('aria-busy','true');}try{return await fn();}finally{if(button){button.disabled=false;button.removeAttribute('aria-busy');if(label&&button.childElementCount===0)button.textContent=label;}}}
function errorMessage(error){if(error.status===401){clearPrivateViews();state.user=null;state.items=[];state.error='此设备的连接已失效。请验证邮箱找回记录，或开始新的食品架。';deviceBridge.clearNativeNotifications().catch(()=>{});render();renderSettings();return state.error;}if(deviceBridge.nativeStatus().isNative&&(error.code==='NETWORK_ERROR'||error.code==='TIMEOUT'))return '网络连接失败，请重试';return error.message||'操作未完成，请稍后重试';}
function requestContext(){return {epoch:state.epoch,client:api,token:api.token};}
function isCurrent(context){return context.epoch===state.epoch&&context.client===api&&context.token===api.token;}
async function attempt(fn,button,feedback){let context=requestContext(),transition=false;const operation={current:()=>isCurrent(context),adopt:()=>{context=requestContext();transition=true;}};try{return await busy(button,()=>fn(operation));}catch(error){if(!isCurrent(context))return;const value=errorMessage(error);if(transition){state.loading=false;state.transitionError=true;state.error=value;render();renderSettings();}if(feedback)message(feedback,value);else announce(value);}}
const voiceFields=[{key:'home',buttonId:'voice-entry',label:'食品记录',input:()=>$('home-voice-text')},{key:'search',label:'搜索关键词',input:()=>$('search')},...['name','brand','storageHint','openedAdvice'].map((key,i)=>({key,label:['食品信息','品牌','包装存放说明','包装开封后说明'][i],input:()=>formValue(key)}))];
const voiceButton=target=>$(target.buttonId||`voice-${target.key}`);
const inventoryVoiceTarget=target=>['home','search'].includes(target.key);
let voiceTarget=null,voiceVersion=0,voiceConsentPending=false,voiceMode='system';
function renderVoiceControls(){for(const target of voiceFields){const active=voiceTarget?.key===target.key;const finishing=active&&voiceMode==='recorded'&&recordedInput.phase==='listening';const button=voiceButton(target);button.disabled=!!voiceTarget&&!active||!inventoryVoiceTarget(target)&&(!$('editor-dialog').open||state.savePending!==null||state.identifyPending!==null||state.photoPending);button.setAttribute('aria-pressed',String(active));button.setAttribute('aria-label',finishing?'完成识别':active?`取消${target.label}语音输入`:target.key==='name'?'语音补充商品信息':`语音输入${target.label}`);text(`voice-${target.key}-label`,finishing?'完成识别':active?'停止':target.key==='search'?'语音搜索':target.key==='home'?'语音录入':target.key==='name'?'语音补充':'语音');}$('generate-voice-draft').disabled=!!voiceTarget||!$('home-voice-text').value.trim()||$('editor-dialog').open;renderHomeVoiceDisclosure();}
function renderHomeVoiceDisclosure(){
 const expanded=!$('home-voice-composer').hidden;
 $('toggle-home-voice').setAttribute('aria-expanded',String(expanded));
 text('home-voice-toggle-label',expanded?'收起语音':$('home-voice-text').value.trim()?'语音 · 有草稿':'语音录入');
}
$('toggle-home-voice').addEventListener('click',()=>{
 const panel=$('home-voice-composer');panel.hidden=!panel.hidden;
 if(panel.hidden&&voiceTarget?.key==='home')stopVoice('');
 renderHomeVoiceDisclosure();
 if(!panel.hidden)$('home-voice-text').focus({preventScroll:true});
});
const voiceFactLabels={name:'食品名称',category:'类别',quantity:'数量与单位',location:'存放位置',expiry:'到期日期',production:'生产日期',shelfLife:'保质期'};
function clearVoiceResults(){state.voiceReview=null;$('voice-results').replaceChildren();$('voice-results').hidden=true;}
function voiceFactText(kind,patch,parsed){
 if(kind==='name')return patch.name;
 if(kind==='category')return categoryNames[patch.category]||'待确认';
 if(kind==='quantity')return `${patch.quantity} ${patch.unit}`;
 if(kind==='location')return locationNames[patch.location]||'待确认';
 if(kind==='production')return patch.productionDate||`待确认：${patch.productionRaw||''}`;
 if(kind==='shelfLife')return patch.shelfLifeValue?`${patch.shelfLifeValue} ${{days:'天',months:'个月',years:'年'}[patch.shelfLifeUnit]}`:`待确认：${patch.shelfLifeRaw||''}`;
 const remaining=daysUntil(patch.expiryDate,parsed.today);return patch.expiryDate?`${patch.expiryDate}${remaining===null?'':`（按设备日期 ${parsed.today}：${remaining<0?`已过 ${-remaining} 天`:`剩余 ${remaining} 天`}）`}`:`待确认：${patch.expiryRaw||''}`;
}
function renderVoiceResults(){
 const review=state.voiceReview,host=$('voice-results');host.replaceChildren();host.hidden=!review;if(!review)return;
 host.append(element('h3','','语音解析结果'),element('p','help-text',`原话：${review.parsed.original}`));
 const current=()=>state.voiceReview===review&&isCurrent(review.context)&&review.editor===state.editorVersion&&review.identity===state.editorIdentity&&$('editor-dialog').open&&state.savePending===null&&state.identifyPending===null&&!state.photoPending;
 for(const row of review.rows){
  const title=voiceFactLabels[row.kind],node=element('div','ai-suggestion');node.append(element('strong','',title),element('p','',voiceFactText(row.kind,row.candidate,review.parsed)),element('p','help-text',({applied:'已填入草稿 · 待核对',same:'与当前信息一致，保留原信息',uncertain:'原话待确认，未推断具体数值；已有确定值保持不变。',conflict:'与已有信息不同，已保留当前值，请选择。',kept:'已保留当前信息',adopted:'已采用语音内容 · 待核对'})[row.status]));
  if(row.status==='conflict'){
   if(row.affectsComputed)node.append(element('p','help-text','采用后会重新核对由生产日期与保质期计算的到期日，保存时由服务器重新计算。'));
   node.append(element('p','help-text',`当前：${voiceFactText(row.kind,row.before,{})}`),action(`采用语音的${title}`,()=>{
    if(!current())return;const adopted=adoptVoiceSuggestion(state.draft,row,{...draftContext(),deviceToday:localToday(new environment.Date())});
    if(adopted.issues.length){message('draft-notice',adopted.issues.map(issue=>issue.text).join('；'));return;}
    commitDraft(adopted);row.status='adopted';renderVoiceResults();updateExpiryPreview();
   },'secondary'),action(`保留已有${title}`,()=>{if(!current())return;row.status='kept';renderVoiceResults();},'text-button'));
  }
  host.append(node);
 }
 for(const warning of review.parsed.warnings)host.append(element('p','help-text',warning));
}
function applyFoodSpeech(parsed){
 if(!parsed.valid){message('draft-notice',parsed.message);return false;}
 if(!reviewControlsAgree()){message('draft-notice','有输入内容尚未同步，原内容与语音原话均未覆盖。请先核对当前字段，再重新说出补充信息。');return false;}
 const merged=mergeVoiceDraft(state.draft,parsed,{...draftContext(),finalConfirmed:!!state.confirmedSnapshot});if(merged.issues.length){message('draft-notice',merged.issues.map(issue=>issue.text).join('；'));return false;}
 state.manualEntry=false;
 commitDraft(merged);state.voiceReview={parsed,rows:merged.rows,context:requestContext(),editor:state.editorVersion,identity:state.editorIdentity};renderVoiceResults();updateExpiryPreview();
 if(Object.hasOwn(parsed.patch,'shelfLifeRaw')||parsed.patch.productionDate)$('more-dates').open=true;
 message('draft-notice',parsed.message+(merged.suggestions.length?' 已有信息存在差异，保留原值；可在语音解析结果中选择。':''));return true;
}
let voicePanelTarget=null;
function renderVoicePanel(phase,message,target){
 const panel=$('voice-panel');
 if(['complete','cancelled'].includes(phase)||phase==='idle'&&!target){voicePanelTarget=null;if(panel.open)panel.close();return;}
 if(!target||!['starting','listening','recognizing','processing','error','unsupported'].includes(phase))return;
 voicePanelTarget=target;panel.dataset.phase=phase;
 text('voice-panel-title',({starting:'准备语音输入',listening:'正在聆听',recognizing:'正在聆听',processing:'正在识别',error:'未完成识别',unsupported:'暂不支持语音'})[phase]);
 text('voice-panel-purpose',target.key==='search'?'搜索库存 · 不会新增食品':target.key==='home'?'录入食品 · 识别后生成草稿':`填写${target.label}`);
 text('voice-panel-message',message);
 text('voice-panel-cancel',['error','unsupported'].includes(phase)?'关闭':'取消');
 $('voice-panel-finish').hidden=voiceMode!=='recorded'||phase!=='listening';
 $('voice-panel-compatible').hidden=!['error','unsupported'].includes(phase)||voiceMode==='recorded'||!state.capabilities.speechConfigured||!recordedInput.availability();
 if(!panel.open)showDialog(panel);
}
function voiceState({phase,message}){const target=voiceTarget;if(target){const status=$(`voice-${target.key}-status`);status.replaceChildren();status.textContent=message;if(voiceMode==='recorded'&&phase==='listening')status.append(action('取消录音',()=>stopVoice(),'text-button'));if(['error','unsupported'].includes(phase)&&state.capabilities.speechConfigured&&recordedInput.availability())status.append(action('使用兼容语音',()=>startVoice(target,{compatible:true}),'text-button'));}renderVoicePanel(phase,message,target);if(['complete','error','cancelled','unsupported'].includes(phase))voiceTarget=null;updateEditorControls();}
const voiceInput=createVoiceInput({getRecognition:()=>window.SpeechRecognition||window.webkitSpeechRecognition,nativeRecognition:()=>deviceBridge.getNativeSpeechRecognition(),secureContext:window.isSecureContext===true,onState:voiceState,setTimeout,clearTimeout});
const recordedInput=createRecordedSpeech({getMedia:()=>window.navigator.mediaDevices.getUserMedia({audio:true}),Recorder:window.MediaRecorder,secureContext:window.isSecureContext===true,transcribe:(body,signal)=>api.request('/api/speech/transcribe',{method:'POST',body,signal}),onState:voiceState,setTimeout,clearTimeout});
function stopVoice(message='已取消语音输入，原内容保留。'){voiceVersion++;if(voiceConsentPending){voiceConsentPending=false;for(const id of ['confirm-dialog','search-voice-dialog'])if($(id).open)closeDialog($(id));}voiceInput.stop('');recordedInput.stop(message);voiceTarget=null;renderVoicePanel('cancelled','',null);renderVoiceControls();}
$('voice-panel-cancel').addEventListener('click',()=>stopVoice());
$('voice-panel-finish').addEventListener('click',()=>{if(voiceTarget&&voiceMode==='recorded')recordedInput.finish();});
$('voice-panel-compatible').addEventListener('click',()=>{const target=voicePanelTarget;stopVoice('');if(target)void startVoice(target,{compatible:true});});
$('voice-panel').addEventListener('cancel',event=>{event.preventDefault();stopVoice();});
$('voice-panel').addEventListener('close',()=>{if(voicePanelTarget&&voiceTarget&&!$('voice-panel').open)stopVoice();});
async function startVoice(target,{compatible=false}={}){
 if(voiceTarget?.key===target.key){if(voiceMode==='recorded'&&recordedInput.phase==='listening')recordedInput.finish();else stopVoice();return;}if(voiceButton(target).disabled)return;
 const recorded=compatible||!voiceInput.availability();
 if(recorded&&(!state.capabilities.speechConfigured||!recordedInput.availability())){text(`voice-${target.key}-status`,'此浏览器或 Android WebView 不支持语音输入，兼容录音当前不可用。请使用HTTPS、允许麦克风，或手动输入及系统键盘语音。');return;}
 stopVoice('');barcodeScanner.stop();const input=target.input(),original=input.value,selection=input.selectionStart??original.length,end=input.selectionEnd??selection,context=requestContext(),editor=state.editorVersion;
 const token=++voiceVersion;const current=()=>token===voiceVersion&&isCurrent(context)&&input.value===original&&!input.disabled&&(inventoryVoiceTarget(target)?!$('editor-dialog').open&&window.location.hash==='#inventory':editor===state.editorVersion&&$('editor-dialog').open&&state.savePending===null&&state.identifyPending===null&&!state.photoPending);
 voiceMode=recorded?'recorded':'system';voiceTarget=target;voiceConsentPending=true;text(`voice-${target.key}-status`,'启动前请确认音频处理方式。');updateEditorControls();
 const purpose=target.key==='search'?'转写文字仅用于搜索本人库存，不会新增或修改食品。':target.key==='home'?'先转写食品信息，点击“生成记录”后解析为新增草稿，核对后才能保存。':target.key==='name'?'一句话补充食品名称、数量、位置、保质期和日期。明确的相对日期按设备本地日期计算；已有信息不同会保留原值供你选择，核对后才能保存。':'转写只填入当前食品字段，核对后才能保存。';
 const agreed=await confirmAction(target.key==='search'?'语音搜索':target.key==='home'?'语音录入食品':recorded?'使用兼容语音？':'使用系统语音输入？',purpose+(recorded?'同意后录制最多30秒语音，点击“完成识别”后经食记服务器上传阿里云百炼转写，可能产生少量API费用。食记仅临时处理，不保存录音；取消会丢弃未提交录音，已发出的调用可能计费。请勿口述敏感信息。识别结果可修改，填写草稿后仍需核对，不自动保存。':'点击同意后，麦克风音频由浏览器或Android系统语音服务处理，可能发送至其服务商。食记无法确认该服务商或是否离线处理；此方式不录制、保存或向食记服务器上传录音。识别结果可修改，填写草稿后仍需核对，不会自动保存食品。'),'同意并开始聆听',target.key==='search'?'search-voice':'confirm');
 if(token!==voiceVersion)return;voiceConsentPending=false;
 if(!agreed||!current()){stopVoice(agreed?'页面或内容已变化，已取消语音输入。':'已取消语音输入，未启动麦克风。');return;}
 (recorded?recordedInput:voiceInput).start({consent:true,isCurrent:current,onResult:transcript=>{
  if(!current())return;
  if(target.key==='name'){const parsed=parseFoodSpeech(transcript,{today:localToday(new environment.Date())});if(!parsed.valid){text('voice-name-status',parsed.message);message('draft-notice',parsed.message);return;}if(applyFoodSpeech(parsed))text('voice-name-status','已解析食品字段。已有信息不同的项目请在解析结果中选择；尚未保存。');input.focus({preventScroll:true});return;}
  const next=original.slice(0,selection)+transcript+original.slice(end);const limit=input.maxLength>0?input.maxLength:target.key==='search'?200:10000;
  if(next.length>limit){text(`voice-${target.key}-status`,`识别文字超过 ${limit} 字限制，未填入，原内容保留。请缩短后重试或手动输入。`);return;}
  if(!inventoryVoiceTarget(target))state.manualEntry=false;
  input.value=next;input.dispatchEvent(new Event('input',{bubbles:true}));input.focus({preventScroll:true});
 }});
}
function startSearchVoice(){return startVoice(voiceFields.find(target=>target.key==='search'));}
function startEntryVoice(){return startVoice(voiceFields.find(target=>target.key==='home'));}
for(const target of voiceFields){voiceButton(target).addEventListener('click',target.key==='search'?startSearchVoice:target.key==='home'?startEntryVoice:()=>startVoice(target));target.input().addEventListener('input',()=>{if(voiceTarget?.key===target.key)stopVoice('文字已手动修改，语音输入已取消。');renderVoiceControls();});}
$('generate-voice-draft').addEventListener('click',()=>attempt(async()=>{
 const original=$('home-voice-text').value,result=voiceEntryDraft(original,{today:localToday(new environment.Date())});if(!result.valid){text('voice-home-status',result.message);return;}
 const context=requestContext(),version=state.editorVersion+1;stopVoice('');const opening=openEditor(),identity=state.editorIdentity,revision=state.draft?.draftRevision,photoVersion=state.photoVersion;await opening;
 if(!isCurrent(context)||state.editorVersion!==version||!$('editor-dialog').open||$('home-voice-text').value!==original)return;
 if(state.editId){message('draft-notice','已找回上次保存的记录，原话尚未填入。请返回库存后另建记录。');return;}
 if(identity!==state.editorIdentity||revision!==state.draft?.draftRevision||photoVersion!==state.photoVersion||state.savePending!==null||state.identifyPending!==null||state.photoPending||state.confirmedSnapshot||voiceTarget||barcodeScanner.active||!reviewControlsAgree()){message('draft-notice','表单已更新，原话未覆盖任何字段。请继续手动核对，或返回首页重新生成。');return;}
 applyFoodSpeech(voiceEntryDraft(original,{today:localToday(new environment.Date())}));text('editor-title','核对食品记录');text('editor-step','语音或文本草稿 · 核对后保存');formValue('name').focus({preventScroll:true});
},$('generate-voice-draft'),'voice-home-status'));
async function persistToken(){if(deviceBridge.nativeStatus().isNative)await deviceBridge.setNativeConfig({apiBase:api.base,token:api.token,notificationsEnabled:state.nativeEnabled});else localStorage.setItem('shiji.session',api.token);}
async function syncNotifications({reportFailure=false}={}){
  const feedbackVersion=toastVersion,context=requestContext();
  try{await deviceBridge.syncNativeNotifications({items:state.items,settings:{...state.settings,enabled:state.nativeEnabled},today:state.today,accountId:state.user?.id||''});}
  catch{if(reportFailure)throw new Error('本机计划更新失败，请重试。');if(isCurrent(context)&&state.nativeEnabled&&feedbackVersion===toastVersion)announce('本机通知尚未同步，请在提醒设置中检查权限');}
  if(isCurrent(context))renderNativeState();
}
function setConnectionNotice(value){const node=$('connection-notice');node.replaceChildren();node.hidden=!value;if(!value)return;node.append(element('span','',value));if(deviceBridge.nativeStatus().isNative&&value==='网络连接失败，请重试'){node.append(action('重试',()=>attempt(retryConnection,$('refresh')),'text-button'));return;}node.append(action('我的账号',openAccount,'text-button'));if(state.transitionError)node.append(action('重试连接',()=>attempt(retryConnection),'text-button'));else if(!state.user&&api.token)node.append(action('重新连接并验证邮箱',()=>attempt(recoverSession),'text-button'));}
async function retryConnection(){const context=requestContext();if(state.transitionError)await persistToken();if(!isCurrent(context))return;if(api.token)await refresh();else await startGuest();}
async function refresh(){
  if(!api.token)return;
  const context=requestContext(),version=++refreshVersion,reminderVersion=reminderReadVersion;const client=context.client;
  $('inventory').setAttribute('aria-busy','true');
  try{
    const [session,inventory,reminders]=await Promise.all([client.request('/api/session'),client.request('/api/items'),client.request('/api/reminders')]);
    if(!isCurrent(context)||version!==refreshVersion)return;
    state.user=session.user;state.capabilities=session.capabilities||{};state.items=inventory.items;const priorToday=state.today;state.today=inventory.today||session.today;if(state.draft){state.draft=withDraftContext(state.draft,draftContext());if(priorToday!==state.today)invalidateChecks();}
    // Inventory can refresh independently, but a read overlapping a reminder write is not authoritative.
    if(reminderVersion===reminderReadVersion&&!reminderWrites.has(client))state.settings=reminders;
    state.error='';state.transitionError=false;state.loading=false;
    render();renderSettings();void syncNotifications();
  }catch(error){if(!isCurrent(context)||version!==refreshVersion)return;state.loading=false;state.error=connectionErrorMessage(error);render();throw error;}
  finally{if(isCurrent(context)&&version===refreshVersion)$('inventory').setAttribute('aria-busy','false');}
}
const toolsUI=recordTools({$,element,action,open:id=>showDialog($(id)),close:closeDialog,context:requestContext,current:isCurrent,error:errorMessage});
$('open-report').addEventListener('click',()=>toolsUI.showReport(state.today));
const expiryCalendar=createExpiryCalendar({$,element,action,open:beginShelfPanel,close:closeDialog,select:selectInventoryFilter});
function filterName(value){return validDate(value)?value+' 到期':inventoryFilterNames[value];}
const inventoryFilterNames={all:'全部库存',soon:'需关注',unknown:'待确认',expired:'已过标注日',today:'今天到期',near:'临期',upcoming:'即将到期',opened:'已开封'};
const inventoryShortcuts=[['stat-all','all','total'],['stat-upcoming','upcoming','upcoming'],['stat-expired','expired','expired'],['stat-opened','opened','opened']];
function renderInventoryFilters(overview){
  document.querySelectorAll('[data-filter]').forEach(button=>{const active=button.dataset.filter===state.filter;button.classList.toggle('selected',active);button.setAttribute('aria-pressed',String(active));});
  for(const [id,filter,count] of inventoryShortcuts){$(id).setAttribute('aria-pressed',String(state.filter===filter));$(id).setAttribute('aria-label',`查看${inventoryFilterNames[filter]}，${overview.counts[count]}条记录`);}
  const extra=!['all','soon','unknown'].includes(state.filter);
  const labels=[extra?filterName(state.filter):'',state.location!=='all'?locationNames[state.location]:''].filter(Boolean);
  $('expiry-option').hidden=!validDate(state.filter);
  $('expiry-option').value=validDate(state.filter)?state.filter:'';
  text('expiry-option',validDate(state.filter)?filterName(state.filter):'');
  $('active-filters').hidden=!labels.length;
  $('clear-filters').hidden=!state.query.trim()||!labels.length;
  text('active-filter-label',labels.length?labels.join(' · ')+' · '+overview.visible.length+' 条':'');
  $('shelf-tabs').hidden=!overview.total&&!state.loading&&!state.query&&state.filter==='all'&&state.location==='all';
  $('open-filters').hidden=!overview.total&&!state.loading;
  $('open-overview').hidden=!overview.total&&!state.loading&&!state.error;
  if($('date-filters').open) previewFilters();

}
// Tile numbers refer to the 4 × 4 grocery sheet. Private thumbnails replace the fallback.
const groceryTiles=[
  [/吐司|面包|法棍/,1],[/酸奶|酸乳/,3],[/牛奶|鲜奶|纯奶/,2],[/燕麦|麦片/,4],
  [/饺子|水饺|蒸饺|小笼包/,5],[/鸡蛋|鸭蛋/,6],[/苹果/,7],[/白菜|青菜|油菜/,8],
  [/三文鱼|鲑鱼/,9],[/果汁|橙汁/,10],[/曲奇|饼干/,11],[/香蕉/,12],
  [/西红柿|番茄/,13],[/大米|米饭/,14],[/果酱|蜂蜜/,15]
];
function foodDrawing(item){
  const drawing=element('div',`food-drawing ${item.category||'other'}`);
  const tile=groceryTiles.find(([pattern])=>pattern.test(item.name))?.[1];
  if(tile){
    const art=element('span','produce');
    art.dataset.column=String(tile%4);
    art.dataset.row=String(Math.floor(tile/4));
    art.setAttribute('aria-hidden','true');
    drawing.append(art);
  }else drawing.append(icon(item.category==='dairy'?'milk':categoryNames[item.category]?item.category:'other'));
  return drawing;
}
function updateStory(total,counts){
  const scoped=state.query.trim()||state.location!=='all';
  $('shelf-story').hidden=!counts.total||state.loading;
  $('inventory-view').classList.toggle('empty-shelf',!total&&!state.loading&&!scoped);
  $('inventory-view').classList.toggle('empty-results',!!total&&!counts.total);
  text('stamp-month',Number(state.today?.slice(5,7))+' 月');text('stamp-day',Number(state.today?.slice(-2)));
  text('story-number',counts.attention||counts.total);
  text('story-title',counts.attention?' 条记录需关注':scoped?' 条记录符合条件':' 条记录在架');
  const shortcut=$('story-filter');
  shortcut.dataset.target=counts.attention?'soon':'all';
  shortcut.setAttribute('aria-label',counts.attention?`查看 ${counts.attention} 条记录需关注的食品`:`查看当前范围的 ${counts.total} 条记录`);
  const notes=[];
  if(counts.expired)notes.push(`已过 ${counts.expired}`);
  if(counts.today)notes.push(`今天到期 ${counts.today}`);
  if(counts.near)notes.push(`临期 ${counts.near}`);
  if(!notes.length&&counts.unknown)notes.push(`${counts.unknown} 条待补日期`);
  text('story-note',notes.join(' · ')||(counts.total?'暂时没有临期食品':'试试其他关键词或位置'));
  $('shelf-story').classList.toggle('attention',!!counts.attention);
}
function render(){
  if(toastAction&&!undoValid(toastAction))invalidateUndo();
  const overview=inventoryPresentation(state.items,{filter:state.filter,location:state.location,query:state.query});
  const {total,counts,visible,visibleAttention:attention}=overview;
  updateStory(total,counts);
  expiryCalendar.render(overview,state);
  renderInventoryFilters(overview);
  const days=state.settings.daysBefore??3;
  text('upcoming-stat-label',days?`今天及${days}天内`:'今天到期');text('upcoming-scope',`${days?`今天及未来 ${days} 天`:'今天到期'}（不含已过标注日），最多预览 3 条；已过标注日请查看需关注。`);
  text('inventory-scope-note',`${state.filter==='soon'?'需关注包含已过标注日、今天到期和临期。':''}按搜索和位置统计。待确认日期暂不提醒，不判断食品安全。`);text('overview-title',state.query.trim()||state.location!=='all'?'当前范围概览':'库存概览');
  text('side-count',total);text('inventory-count',visible.length);text('inventory-title-label',state.filter==='all'&&(state.query.trim()||state.location!=='all')?'筛选结果':filterName(state.filter)||'筛选结果');text('count-all',counts.total);text('count-soon',counts.attention);text('count-unknown',counts.unknown);text('scope-count',overview.counts.total);text('scope-label',state.query.trim()||state.location!=='all'?'当前范围库存':'当前库存');text('upcoming-count',overview.counts.upcoming);text('expired-count',overview.counts.expired);text('opened-count',overview.counts.opened);
  text('intro-sub',total?attention?`当前筛选有 ${attention} 份食品值得先看看，记得核对包装上的日期。`:visible.length?`${visible.length} 份食品各有位置，今天也别忘了好好吃饭。`:'当前筛选没有匹配食品，可调整日期、搜索或存放位置。':'当前食品架为空，可以添加食品，或查看已吃完和已移除的记录。');
  text('today-label',state.today?new Intl.DateTimeFormat('zh-CN',{month:'long',day:'numeric',weekday:'long',timeZone:'Asia/Shanghai'}).format(new environment.Date(`${state.today}T12:00:00+08:00`)):'今天的食品架');
  setConnectionNotice(state.error);$('guest-notice').hidden=!state.user||!!state.user.emailVerified;
  const container=$('inventory');if(container.contains(document.activeElement))$('inventory-title').focus({preventScroll:true});revokePhotos('inventory');thumbnails.reset(new Set(state.items.filter(item=>item.hasPhoto).map(item=>thumbnailKey(api,state.user,item))));const version=++inventoryVersion;container.replaceChildren();container.setAttribute('aria-busy',String(state.loading));
  renderUpcoming(overview.upcoming,version);
  if(state.loading){renderEmpty('正在打开食品架…','请稍候');return;}
  if(!visible.length){
    if(state.error&&!total){renderEmpty('食品架暂时没有连接',state.error,deviceBridge.nativeStatus().isNative&&state.error==='网络连接失败，请重试'?'重试':'重新连接',()=>attempt(retryConnection,$('refresh')));return;}
    if(total){
      const query=state.query.trim();
      renderEmpty(query?'没有匹配的食品':'当前筛选下没有食品',query?'可以只清除关键词，保留日期和位置。':'换个日期或存放位置试试。','查看全部',resetFilters);
      if(query)container.children[0].append(action('清除关键词',()=>{
        $('search').value='';finishSearch();focusInventory();
      },'text-button'));
      return;
    }
    renderEmpty('食品架暂时是空的','拍下包装和日期，核对后入架。历史记录可在归档查看。','拍照添加',()=>$('add-photo').click(),true);return;
  }
  let pendingHeading=false;
  for(const item of visible){
    if(item.status==='unknown'&&!pendingHeading&&visible[0].status!=='unknown'){container.append(element('h3','pending-heading','日期待确认'));pendingHeading=true;}
    const fresh=item.id===state.freshItemId;const row=element('article',`food-row${fresh?' new-entry':''}`);row.dataset.itemId=item.id;
    const drawing=foodDrawing(item);
    const main=element('div','food-main');const name=action(item.name,()=>openDetail(item),'food-name');name.setAttribute('aria-label',`查看${item.name}的食品记录`);main.append(name);
    const meta=element('div','food-meta');meta.append(element('span','',`${item.quantity} ${item.unit} · ${locationNames[item.location]||'常温'}`));if(item.brand)meta.append(element('span','',item.brand));if(item.openedAt)meta.append(element('span','opened-tag',openingText(item)));if(item.snoozeUntil>state.today)meta.append(element('span','snooze-tag','暂停至 '+item.snoozeUntil.slice(5).replace('-','/')));main.append(meta);
    const date=element('div',`food-date due-${item.status}`);const status=element('span','date-status',item.status==='expired'?`已过 ${Math.abs(item.daysLeft)} 天`:dueText(item));
    status.setAttribute('aria-label',dueText(item));date.append(status);if(item.expiryDate&&item.status!=='unknown'){const sameYear=state.today&&item.expiryDate.slice(0,4)===state.today.slice(0,4);
      const time=element('time','',sameYear?item.expiryDate.slice(5).replace('-','/'):item.expiryDate);
      time.dateTime=item.expiryDate;time.title=item.expiryDate;time.setAttribute('aria-label',item.expiryDate);date.append(time,element('small','date-source',item.expirySource==='computed'?'标签推算':item.expirySource==='manual'?'用户确认':'包装标注'));}else date.append(element('span','date-pending','暂不提醒'));
    const actions=element('div','row-actions');
    if(item.status==='unknown')actions.append(itemAction(item,'补日期',()=>editExpiry(item),'row-action fix-date'));
    if(!item.openedAt)actions.append(itemAction(item,state.capabilities.inventoryV4&&item.quantity>1?'开 1 '+item.unit:'记开封',event=>recordOpening(item,event.currentTarget),'row-action'));
    else actions.append(itemAction(item,'撤销开封',event=>undoOpening(item,event.currentTarget),'row-action'));
    actions.append(itemAction(item,useLabel(item),event=>consumeItem(item,event.currentTarget),'row-action consume-button'));
    row.append(drawing,main,date,actions);container.append(row);
    if(item.hasPhoto)loadThumbnail(item,drawing,version);
    if(fresh)state.freshItemId=null;
  }
}
function loadThumbnail(item,drawing,version,scope='inventory'){
 const context=requestContext();
 thumbnails.observe(drawing,{
  key:thumbnailKey(context.client,state.user,item),
  versioned:!!(item.photoRevision||item.photos?.[0]?.id),
  current:()=>isCurrent(context)&&version===inventoryVersion&&drawing.isConnected,
  fetch:signal=>context.client.photo(item.id,item.photos?.[0]?.id,signal),
  transientUrl:blob=>privatePhoto(blob,scope),
  show:url=>{
   const img=element('img','food-thumb');
   img.alt=`${item.name}的包装`;
   img.src=url;
   drawing.replaceChildren(img);
  }
 });
}
function renderUpcoming(items,version){
 $('upcoming-section').hidden=!state.loading&&!state.error&&!items.length;
 const host=$('upcoming-list');revokePhotos('upcoming');host.replaceChildren();
 if(state.loading){host.append(element('p','upcoming-empty','正在查看包装日期…'));return;}
 if(state.error){host.append(element('p','upcoming-empty','暂未完成同步，请刷新库存后核对临期记录。'));return;}
 if(!items.length){host.append(element('p','upcoming-empty','暂时没有即将到期的记录。日期待确认的食品，可在下方补充。'));return;}
 for(const item of items){const row=element('article','upcoming-row'),drawing=foodDrawing(item);const copy=element('div','upcoming-copy');copy.append(action(item.name,()=>openDetail(item),'food-name'),element('p','food-meta',`${item.quantity} ${item.unit} · ${item.openedAt?'已记录开封':'未开封'}`));const date=element('div',`upcoming-date due-${item.status}`);date.append(element('span','',dueText(item)));if(item.expiryDate){const time=element('time','food-expiry',`${item.expirySource==='manual'?'用户确认到期':item.expirySource==='computed'?'计算到期':'包装到期'}：${item.expiryDate}`);time.dateTime=item.expiryDate;copy.append(time);}const more=action('',()=>openDetail(item),'upcoming-open');more.setAttribute('aria-label',`查看${item.name}详情`);more.append(icon('arrow'));row.append(drawing,copy,date,more);host.append(row);if(item.hasPhoto)loadThumbnail(item,drawing,version,'upcoming');}
}
function focusInventory(){ if($('inventory-overview').open)closeDialog($('inventory-overview'),false);
  $('shelf-tabs').scrollIntoView({block:'nearest',behavior:'auto'});$('inventory-title').focus({preventScroll:true}); }
function selectInventoryFilter(value){state.filter=value;render();focusInventory();}
$('story-filter').addEventListener('click',()=>selectInventoryFilter($('story-filter').dataset.target));
$('upcoming-all').addEventListener('click',()=>selectInventoryFilter('upcoming'));
for(const [id,filter] of inventoryShortcuts)$(id).addEventListener('click',()=>selectInventoryFilter(filter));
for(const id of ['overview-all','clear-filters'])$(id).addEventListener('click',()=>{resetFilters();focusInventory();});
function closeOriginatingDetail(item,version){if(version===detailVersion&&$('detail-dialog').open&&window.location.hash===`#food/${encodeURIComponent(item.id)}`)closeDialog($('detail-dialog'));}
function itemPending(item){const marker=itemMutations.get(item.id);return marker&&isCurrent(marker.context);}
function itemAction(item,label,handler,className){const button=action(label,handler,className);button.dataset.itemAction=item.id;button.disabled=!!itemPending(item);return button;}
function syncMutationButtons(){for(const button of document.querySelectorAll('[data-item-action]')){const pending=!!itemPending({id:button.dataset.itemAction});button.disabled=pending;button.setAttribute('aria-busy',String(pending));}}
function holdItem(id,context,button){
 if(itemPending({id}))return null;invalidateUndo(id);const marker={context};itemMutations.set(id,marker);if(button){button.disabled=true;button.setAttribute('aria-busy','true');}syncMutationButtons();
 return ()=>{if(itemMutations.get(id)!==marker)return;itemMutations.delete(id);if(button){button.disabled=false;button.removeAttribute('aria-busy');}syncMutationButtons();};
}
async function mutateItem(item,button,operation,feedbackCurrent){
 const context=requestContext(),release=holdItem(item.id,context,button);if(!release)return;
 try{
   return await operation(context,release);
 }catch(error){
   if(!isCurrent(context))return;
   if(feedbackCurrent&&!feedbackCurrent())return;
   announce(errorMessage(error));
   if(error.status===409){
     archiveRevision++;archiveCache.clear();
     const version=detailVersion;
     void refresh().then(()=>{
       if(!isCurrent(context)||version!==detailVersion||!$('detail-dialog').open)return;
       if(window.location.hash.startsWith('#archive/'))return openArchive(window.location.hash.slice(9));
       if(window.location.hash!=='#food/'+encodeURIComponent(item.id))return;
       const latest=state.items.find(row=>row.id===item.id);
       if(latest)return openDetail(latest);
       closeDialog($('detail-dialog'));
     }).catch(()=>{}); // refresh displays its own connection notice.
   }
 }
 finally{release();}
}
function applySavedItem(item,removeId){
 archiveRevision++;archiveCache.clear();
 refreshVersion++;if(removeId)state.items=state.items.filter(record=>record.id!==removeId);
 if(item?.id){const index=state.items.findIndex(record=>record.id===item.id);state.items=state.items.filter(record=>record.id!==item.id);if(!item.consumedAt&&!item.isRemoved)state.items.splice(index<0?state.items.length:index,0,item);}
 state.items=orderInventoryItems(state.items);state.loading=false;state.error='';render();
}
function refreshAfterMutation(context){if(!isCurrent(context))return;void refresh().catch(error=>{if(isCurrent(context))setConnectionNotice(`变更已保存，库存刷新未完成：${error.message||'请联网后重试'}。`);});}
async function recordOpening(item,button,amount=Math.min(1,item.quantity),reconcile=false){return mutateItem(item,button,async(context,release)=>{
 const version=detailVersion,result=await context.client.request(`/api/items/${encodeURIComponent(item.id)}/open`,{method:'POST',body:{expectedRevision:item.revision??null,...(state.capabilities.inventoryV4?{amount,reconcile}:{})}});if(!isCurrent(context))return;release();closeOriginatingDetail(item,version);applySavedItem(result.item);
 announce(state.capabilities.inventoryV4?openingText(result.item)+'，总量不变':'已记录今天开封；包装到期日期保持原样',result.item?.openedAt&&result.item.openedOperationId?current=>undoOpening(result.item,null,current):undefined,'撤销开封',{itemId:item.id,isUndo:true,valid:()=>state.items.some(record=>record.id===item.id&&record.openedAt===result.item.openedAt&&record.openedOperationId===result.item.openedOperationId&&!record.consumedAt&&!record.isRemoved)});
 await refreshAfterMutation(context);return true;
});}
async function undoOpening(item,button,feedbackCurrent){return mutateItem(item,button,async(context,release)=>{
 const version=detailVersion,result=await context.client.request(`/api/items/${encodeURIComponent(item.id)}/unopen`,{method:'POST',body:{openedAt:item.openedAt,...(state.capabilities.inventoryV4?{expectedRevision:item.revision??null}:{}),...(item.openedOperationId?{expectedOpenedOperationId:item.openedOperationId}:{})}});if(!isCurrent(context))return;release();closeOriginatingDetail(item,version);applySavedItem(result.item);
 if(!feedbackCurrent||feedbackCurrent())announce(result.item.openedAt?'已撤销本次开封，'+openingText(result.item):'已撤销开封记录；包装到期日期保持原样');await refreshAfterMutation(context);return true;
},feedbackCurrent);}
async function restoreItem(item,button,feedbackCurrent,expectedConsumedAt,expectedConsumedOperationId,removalGuard){return mutateItem(item,button,async(context,release)=>{
 const version=detailVersion,result=await context.client.request(`/api/items/${encodeURIComponent(item.id)}/restore`,{method:'POST',body:removalGuard|| (expectedConsumedAt?{expectedConsumedAt,...(expectedConsumedOperationId?{expectedConsumedOperationId}:{})}:{expectedRevision:item.revision??null})});if(!isCurrent(context))return;release();closeOriginatingDetail(item,version);applySavedItem(result.item);
 if(!feedbackCurrent||feedbackCurrent()){
   const target=Array.from($('inventory').children).find(node=>node.dataset.itemId===item.id);
   if(target&&!$('detail-dialog').open)target.scrollIntoView({block:'nearest'});
   announce(target?'已恢复到食品架':'已恢复到食品架，当前筛选下不可见');
 }
 await refreshAfterMutation(context);if(!isCurrent(context))return;const hash=window.location.hash;if(hash.startsWith('#archive/'))void openArchive(hash.slice(9));return true;
},feedbackCurrent);}
function readArchive(kind,context,revision){
 const active=archiveFlights.get(kind);if(active&&active.revision===revision&&isCurrent(active.context))return active.promise;
 const entry={context,revision};entry.promise=Promise.resolve(context.client.request(`/api/items/archive?state=${kind}`)).finally(()=>{if(archiveFlights.get(kind)===entry)archiveFlights.delete(kind);});archiveFlights.set(kind,entry);return entry.promise;
}
async function openArchive(kind){
 if(editorActive()&&!allowEditorLeave)return requestEditorLeave(()=>openArchive(kind));
 if(!state.user||!api.token){openAccount();return;}
 revokePhotos('detail');const context=requestContext(),version=++detailVersion,revision=archiveRevision,hash=`#archive/${kind}`,body=$('detail-body'),footer=$('detail-actions');
 const current=()=>isCurrent(context)&&revision===archiveRevision&&version===detailVersion&&$('detail-dialog').open&&window.location.hash===hash;
 const draw=(items,cached=false,error='')=>{
  body.replaceChildren();const tabs=element('div','button-row archive-tabs');tabs.append(action('已吃完',()=>openArchive('consumed'),kind==='consumed'?'primary':'secondary'),action('已移除',()=>openArchive('removed'),kind==='removed'?'primary':'secondary'));if(state.capabilities.inventoryV4)tabs.append(action('已丢弃',()=>openArchive('discarded'),kind==='discarded'?'primary':'secondary'));
  body.append(tabs,element('p','help-text',kind==='discarded'?'丢弃记录计入月报，恢复后撤销。':kind==='removed'?'移除后保留记录与照片 30 天，到期自动永久清理；此前可以恢复。旧版本已丢失的照片无法补回。':'已吃完记录保留在这里，需要时可恢复到食品架。'));
  if(cached)body.append(element('p',error?'form-error':'help-text',error||'已显示上次同步结果，正在更新归档；更新完成后可恢复记录。'));
  if(!items.length)body.append(element('p','empty-state','这里还没有归档记录。'));
  for(const item of items){const row=element('article','archive-row');row.dataset.itemId=item.id;const restore=itemAction(item,'恢复到食品架',event=>{if(!cached&&current())return restoreItem(item,event.currentTarget);},'secondary');if(cached)restore.disabled=true;row.append(action(item.name,()=>{if(current())return openDetail(item);},'food-name'),element('p','help-text',kind==='removed'?`移除于 ${item.removedAt?formatArchiveTimestamp(item.removedAt):'记录升级后开始保留'}`:kind==='discarded'?'已丢弃 · '+item.discardReason+' · '+formatArchiveTimestamp(item.discardedAt):`吃完于 ${item.consumedAt?formatArchiveTimestamp(item.consumedAt):'已记录'}`),restore);body.append(row);}
  if(error)body.append(action('重新读取',()=>openArchive(kind),'secondary'));
 };
 text('detail-title',kind==='discarded'?'已丢弃记录':kind==='removed'?'已移除记录':'已吃完记录');const stored=archiveCache.get(kind),cached=stored&&stored.revision===revision&&stored.expires>environment.Date.now()&&isCurrent(stored.context)?stored.items:null;
 if(cached)draw(cached,true);else body.replaceChildren(element('p','help-text','正在读取归档…'));
 footer.replaceChildren(action('返回我的食品',()=>closeDialog($('detail-dialog'))));enterView($('detail-dialog'),hash);
 try{const data=await readArchive(kind,context,revision);if(!isCurrent(context)||revision!==archiveRevision)return;archiveCache.set(kind,{items:data.items,revision,context,expires:environment.Date.now()+30000});if(current())draw(data.items);}
 catch(error){if(!current())return;const value=errorMessage(error);if(!current())return;if(cached)draw(cached,true,`归档更新未完成：${value}。当前显示缓存，请联网后重试。`);else body.replaceChildren(element('p','form-error',value),action('重新读取',()=>openArchive(kind)));}
}
$('open-archive').addEventListener('click',()=>openArchive('consumed'));
function renderEmpty(title,description,buttonLabel,handler,welcome=false){
  const section=element('div',`empty-state${welcome?' welcome-state':''}`);const drawing=element('div','empty-illustration');drawing.append(icon('shelf'));
  if(welcome){const illustration=element('img','welcome-image');illustration.alt='';illustration.width=640;illustration.height=640;illustration.addEventListener('load',()=>drawing.classList.add('has-welcome-image'),{once:true});illustration.addEventListener('error',()=>illustration.remove(),{once:true});illustration.src='./assets/mint/empty-pantry.png';drawing.append(illustration);}
  section.append(drawing,element('h3','',title),element('p','',description));if(buttonLabel)section.append(action(buttonLabel,handler,welcome?'primary':'secondary'));if(welcome)section.append(action('手动添加',()=>openEditor(),'text-button'));$('inventory').append(section);
}
function resetFilters({renderNow=true}={}){stopVoice('');clearTimeout(searchTimer);state.query='';state.filter='all';state.location='all';$('search').value='';$('search-clear').hidden=true;$('location').value='all';if($('date-filters').open)closeDialog($('date-filters'));if(renderNow)render();}
function finishSearch(){
  clearTimeout(searchTimer);
  state.query=$('search').value;
  $('search-clear').hidden=!state.query;
  $('search').blur();
  $('finish-search').hidden=true;
  render();
}
$('finish-search').addEventListener('click',finishSearch);
$('search').addEventListener('focus',()=>{$('finish-search').hidden=false;});
$('search').addEventListener('blur',event=>{
  if(event.relatedTarget!==$('finish-search'))$('finish-search').hidden=true;
});
$('finish-search').addEventListener('pointerdown',event=>event.preventDefault());
$('search').addEventListener('keydown',event=>{
  if(!event.isComposing&&['Escape','Enter'].includes(event.key)){event.preventDefault();finishSearch();}
});
$('search').addEventListener('input',event=>{const value=event.target.value;clearTimeout(searchTimer);$('search-clear').hidden=!value;searchTimer=setTimeout(()=>{clearTimeout(searchTimer);state.query=value;render();},200);});
$('search-clear').addEventListener('click',()=>{stopVoice('');clearTimeout(searchTimer);$('search').value='';state.query='';$('search-clear').hidden=true;render();$('search').focus();});
// The select elements hold a temporary choice. Only Apply changes the shelf.
function closeShelfPanels(){
  for(const id of ['date-filters','inventory-overview','expiry-calendar']){
    if($(id).open){closeDialog($(id),false);return true;}
  }
  return false;
}
function previewFilters(){
  const location=$('location').value,filter=$('filter-mode').value;
  const {visible,counts}=inventoryPresentation(state.items,{location,filter,query:state.query});
  for(const key of ['expired','today','near','opened'])text('count-'+key,inventoryFilterNames[key]+' · '+counts[key]+' 条');
  const days=state.settings.daysBefore??3;
  text('near-days',days?'需关注包括已过标注日、今天到期与未来 '+days+' 天内到期的食品。':'需关注包括已过标注日和今天到期的食品。');
  text('apply-filters','查看 '+visible.length+' 条');
}
function beginShelfPanel(id){
  stopVoice('');clearTimeout(searchTimer);
  if(state.query!==$('search').value){state.query=$('search').value;render();}
  if(id==='date-filters'){
    $('location').value=state.location;$('filter-mode').value=state.filter;previewFilters();
  }
  showDialog($(id));$(id).scrollTop=0;
}
$('open-filters').addEventListener('click',()=>beginShelfPanel('date-filters'));
$('open-overview').addEventListener('click',()=>beginShelfPanel('inventory-overview'));
$('location').addEventListener('change',event=>{
  if($('date-filters').open)return previewFilters();
  state.location=event.target.value;render();
});
$('filter-mode').addEventListener('change',previewFilters);
$('filter-reset').addEventListener('click',()=>{
  $('location').value='all';$('filter-mode').value='all';previewFilters();
});
$('apply-filters').addEventListener('click',()=>{
  state.location=$('location').value;state.filter=$('filter-mode').value;
  closeDialog($('date-filters'),false);render();focusInventory();
});
$('clear-scope').addEventListener('click',()=>{
  state.location=$('location').value='all';
  if(!['soon','unknown'].includes(state.filter))state.filter='all';
  render();focusInventory();
});
document.querySelectorAll('[data-filter]').forEach(button=>button.addEventListener('click',()=>{state.filter=button.dataset.filter;render();}));
$('refresh').addEventListener('click',()=>attempt(retryConnection,$('refresh')));
for(const id of ['nav-pantry','mobile-pantry'])$(id).addEventListener('click',()=>showPage('inventory'));
function formValue(name){return $('food-form').elements.namedItem(name);}
let barcodeVersion=0,barcodeController=null,barcodeTimer;
let barcodeScanSupport={available:false,reason:'正在检查当前浏览器的扫码支持…'};
const barcodeScanner=createBarcodeScanner({video:$('barcode-scan-video'),Detector:window.BarcodeDetector,mediaDevices:window.navigator?.mediaDevices,secureContext:window.isSecureContext===true,setTimeout,clearTimeout,onStatus:value=>text('barcode-scan-status',value),onActive:active=>{$('barcode-scanner').hidden=!active;$('barcode-scan').setAttribute('aria-expanded',String(active));updateEditorControls();}});
async function prepareBarcodeScanner(){const context=requestContext(),editor=state.editorVersion;const support=await barcodeScanner.availability();if(!isCurrent(context)||editor!==state.editorVersion||!$('editor-dialog').open)return;barcodeScanSupport=support;text('barcode-scan-status',state.editId?'编辑已有记录请手动修改条码；扫描查找用于新增食品。':support.reason);updateEditorControls();}
$('barcode-scan').addEventListener('click',async()=>{
 if(!barcodeEditable()||barcodeScanner.active)return;
 stopVoice('');const context=requestContext(),editor=state.editorVersion,identity=state.editorIdentity,photo=state.photoVersion,input=formValue('barcode').value;
 const current=()=>isCurrent(context)&&editor===state.editorVersion&&identity===state.editorIdentity&&photo===state.photoVersion&&input===formValue('barcode').value&&barcodeEditable();
 clearBarcodeLookup();
 await barcodeScanner.start({isCurrent:current,onResult:async value=>{
  if(!current()||classifyBarcode(value).mode!=='exact')return;
  clearBarcodeLookup();commitDraft(editField(state.draft,'barcode',value));barcodeHint();formValue('barcode').focus({preventScroll:true});await lookupBarcode();
 }});
});
$('barcode-scan-stop').addEventListener('click',()=>{barcodeScanner.stop('已停止扫描，可以继续手动输入条码。');$('barcode-scan').focus();});
window.addEventListener('pagehide',()=>{concealAccountEmail();stopVoice('');barcodeScanner.stop();});

function clearBarcodeLookup(){
  barcodeVersion++;clearTimeout(barcodeTimer);barcodeController?.abort();barcodeController=null;
  $('barcode-results').replaceChildren();text('barcode-status','');
}
function barcodeHint(){
  const code=classifyBarcode(formValue('barcode').value);
  text('barcode-warning',code.mode==='suffix'?'5 位仅用于查找；保存前请补齐完整条码或清空。':code.mode==='invalid'?'请填写 8、12、13 或 14 位数字，或末尾 5 位用于查找。':code.checksumValid===false?'校验位与常见规则不一致，请核对包装；仍可保存。':'');
  return code;
}
function barcodeEditable(){return !state.editId&&state.savePending===null&&state.identifyPending===null&&!state.photoPending&&$('editor-dialog').open;}
function applyProductIdentity(candidate){
  state.manualEntry=false;
  for(const [key,value] of Object.entries(barcodeIdentity(candidate))){
    commitDraft(editField(state.draft,key,value,{origin:'barcode-history'}));
  }
}
async function lookupBarcode(){
  if(!barcodeEditable()||barcodeScanner.active)return;
  clearBarcodeLookup();const code=barcodeHint();if(!['exact','suffix'].includes(code.mode))return;
  const context=requestContext(),editor=state.editorVersion,version=barcodeVersion,input=formValue('barcode').value;
  const current=()=>isCurrent(context)&&editor===state.editorVersion&&version===barcodeVersion&&input===formValue('barcode').value&&barcodeEditable();
  barcodeController=new AbortController();text('barcode-status','正在查找你的历史库存…');
  try{
    const data=await context.client.request(`/api/items/barcode-lookup?barcode=${encodeURIComponent(code.value)}`,{signal:barcodeController.signal});
    if(!current())return;
    const matches=Array.isArray(data.matches)?data.matches:[];
    text('barcode-status',matches.length?`找到 ${matches.length} 个历史商品，请选择并核对。${data.truncated?'仅显示前 20 个，请补齐条码缩小范围。':''}`:'未找到同款，你可以继续手动填写。');
    for(const candidate of matches){
      const row=element('li','barcode-candidate');row.append(element('strong','',candidate.name),element('span','',`${candidate.brand||'未记品牌'} · ${candidate.barcode} · 在库 ${candidate.activeCount} 条 · 已吃完 ${candidate.consumedCount} 条${candidate.discardedCount?` · 已丢弃 ${candidate.discardedCount} 条`:""}`));
      row.append(action('复用商品信息',()=>{
        if(!current())return;
        applyProductIdentity(candidate);
        text('barcode-status','已复用名称、品牌、类别和单位，请对照本次包装核对。');
      }));$('barcode-results').append(row);
    }
  }catch(error){if(!current())return;text('barcode-status',`${error.message||'查找失败'}。可以继续手动填写，或清空条码。`);}
  finally{if(current())barcodeController=null;}
}
formValue('barcode').addEventListener('input',()=>{
  if(barcodeScanner.active)barcodeScanner.stop('已停止扫描，正在使用手动条码。');clearBarcodeLookup();const code=barcodeHint();if(code.mode==='exact'&&barcodeEditable()){
    const context=requestContext(),editor=state.editorVersion,version=barcodeVersion;
    barcodeTimer=setTimeout(()=>{if(isCurrent(context)&&editor===state.editorVersion&&version===barcodeVersion)lookupBarcode();},300);
  }
});
$('barcode-lookup').addEventListener('click',lookupBarcode);
const editableFields=['barcode',...Object.values(draftGroups).flat().filter(name=>!['expirySource','expiryPending'].includes(name))];
function draftContext(){return {identity:state.editorIdentity,editorVersion:state.editorVersion,photoVersion:state.photoVersion,textVersion:0,today:state.today};}
function clearReview(){toolsUI.showEvidence();clearVoiceResults();invalidateChecks();state.aiSuggestions=[];$('ai-suggestions').replaceChildren();}
function reviewSnapshot(){return JSON.stringify({draft:readDraft(),controls:Object.fromEntries(Object.keys(state.draft?.fields||{}).filter(name=>!['expirySource','expiryPending'].includes(name)).map(name=>[name,String(formValue(name).value)])),photoVersion:state.photoVersion,editId:state.editId});}
function reviewControlsAgree(){return !!state.draft&&Object.entries(state.draft.fields).filter(([name])=>!['expirySource','expiryPending'].includes(name)).every(([name,cell])=>String(formValue(name).value)===String(cell.value??''));}
// A fresh, hand-written entry needs only a valid draft. Once suggestions have
// been introduced, keep review on until the editor is opened for a new entry.
function requiresReview(){return !!state.editId||!state.manualEntry;}
function checkReview(){
  const required=requiresReview();
  const mismatch=!reviewControlsAgree()||!!state.confirmedSnapshot&&state.confirmedSnapshot!==reviewSnapshot();
  if(mismatch)invalidateChecks();
  return {required,mismatch,unchecked:required&&(!state.confirmedSnapshot||!$('confirm-draft').checked)};
}
function invalidateChecks(){state.confirmedSnapshot=null;$('confirm-draft').checked=false;}
function focusEditorField(name){const target=formValue(name);for(let details=target.closest('details');details;details=details.parentElement?.closest('details'))details.open=true;target.scrollIntoView({block:'center'});target.focus({preventScroll:true});}
function renderReviewSummary(){
  if(!state.draft)return;state.fieldSources=editorSources(state.draft);const host=$('review-summary-list'),focused=document.activeElement?.dataset?.reviewField;host.replaceChildren();
  for(const row of reviewSummary(readDraft(),state.fieldSources)){const button=action('',()=>focusEditorField(row.field),'review-summary-row');button.dataset.reviewField=row.field;button.append(element('span','review-summary-label',row.label),element('span','review-summary-value',row.value));if(row.source)button.append(element('span','summary-source',row.source));if(row.detail)button.append(element('span','summary-evidence',row.detail));host.append(button);if(focused===row.field)button.focus();}
}
function projectDraft(){
  if(!state.draft)return;
  for(const [name,cell] of Object.entries(state.draft.fields)){if(['expirySource','expiryPending'].includes(name))continue;const control=formValue(name);if(control&&String(control.value)!==String(cell.value??''))control.value=String(cell.value??'');}
  $('confirm-draft').checked=!!state.confirmedSnapshot;state.expirySource=state.draft.fields.expirySource.value;updateExpiryPreview();renderReviewSummary();updateEditorControls();
}
function commitDraft(result){
  if(state.confirmedSnapshot){
    const fields={quantity:'数量',location:'位置',name:'名称',unit:'单位',expiryDate:'日期'};
    const key=Object.keys(fields).find(k=>state.draft.fields[k].value!==result.state.fields[k].value);
    state.reviewChanged=(fields[key]||'信息')+'已更改，请重新核对';
  }
  invalidateChecks();state.draft=result.state;projectDraft();return result;}
for(const name of editableFields)for(const type of ['input','change'])formValue(name).addEventListener(type,()=>{if(state.draft&&state.savePending===null){clearVoiceResults();message('food-error','');commitDraft(editField(state.draft,name,formValue(name).value));}});
$('confirm-draft').addEventListener('change',()=>{if($('confirm-draft').checked&&!reviewControlsAgree()){invalidateChecks();message('food-error','内容已修改，请重新输入修改项后再核对。');}else state.confirmedSnapshot=$('confirm-draft').checked&&state.draft?reviewSnapshot():null;updateEditorControls();});
function draftOrigins(){renderReviewSummary();}
function fillDraft(draft={},origin='default'){
  clearReview();state.editorIdentity=crypto.randomUUID();state.draft=createDraftState(draft,{origin,context:draftContext()});projectDraft();
  for(const id of ['more-product','barcode-details','more-dates','review-details'])$(id).open=false;
}
function readDraft(){return state.draft?serializeDraft(state.draft):{};}
function renderAISuggestions(){
  const host=$('ai-suggestions');host.replaceChildren();const version=state.editorVersion,context=requestContext(),identity=state.editorIdentity,photo=state.photoVersion,operation=identifyVersion;
  for(const suggestion of state.aiSuggestions||[]){const row=element('div','ai-suggestion');row.append(element('strong','','识别建议（尚未采用）'),element('p','help-text',Object.entries(suggestion.patch).filter(([key])=>!['expirySource','expiryPending'].includes(key)).map(([key,value])=>`${({name:'名称',brand:'品牌',category:'类别',quantity:'数量',unit:'单位',location:'位置',expiryDate:'到期日期',expiryRaw:'日期原文',productionDate:'生产日期',productionRaw:'生产原文',shelfLifeValue:'保质期',shelfLifeUnit:'周期单位',shelfLifeRaw:'保质期原文',quantityRaw:'数量原文',storageHint:'存放说明',openedAdvice:'开封说明'})[key]||key}：${locationNames[value]||categoryNames[value]||({days:'天',months:'个月',years:'年'})[value]||value}`).join('；')));
    row.append(action('采用这条识别建议',()=>{if(!isCurrent(context)||version!==state.editorVersion||identity!==state.editorIdentity||photo!==state.photoVersion||operation!==identifyVersion||!(state.aiSuggestions||[]).includes(suggestion)||!$('editor-dialog').open||state.savePending!==null)return;const result=adoptDraftSuggestion(state.draft,suggestion,draftContext());if(result.issues.length){message('draft-notice',result.issues.map(issue=>issue.text).join('；'));return;}commitDraft(result);state.aiSuggestions=state.aiSuggestions.filter(item=>item!==suggestion);renderAISuggestions();message('draft-notice','识别建议已采用到草稿，尚未保存；请核对受影响分组。');},'secondary'));host.append(row);}
}
// Persist only the request identifier, scoped to this server and private inventory.
function pendingCreateKey(context=requestContext()){return `shiji.pendingCreate:${encodeURIComponent(context.client.base||'')}:${encodeURIComponent(state.user?.id||'')}`;}
function pendingCreate(key){try{const value=localStorage.getItem(key);return /^[a-f0-9-]{36}$/i.test(value||'')?value:null;}catch{throw new Error('浏览器无法保留保存请求编号，请允许此站点存储后重试。');}}
function rememberCreate(key,id){try{localStorage.setItem(key,id);}catch{throw new Error('无法保留保存请求编号，暂未提交。请允许此站点存储后重试。');}}
function forgetCreate(key,id){try{if(pendingCreate(key)===id)localStorage.removeItem(key);}catch{/* A retained identifier will safely reconcile on the next visit. */}}
async function reconcileCreate(context,requestId,key,current,populate=false){
  try{
    const data=await context.client.request(`/api/items/requests/${encodeURIComponent(requestId)}`);if(!data.item?.id)throw new Error('保存核对结果不完整');if(!isCurrent(context))return 'obsolete';
    forgetCreate(key,requestId);
    if(current()){const populated=typeof populate==='function'?populate():populate;if(populated){fillDraft(data.item,'saved');formValue('barcode').value=data.item.barcode??'';barcodeHint();draftOrigins(data.item,'已保存记录');}state.editRevision=data.item.revision??null;state.editId=data.item.id;state.photoRevision=data.item.photoRevision??null;if(!state.photosChanged&&!state.photos.length){state.photos=(data.item.photos||[]).map(p=>({id:p.id}));state.legacyPhoto=!!data.item.hasPhoto&&!state.photos.length;renderPhotoList();const editor=state.editorVersion,identity=state.editorIdentity;for(const entry of state.photos){void (async()=>{try{const blob=await context.client.photo(data.item.id,entry.id,photoSignal('editor'));if(!isCurrent(context)||!current()||editor!==state.editorVersion||identity!==state.editorIdentity||!state.photos.includes(entry))return;entry.preview=privatePhoto(blob,'editor');renderPhotoList();}catch{/* Saved references remain even when their previews cannot load. */}})();}}state.createRequestId=null;state.createExpired=!!(data.item.isRemoved||data.item.consumedAt);invalidateChecks();text('editor-title','核对已入架记录');text('save-food','确认修改');writeRoute(`#food/${encodeURIComponent(data.item.id)}/edit`,true);editorRoute=window.location.hash;if(photoPicker){photoPicker.route=editorRoute;if(populated)photoPicker.identity=state.editorIdentity;}if(populated)editorBaseline=editorSnapshot();message('food-error','上次添加已在服务器保存，未重复入架。当前填写内容仍保留；如需修改，请重新逐项核对并确认修改。');if(state.createExpired){message('food-error','上次添加已保存，目前在归档中。请先恢复这份记录。');$('food-error').append(action('查看已保存记录',()=>openDetail(data.item),'secondary'));}}
    return 'found';
  }catch(error){if(!isCurrent(context)||!current())return 'obsolete';if(error.status===401){errorMessage(error);return 'obsolete';}if(error.status===410){state.createExpired=true;message('food-error','上次保存的记录已超过移除保留期并清理。本次不会重新创建。');$('food-error').append(action('重新开始一份记录',async()=>{if(!current()||!(await confirmAction('开始新的食品记录？','旧记录已被永久清理。保留当前填写内容，并用新请求保存为一份新记录。','开始新记录'))||!current())return;forgetCreate(key,requestId);state.createRequestId=null;state.createExpired=false;invalidateChecks();message('food-error','请重新核对当前内容后保存。');updateEditorControls();},'secondary'));return 'expired';}if(error.status!==404)message('food-error','保存结果尚未确认。请联网后重试，或先返回食品架核对；不会自动生成第二份记录。');return error.status===404?'missing':'uncertain';}
}
function updateExpiryPreview(){
  const {value,errors}=validateDraft(readDraft());
  state.expirySource=state.draft?.fields.expirySource.value??value.expirySource;
  let preview='日期可留空，待确认时暂不提醒。';
  if(value.expiryDate)preview=value.expirySource==='computed'?`服务器已计算到期日期：${value.expiryDate}。修改生产日期或保质期后，保存时由服务器重新计算。`:`${value.expirySource==='manual'?'用户确认':'包装标注'}到期日期：${value.expiryDate}。请再次核对。`;
  if(value.expiryDate&&state.draft.fields.expiryDate.origin==='voice'){const today=localToday(new environment.Date()),days=daysUntil(value.expiryDate,today);preview=`语音补充到期日期：${value.expiryDate} · 待核对。${days===null?'':`按设备本地日期 ${today}，${days<0?`已过 ${-days} 天`:`剩余 ${days} 天`}。`}`;}
  else if(!value.expiryDate&&readDraft().expiryPending)preview=state.voiceReview?.parsed.patch.expiryPending?'语音日期存在歧义，保持待确认；请手动选择完整到期日，不自动取范围中的某一天。':'包装到期日期不完整或有冲突，暂不自动计算；请补拍核对或手动填写完整到期日。';
  else if(!value.expiryDate&&value.productionDate&&value.shelfLife&&!errors.some(error=>error.startsWith('生产日期')))preview='保存后由服务器根据完整生产日期与保质期计算到期日期。请先核对包装事实。';
  const checked=previewDate(value);
  $('date-preview').classList.toggle('conflict',!!checked?.error);
  $('date-preview').classList.toggle('plain',!checked?.text&&!value.expiryDate&&!readDraft().expiryPending&&!value.productionDate);
  for(const field of ['productionDate','expiryDate','openedAt'])formValue(field).setAttribute('aria-invalid',String(!!checked?.error&&(field==='productionDate'||field===(checked.error.startsWith('开封')?'openedAt':'expiryDate'))));
  text('date-preview',checked?.text||preview);const production=readDraft();text('production-date-status',production.productionDate?({ai:'AI 草稿 · 待核对：完整生产日期，请对照包装。',user:'用户填写，请核对。',saved:'已有记录，请核对。',record:'已有记录，请核对。',voice:'语音补充 · 待核对，请对照包装。'}[editorSources(state.draft).productionDate?.channel]||'完整生产日期；请对照包装核对。'):production.productionRaw?'生产日期待确认，标签原文已保留。':'生产日期待补充，可留空。');
}
function setPreview(source){const img=$('photo-preview');img.src=source||'';img.hidden=!source;$('photo-placeholder').hidden=!!source;}

function photoPayload(){return state.photos.map(p=>p.id?{id:p.id}:{imageDataUrl:p.imageDataUrl});}
function renderPhotoList(){toolsUI.showEvidence();
 $('editor-photos').classList.toggle('has-photo',!!(state.photos.length||state.legacyPhoto));
 text('photo-summary',state.photos.length?`${state.photos.length} 张 · 点此查看或补充`:state.legacyPhoto?'已保存照片 · 点此查看':'拍照或从相册添加');
 const host=$('photo-thumbnails');host.replaceChildren();photoRemoveButtons=[];setPreview(state.photos[0]?.preview||state.photos[0]?.imageDataUrl||null);
 state.photos.forEach((photo,index)=>{const row=element('div','photo-thumbnail');const img=element('img');img.alt=`包装照片 ${index+1}`;img.src=photo.preview||photo.imageDataUrl||'';if(img.src)row.append(img);else row.append(element('span','help-text',`照片 ${index+1}（预览暂不可用）`));const remove=action(`删除照片 ${index+1}`,()=>{if(state.savePending!==null||state.photoPending)return;barcodeScanner.stop('照片已修改，相机扫码已停止。');state.photos.splice(index,1);releasePrivatePhoto(photo.preview,'editor');state.photosChanged=true;state.photoVersion++;clearReview();cancelIdentify(false);if(state.draft)state.draft=withDraftContext(state.draft,draftContext());renderPhotoList();updateEditorControls();},'text-button');remove.disabled=state.savePending!==null||state.photoPending;photoRemoveButtons.push(remove);row.append(remove);host.append(row);});text('photo-count',`${state.photos.length} / 5 张照片`);
}
function setStockField(name,value){
  const input=formValue(name);
  if(input.disabled||input.value===value)return;
  input.value=value;
  input.dispatchEvent(new Event('input',{bubbles:true}));
}
for(const [id,delta] of [['stock-minus',-1],['stock-plus',1]]){
  $(id).addEventListener('click',()=>{
    const amount=Number(formValue('quantity').value);
    const next=Number((amount+delta).toFixed(10));
    if(next>0&&next<=MAX_QUANTITY)setStockField('quantity',String(next));
  });
}
for(const place of Object.keys(locationNames)){
  $('place-'+place).addEventListener('click',()=>setStockField('location',place));
}
function updateEditorControls(){
  const quantity=Number(formValue('quantity').value);
  $('stock-minus').disabled=state.savePending!==null||quantity<=1||quantity>MAX_QUANTITY+1;
  $('stock-plus').disabled=state.savePending!==null||quantity<0||quantity>MAX_QUANTITY-1;
  for(const place of Object.keys(locationNames)){
    const button=$('place-'+place);
    button.disabled=state.savePending!==null;
    button.setAttribute('aria-pressed',String(formValue('location').value===place));
  }
  renderVoiceControls();const voicing=!!voiceTarget;
  const saving=state.savePending!==null;for(const button of photoRemoveButtons)button.disabled=saving||state.photoPending;for(const name of editableFields)formValue(name).disabled=saving;
  $('camera-input').disabled=saving;$('take-photo').disabled=saving||!!photoPicker;$('photo-input').disabled=saving;$('replace-photo').disabled=saving||!!photoPicker;for(const id of ['add-photo','mobile-add'])$(id).disabled=saving||!!photoPicker;$('identify').disabled=saving||state.photoPending||state.identifyPending!==null||!state.photos.length||!state.capabilities.aiConfigured||state.capabilities.aiAvailable===false;
  $('barcode-scan').disabled=!barcodeScanSupport.available||!barcodeEditable()||barcodeScanner.active;$('barcode-scan-stop').disabled=!barcodeScanner.active;
  $('barcode-lookup').hidden=!!state.editId;$('barcode-lookup').disabled=saving||state.photoPending||state.identifyPending!==null||barcodeScanner.active;$('cancel-identify').hidden=state.identifyPending===null;
  const errors=state.draft?validateDraft(readDraft()).errors:['请填写食品信息'];
  const {required,mismatch,unchecked}=checkReview();
  const check=$('confirm-draft');
  $('review-check').hidden=!required;
  check.required=required;
  check.disabled=!required||saving||state.photoPending||state.identifyPending!==null||barcodeScanner.active||voicing;
  text('save-food',state.editId?'确认修改':required?'确认保存':'保存到库存');
  const pending=voicing?'请先完成或取消语音输入':saving?'正在保存…':barcodeScanner.active?'请先停止扫描条码':
    state.photoPending?'正在处理照片…':state.identifyPending!==null?'正在识别包装…':state.createExpired?'记录已归档，请返回库存核对':'';
  const reason=pending||(mismatch?'内容已修改，请重新核对':errors[0])||
    (unchecked?state.reviewChanged||'核对无误后请勾选确认':'');
  const failure=!$('food-error').hidden&&$('food-error').textContent;
  text('save-status',reason||(failure?'上次保存未完成：'+failure:''));
  $('save-status').hidden=!required&&!pending&&!mismatch&&state.draft?.fields.name.origin==='default'&&!formValue('name').value&&!failure;
  $('save-food').disabled=!!reason;
}

function cancelIdentify(notice=true){identifyVersion++;identifyController?.abort();identifyController=null;state.identifyPending=null;updateEditorControls();if(notice)message('ai-status','已停止等待识别，你可以继续手动填写。已发出的请求可能仍在服务端处理。');}
$('cancel-identify').addEventListener('click',()=>cancelIdentify());
function aiHint(){if(!state.capabilities.aiConfigured||state.capabilities.aiAvailable===false)return '识别暂不可用，可手动填写。';return '';}
async function openEditor(item=null,photo=false,focusName=true){
  if(editorActive()&&!allowEditorLeave)return requestEditorLeave(()=>openEditor(item,photo,focusName));
  releasePhotoPicker(false);
  stopVoice('');
  if(!api.token||!state.user){openAccount();announce('请先连接食品架');return;}
  barcodeScanner.stop();clearBarcodeLookup();cancelIdentify(false);revokePhotos('editor');
  state.manualEntry=!item&&!photo;
  const version=++state.editorVersion;state.photoVersion++;state.createRequestId=null;state.createExpired=false;state.photoPending=false;state.identifyPending=null;state.savePending=null;$('save-food').removeAttribute('aria-busy');state.reviewChanged='';state.editRevision=item?.revision??null;state.editId=item?.id||null;state.photos=(item?.photos||[]).map(p=>({id:p.id}));state.photoRevision=item?.photoRevision??null;state.photosChanged=false;state.legacyPhoto=!!item?.hasPhoto&&!state.photos.length;state.photoQueue=Promise.resolve();state.photoQueued=0;$('food-form').reset();fillDraft(item||{},item?'saved':'default');formValue('barcode').value=item?.barcode??'';barcodeHint();renderPhotoList();$('photo-input').value='';$('camera-input').value='';$('confirm-draft').checked=false;
  const panel=$('editor-photos');
  if(photo)$('editor-body').insertBefore(panel,$('editor-fields'));
  else $('editor-extras').insertBefore(panel,$('barcode-details'));
  panel.open=photo;
  text('barcode-caption',item?'商品条码':'条码查找');
  message('food-error','');message('draft-notice','');text('editor-title',item?'编辑食品记录':photo?'核对包装信息':'手动录入食品');text('editor-step',item?'修改后请重新核对':photo?'添加照片，识别后核对':'');message('ai-status',aiHint());$('identify').disabled=(!state.capabilities.aiConfigured||state.capabilities.aiAvailable===false);draftOrigins(item||{},item?'已保存记录':'手动填写');
  enterView($('editor-dialog'),item?`#food/${encodeURIComponent(item.id)}/edit`:'#capture');updateEditorControls();void prepareBarcodeScanner();
  $('editor-dialog').scrollTop=0;
  editorRoute=window.location.hash;editorBaseline=editorSnapshot();editorOwner=requestContext();
  const context=requestContext();
  if(!item){try{const key=pendingCreateKey(context),requestId=pendingCreate(key);if(requestId){state.createRequestId=requestId;const before=JSON.stringify(readDraft()),photoBefore=state.photoVersion;await reconcileCreate(context,requestId,key,()=>isCurrent(context)&&version===state.editorVersion&&editorActive(),()=>JSON.stringify(readDraft())===before&&photoBefore===state.photoVersion);}}catch(error){if(isCurrent(context)&&version===state.editorVersion)message('food-error',errorMessage(error));}if(!isCurrent(context)||version!==state.editorVersion)return;updateEditorControls();}
  if(item&&(item.hasPhoto||state.photos.length)){const entries=state.photos.length?[...state.photos]:[{legacy:true}];await Promise.all(entries.map(async entry=>{try{const blob=await context.client.photo(item.id,entry.id,photoSignal('editor'));if(!isCurrent(context)||version!==state.editorVersion||(!entry.legacy&&!state.photos.includes(entry))||!$('editor-dialog').open)return;entry.preview=privatePhoto(blob,'editor');if(entry.legacy)setPreview(entry.preview);else renderPhotoList();}catch{if(isCurrent(context)&&version===state.editorVersion&&(entry.legacy||state.photos.includes(entry)))message('ai-status','部分包装照片暂时无法读取；保存仍会保留照片。');}}));}
  if(focusName&&!photo&&!photoPicker&&isCurrent(context)&&version===state.editorVersion)formValue('name').focus({preventScroll:true});
}
for(const id of ['add-photo','mobile-add'])$(id).addEventListener('click',()=>{if($('editor-dialog').open){choosePhoto('camera-input');return;}const opening=openEditor(null,true);if($('editor-dialog').open)choosePhoto('camera-input');return opening;});
$('add-manual').addEventListener('click',()=>openEditor());
$('mobile-manual').addEventListener('click',()=>openEditor());
$('first-use').addEventListener('click',()=>confirmAction('第一次使用食记','点「手动」，填写食品名称就能保存。日期看不清可以先留空，补齐后才会提醒。点「拍照」可识别包装，保存前请对照原图核对。拍摄时请避开人脸和住址。','我知道了'));
function releasePhotoPicker(resume=true){
 clearTimeout(photoPickerTimer);const session=photoPicker;photoPicker=null;
 if(resume&&session?.suspended&&isCurrent(session.context)&&session.editor===state.editorVersion&&session.identity===state.editorIdentity&&state.page==='inventory'&&window.location.hash===session.route)showDialog($('editor-dialog'));
 updateEditorControls();
}
function markPhotoPicker(input){if(photoPicker)return;photoPicker={input,context:requestContext(),editor:state.editorVersion,identity:state.editorIdentity,route:window.location.hash,suspended:false};photoPickerSessions.set(input,photoPicker);updateEditorControls();}
function choosePhoto(id){
 if(photoPicker||state.savePending!==null||!$('editor-dialog').open)return;
 $('editor-photos').open=true;
 stopVoice('');barcodeScanner.stop();const input=$(id);input.value='';markPhotoPicker(input);
 try{input.click();message('ai-status','正在打开相机或相册；返回后保留当前草稿，可继续补拍。');}catch(error){releasePhotoPicker();message('food-error',error.message||'无法打开相机，请从相册添加照片。');}
}
function recoverPhotoPicker(){if(!photoPicker||!photoPicker.departed&&!photoPicker.suspended)return;clearTimeout(photoPickerTimer);photoPickerTimer=setTimeout(()=>releasePhotoPicker(),250);}
window.addEventListener('blur',()=>{if(photoPicker)photoPicker.departed=true;});
window.addEventListener('focus',recoverPhotoPicker);
document.addEventListener('visibilitychange',()=>{if(photoPicker&&document.visibilityState==='hidden')photoPicker.departed=true;if(document.visibilityState==='visible')recoverPhotoPicker();});
$('replace-photo').addEventListener('click',()=>choosePhoto('photo-input'));
$('take-photo').addEventListener('click',()=>choosePhoto('camera-input'));
for(const id of ['photo-input','camera-input']){
 const input=$(id);input.addEventListener('click',()=>{stopVoice('');barcodeScanner.stop();markPhotoPicker(input);});
 input.addEventListener('cancel',()=>{photoPickerSessions.delete(input);releasePhotoPicker();message('ai-status',id==='camera-input'?'未取得新照片，草稿与照片保持。可重新拍照；若相机无法打开，请检查系统相机权限或从相册添加。':'已取消选图，草稿与照片保持。');});
 input.addEventListener('change',event=>{const session=photoPickerSessions.get(input);photoPickerSessions.delete(input);releasePhotoPicker();if(session&&(!isCurrent(session.context)||session.editor!==state.editorVersion||session.identity!==state.editorIdentity||!$('editor-dialog').open)){input.value='';return;}return addPhotos(event);});
}
async function preparePhoto(file){
  if(!['image/jpeg','image/png','image/webp'].includes(file.type))throw new Error('请选择 JPEG、PNG 或 WebP 照片');
  if(file.size>25*1024*1024)throw new Error('照片大于 25MB，请裁剪到包装部分后重试');
  const bitmap=await environment.createImageBitmap(file,{imageOrientation:'from-image'});
  try{const scale=Math.min(1,2200/Math.max(bitmap.width,bitmap.height));const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);let data=canvas.toDataURL('image/jpeg',.9);if(photoBytes(data)>5*1024*1024)data=canvas.toDataURL('image/jpeg',.72);if(photoBytes(data)>5*1024*1024)throw new Error('照片仍然太大，请裁剪后重试');return data;}finally{bitmap.close();}
}
function photoBytes(data){const base64=data.split(',')[1];return base64?Math.floor(base64.length*3/4)-(base64.endsWith('==')?2:base64.endsWith('=')?1:0):data.length;}
async function addPhotos(event){
 barcodeScanner.stop();
 const files=Array.from(event.target.files||[]);event.target.value='';if(!files.length||state.savePending!==null)return;const version=state.editorVersion,context=requestContext();const current=()=>isCurrent(context)&&version===state.editorVersion&&$('editor-dialog').open;
 clearReview();clearBarcodeLookup();cancelIdentify(false);state.photoVersion++;if(state.draft)state.draft=withDraftContext(state.draft,draftContext());state.photoQueued+=files.length;state.photoPending=true;updateEditorControls();message('food-error','');message('ai-status','正在准备照片…');
 const task=async()=>{for(const file of files){if(!current())return;try{if(state.legacyPhoto)throw new Error('旧版照片暂不支持追加，请更新服务器后重试；原照片会保留');if(state.photos.length>=5)throw new Error('最多添加 5 张包装照片');const data=await preparePhoto(file);if(!current())return;if(state.photos.some(p=>p.imageDataUrl===data))continue;if(state.photos.reduce((n,p)=>n+(p.imageDataUrl?photoBytes(p.imageDataUrl):0),0)+photoBytes(data)>12*1024*1024)throw new Error('照片总大小不能超过 12 MiB，请裁剪后重试');state.photos.push({imageDataUrl:data});state.photosChanged=true;renderPhotoList();}catch(error){if(current())message('food-error',error.message||'照片准备失败，请重新选择');}finally{if(current()){state.photoQueued--;state.photoPending=state.photoQueued>0;updateEditorControls();}}}if(current())message('ai-status',aiHint());};
 const queued=(state.photoQueue||Promise.resolve()).then(task);state.photoQueue=queued.catch(()=>{});return queued;
}

$('identify').addEventListener('click',()=>{stopVoice('');barcodeScanner.stop();const focusContext=requestContext(),focusVersion=state.editorVersion;return attempt(async()=>{
  if(state.identifyPending!==null||state.photoPending||state.savePending!==null)return;if(!state.photos.length)throw new Error('请先拍摄或选择包装照片');
  const version=state.editorVersion,photoVersion=state.photoVersion,context=requestContext(),photos=photoPayload(),requestVersion=++identifyVersion;const current=()=>isCurrent(context)&&requestVersion===identifyVersion&&version===state.editorVersion&&photoVersion===state.photoVersion&&$('editor-dialog').open;const mergeContext={...draftContext()};
  if((!state.capabilities.aiConfigured||state.capabilities.aiAvailable===false))throw new Error(aiHint());
  state.identifyPending=photoVersion;updateEditorControls();
  if(!(await confirmAction('同意上传照片并识别？',`当前 ${photos.length} 张照片将上传阿里云百炼，用于提取包装信息。尽量只拍包装，避免人脸/住址。识别只会补齐未接管的字段；冲突内容将作为建议，由你选择。`,'同意上传并识别'))){if(current()){state.identifyPending=null;updateEditorControls();}return;}
  if(!current())return;invalidateChecks();state.aiSuggestions=[];renderAISuggestions();clearBarcodeLookup();identifyController=new AbortController();state.identifyPending=photoVersion;updateEditorControls();message('ai-status','正在读取包装，可停止等待并手动填写…');
  try{const data=await context.client.request('/api/identify',{method:'POST',body:state.editId?{itemId:state.editId,photos,photoRevision:state.photoRevision}:{imageDataUrls:photos.map(p=>p.imageDataUrl)},signal:identifyController.signal});if(!current())return;const merged=mergeDraft(state.draft,data.draft||{},mergeContext);state.manualEntry=false;commitDraft(merged);toolsUI.showEvidence(data.evidence,state.photos);if(merged.changedFields.some(name=>['productionDate','productionRaw','productionDateRaw','shelfLifeValue','shelfLifeUnit'].includes(name))){$('more-dates').open=true;}state.aiSuggestions=merged.suggestions;renderAISuggestions();message('draft-notice',(data.warnings||[]).join('\n'));message('ai-status',data.draft?.confidence==='low'?'识别完成，部分信息待补充。':'识别完成。');$('editor-photos').open=false;text('editor-title',state.editId?'编辑食品记录':'核对包装信息');text('editor-step','识别内容已填入，请对照包装核对');$('editor-dialog').scrollTop=0;formValue('name').focus({preventScroll:true});}
  catch(error){if(!current())return;message('ai-status','包装未完成识别，请按照片手动填写。');throw error;}
  finally{if(current()){state.identifyPending=null;identifyController=null;}}
},null,'food-error').finally(()=>{updateEditorControls();setTimeout(()=>{if(isCurrent(focusContext)&&focusVersion===state.editorVersion&&$('editor-dialog').open&&document.activeElement===document.body)$('identify').focus();},0);});});
$('food-form').addEventListener('submit',async event=>{
  event.preventDefault();
  if(!$('editor-dialog').open||!state.draft||voiceTarget||barcodeScanner.active||state.savePending!==null||state.photoPending||state.identifyPending!==null)return;
  if(state.editId&&itemPending({id:state.editId})){message('food-error','这条食品正在更新，请稍后保存，填写内容已保留。');return;}
  if(state.createExpired){message('food-error','这条记录已归档，请返回库存核对。');updateEditorControls();return;}
  const result=validateDraft(readDraft()),field=result.errorFields[0];
  const {mismatch,unchecked}=checkReview();
  if(mismatch)result.errors.push('内容已修改，请重新核对');
  else if(unchecked)result.errors.push('请先勾选确认');
  if(result.errors.length){
    message('food-error',result.errors.join('；'));$('food-error').scrollIntoView({block:'nearest'});
    if(field)focusEditorField(field);
    else if(unchecked)$('confirm-draft').focus();
    else formValue('name').focus();
    updateEditorControls();return;
  }
  const context=requestContext(),version=state.editorVersion,id=state.editId,payload={...result.value},key=pendingCreateKey(context);if(id)payload.expectedRevision=state.editRevision;if(!state.legacyPhoto&&(state.photosChanged||!id&&state.photos.length)){payload.photos=photoPayload();if(id)payload.photoRevision=state.photoRevision;}
  const currentEditor=()=>isCurrent(context)&&version===state.editorVersion&&$('editor-dialog').open;
  const releaseSave=id?holdItem(id,context):()=>{};if(!releaseSave){message('food-error','这条食品正在更新，请稍后保存。');return;}
  state.aiSuggestions=[];renderAISuggestions();cancelIdentify(false);clearBarcodeLookup();state.savePending=version;updateEditorControls();$('save-food').setAttribute('aria-busy','true');let saved=false,dispatched=false,requestId=null;
  try{
    if(!id){requestId=state.createRequestId||pendingCreate(key);if(requestId){const result=await reconcileCreate(context,requestId,key,currentEditor);if(result!=='missing')return;}else requestId=crypto.randomUUID();state.createRequestId=requestId;rememberCreate(key,requestId);payload.requestId=requestId;}
    dispatched=true;const response=await context.client.request(id?`/api/items/${encodeURIComponent(id)}`:'/api/items',{method:id?'PATCH':'POST',body:payload});if(!response.item?.id)throw new Error('服务器返回的保存结果不完整');saved=true;if(requestId)forgetCreate(key,requestId);
    if(!id&&isCurrent(context))state.freshItemId=response.item?.id||null;
    if(!isCurrent(context))return;releaseSave();if(currentEditor())closeDialog($('editor-dialog'));
    applySavedItem(response.item);announceSavedItem(response.item,!!id);await refreshAfterMutation(context);
  }catch(error){
    if(!isCurrent(context))return;const value=errorMessage(error);
    if(saved)announce(`“${toastName(payload.name)}”已保存，食品架刷新未完成：${value}`);
    else if(!id&&dispatched&&(!error.status||error.status>=500||error.code==='REQUEST_ID_CONFLICT')){const result=await reconcileCreate(context,requestId,key,currentEditor);if(result==='missing'&&currentEditor())message('food-error','保存结果不确定，尚未找到记录。请先核对食品架，联网后重试会沿用同一请求编号。');else if(!currentEditor()&&isCurrent(context))announce('上次保存结果尚未确认，请返回食品架核对，重新录入时会先检查原请求。');}
    else if(currentEditor())message('food-error',value);else announce(`“${toastName(payload.name)}”保存未完成：${value}`);
  }finally{
    releaseSave();if(isCurrent(context)&&version===state.editorVersion){state.savePending=null;$('save-food').removeAttribute('aria-busy');updateEditorControls();}
  }
});
async function removeItem(item,button){return mutateItem(item,button,async(context,release)=>{const version=detailVersion;if(!(await confirmAction('移除这份记录？',`将从食品架移除“${item.name}”。记录与照片保留 30 天，可在“已吃完 / 已移除”恢复；到期自动永久清理。`,'移除记录'))||!isCurrent(context))return;const result=await context.client.request(`/api/items/${encodeURIComponent(item.id)}`,{method:'DELETE',body:{expectedRevision:item.revision??null}});if(!isCurrent(context))return;release();closeOriginatingDetail(item,version);applySavedItem(null,item.id);const removed=result.item,guard=result.didRemove===true&&removed?.removedAt&&removed.removedOperationId?{expectedRemovedAt:removed.removedAt,expectedRemovedOperationId:removed.removedOperationId}:null;announce('记录已移除，可在归档恢复',guard?current=>restoreItem(item,null,current,null,null,guard):undefined,'撤销移除',{itemId:item.id,isUndo:true,valid:()=>!state.items.some(record=>record.id===item.id)});await refreshAfterMutation(context);return true;});}
async function editExpiry(item){
  const context=requestContext();
  const opening=openEditor(item,false,false);
  if(isCurrent(context)&&state.editId===item.id&&$('editor-dialog').open){
    const input=formValue('expiryDate');
    input.scrollIntoView({block:'nearest'});
    datePicker?.open(input);
  }
  await opening;
}
async function updatePortion(item,button,change,feedbackCurrent){
  return mutateItem(item,button,async(context,release)=>{
    const version=detailVersion;
    let result;
    try{
      result=await context.client.request('/api/items/'+encodeURIComponent(item.id)+'/portion',{
        method:'POST',body:{expectedRevision:item.revision??null,...change}
      });
    }catch(error){
      if(error.status===404)throw new Error('暂不支持记录用量，请在详情中编辑数量');
      throw error;
    }
    if(!isCurrent(context))return;
    release();closeOriginatingDetail(item,version);
    const saved=result.item;
    applySavedItem(saved);
    if(change.undo){
      if(feedbackCurrent())announce('已恢复至 '+saved.quantity+' '+saved.unit);
    }else{
      announce(toastName(saved.name)+' · 剩余 '+saved.quantity+' '+saved.unit,
        current=>updatePortion(saved,null,{undo:true},current),'撤销',
        {itemId:saved.id,isUndo:true,valid:()=>state.items.some(row=>row.id===saved.id&&row.revision===saved.revision)});
    }
    refreshAfterMutation(context);return true;
  },feedbackCurrent);
}
function canPortion(item){
  return state.capabilities?.portionEnabled&&validQuantity(item.quantity)&&item.quantity>0.01;
}
function offersPortion(item){return canPortion(item)&&item.quantity!==1;}
function useLabel(item){
  if(offersPortion(item))return '记用量';
  return item.quantity>1?'全部吃完':'吃完了';
}
const portionDialogs=new Set();
async function choosePortion(item){
  const answer=confirmAction('这次用了多少？',item.name+' · 现有 '+item.quantity+' '+item.unit,'全部吃完');
  const box=element('div','portion-controls');
  const label=element('label','','本次用量（'+item.unit+'）');
  const field=element('input','');
  Object.assign(field,{type:'number',min:'0.01',step:'0.01',inputMode:'decimal',value:item.quantity>1?'1':String(Math.floor(Math.round(item.quantity*100)/2)/100)});
  let amount=null;
  const submit=action('',()=>{amount=field.valueAsNumber;closeDialog($('confirm-dialog'));},'primary');
  function preview(){
    const n=field.valueAsNumber;
    submit.disabled=!validQuantity(n)||n>=item.quantity||!validQuantity(item.quantity);
    const left=(Math.round(item.quantity*100)-Math.round(n*100))/100;
    submit.textContent=submit.disabled?'请填写小于余量的有效数量':'用掉 '+n+' '+item.unit+'，剩 '+left+' '+item.unit;
  }
  label.append(field);box.append(label,submit);$('confirm-message').after(box);
  field.addEventListener('input',preview);preview();
  try{return (await answer)?'all':amount;}finally{box.remove();}
}
async function consumeItem(item,button,partial=false){
  if(itemPending(item)||portionDialogs.has(item.id))return;
  if(item.quantity>1||partial||offersPortion(item)){
    portionDialogs.add(item.id);
    try{
      const context=requestContext();
      const choice=canPortion(item)?await choosePortion(item):'all';
      if(!choice||!isCurrent(context))return;
      if(choice!=='all')return updatePortion(item,button,{amount:choice});
      const confirmed=await confirmAction('全部吃完了？','将把“'+item.name+'”的全部 '+item.quantity+' '+item.unit+' 归档。只用了一部分时，请取消后记用量或修改数量。','全部吃完');
      if(!confirmed||!isCurrent(context))return;
      const current=state.items.find(record=>record.id===item.id);
      if(!current||current.quantity!==item.quantity||current.unit!==item.unit){
        announce('库存数量已变化，请重新核对后操作');return;
      }
    }finally{portionDialogs.delete(item.id);}
  }
  return mutateItem(item,button,async(context,release)=>{
 const version=detailVersion,result=await context.client.request(`/api/items/${encodeURIComponent(item.id)}/consume`,{method:'POST',body:{expectedRevision:item.revision??null}});if(!isCurrent(context))return;release();closeOriginatingDetail(item,version);applySavedItem(null,item.id);
 const stamp=result.item?.consumedOperationId?result.item.consumedAt:null;
 announce(`${toastName(item.name)}已标记吃完；可在“已吃完”归档恢复`,stamp?current=>restoreItem(item,null,current,stamp,result.item.consumedOperationId):undefined,'撤销吃完',{itemId:item.id,isUndo:true,valid:()=>!state.items.some(record=>record.id===item.id)});
 await refreshAfterMutation(context);return true;
});}
async function repeatPurchase(item,context){
  if(!isCurrent(context)||itemPending(item)||editorActive()||!$('detail-dialog').open)return;
  const opening=openEditor(null,false,false);
  const identity=state.editorIdentity;
  await opening;
  // A pending save may have reopened an existing record while we waited.
  if(!isCurrent(context)||!editorActive()||identity!==state.editorIdentity||
     state.editId||state.createRequestId||editorDirty()||state.savePending!==null)return;
  applyProductIdentity(item);
  text('editor-title','再记同款');
  message('draft-notice','已带入名称、品牌、类别和单位。请核对新包装的日期、数量和位置。');
}
async function changeRecord(item,button,op,body){
 return mutateItem(item,button,async(context,release)=>{
  const version=detailVersion;
  const {item:saved}=await context.client.request('/api/items/'+item.id+'/'+op,{method:'POST',body:{expectedRevision:item.revision??null,...body}});
  if(!isCurrent(context))return;
  release();closeOriginatingDetail(item,version);applySavedItem(saved);
  if(op==='discard')announce('已记为丢弃，可在归档恢复',
    current=>restoreItem(saved,null,current,saved.consumedAt,saved.consumedOperationId),'撤销丢弃',
    {itemId:item.id,isUndo:true,valid:()=>!state.items.some(row=>row.id===item.id)});
  else announce(saved.snoozeUntil?'已暂停提醒至 '+saved.snoozeUntil:'已恢复日期提醒');
  refreshAfterMutation(context);
 });
}
function addExtraActions(item,host){
 const old=!!item.openedAt&&item.openedQuantity==null&&item.quantity>1;
 const left=Math.round((item.quantity-(item.openedQuantity||0))*100)/100;
 const owner=requestContext(),version=detailVersion;
 const active=()=>isCurrent(owner)&&version===detailVersion&&$('detail-dialog').open;
 async function ask(title,message,label,field){
   const answer=confirmAction(title,message,label);
   const box=element('label','choice-field',field.getAttribute('aria-label'));
   box.append(field);$('confirm-message').after(box);
   const yes=$('confirm-yes');
   if(field.type==='number'){
     field.required=true;
     const hint=element('span','form-error');
     hint.setAttribute('role','status');
     box.append(hint);
     const validate=()=>{
       yes.disabled=!field.checkValidity()||!validQuantity(field.valueAsNumber);
       field.setAttribute('aria-invalid',String(yes.disabled));
       hint.textContent=yes.disabled?'请输入 0.01 至 '+left+' 之间的数量，最多两位小数。':'';
       hint.hidden=!yes.disabled;
     };
     field.addEventListener('input',validate);
     validate();
   }
   try{return await answer&&active()}finally{yes.disabled=false;box.remove()}
 }
 if(left>0&&(item.quantity>1||item.openedQuantity))host.append(itemAction(item,old?'核对已开份数':'按数量开封',async e=>{
   const button=e.currentTarget,field=element('input');
   Object.assign(field,{type:'number',min:'0.01',max:String(left),step:'0.01',value:String(Math.min(1,left))});
   field.setAttribute('aria-label',old?'已开封数量':'本次开封数量');
   if(await ask('分份开封','共 '+item.quantity+' '+item.unit+'。记录首次开封日期，总量不变。','确认',field)){
     if(!field.checkValidity()||!field.value)return announce('请输入不超过 '+left+' 的有效数量');
     return recordOpening(item,button,field.valueAsNumber,old);
   }
 },'secondary'));
 if(item.expiryDate&&item.status!=='unknown'){
  const paused=item.snoozeUntil>state.today;
  host.append(itemAction(item,paused?'恢复提醒':'暂停提醒',async e=>{
   const button=e.currentTarget;
   if(paused)return changeRecord(item,button,'snooze',{days:0});
   const field=element('select');field.setAttribute('aria-label','暂停时长');
   for(const n of [1,3,7]){const option=element('option','',n===1?'到明天':n+' 天');option.value=String(n);field.append(option)}
   if(await ask('暂停这条提醒','邮件与本机提醒同步后生效，包装日期不变。','暂停',field))return changeRecord(item,button,'snooze',{days:Number(field.value)});
  },'secondary'));
 }
 host.append(itemAction(item,'记为丢弃',async e=>{
   const button=e.currentTarget,field=element('select');field.setAttribute('aria-label','丢弃原因（选填）');
   for(const reason of ['未说明','忘记使用','买多了','包装破损','其他'])field.append(element('option','',reason));
   if(await ask('记录丢弃？',item.name+' · 剩余 '+item.quantity+' '+item.unit+' 将移入已丢弃归档，可恢复。','确认丢弃',field))return changeRecord(item,button,'discard',{reason:field.value});
 },'secondary'));
}
async function openDetail(item){
  if(editorActive()&&!allowEditorLeave)return requestEditorLeave(()=>openDetail(item));
  revokePhotos('detail');const context=requestContext(),epoch=state.epoch,version=++detailVersion;const body=$('detail-body');body.replaceChildren();text('detail-title',item.name);const hero=element('div','detail-hero');const drawing=foodDrawing(item);const summary=element('div');summary.append(element('p',`detail-due due-${item.status}`,dueText(item)),element('p','detail-expiry',item.status==='unknown'&&item.expiryDate?'日期信息有冲突，请编辑核对':item.expiryDate?`${item.expirySource==='computed'?'计算到期日期':item.expirySource==='manual'?'用户确认到期日期':'包装到期日期'} ${item.expiryDate}`:'日期待你对照包装补充'));hero.append(drawing,summary);body.append(hero);
  const shortcuts=element('div','detail-shortcuts');
  if(!item.isRemoved){
    if(!item.consumedAt&&item.quantity===1&&canPortion(item)){
      shortcuts.append(itemAction(item,'记用量',event=>consumeItem(item,event.currentTarget,true),'secondary'));
    }
    shortcuts.append(itemAction(item,'再记同款',()=>repeatPurchase(item,context),'secondary'));
    if(item.consumedAt)body.append(shortcuts);
  }
  const list=element('dl','detail-list');
  const facts=[
    ['完整名称',Array.from(item.name).length>12&&item.name],
    ['数量与位置',item.quantity+' '+item.unit+'，'+(locationNames[item.location]||'常温')],
    ['品牌 / 类别',[item.brand,item.category!=='other'&&categoryNames[item.category]].filter(Boolean).join(' / ')],
    ['首次开封',item.openedAt||'尚未记录开封'],['开封余量',openingText(item)],
    ['暂停提醒至',item.snoozeUntil>state.today?item.snoozeUntil:null],
    ['生产日期',item.productionDate],
    ['保质期',item.shelfLife&&item.shelfLife.value+' '+({days:'天',months:'个月',years:'年'}[item.shelfLife.unit]||'')],
    ['标签日期原文',item.expiryRaw],['生产日期原文',item.productionRaw],
    ['保质期原文',item.shelfLifeRaw],['数量或净含量原文',item.quantityRaw],
    ['存放说明',item.storageHint],['开封后说明',item.openedAdvice]
  ];
  for(const [label,value] of facts)if(value)list.append(element('dt','',label),element('dd','',value));
  body.append(list,element('p','help-text','记录开封不会改变已保存的日期。'));
  const footer=$('detail-actions');footer.replaceChildren();
  if(!item.consumedAt&&!item.isRemoved){
   if(state.capabilities.inventoryV4)addExtraActions(item,shortcuts);
   const extra=element('details','more-record');
   extra.append(element('summary','','更多操作'),itemAction(item,'移除记录',event=>{if(isCurrent(context))return removeItem(item,event.currentTarget);},'text-button danger'));
   body.append(shortcuts);if(state.capabilities.inventoryV4)body.append(extra);else footer.append(extra.children[1]);
  }
  const shortcutIcons={'再记同款':'copy-plus','记用量':'circle-minus','按数量开封':'open','核对已开份数':'open','暂停提醒':'bell-off','恢复提醒':'bell-ring','记为丢弃':'trash-2'};
  for(const button of shortcuts.children){
    const glyph=shortcutIcons[button.textContent];
    if(glyph)button.append(icon(glyph));
  }
  const right=element('div','button-row');right.append(itemAction(item,'编辑',()=>openEditor(item),'secondary'));
  if(!item.openedAt)right.append(itemAction(item,state.capabilities.inventoryV4&&item.quantity>1?'开 1 '+item.unit:'记录开封',event=>recordOpening(item,event.currentTarget),'secondary'));else right.append(itemAction(item,'撤销开封',event=>undoOpening(item,event.currentTarget),'secondary'));
  right.append(itemAction(item,useLabel(item),event=>consumeItem(item,event.currentTarget),'primary'));footer.append(right);enterView($('detail-dialog'),`#food/${encodeURIComponent(item.id)}`);
  if(item.isRemoved||item.consumedAt){body.insertBefore(element('p','form-notice',item.isRemoved?'已移除 · 记录与照片保留 30 天，之后自动永久清理。':item.discardedAt?'已丢弃 · '+item.discardReason:'已吃完 · 可恢复到食品架。'),hero);footer.replaceChildren(itemAction(item,'恢复到食品架',event=>restoreItem(item,event.currentTarget),'primary'),action('查看归档',()=>openArchive(item.isRemoved?'removed':item.discardedAt?'discarded':'consumed'),'secondary'));}
  if(item.hasPhoto||item.photos?.length){const gallery=element('div','detail-gallery');body.append(gallery);const photos=item.photos?.length?item.photos:[{}];await Promise.all(photos.map(async(entry,index)=>{const photo=element('img','detail-photo');photo.alt=`${item.name}的包装照片 ${index+1}`;const slot=element('div');gallery.append(slot);try{const blob=await context.client.photo(item.id,entry.id,photoSignal('detail'));if(!isCurrent(context)||epoch!==state.epoch||version!==detailVersion||!$('detail-dialog').open)return;photo.src=privatePhoto(blob,'detail');slot.append(photo);
      if(index===0){
        const cover=element('img','detail-cover');
        cover.alt='';
        cover.src=photo.src;
        drawing.replaceChildren(cover);
      }}catch{if($('detail-dialog').open&&isCurrent(context)&&version===detailVersion)slot.append(element('p','help-text',`照片 ${index+1} 暂时无法读取，请稍后再试。`));}}));}
}
function toggleLarge(){const active=!document.documentElement.classList.contains('large-text');document.documentElement.classList.toggle('large-text',active);localStorage.setItem('shiji.largeText',String(active));renderLarge();}
function renderLarge(){const active=document.documentElement.classList.contains('large-text');text('large-text',active?'标准字':'大字');$('large-text').setAttribute('aria-pressed',String(active));$('settings-large').setAttribute('aria-pressed',String(active));$('settings-large').setAttribute('aria-label',active?'关闭大字模式':'开启大字模式');}
$('large-text').addEventListener('click',toggleLarge);$('settings-large').addEventListener('click',toggleLarge);


function profileImage(node,id){
 const avatar=avatars.find(a=>a.id===id)||avatars[0];node.dataset.fallback='';node.src=`/assets/avatars/${avatar.id}.webp`;node.alt=`${avatar.name}头像`;
 node.onerror=()=>{if(!node.dataset.fallback){node.dataset.fallback='png';node.src=`/assets/avatars/${avatar.id}.png`;}else{node.onerror=null;node.alt='头像暂不可用';}};
}
function renderProfile(){
 profileImage($('account-avatar'),state.user?.avatarId||defaultAvatar);text('account-nickname',state.user?.nickname||'食记用户');
 $('edit-avatar').disabled=!state.user;$('edit-nickname').disabled=!state.user;
}
function profileValues(){return {avatarId:profileDraft?.avatarId||defaultAvatar,nickname:$('profile-nickname').value};}
function profileDirty(){return !!profileDraft&&JSON.stringify(profileValues())!==profileBaseline;}
function previewProfile(){if(!profileDraft)return;profileImage($('profile-preview'),profileDraft.avatarId);text('profile-preview-name',$('profile-nickname').value.trim()||'食记用户');for(const node of $('avatar-grid').children)node.setAttribute('aria-pressed',String(node.dataset.avatarId===profileDraft.avatarId));}
function openProfile(focusName=false){
 if(!state.user||!api.token)return;profileOwner=requestContext();profilePending=false;$('profile-nickname').disabled=false;$('profile-save').removeAttribute('aria-busy');profileDraft={avatarId:state.user.avatarId||defaultAvatar,nickname:state.user.nickname||''};$('profile-nickname').value=profileDraft.nickname;profileBaseline=JSON.stringify(profileValues());message('profile-error','');$('profile-save').disabled=false;
 const grid=$('avatar-grid');grid.replaceChildren();for(const avatar of avatars){const button=action('',()=>{if(profilePending)return;profileDraft.avatarId=avatar.id;previewProfile();},'avatar-choice');button.dataset.avatarId=avatar.id;button.setAttribute('aria-label',avatar.name);const image=element('img');image.width=64;image.height=64;profileImage(image,avatar.id);button.append(image,element('span','',avatar.name));grid.append(button);}
 previewProfile();showDialog($('profile-dialog'));if(focusName)$('profile-nickname').focus();
}
async function closeProfile(){
 if(profilePending){message('profile-error','正在保存，请稍候。');return false;}
 if(profileClosing)return profileClosing;
 const context=profileOwner;profileClosing=(async()=>{if(profileDirty()&&!(await confirmAction('放弃个人资料修改？','当前修改尚未保存，确定放弃吗？','放弃修改','profile-discard')))return false;if(context&&!isCurrent(context))return false;profileDraft=null;profileBaseline=null;closeDialog($('profile-dialog'));return true;})();
 try{return await profileClosing;}finally{profileClosing=null;}
}
$('edit-avatar').addEventListener('click',()=>openProfile());$('edit-nickname').addEventListener('click',()=>openProfile(true));
for(const id of ['profile-close','profile-cancel'])$(id).addEventListener('click',()=>closeProfile());
$('profile-nickname').addEventListener('input',previewProfile);
$('profile-form').addEventListener('submit',async event=>{
 event.preventDefault();if(profilePending||!profileDraft||!isCurrent(profileOwner))return;let body;
 try{body=validateProfile(profileValues());}catch(error){message('profile-error',error.message);$('profile-nickname').focus();return;}
 const context=profileOwner;profilePending=true;$('profile-nickname').disabled=true;$('profile-save').setAttribute('aria-busy','true');$('profile-save').disabled=true;message('profile-error','');
 try{const data=await context.client.request('/api/profile',{method:'PATCH',body});if(!isCurrent(context))return;refreshVersion++;state.user=data.user;profileDraft=null;profileBaseline=null;closeDialog($('profile-dialog'));renderSettings();announce('个人资料已保存');}
 catch(error){if(isCurrent(context))message('profile-error',errorMessage(error));}
 finally{if(isCurrent(context)){profilePending=false;$('profile-nickname').disabled=false;$('profile-save').removeAttribute('aria-busy');$('profile-save').disabled=false;}}
});

function renderAccountEmail(reveal=false){
  const user=state.user, visible=!!(user?.emailVerified&&user.email);
  const address=visible?user.email:'';
  const button=$('session-description');
  button.hidden=!visible;
  button.setAttribute('aria-expanded',String(visible&&reveal));
  button.setAttribute('title',reveal?'隐藏邮箱':'显示完整邮箱');
  const at=address.lastIndexOf('@');
  const masked=at>0?address.slice(0,Math.min(3,at-1))+'***'+address.slice(at):'';
  text('session-description',reveal?address:masked);
}
function concealAccountEmail(){
  if($('session-description').getAttribute('aria-expanded')==='true')renderAccountEmail();
}
$('session-description').addEventListener('click',()=>{
  renderAccountEmail($('session-description').getAttribute('aria-expanded')!=='true');
});
function renderSettings(){
  $('open-report').hidden=!state.capabilities.inventoryV4||!state.user;
  $('next-notice').hidden=!state.settings.enabled&&!state.nativeEnabled;
  text('next-notice',upcomingText(state.items,state.settings,state.user,state.nativeEnabled,new environment.Date()));
  renderProfile();
  const settings=state.settings;const user=state.user;text('account-label',user?.emailVerified?'我的账号':'邮箱登录 / 找回');text('email-state',user?.emailVerified?'邮箱已验证':user?'本机访客':'尚未连接');
  if(!state.emailDirty&&document.activeElement!==$('email-input'))$('email-input').value=user?.email||settings.email||'';
  $('verified-icon').hidden=!user?.emailVerified;
  renderAccountEmail();
  $('account-section').hidden=!!user?.emailVerified;
  text('account-month',state.today?Number(state.today.slice(5,7))+' 月':'');
  const smtp=!!(settings.smtpConfigured??state.capabilities.smtpConfigured);text('smtp-state',!smtp?'服务器尚未配置邮件服务，邮件提醒当前不可用。':!user?.emailVerified?'先验证邮箱，再启用邮件提醒。':'提醒按北京时间发送，请检查邮箱是否能正常收到。');
  $('email-entry').hidden=!smtp;
  $('retry-email').hidden=!!user?.emailVerified||smtp||!user;
  $('test-email').hidden=!smtp||!user?.emailVerified;
  $('account-reconnect').hidden=!!user||!api.token;$('email-form').hidden=!!user?.emailVerified;
  text('account-availability',user?.emailVerified?'':!user?'请先连接食品架。':!smtp?'暂时无法发送验证码，邮件服务不可用。访客记录仍可使用。':'验证邮箱后，换手机也能找回食品记录。');
  $('send-code').disabled=!smtp||!user;$('email-enabled').disabled=(!smtp||!user?.emailVerified)&&!settings.enabled;
  $('test-email').disabled=!smtp||!user?.emailVerified;
  for(const id of ['reminder-time','reminder-days','save-reminders'])$(id).disabled=!user;$('reminder-account').hidden=!!user?.emailVerified||!smtp;text('reminder-rule-summary',`当前规则 · ${settings.daysBefore?'提前 '+settings.daysBefore+' 天':'到期当天'}，${settings.time||'09:00'} 汇总`);
  if(!state.settingsDirty){$('email-enabled').checked=!!settings.enabled;$('reminder-time').value=settings.time||'09:00';$('reminder-days').value=String(settings.daysBefore??3);}
  if(!$('reminder-days').value){const option=element('option','',`提前 ${settings.daysBefore} 天`);option.value=String(settings.daysBefore);$('reminder-days').append(option);$('reminder-days').value=option.value;}
  if(!state.settingsDirty)text('reminder-feedback',settings.lastError?settings.lastError:settings.lastSentAt?`上次邮件发送记录：${new environment.Date(settings.lastSentAt).toLocaleString('zh-CN')}`:'尚无邮件发送记录。');
  $('server-setting').hidden=!deviceBridge.nativeStatus().isNative||!(dependencies.DEVELOPER_SERVER_CONFIG??buildConfig.DEVELOPER_SERVER_CONFIG);if(!state.serverDirty)$('server-url').value=api.base;
  $('logout').disabled=!api.token;text('logout',user?.emailVerified?'退出当前账号':'离开访客食品架');renderNativeState();
}
function updateReminderLabel(){
  const status=deviceBridge.nativeStatus();
  const local=state.nativeEnabled&&status.isNative&&status.available&&status.permission==='granted'&&!status.error;
  const email=$('email-enabled').checked&&!$('email-enabled').disabled;
  $('save-reminders').classList.toggle('rules-only',!email&&!local&&!state.settings.enabled);
  text('save-reminders',email?'保存规则与邮件设置':state.settings.enabled&&!$('email-enabled').checked?'保存并关闭邮件提醒':local?'保存提醒规则':'仅保存规则');
}
$('email-enabled').addEventListener('change',updateReminderLabel);
function deliverySummary(status){
  const email=state.settings.enabled&&state.user?.emailVerified&&(state.settings.smtpConfigured??state.capabilities.smtpConfigured);
  const native=state.nativeEnabled&&status.isNative&&status.permission==='granted'&&status.available&&!status.error;
  if(email||native)return '已开启'+[email?'邮件提醒':'',native?'本机通知':''].filter(Boolean).join('和')+'，请测试实际接收情况。';
  if(state.nativeEnabled&&status.isNative&&status.error)return '本机计划尚未确认，请重新同步。';
  return '尚未开启提醒。仅保存规则，暂不会收到提醒。';
}
let notificationChange=null;
function renderNativeState(){const status=deviceBridge.nativeStatus();const native=!!status.isNative;$('native-enabled').checked=state.nativeEnabled;$('native-enabled').disabled=!native||!state.user||!!notificationChange;$('native-permission').disabled=!native||!!notificationChange;$('native-test').disabled=!native||!state.nativeEnabled||!!notificationChange;
  text('delivery-summary',deliverySummary(status));
  updateReminderLabel();
  $('device-reminder').hidden=!native;
  text('native-state',nativeStatusDescription(status,state.nativeEnabled));for(const id of ['native-toggle','native-actions','native-help'])$(id).hidden=!native;
}
function openSettings(){renderSettings();return showPage('settings');}
function openAccount(){renderSettings();return showPage('account');}
$('retry-email').addEventListener('click',event=>attempt(async()=>{
  const context=requestContext();await refresh();
  if(isCurrent(context))text('email-feedback',$('email-entry').hidden?'邮件服务仍不可用，请稍后再试。':'邮件服务已可用。');
},event.currentTarget,'email-feedback'));
$('account-reconnect').addEventListener('click',event=>attempt(recoverSession,event.currentTarget));
for(const id of ['account-entry','guest-login'])$(id).addEventListener('click',openAccount);
for(const id of ['nav-account','mobile-account','reminder-account'])$(id).addEventListener('click',openAccount);
for(const id of ['reminder-time','reminder-days','email-enabled'])for(const type of ['input','change'])$(id).addEventListener(type,()=>{state.settingsDirty=true;state.settingsVersion++;text('reminder-feedback','有未保存的提醒设置。');});
$('email-input').addEventListener('input',()=>{state.emailDirty=true;});$('server-url').addEventListener('input',()=>{state.serverDirty=true;});
for(const id of ['nav-settings','mobile-settings'])$(id).addEventListener('click',openSettings);
$('email-form').addEventListener('submit',event=>{event.preventDefault();attempt(async()=>{const email=$('email-input').value.trim();if(!$('email-input').reportValidity())return;await api.request('/api/email/request',{method:'POST',body:{email}});$('verify-form').hidden=false;text('email-feedback','验证码已发送，请检查收件箱与垃圾邮件。');$('email-code').focus();},$('send-code'),'email-feedback');});
$('verify-form').addEventListener('submit',event=>{event.preventDefault();attempt(async operation=>{
  const client=api;let data=await client.request('/api/email/verify',{method:'POST',body:{email:$('email-input').value.trim(),code:$('email-code').value.trim()}});if(!operation.current())return;
  if(data.requiresMergeConfirmation){const confirmed=await confirmAction('找回已有食品架并合并？',`${data.email} 已有食品架（${data.targetCount} 份记录）。将合并本机访客的 ${data.guestCount} 份记录，并退出该访客的其他设备连接。已有邮箱账号的其他设备不受影响。`,'确认合并并找回');if(!operation.current())return;if(!confirmed){text('email-feedback','已取消合并，当前食品架保持原样。稍后找回请重新获取验证码。');return;}data=await client.request('/api/email/confirm-merge',{method:'POST',body:{mergeToken:data.mergeToken}});if(!operation.current())return;}
  state.epoch++;operation.adopt();clearPrivateViews();state.user=null;state.items=[];state.loading=true;
  await deviceBridge.clearNativeNotifications();if(!operation.current())return;
  if(data.token)client.token=data.token;operation.adopt();await persistToken();if(!operation.current())return;
  state.user=data.user;$('verify-form').hidden=true;$('email-code').value='';await refresh();if(operation.current())text('email-feedback','已登录并同步你的食品记录。邮件提醒保持原设置。');
},event.submitter,'email-feedback');});
let reminderSaveVersion=0,reminderReadVersion=0;
const reminderWrites=new WeakMap();
async function saveReminder(){
  const context=requestContext(),version=state.settingsVersion;const body={enabled:$('email-enabled').checked,time:$('reminder-time').value,daysBefore:Number($('reminder-days').value)},requestKey=JSON.stringify(body),prior=reminderRequests.get(context.client);if(prior&&isCurrent(prior.context)&&prior.key===requestKey)return;const marker={key:requestKey,context},saveVersion=++reminderSaveVersion;reminderRequests.set(context.client,marker);reminderReadVersion++;state.settingsDirty=true;
  // Serialize server writes as well as guarding feedback; response order alone cannot protect saved settings.
  const previous=prior&&isCurrent(prior.context)?reminderWrites.get(context.client)||Promise.resolve():Promise.resolve();
  const write=previous.catch(()=>{}).then(async()=>{if(!isCurrent(context))return;try{return await context.client.request('/api/reminders',{method:'PATCH',body});}finally{if(isCurrent(context))reminderReadVersion++;}});
  reminderWrites.set(context.client,write);
  try{
    const settings=await write;if(!isCurrent(context)||saveVersion!==reminderSaveVersion)return;
    state.settings=settings;if(version===state.settingsVersion)state.settingsDirty=false;renderSettings();if(isCurrent(context)&&saveVersion===reminderSaveVersion)text('reminder-feedback',state.settingsDirty?'上一版已保存；当前修改尚未保存。':'提醒设置已保存。'+deliverySummary(deviceBridge.nativeStatus()));await syncNotifications();
    const inventoryVersion=++refreshVersion;try{const inventory=await context.client.request('/api/items');if(isCurrent(context)&&saveVersion===reminderSaveVersion&&inventoryVersion===refreshVersion&&Array.isArray(inventory.items)){state.items=inventory.items;state.today=inventory.today||state.today;render();await syncNotifications();}}catch{if(isCurrent(context)&&saveVersion===reminderSaveVersion)announce('提醒设置已保存；库存状态刷新未完成，请联网后刷新食品架。');}
  }catch(error){if(isCurrent(context)&&saveVersion===reminderSaveVersion)message('reminder-feedback',errorMessage(error));}
  finally{if(reminderWrites.get(context.client)===write)reminderWrites.delete(context.client);if(reminderRequests.get(context.client)===marker)reminderRequests.delete(context.client);}
}
$('reminder-form').addEventListener('submit',event=>{event.preventDefault();attempt(saveReminder,event.submitter,'reminder-feedback');});
$('test-email').addEventListener('click',event=>attempt(async()=>{await api.request('/api/reminders/test',{method:'POST',body:{}});text('reminder-feedback','测试邮件已被邮件服务器接受，请检查邮箱确认实际收到。');},event.currentTarget,'reminder-feedback'));
$('native-permission').addEventListener('click',event=>attempt(async()=>{await deviceBridge.requestNativeNotifications();renderNativeState();if(state.nativeEnabled)await syncNotifications();},event.currentTarget));
$('native-enabled').addEventListener('change',event=>attempt(async()=>{
  if(notificationChange)return;
  const context=requestContext(),enabled=event.target.checked,prior=state.nativeEnabled;
  notificationChange=context;
  renderNativeState();
  try{
    if(enabled){
      await deviceBridge.requestNativeNotifications();
      if(!isCurrent(context))return;
      if(deviceBridge.nativeStatus().permission!=='granted')throw new Error('本机通知尚未获准，请在手机设置中允许通知');
    }
    state.nativeEnabled=enabled;
    await persistToken();
    if(!isCurrent(context))return;
    if(enabled)await syncNotifications({reportFailure:true});
    else await deviceBridge.clearNativeNotifications();
    if(!isCurrent(context))return;
    const status=deviceBridge.nativeStatus();
    if(status.error||enabled&&status.permission!=='granted')throw new Error('本机通知未能更新，请重新检查权限并重试。');
  }catch(error){
    if(isCurrent(context)&&state.nativeEnabled!==prior){
      state.nativeEnabled=prior;
      await persistToken();
      if(isCurrent(context))await syncNotifications();
    }
    throw error;
  }finally{
    if(notificationChange===context){notificationChange=null;renderNativeState();}
  }
},null));
$('native-test').addEventListener('click',event=>attempt(async()=>{await deviceBridge.testNativeNotification();renderNativeState();const status=deviceBridge.nativeStatus();if(!status.testScheduled)throw new Error(status.reason||'测试通知尚未安排，请检查手机通知权限');announce('已安排约 10 秒后的本机测试，请关闭界面并检查手机通知栏；收到后再确认送达。');},event.currentTarget));
async function startGuest(){const epoch=state.epoch,client=api;if(guestRequests.has(client))return guestRequests.get(client);const flight=(async()=>{try{const data=await client.createSession();if(epoch!==state.epoch||client!==api)return;state.user=data.user;await persistToken();if(epoch!==state.epoch||client!==api)return;await refresh();}catch(error){if(epoch!==state.epoch||client!==api)return;state.loading=false;state.transitionError=true;state.error=connectionErrorMessage(error);render();renderSettings();throw error;}})();guestRequests.set(client,flight);try{return await flight;}finally{guestRequests.delete(client);}}
function clearPrivateViews(){$('account-privacy').open=false;text('session-description','');toolsUI.reset();notificationChange=null;closeShelfPanels();expiryCalendar.reset();$('expiry-option').value='';text('expiry-option','');resetFilters({renderNow:false});$('filter-mode').value='all';profileDraft=null;profileBaseline=null;profileOwner=null;profilePending=false;profileClosing=null;if($('profile-discard-dialog').open)closeDialog($('profile-discard-dialog'),false);if($('profile-dialog').open)closeDialog($('profile-dialog'),false);archiveRevision++;archiveCache.clear();archiveFlights.clear();clearToast();editorBaseline=null;editorOwner=null;editorRoute='';editorLeave=null;if($('unsaved-dialog').open)closeDialog($('unsaved-dialog'),false);inventoryReturn=null;itemMutations.clear();state.savePending=null;datePicker?.close(false);releasePhotoPicker();stopVoice('');thumbnails.reset();$('home-voice-text').value='';$('home-voice-composer').hidden=true;renderHomeVoiceDisclosure();$('upcoming-list').replaceChildren();barcodeScanner.stop();entryVersion++;state.entryPending=false;hideWelcome();clearReview();state.draft=null;state.editorIdentity=null;clearBarcodeLookup();cancelIdentify(false);clearTimeout(searchTimer);state.settingsDirty=false;state.emailDirty=false;state.serverDirty=false;state.settings={enabled:false,time:'09:00',daysBefore:3};$('email-input').value='';$('email-code').value='';$('verify-form').hidden=true;for(const id of ['email-feedback','reminder-feedback','server-feedback'])text(id,'');state.settingsVersion++;state.freshItemId=null;state.editorVersion++;state.photoVersion++;state.photoPending=false;state.identifyPending=null;detailVersion++;inventoryVersion++;state.photos=[];state.editId=null;for(const id of ['detail-dialog','editor-dialog'])if($(id).open)closeDialog($(id));$('food-form').reset();invalidateChecks();setPreview(null);$('detail-body').replaceChildren();$('inventory').replaceChildren();for(const scope of new Set([...photoScopes.keys(),...photoReadScopes.keys()]))revokePhotos(scope);}
async function prepareSessionChange(operation){
  const cleanup=await deviceBridge.clearNativeNotifications();
  if(!operation.current())return false;
  if(cleanup?.error)throw new Error('旧设备提醒尚未清除，请检查系统设置后重试。');
  state.epoch++;
  operation.adopt();
  clearPrivateViews();
  Object.assign(state,{user:null,items:[],loading:true});
  return true;
}
async function recoverSession(operation){
  if(!(await confirmAction('重新连接食品架？','将创建新的设备连接。随后验证原来的邮箱找回记录；原食品架不会被删除。','重新连接'))||!operation.current())return;
  const base=api.base;if(!await prepareSessionChange(operation))return;api=new (dependencies.ApiClient??HttpClient)({base});operation.adopt();await persistToken();if(!operation.current())return;
  render();const epoch=state.epoch,client=api;await startGuest();if(epoch!==state.epoch||client!==api)return;openAccount();text('email-feedback','连接已恢复。验证原来的邮箱即可找回食品记录。');
}
async function switchAccount(operation){
  if(!(await confirmAction('离开当前食品架？','已验证邮箱可用验证码找回记录。未验证邮箱的访客记录可能无法找回。','离开并开始新记录'))||!operation.current())return;
  const old=api;if(!await prepareSessionChange(operation))return;try{await old.request('/api/session',{method:'DELETE'});}catch{}if(!operation.current())return;
  api=new (dependencies.ApiClient??HttpClient)({base:old.base});operation.adopt();await persistToken();if(!operation.current())return;
  render();showWelcome();message('welcome-error','');
}
$('logout').addEventListener('click',event=>attempt(switchAccount,event.currentTarget));
$('server-form').addEventListener('submit',event=>{event.preventDefault();if(!(dependencies.DEVELOPER_SERVER_CONFIG??buildConfig.DEVELOPER_SERVER_CONFIG))return;attempt(async operation=>{
  const base=normalizeServerUrl($('server-url').value.trim());if(base===api.base&&api.token){await refresh();if(operation.current())text('server-feedback','服务器已连接。');return;}
  if(!await prepareSessionChange(operation))return;state.error='';api=new (dependencies.ApiClient??HttpClient)({base});operation.adopt();await persistToken();if(!operation.current())return;
  render();showWelcome();message('welcome-error','');text('welcome-progress','服务器地址已保存。请选择直接体验，或登录找回原来的食品架。');
},event.submitter,'server-feedback');});
function normalizeLegacyBase(value){try{return normalizeServerUrl(value);}catch{return '';}}
function connectionErrorMessage(error){return deviceBridge.nativeStatus().isNative&&error.status>=500?'网络连接失败，请重试':errorMessage(error);}
function handleNativeBack(){
 if(closeShelfPanels())return true;
 if($('profile-discard-dialog').open){closeDialog($('profile-discard-dialog'));return true;}
 if($('profile-dialog').open){closeProfile();return true;}
 if($('date-dialog').open){datePicker?.close();return true;}
 if($('voice-panel').open){stopVoice();return true;}
 for(const id of ['source-dialog','report-dialog','unsaved-dialog','search-voice-dialog','confirm-dialog'])if($(id).open){closeDialog($(id));return true;}
 if(editorActive()){requestCloseDialog($('editor-dialog'));return true;}
 if($('detail-dialog').open){closeDialog($('detail-dialog'));return true;}
 if(!state.welcome&&state.page!=='inventory'){showPage('inventory');return true;}
 return false;
}
async function boot(){
  (dependencies.installKeyboardAvoidance??installKeyboardAvoidance)();
  datePicker??=(dependencies.installDatePicker??installDatePicker)({fields:['expiryDate','productionDate','openedAt'].map(name=>({input:formValue(name),button:$('date-'+name)})),getToday:()=>state.today,context:()=>state.editorIdentity,isEditable:()=>$('editor-dialog').open&&state.savePending===null});
  $('refresh').disabled=true;
  if(localStorage.getItem('shiji.largeText')==='true')document.documentElement.classList.add('large-text');renderLarge();
  try{
    await deviceBridge.initNative({onInventoryNotice:()=>{
      if(state.loading||!api.token){writeRoute('#attention',true);return}
      if(editorActive()||document.querySelectorAll('dialog[open]').length){announce('日期提醒已到，请在库存中查看需关注的食品。');return}
      writeRoute('#attention',true);void applyRoute();
    },onResume:()=>attempt(refresh),onBack:handleNativeBack});
    if(deviceBridge.nativeStatus().isNative){
      const config=await deviceBridge.getNativeConfig()||{};const connection=(dependencies.nativeConnection??buildConfig.nativeConnection)(config,(dependencies.NATIVE_API_BASE??buildConfig.NATIVE_API_BASE),(dependencies.DEVELOPER_SERVER_CONFIG??buildConfig.DEVELOPER_SERVER_CONFIG));
      state.nativeEnabled=connection.notificationsEnabled;api=new (dependencies.ApiClient??HttpClient)({base:connection.base,token:connection.token});
      if(config.apiBase&&normalizeLegacyBase(config.apiBase)!==connection.base)await deviceBridge.clearNativeNotifications();
      hideWelcome();showPage('inventory',{focus:false,route:window.location.hash!=='#attention'});render();renderSettings();
      if(api.token)await refresh();else await startGuest();
    }else{
      api=new (dependencies.ApiClient??HttpClient)({token:localStorage.getItem('shiji.session')||''});
      if(!api.token)showWelcome();else{hideWelcome();await refresh();}
    }
  }catch(error){state.loading=false;state.error=connectionErrorMessage(error);render();renderSettings();}finally{$('refresh').disabled=false;await applyRoute();}
}
window.addEventListener('online',()=>{if(api.token)attempt(refresh);});
window.addEventListener('offline',()=>{state.error='当前处于离线状态。已显示的记录可查看，联网后请刷新再保存。';render();});
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&api.token)attempt(refresh);else if(document.visibilityState==='hidden'){concealAccountEmail();stopVoice('');barcodeScanner.stop('页面已进入后台，相机已停止。');}});

return {state,boot,attempt,startGuest,refresh,clearPrivateViews,openEditor,openDetail,openSettings,render,renderSettings,
 recoverSession,renderNativeState,readDraft,reviewSnapshot,focusEditorField,announce,announceSavedItem,consumeItem,
 restoreItem,selectInventoryFilter,setClient:client=>api=client,getClient:()=>api};
}
