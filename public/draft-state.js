import {result,issue,update} from './draft-fields.js';
import {categoryNames,draftGroups as groups,locationNames,units} from '../shared/item-fields.mjs';
import {matchPackageCount,matchShelfLife} from '../shared/label-evidence.mjs';
import {validDate} from '../shared/date-facts.mjs';
import {normalizePackagingDate} from '../shared/label-date.mjs';

const defaults = {
  name:'', brand:'', category:'other', barcode:null, quantity:1, unit:'份', location:'pantry',
  expiryDate:null, expirySource:null, expiryPending:false, productionDate:null, shelfLifeValue:null, shelfLifeUnit:'days',
  expiryRaw:'', productionRaw:'', shelfLifeRaw:'', quantityRaw:'', storageHint:'', openedAdvice:'', openedAt:null,
};
const contextKeys = ['identity','editorVersion','photoVersion'];
const locations = Object.keys(locationNames);
const own = (value, key) => Object.hasOwn(value, key);

function canonical(field, value) {
  if (['expiryDate','productionDate','openedAt','barcode','expirySource'].includes(field)) return value === '' || value == null ? null : value;
  if (['quantity','shelfLifeValue'].includes(field) && typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) return Number(value);
  if (field === 'shelfLifeValue' && (value === '' || value == null)) return null;
  return value;
}

export function createDraftState(values = {}, {origin = 'default', context = {}} = {}) {
  const input = {...values};
  if(own(values,'productionDateRaw'))input.productionRaw=values.productionDateRaw;
  if (values.shelfLife && typeof values.shelfLife === 'object') {
    input.shelfLifeValue = values.shelfLife.value;
    input.shelfLifeUnit = values.shelfLife.unit;
  }
  const fields = Object.fromEntries(Object.entries(defaults).map(([field, fallback]) => [field, {
    value:canonical(field, own(input, field) ? input[field] : fallback),
    origin:own(input, field) ? origin : 'default', touched:false, confirmed:false, revision:0,
  }]));
  return {fields, groups:{name:false, dates:false, quantity:false, storage:false}, draftRevision:0, finalConfirmedRevision:null, context:{...context}};
}

export function serializeDraft(state) {
  const values = Object.fromEntries(Object.keys(defaults).filter(field => !['shelfLifeValue','shelfLifeUnit'].includes(field)).map(field => [field, state.fields[field].value]));
  values.shelfLife = state.fields.shelfLifeValue.value == null ? null : {value:state.fields.shelfLifeValue.value, unit:state.fields.shelfLifeUnit.value};
  return values;
}

export function editField(state, field, value, {origin = 'manual'} = {}) {
  if (!own(defaults, field)) return issue(state, 'FIELD_INVALID', '不能修改此字段。');
  const writes = {[field]:{value:canonical(field, value), origin, touched:true}};
  if (field === 'expiryDate') writes.expirySource = {value:writes[field].value == null ? null : 'manual', origin:'manual', touched:true};
  if (field === 'expiryDate' && writes[field].value != null) writes.expiryPending = {value:false, origin:'manual', touched:true};
  return update(state, writes);
}

export function withDraftContext(state, context) { return {...state, context:{...context}}; }

const matchingContext = (left, right, keys = contextKeys) => !!left && !!right && keys.every(key => Object.is(left[key], right[key]));

