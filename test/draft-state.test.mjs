import {confirmGroup,confirmFinal,draftBasis,applySupplement,undoSupplement} from './fixtures/legacy/draft-confirmation.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createDraftState, serializeDraft, editField, withDraftContext, mergeDraft, adoptDraftSuggestion} from '../public/draft-state.js';

const context = {identity:'server:user-1', editorVersion:1, photoVersion:1, textVersion:0, today:'2026-10-26'};

test('new defaults remain defaults and saved values serialize without session metadata', () => {
  const fresh = createDraftState({}, {context});
  assert.deepEqual(fresh.fields.quantity, {value:1, origin:'default', touched:false, confirmed:false, revision:0});
  const saved = createDraftState({name:'牛奶', quantity:2, unit:'盒', shelfLife:{value:7, unit:'days'}, expirySource:'computed'}, {origin:'saved', context});
  assert.equal(saved.fields.name.origin, 'saved');
  assert.equal(saved.fields.shelfLifeValue.value, 7);
  const payload = serializeDraft(saved);
  assert.equal(payload.name, '牛奶');
  assert.deepEqual(payload.shelfLife, {value:7, unit:'days'});
  assert.equal(payload.expirySource, 'computed');
  assert.equal('shelfLifeValue' in payload, false);
  assert.equal('context' in payload, false);
});

const labelFacts = {name:'包装牛奶', brand:'包装品牌', category:'dairy', productionDate:'2026-10-20',productionRaw:' 生产日期：2026.10.20 ',shelfLife:{value:7,unit:'days'},shelfLifeRaw:'保质期7天',expiryDate:'2026-10-27',expirySource:'computed',location:'fridge',storageHint:'建议冷藏'};

test('M01/M02/M03/M14 late AI fills complete unclaimed facts and preserves user clears and defaults', () => {
  let initial = editField(createDraftState({}, {context}), 'name', '手填牛奶').state;
  initial = editField(initial, 'brand', '').state;
  const merged = mergeDraft(initial, {...labelFacts,quantity:1,unit:'份',quantityRaw:''}, context);
  assert.equal(merged.state.fields.name.value, '手填牛奶');
  assert.equal(merged.state.fields.brand.value, '');
  assert.equal(merged.state.fields.productionDate.value, '2026-10-20');
  assert.equal(merged.state.fields.productionRaw.value, ' 生产日期：2026.10.20 ');
  assert.equal(merged.state.fields.expiryDate.value, '2026-10-27');
  assert.equal(merged.state.fields.expiryDate.origin, 'computed');
  assert.equal(merged.state.fields.quantity.origin, 'default');
  assert.equal(merged.state.fields.unit.origin, 'default');
  assert.equal(merged.state.fields.location.value, 'pantry');
  assert.equal(merged.state.fields.location.origin, 'default');
  assert.equal(merged.suggestions.some(s => s.patch.name === '包装牛奶'), true);
  assert.equal(merged.suggestions.some(s => s.patch.location === 'fridge'), true);
  assert.equal(merged.state.fields.storageHint.value, '建议冷藏');
  assert.equal(initial.fields.productionDate.value, null);
});

test('M04/M07 atomic count and date facts cannot be split against protected raw or unit fields', () => {
  let initial = supplement(createDraftState({}, {context}), {quantity:2,unit:'盒'}).state;
  initial = editField(initial, 'productionRaw', '生产日期2026.10').state;
  const merged = mergeDraft(initial, {...labelFacts,quantity:3,unit:'瓶',quantityRaw:'内装3瓶'}, context);
  assert.equal(merged.state.fields.quantity.value, 2);
  assert.equal(merged.state.fields.unit.value, '盒');
  assert.equal(merged.state.fields.quantityRaw.value, '');
  assert.equal(merged.state.fields.productionDate.value, null);
  assert.equal(merged.state.fields.productionRaw.value, '生产日期2026.10');
  assert.equal(merged.state.fields.expiryDate.value, null);
  assert.deepEqual(merged.suggestions.find(s => s.kind === 'quantity').patch, {quantity:3,unit:'瓶',quantityRaw:'内装3瓶'});
  const production = merged.suggestions.find(s => s.kind === 'production');
  const adopted = adoptDraftSuggestion(merged.state, production, context);
  assert.equal(adopted.state.fields.productionDate.value, '2026-10-20');
  assert.equal(adopted.state.fields.productionRaw.value, labelFacts.productionRaw);
  assert.equal(adopted.state.fields.productionDate.touched, true);
});

