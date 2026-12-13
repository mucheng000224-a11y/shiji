import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizePackagingDate} from '../shared/label-date.mjs';
import {normalizeDraft,normalizePhotoDrafts} from '../src/ai.mjs';
import {createDraftState,mergeDraft,editField} from '../public/draft-state.js';

test('production date restores complete compact raw evidence without inventing missing precision',()=>{
  for(const raw of ['20261006','2026-10-06','2026.10.6','2026年10月6日','生产日期：20261006']) {
    assert.equal(normalizePackagingDate(null,raw,{allowRawFallback:true}),'2026-10-06',raw);
    const {draft}=normalizeDraft({productionDateRaw:raw});
    assert.equal(draft.productionDate,'2026-10-06',raw);
    assert.equal(draft.productionDateRaw,raw);assert.equal(draft.productionRaw,raw);
  }
  assert.equal(normalizeDraft({productionDate:'20261006',productionRaw:'20261006'}).draft.productionDate,'2026-10-06');
});

test('mixed, incomplete, impossible or contradictory production evidence is preserved without filling dates',()=>{
  for(const raw of ['20261006A','批号A20261006','202610061234','2026.10','10月6日','20260230','20261006 或 20261007','2026-10-06 12:30','20261006?']) {
    const {draft}=normalizeDraft({productionDate:'2026-10-06',productionDateRaw:raw});
    assert.equal(draft.productionDate,null,raw);assert.equal(draft.productionDateRaw,raw);
  }
  assert.equal(normalizePackagingDate('20261007','20261006',{allowRawFallback:true}),null);
  assert.equal(normalizePackagingDate(null,'20261006'),null,'expiry does not acquire a date from raw-only fallback');
});

test('client fills a reliable production date and keeps user dates on later recognition',()=>{
  const context={identity:'guest',editorVersion:1,photoVersion:1};
  let state=createDraftState({}, {context});
  let result=mergeDraft(state,{productionDate:'20261006',productionDateRaw:'20261006'},context);
  assert.equal(result.state.fields.productionDate.value,'2026-10-06');
  state=editField(result.state,'productionDate','2026-10-08').state;
  state=editField(state,'expiryDate','2026-11-11').state;
  result=mergeDraft(state,{productionDate:'2026-10-06',productionRaw:'20261006',expiryDate:'2026-12-01',expiryRaw:'20261201'},context);
  assert.equal(result.state.fields.productionDate.value,'2026-10-08');
  assert.equal(result.state.fields.expiryDate.value,'2026-11-11');
  assert.ok(result.suggestions.length>=1);
});

test('a conflicting new photo set clears only unclaimed prior AI dates, never manual dates',()=>{
  const context={identity:'guest',editorVersion:1,photoVersion:1};
  let state=mergeDraft(createDraftState({}, {context}),{productionDate:'2026-10-06',productionRaw:'20261006',expiryDate:'2026-10-13',expiryRaw:'20261013'},context).state;
  const conflict={productionDate:null,productionRaw:'20261006\n20261007',expiryDate:null,expiryRaw:'20261013\n20261014',pendingDates:['productionDate','expiryDate']};
  let result=mergeDraft(state,conflict,context);
  assert.equal(result.state.fields.productionDate.value,null);
  assert.equal(result.state.fields.expiryDate.value,null);
  state=editField(state,'productionDate','2026-10-08').state;
  state=editField(state,'expiryDate','2026-11-11').state;
  result=mergeDraft(state,conflict,context);
  assert.equal(result.state.fields.productionDate.value,'2026-10-08');
  assert.equal(result.state.fields.expiryDate.value,'2026-11-11');
});

test('client cannot resurrect a production date explicitly blocked by joint recognition',()=>{
  const context={identity:'guest',editorVersion:1,photoVersion:1};
  const result=normalizePhotoDrafts([{name:'牛奶',productionRaw:'20261006'},{name:'面包',productionRaw:'20261006'}]);
  assert.equal(result.draft.productionDate,null);
  assert.equal(mergeDraft(createDraftState({}, {context}),result.draft,context).state.fields.productionDate.value,null);
});