const voiceGroups=[
 ['name',['name']],['category',['category']],['quantity',['quantity','unit']],['location',['location']],
 ['expiry',['expiryDate','expirySource','expiryPending','expiryRaw']],['production',['productionDate','productionRaw']],['shelfLife',['shelfLifeValue','shelfLifeUnit','shelfLifeRaw']],
];
const voiceKeys=voiceGroups.flatMap(([,keys])=>keys);
function validVoicePatch(patch){
 if(!patch||typeof patch!=='object'||Array.isArray(patch)||Object.keys(patch).some(key=>!voiceKeys.includes(key)))return false;
 for(const [key,value] of Object.entries(patch)){
  if(['expiryDate','productionDate'].includes(key)&&!validDate(value))return false;
  if(key==='name'&&(typeof value!=='string'||!value.trim()||value.length>100))return false;
  if(key==='quantity'&&(!Number.isInteger(value)||value<1||value>100000))return false;
  if(key==='unit'&&!units.includes(value)||key==='location'&&!locations.includes(value))return false;
  if(key==='category'&&!['other','dairy','bread','snack','drink'].includes(value))return false;
  if(key==='shelfLifeValue'&&(!Number.isInteger(value)||value<1||value>36500))return false;
  if(key==='shelfLifeUnit'&&!['days','months','years'].includes(value))return false;
  if(key==='expirySource'&&value!=='manual'||key==='expiryPending'&&typeof value!=='boolean')return false;
  if(key.endsWith('Raw')&&(typeof value!=='string'||value.length>10000))return false;
 }
 return own(patch,'quantity')===own(patch,'unit')&&own(patch,'shelfLifeValue')===own(patch,'shelfLifeUnit')&&(!patch.expiryDate||patch.expirySource==='manual'&&patch.expiryPending===false);
}
const voiceWrites=(patch,state)=>Object.fromEntries(Object.entries(patch).filter(([key,value])=>!Object.is(state.fields[key].value,value)||state.fields[key].origin==='default').map(([key,value])=>[key,{value,origin:'voice',touched:true}]));
const protectedVoiceCell=cell=>cell.touched||cell.confirmed||cell.origin!=='default'&&!empty(cell.value);
export function mergeVoiceDraft(state,parsed,context){
 if(!matchingContext(state.context,context))return issue(state,'CONTEXT_STALE','语音结果已不属于当前记录。');
 if(!parsed?.valid||!validVoicePatch(parsed.patch))return issue(state,'VOICE_INVALID','语音信息不完整，原内容保留。');
 const writes={},rows=[],suggestions=[];
 for(const [kind,keys] of voiceGroups){
  const candidate=Object.fromEntries(keys.filter(key=>own(parsed.patch,key)).map(key=>[key,parsed.patch[key]]));if(!Object.keys(candidate).length)continue;
  const patch={...candidate};
  // Packaging evidence remains intact even when the user chooses a spoken date.
  for(const key of keys)if(key.endsWith('Raw')&&!empty(state.fields[key].value))delete patch[key];
  if(kind==='expiry'&&!candidate.expiryDate&&!empty(state.fields.expiryDate.value))delete patch.expiryPending;
  if(kind==='expiry'&&candidate.expiryDate===state.fields.expiryDate.value&&!empty(candidate.expiryDate)){delete patch.expirySource;delete patch.expiryPending;}
  const primary=keys.filter(key=>!key.endsWith('Raw')&&!['expirySource','expiryPending'].includes(key));
  const uncertain=['expiry','production','shelfLife'].includes(kind)&&!primary.some(key=>own(candidate,key));
  if(uncertain&&state.fields.expirySource.value==='computed'&&state.fields.expiryDate.value)for(const key of Object.keys(patch))if(key.endsWith('Raw'))delete patch[key];
  const differs=Object.keys(patch).some(key=>!Object.is(state.fields[key].value,patch[key]));
  const computedDependency=['production','shelfLife'].includes(kind)&&state.fields.expirySource.value==='computed'&&state.fields.expiryDate.value&&differs;
  const conflict=!!computedDependency||primary.some(key=>own(patch,key)&&!Object.is(state.fields[key].value,patch[key])&&(context.finalConfirmed===true||protectedVoiceCell(state.fields[key])));
  const observed=[...new Set([...keys,...(['production','shelfLife'].includes(kind)?groups.dates:[])])];
  const row={id:`voice:${kind}`,kind,candidate,patch,before:Object.fromEntries(keys.map(key=>[key,state.fields[key].value])),status:conflict?'conflict':uncertain?'uncertain':differs?'applied':'same',affectsComputed:!!computedDependency,context:{...context},basis:Object.fromEntries(observed.map(key=>[key,state.fields[key].revision])),today:parsed.today,relative:kind==='expiry'&&parsed.usesLocalDate===true};
  rows.push(row);if(conflict)suggestions.push(row);else Object.assign(writes,voiceWrites(patch,state));
 }
 const merged=update(state,writes);for(const row of rows)for(const key of Object.keys(row.basis))row.basis[key]=merged.state.fields[key].revision;
 return {...merged,rows,suggestions};
}
export function adoptVoiceSuggestion(state,suggestion,context){
 const group=voiceGroups.find(([kind])=>kind===suggestion?.kind);
 if(!group||!matchingContext(state.context,context)||!matchingContext(state.context,suggestion.context)||!suggestion.basis||Object.entries(suggestion.basis).some(([key,revision])=>state.fields[key]?.revision!==revision))return issue(state,'VOICE_STALE','字段或照片已更新，请重新说出补充内容。');
 if(suggestion.relative&&suggestion.today!==context.deviceToday)return issue(state,'VOICE_DATE_STALE','设备日期已变化，请重新说出日期后核对。');
 if(Object.keys(suggestion.patch||{}).some(key=>!group[1].includes(key))||!validVoicePatch(suggestion.patch))return issue(state,'VOICE_INVALID','语音建议格式不正确，未修改原内容。');
 return update(state,voiceWrites(suggestion.patch,state));
}