test('M05/M06/M08/M15 confirmed or existing AI values remain suggestions and explicit expiry wins', () => {
  const first = mergeDraft(createDraftState({}, {context}), {...labelFacts,expiryDate:'2026-11-01',expirySource:'label',expiryRaw:'有效期至2026年11月1日'}, context).state;
  const repeated = mergeDraft(first, {...labelFacts,name:'新识别名'}, context);
  assert.equal(repeated.state.fields.name.value, '包装牛奶');
  assert.equal(repeated.state.fields.expiryDate.value, '2026-11-01');
  assert.equal(repeated.suggestions.some(s => s.patch.name === '新识别名'), true);
  const confirmed = allConfirmed(first);
  const late = mergeDraft(confirmed, {...labelFacts,name:'晚返回',brand:'新的品牌'}, context);
  assert.equal(late.state, confirmed);
  assert.deepEqual(late.changedFields, []);
  assert.equal(late.state.finalConfirmedRevision, confirmed.draftRevision);
  assert.ok(late.suggestions.length);
});

test('AI context ignores text/day changes but rejects another photo, editor or identity', () => {
  const initial = createDraftState({}, {context});
  for (const [key,value] of [['identity','other'],['editorVersion',2],['photoVersion',2]]) {
    const rejected = mergeDraft(initial, labelFacts, {...context,[key]:value});
    assert.equal(rejected.state, initial);
    assert.equal(rejected.issues[0].code, 'CONTEXT_STALE');
  }
  assert.equal(mergeDraft(initial, {name:'有效名称'}, {...context,textVersion:9,today:'2026-10-27'}).state.fields.name.value, '有效名称');
});

test('M13 history identity edits protect copied fields without replacing barcode or dates', () => {
  let initial = createDraftState({barcode:'6901234567892',productionDate:'2026-10-01'}, {origin:'saved',context});
  for (const [field,value] of Object.entries({name:'历史牛奶',brand:'历史品牌',category:'dairy',unit:'盒'})) initial = editField(initial,field,value,{origin:'barcode-history'}).state;
  const merged = mergeDraft(initial,{name:'AI 名称',brand:'AI 品牌',category:'drink',quantity:3,unit:'瓶',quantityRaw:'3瓶',barcode:'12345678',openedAt:context.today},context);
  assert.equal(merged.state.fields.name.value,'历史牛奶');
  assert.equal(merged.state.fields.brand.value,'历史品牌');
  assert.equal(merged.state.fields.category.value,'dairy');
  assert.equal(merged.state.fields.unit.value,'盒');
  assert.equal(merged.state.fields.quantity.value,1);
  assert.equal(merged.state.fields.barcode.value,'6901234567892');
  assert.equal(merged.state.fields.productionDate.value,'2026-10-01');
  assert.equal(merged.state.fields.openedAt.value,null);
});

