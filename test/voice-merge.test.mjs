import test from 'node:test';
import assert from 'node:assert/strict';
import {parseFoodSpeech} from '../shared/voice-food.mjs';
import {resolveExpiryFacts} from '../shared/date-facts.mjs';
import {createDraftState,editField,mergeDraft,mergeVoiceDraft,adoptVoiceSuggestion,serializeDraft} from '../public/draft-state.js';
import {validateDraft,editorSources} from '../public/model.js';
const context={identity:'editor',editorVersion:1,photoVersion:1,deviceToday:'2026-10-31'},options={today:context.deviceToday};

test('speech fills empty defaults after OCR and preserves the original label name and evidence',()=>{
 const initial=createDraftState({}, {context});const ocr=mergeDraft(initial,{name:'酸奶',category:'dairy',productionDate:'2026-10-06',productionRaw:'20261006'},context).state;
 const merged=mergeVoiceDraft(ocr,parseFoodSpeech('三盒酸奶放冰箱，五天后过期',options),context),value=serializeDraft(merged.state);
 assert.equal(merged.suggestions.length,0);assert.equal(value.name,'酸奶');assert.equal(merged.state.fields.name.origin,'label-ai');assert.equal(value.productionRaw,'20261006');assert.equal(value.quantity,3);assert.equal(value.unit,'盒');assert.equal(value.expiryDate,'2026-11-05');assert.equal(value.location,'fridge');assert.equal(editorSources(merged.state).expiryDate.channel,'voice');assert.deepEqual(validateDraft(value).errors,[]);
});
test('date conflicts keep the old value until explicit adoption, with packaging text retained',()=>{
 const initial=createDraftState({name:'牛奶',expiryDate:'2026-11-10',expirySource:'label',expiryRaw:'包装有效期至2026-11-10',productionDate:'2026-10-06',quantity:2,unit:'瓶'},{origin:'saved',context});
 const parsed=parseFoodSpeech('牛奶明天过期',options),merged=mergeVoiceDraft(initial,parsed,context);assert.equal(serializeDraft(merged.state).expiryDate,'2026-11-10');assert.equal(merged.suggestions.length,1);
 const adopted=adoptVoiceSuggestion(merged.state,merged.suggestions[0],context);assert.deepEqual(adopted.issues,[]);const value=serializeDraft(adopted.state);assert.equal(value.expiryDate,'2026-11-01');assert.equal(value.expirySource,'manual');assert.equal(value.expiryPending,false);assert.equal(value.expiryRaw,'包装有效期至2026-11-10');assert.equal(value.productionDate,'2026-10-06');assert.equal(value.quantity,2);assert.equal(resolveExpiryFacts(value).expiryDate,'2026-11-01');assert.deepEqual(validateDraft(value).errors,[]);
});
test('vague durations cannot clear an existing confirmed date or select a shelf-life range endpoint',()=>{
 const state=createDraftState({name:'麻薯',expiryDate:'2026-11-08',expirySource:'manual',shelfLife:{value:30,unit:'days'},shelfLifeRaw:'保质期30天'},{origin:'saved',context});const result=mergeVoiceDraft(state,parseFoodSpeech('麻薯可以放个两三天',options),context),value=serializeDraft(result.state);
 assert.equal(value.expiryDate,'2026-11-08');assert.equal(value.expirySource,'manual');assert.equal(value.expiryPending,false);assert.equal(value.shelfLife.value,30);assert.equal(value.shelfLifeRaw,'保质期30天');
 const computed=createDraftState({name:'麻薯',productionDate:'2026-10-09',expiryDate:'2026-11-08',expirySource:'computed',shelfLife:{value:30,unit:'days'}},{origin:'saved',context});const kept=mergeVoiceDraft(computed,parseFoodSpeech('麻薯可以放个两三天',options),context);assert.equal(kept.state.fields.expiryDate.value,'2026-11-08');assert.equal(kept.suggestions.length,0);
});
test('manual edits including explicit clears are protected and stale proposals cannot be applied',()=>{
 let state=createDraftState({}, {context});state=editField(state,'name','我的名称').state;state=editField(state,'expiryDate','').state;
 const merged=mergeVoiceDraft(state,parseFoodSpeech('牛奶明天过期',options),context);assert.equal(merged.state.fields.name.value,'我的名称');assert.equal(merged.state.fields.expiryDate.value,null);assert.deepEqual(merged.suggestions.map(row=>row.kind),['name','expiry']);
 const name=merged.suggestions[0],changed=editField(merged.state,'name','后来的名称').state;assert.equal(adoptVoiceSuggestion(changed,name,context).issues[0].code,'VOICE_STALE');
 const expiry=merged.suggestions[1];assert.equal(adoptVoiceSuggestion(merged.state,expiry,{...context,deviceToday:'2026-11-01'}).issues[0].code,'VOICE_DATE_STALE');assert.equal(adoptVoiceSuggestion(merged.state,expiry,{...context,photoVersion:2}).issues[0].code,'VOICE_STALE');
});
test('a new shelf life cannot silently clear a server-computed expiry; adoption permits deterministic recalculation',()=>{
 const state=createDraftState({name:'面包',productionDate:'2026-10-28',shelfLife:{value:10,unit:'days'},expiryDate:'2026-11-07',expirySource:'computed'},{origin:'saved',context});const merged=mergeVoiceDraft(state,parseFoodSpeech('保质期五天',options),context);
 assert.equal(merged.state.fields.expiryDate.value,'2026-11-07');assert.equal(merged.suggestions.length,1);const adopted=adoptVoiceSuggestion(merged.state,merged.suggestions[0],context),value=serializeDraft(adopted.state);assert.equal(value.expiryDate,null);assert.equal(value.shelfLife.value,5);assert.equal(resolveExpiryFacts(value).expiryDate,'2026-11-02');
});
test('matching an OCR date preserves its label provenance and invalid voice patches never mutate state',()=>{
 const state=createDraftState({name:'牛奶',expiryDate:'2026-11-01',expirySource:'label',expiryRaw:'2026.11.01'},{origin:'label-ai',context});const merged=mergeVoiceDraft(state,parseFoodSpeech('牛奶明天过期',options),context);
 assert.equal(merged.state.fields.expiryDate.origin,'label-ai');assert.equal(merged.state.fields.expirySource.value,'label');assert.equal(merged.state.fields.expiryRaw.value,'2026.11.01');
 for(const patch of [{barcode:'12345678'},{expiryDate:'2026-02-30',expirySource:'manual',expiryPending:false},{quantity:3},{shelfLifeValue:2.5,shelfLifeUnit:'days'}]){const bad=mergeVoiceDraft(state,{valid:true,patch},context);assert.equal(bad.state,state);assert.equal(bad.issues[0].code,'VOICE_INVALID');}
});