// The server already normalizes AI output. These conservative checks keep a
// structured fact and its quoted evidence together when merging into edits.
// They check consistency, not whether the text appears in the photograph.
const dateEvidence=(candidate,raw)=>!!normalizePackagingDate(candidate,raw);
function aiFacts(input) {
  input={...input,productionRaw:input.productionDateRaw??input.productionRaw};
  input.productionDate=input.pendingDates?.includes('productionDate')?null:normalizePackagingDate(input.productionDate,input.productionRaw,{allowRawFallback:true});
  const facts = [];
  const add = (kind, patch, evidence, alwaysSuggest = false) => facts.push({id:`ai:${kind}`,kind,patch,...(evidence ? {evidence} : {}),...(alwaysSuggest ? {alwaysSuggest:true} : {}),...((kind==='production'&&input.pendingDates?.includes('productionDate')||kind==='expiry'&&input.pendingDates?.includes('expiryDate'))?{invalidateAI:true}:{})});
  for (const field of ['name','brand','storageHint','openedAdvice']) if (typeof input[field] === 'string' && input[field].trim()) add(field,{[field]:input[field]});
  if (input.category !== 'other' && Object.hasOwn(categoryNames,input.category)) add('category',{category:input.category});
  if (locations.includes(input.location)) add('location',{location:input.location},input.storageHint,true);
  if (matchPackageCount(input.quantity,input.unit,input.quantityRaw)) add('quantity',{quantity:input.quantity,unit:input.unit,quantityRaw:input.quantityRaw},input.quantityRaw);
  else if (typeof input.quantityRaw === 'string' && input.quantityRaw && !/[\d零〇一二两三四五六七八九十百千万]\s*(份|盒|瓶|袋|个(?!月)|包)/.test(input.quantityRaw)) add('quantity-raw',{quantityRaw:input.quantityRaw},input.quantityRaw);
  if (dateEvidence(input.productionDate,input.productionRaw)) add('production',{productionDate:input.productionDate,productionRaw:input.productionRaw},input.productionRaw);
  else if (input.productionDate == null && typeof input.productionRaw === 'string' && (input.productionRaw||input.pendingDates?.includes('productionDate'))) add('production',{productionDate:null,productionRaw:input.productionRaw},input.productionRaw);
  const value = input.shelfLife?.value ?? input.shelfLifeValue;
  const unit = input.shelfLife?.unit ?? input.shelfLifeUnit;
  if (matchShelfLife({value,unit},input.shelfLifeRaw)) add('shelf-life',{shelfLifeValue:value,shelfLifeUnit:unit,shelfLifeRaw:input.shelfLifeRaw},input.shelfLifeRaw);
  else if (value == null && typeof input.shelfLifeRaw === 'string' && input.shelfLifeRaw) add('shelf-life-raw',{shelfLifeRaw:input.shelfLifeRaw},input.shelfLifeRaw);
  if (input.expirySource !== 'computed' && dateEvidence(input.expiryDate,input.expiryRaw)) add('expiry',{expiryDate:input.expiryDate,expirySource:'label',expiryPending:false,expiryRaw:input.expiryRaw},input.expiryRaw);
  else if ((input.expirySource === 'computed' || !own(input,'expiryDate')) && typeof input.expiryRaw === 'string' && input.expiryRaw) add('expiry-raw',{expiryRaw:input.expiryRaw},input.expiryRaw);
  else if (input.expiryDate == null && typeof input.expiryRaw === 'string' && (input.expiryRaw||input.pendingDates?.includes('expiryDate'))) add('expiry',{expiryDate:null,expirySource:null,expiryPending:input.expiryPending===true,expiryRaw:input.expiryRaw},input.expiryRaw);
  if (input.expirySource === 'computed' && validDate(input.expiryDate) && dateEvidence(input.productionDate,input.productionRaw) && matchShelfLife({value,unit},input.shelfLifeRaw)) {
    add('computed-expiry',{productionDate:input.productionDate,productionRaw:input.productionRaw,shelfLifeValue:value,shelfLifeUnit:unit,shelfLifeRaw:input.shelfLifeRaw,expiryDate:input.expiryDate,expirySource:'computed',expiryPending:false});
  }
  return facts;
}
const empty = value => value == null || value === '';
const eligible = cell => !cell.touched && !cell.confirmed && (empty(cell.value) || cell.origin === 'default');
const factDiffers = (fields, patch) => Object.entries(patch).some(([field,value]) => !Object.is(fields[field].value,value));
function factWrites(patch, touched) {
  return Object.fromEntries(Object.entries(patch).map(([field,value]) => [field,{value,origin:(field === 'expiryDate' || field === 'expirySource') && patch.expirySource === 'computed' ? 'computed' : 'label-ai', touched}]));
}