test('date facts reject contradictory, partial and conditional evidence without manufacturing dates', () => {
  for (const productionRaw of ['生产日期2026.10','生产日期2026.10.21','2026.10.20 / 2026.10.21']) {
    const merged = mergeDraft(createDraftState({}, {context}), {...labelFacts,productionRaw}, context);
    assert.equal(merged.state.fields.productionDate.value,null,productionRaw);
    assert.equal(merged.state.fields.expiryDate.value,null,productionRaw);
  }
  for (const shelfLifeRaw of ['开封后7天','保质期7-14天','保质期14天','七天']) {
    const merged = mergeDraft(createDraftState({}, {context}), {...labelFacts,shelfLifeRaw}, context);
    assert.equal(merged.state.fields.shelfLifeValue.value,null,shelfLifeRaw);
    assert.equal(merged.state.fields.expiryDate.value,null,shelfLifeRaw);
  }
  const net = mergeDraft(createDraftState({}, {context}), {quantity:1,unit:'份',quantityRaw:'每盒250毫升'}, context);
  assert.equal(net.state.fields.quantity.value,1);
  assert.equal(net.state.fields.quantity.origin,'default');
  assert.equal(net.state.fields.quantityRaw.value,'每盒250毫升');
  for (const productionRaw of ['生产日期2026年10月20日','生产日期20261020','生产日期2026-10-20']) assert.equal(mergeDraft(createDraftState({}, {context}),{...labelFacts,productionRaw},context).state.fields.productionDate.value,'2026-10-20');
});

test('explicit adoption of different production facts clears a stale computed expiry', () => {
  const initial = mergeDraft(createDraftState({}, {context}),labelFacts,context).state;
  const changed = mergeDraft(initial,{productionDate:'2026-10-21',productionRaw:'生产日期2026.10.21'},context);
  const adopted = adoptDraftSuggestion(initial,changed.suggestions.find(s => s.kind === 'production'),context);
  assert.equal(adopted.state.fields.productionDate.value,'2026-10-21');
  assert.equal(adopted.state.fields.expiryDate.value,null);
  assert.equal(adopted.state.fields.expirySource.value,null);
  assert.deepEqual(adopted.invalidatedGroups,['dates']);
});

test('manual invalid values remain visible to existing validation and operations preserve their input', () => {
  const initial = createDraftState({}, {context});
  const before = structuredClone(initial);
  let edited = initial;
  for (const [field,value] of Object.entries({quantity:'abc',expiryDate:'2026-02-31',shelfLifeValue:'half',unit:'箱'})) edited = editField(edited,field,value).state;
  const serialized = serializeDraft(edited);
  assert.equal(serialized.quantity,'abc');
  assert.equal(serialized.expiryDate,'2026-02-31');
  assert.equal(serialized.shelfLife.value,'half');
  assert.equal(serialized.unit,'箱');
  assert.deepEqual(initial,before);
});

test('mismatched printed count cannot enter as raw-only evidence while net content can', () => {
  const initial = createDraftState({}, {context});
  const bad = mergeDraft(initial,{quantity:1,unit:'份',quantityRaw:'内装6袋'},context);
  assert.equal(bad.state.fields.quantityRaw.value,'');
  assert.equal(bad.state.fields.quantity.origin,'default');
  const net = mergeDraft(initial,{quantity:1,unit:'份',quantityRaw:'净含量 250 毫升'},context);
  assert.equal(net.state.fields.quantityRaw.value,'净含量 250 毫升');
});

test('computed expiry preserves partial expiry label text without claiming a complete label date', () => {
  const raw = ' 到期见封口：2026.10 ';
  const initial = createDraftState({}, {context});
  const merged = mergeDraft(initial,{...labelFacts,expiryRaw:raw},context);
  assert.equal(merged.state.fields.expiryRaw.value,raw);
  assert.equal(merged.state.fields.expiryDate.value,'2026-10-27');
  assert.equal(merged.state.fields.expirySource.value,'computed');
  assert.equal(serializeDraft(merged.state).expiryRaw,raw);
  const manual = editField(initial,'expiryRaw','用户核对的原文').state;
  const protectedMerge = mergeDraft(manual,{...labelFacts,expiryRaw:raw},context);
  assert.equal(protectedMerge.state.fields.expiryRaw.value,'用户核对的原文');
  const suggestion = protectedMerge.suggestions.find(s => s.kind === 'expiry-raw');
  assert.deepEqual(suggestion.patch,{expiryRaw:raw});
  const adopted = adoptDraftSuggestion(protectedMerge.state,suggestion,context);
  assert.equal(adopted.state.fields.expiryRaw.value,raw);
  assert.equal(adopted.state.fields.expirySource.value,'computed');
});