export function mergeDraft(state, candidate, context) {
  if (!matchingContext(state.context, context)) return issue(state, 'CONTEXT_STALE', '识别结果已不属于当前记录。');
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) return issue(state,'AI_DRAFT_INVALID','识别结果格式不正确。');
  const writes = {}, suggestions = [];
  const currentFields = {...state.fields};
  for (const fact of aiFacts(candidate)) {
    let patch = fact.patch;
    if (fact.kind === 'computed-expiry') {
      // A server-computed date cannot replace an explicit expiry or be attached
      // to production facts that the user has changed in the meantime.
      if (currentFields.expiryDate.value != null && currentFields.expirySource.value !== 'computed') continue;
      const dependencyKeys = ['productionDate','productionRaw','shelfLifeValue','shelfLifeUnit','shelfLifeRaw'];
      if (dependencyKeys.some(field => !Object.is(currentFields[field].value,patch[field]))) {
        if (factDiffers(currentFields,patch)) suggestions.push(fact);
        continue;
      }
      patch = {expiryDate:patch.expiryDate,expirySource:'computed',expiryPending:false};
    }
    if (fact.alwaysSuggest || Object.keys(patch).some(field => field!=='expiryPending'&&!eligible(currentFields[field])&&!(fact.invalidateAI&&!currentFields[field].touched&&!currentFields[field].confirmed&&['label-ai','computed'].includes(currentFields[field].origin)))) {
      if (factDiffers(currentFields,patch)) suggestions.push(fact);
      continue;
    }
    for (const [field,cell] of Object.entries(factWrites(patch,false))) {
      if (empty(cell.value) && Object.is(currentFields[field].value,cell.value)) continue;
      writes[field] = cell;
      currentFields[field] = {...currentFields[field],...cell};
    }
  }
  return {...update(state,writes),suggestions};
}

export function adoptDraftSuggestion(state, suggestion, context) {
  if (!matchingContext(state.context, context)) return issue(state,'CONTEXT_STALE','识别建议已不属于当前记录。');
  if (!suggestion || !suggestion.patch || typeof suggestion.patch !== 'object' || Array.isArray(suggestion.patch)) return issue(state,'AI_DRAFT_INVALID','识别建议格式不正确。');
  const fact = aiFacts(suggestion.patch).find(candidate => candidate.kind === suggestion.kind && Object.keys(candidate.patch).length === Object.keys(suggestion.patch).length && Object.entries(candidate.patch).every(([field,value]) => Object.is(value,suggestion.patch[field])));
  if (!fact) return issue(state,'AI_DRAFT_INVALID','识别建议缺少完整且匹配的标签事实。');
  return update(state,factWrites(fact.patch,true));
}