function supplement(state, patch, options = {}) {
  return applySupplement(state, patch, {basis:draftBasis(state), today:context.today, ...options});
}

test('U05/U06 supplement rejects every malformed patch atomically', () => {
  const initial = createDraftState({}, {context});
  for (const patch of [null, [], {location:'fridge', name:'口述'}, {expiryDate:'2026-10-27'}, {expiryRaw:'口述'}, {quantity:2}, {unit:'盒'}, {quantity:2.5,unit:'盒'}, {quantity:0,unit:'盒'}, {quantity:100001,unit:'盒'}, {quantity:2,unit:'箱'}, {location:'unknown'}, {openedAt:'2026-10-25'}]) {
    const rejected = supplement(initial, patch);
    assert.equal(rejected.state, initial, JSON.stringify(patch));
    assert.equal(rejected.issues[0].code, 'SUPPLEMENT_INVALID');
    assert.equal(rejected.changeSet, null);
  }
});

test('U04/U14 previews bind field decisions, text, photo, identity, draft revision and server today', () => {
  const initial = createDraftState({}, {context});
  const basis = draftBasis(initial);
  const changedStates = [editField(initial, 'quantity', 2).state, editField(initial, 'location', 'pantry').state, confirmGroup(initial, 'storage', true).state];
  for (const changed of changedStates) assert.equal(applySupplement(changed, {location:'fridge'}, {basis,today:context.today}).issues[0].code, 'PREVIEW_STALE');
  for (const [key,value] of [['identity','server:other'],['editorVersion',2],['photoVersion',2],['textVersion',1],['today','2026-10-27']]) {
    const changed = withDraftContext(initial, {...context,[key]:value});
    assert.equal(applySupplement(changed, {location:'fridge'}, {basis,today:changed.context.today}).issues[0].code, 'PREVIEW_STALE');
  }
  assert.equal(applySupplement(initial, {openedAt:context.today}, {basis,today:'2026-10-27'}).issues[0].code, 'PREVIEW_STALE');
});

test('U08–U10 supplement undo is atomic and cannot undo later edits or confirmations', () => {
  const initial = allConfirmed(createDraftState({}, {context}));
  const applied = supplement(initial, {quantity:2,unit:'盒'});
  assert.deepEqual(applied.changedFields, ['quantity','unit']);
  assert.deepEqual(applied.invalidatedGroups, ['quantity']);
  assert.equal(applied.state.fields.quantity.origin, 'supplement');
  assert.equal(applied.state.fields.quantity.touched, true);
  const unrelated = editField(applied.state, 'name', '牛奶', {origin:'label-ai'}).state;
  const undone = undoSupplement(unrelated, applied.changeSet, context);
  assert.equal(undone.state.fields.quantity.value, 1);
  assert.equal(undone.state.fields.unit.value, '份');
  assert.equal(undone.state.fields.quantity.origin, 'default');
  assert.equal(undone.state.fields.quantity.touched, false);
  assert.equal(undone.state.fields.name.value, '牛奶');
  assert.equal(undone.state.fields.quantity.confirmed, false);
  assert.ok(undone.state.fields.quantity.revision > applied.state.fields.quantity.revision);
  for (const changed of [editField(applied.state, 'quantity', 3).state, confirmGroup(applied.state, 'quantity', true).state]) {
    const blocked = undoSupplement(changed, applied.changeSet, context);
    assert.equal(blocked.state, changed);
    assert.equal(blocked.issues[0].code, 'UNDO_STALE');
    assert.equal(blocked.state.fields.unit.value, '盒');
  }
  assert.equal(undoSupplement(applied.state, applied.changeSet, {...context,photoVersion:2}).issues[0].code, 'UNDO_STALE');
});

test('M11/M12/U15 opening scope preserves independent fields and repeated values create no undo', () => {
  const initial = allConfirmed(createDraftState({quantity:2,unit:'盒'}, {context}));
  const partial = supplement(initial, {location:'fridge',openedAt:context.today});
  assert.equal(partial.state.fields.location.value, 'fridge');
  assert.equal(partial.state.fields.openedAt.value, null);
  assert.equal(partial.issues[0].code, 'OPENING_SCOPE_REQUIRED');
  assert.deepEqual(partial.invalidatedGroups, ['storage']);
  const opened = supplement(initial, {openedAt:context.today}, {openingScopeAccepted:true});
  assert.equal(opened.state.fields.openedAt.value, context.today);
  assert.equal(opened.state.groups.dates, true);
  const repeated = supplement(opened.state, {openedAt:context.today}, {openingScopeAccepted:true});
  assert.equal(repeated.changeSet, null);
  assert.deepEqual(repeated.changedFields, []);
  const already = createDraftState({openedAt:'2026-10-20'}, {origin:'saved',context});
  assert.equal(supplement(already, {openedAt:context.today}).state.fields.openedAt.value, '2026-10-20');
  const same = supplement(initial, {quantity:2,unit:'盒'});
  assert.equal(same.changeSet, null);
  assert.equal(same.state.groups.quantity, true);
});

function allConfirmed(state) {
  for (const group of ['name','dates','quantity','storage']) state = confirmGroup(state, group, true).state;
  return confirmFinal(state, true).state;
}

test('M09–M12 only actual value changes invalidate their group and final confirmation', () => {
  const initial = allConfirmed(createDraftState({name:'牛奶', productionDate:'2026-10-20', shelfLife:{value:7,unit:'days'}, expiryDate:'2026-10-27', expirySource:'computed'}, {origin:'saved', context}));
  const same = editField(initial, 'quantity', '1');
  assert.deepEqual(same.changedFields, []);
  assert.deepEqual(same.invalidatedGroups, []);
  assert.equal(same.state.fields.quantity.touched, true);
  assert.equal(same.state.fields.quantity.revision, initial.fields.quantity.revision + 1);
  assert.equal(same.state.finalConfirmedRevision, initial.draftRevision);
  assert.equal(editField(same.state, 'quantity', 1).state, same.state);
  const quantity = editField(same.state, 'quantity', '2');
  assert.deepEqual(quantity.invalidatedGroups, ['quantity']);
  assert.equal(quantity.state.groups.dates, true);
  assert.equal(quantity.state.finalConfirmedRevision, null);
  assert.equal(quantity.state.draftRevision, initial.draftRevision + 1);
  const production = editField(initial, 'productionDate', '2026-10-21');
  assert.equal(production.state.fields.expiryDate.value, null);
  assert.equal(production.state.fields.expirySource.value, null);
  assert.deepEqual(production.invalidatedGroups, ['dates']);
  const explicit = editField(initial, 'expiryDate', '2026-11-01').state;
  assert.equal(editField(explicit, 'productionDate', '2026-10-22').state.fields.expiryDate.value, '2026-11-01');
  assert.equal(explicit.fields.expirySource.value, 'manual');
});

test('M16 group decisions revise fields without losing takeover or increasing draft revision', () => {
  const edited = editField(createDraftState({}, {context}), 'brand', '').state;
  const checked = confirmGroup(edited, 'name', true).state;
  assert.equal(checked.fields.brand.touched, true);
  assert.equal(checked.fields.brand.confirmed, true);
  assert.equal(checked.fields.brand.revision, 2);
  assert.equal(checked.draftRevision, 0);
  assert.equal(confirmGroup(checked, 'name', true).state, checked);
  const unchecked = confirmGroup(checked, 'name', false).state;
  assert.equal(unchecked.fields.brand.touched, true);
  assert.equal(unchecked.fields.brand.confirmed, false);
  assert.equal(confirmFinal(unchecked, true).state.finalConfirmedRevision, null);
  const next = withDraftContext(unchecked, {...context, textVersion:1});
  assert.equal(next.fields, unchecked.fields);
  assert.equal(draftBasis(next).textVersion, 1);
  assert.equal(draftBasis(next).revisions.brand, 3);
});
