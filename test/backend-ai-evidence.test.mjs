import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeDraft} from '../src/ai.mjs';

test('live partial label regression never turns a printed month into an inferred first day',()=>{
 const result=normalizeDraft({name:'示例饼干',quantity:1,unit:'份',productionDate:null,expiryDate:'2026-10-01',shelfLife:null,expiryRaw:'2026.10'});
 assert.equal(result.draft.expiryDate,null);assert.equal(result.draft.expirySource,null);assert.equal(result.draft.expiryRaw,'2026.10');assert.ok(result.warnings.length>0);assert.equal(result.requiresConfirmation,true);
});

test('live net-content regression keeps 200 grams out of inventory portion quantity',()=>{
 const result=normalizeDraft({name:'原味酸奶',quantity:200,unit:'份',quantityRaw:'净含量200克',productionDate:'2026-10-20',shelfLife:{value:7,unit:'days'}});
 assert.equal(result.draft.quantity,1);assert.equal(result.draft.unit,'份');assert.equal(result.draft.quantityRaw,'净含量200克');assert.equal(result.draft.expiryDate,null);
});

test('complete Chinese, dotted, dashed and compact date evidence must match its own field',()=>{
 for(const raw of ['生产日期：2026年10月20日','生产日期2026.10.20','2026-10-20','20261020','2026/10/20']){
  const result=normalizeDraft({productionDate:'2026-10-20',productionRaw:raw,shelfLife:{value:7,unit:'days'},shelfLifeRaw:'保质期：7天'});
  assert.equal(result.draft.productionDate,'2026-10-20',raw);assert.equal(result.draft.expiryDate,'2026-10-27',raw);assert.equal(result.draft.expirySource,'computed');assert.equal(result.draft.productionRaw,raw);
 }
 const explicit=normalizeDraft({productionDate:'2026-10-20',productionRaw:'生产日期2026.10.20',expiryDate:'2026-11-01',expiryRaw:'有效期至2026年11月1日',shelfLife:{value:7,unit:'days'},shelfLifeRaw:'7日'});
 assert.equal(explicit.draft.expiryDate,'2026-11-01');assert.equal(explicit.draft.expirySource,'label');
 const crossed=normalizeDraft({productionDate:'2026-10-20',productionRaw:'2026.10',expiryRaw:'2026.10.20'});
 assert.equal(crossed.draft.productionDate,null);
});

test('missing, partial, conflicting and impossible raw dates cannot validate candidate dates',()=>{
 for(const raw of [undefined,'2026.10','10月20日','2026-10-21','2026.10.20 或 2026.10.21','2026-10-200','1202610200']){
  const result=normalizeDraft({expiryDate:'2026-10-20',expiryRaw:raw});assert.equal(result.draft.expiryDate,null,String(raw));assert.ok(result.warnings.length>0);
 }
 assert.equal(normalizeDraft({expiryDate:'2026-02-31',expiryRaw:'2026.02.31'}).draft.expiryDate,null);
});

test('computed expiry requires matching literal shelf-life evidence and preserves raw whitespace',()=>{
 const facts={productionDate:'2026-01-31',productionRaw:' 生产日期：2026.01.31 ',shelfLife:{value:1,unit:'months'}};
 for(const raw of [undefined,'一个月','2个月','1-2个月','1到2个月','-1个月','1.5个月','见包装说明','冷藏1个月 常温2个月'])assert.equal(normalizeDraft({...facts,shelfLifeRaw:raw}).draft.expiryDate,null,String(raw));
 const result=normalizeDraft({...facts,shelfLifeRaw:' 保质期：1个月 '});assert.equal(result.draft.expiryDate,'2026-02-28');assert.equal(result.draft.productionRaw,facts.productionRaw);assert.equal(result.draft.shelfLifeRaw,' 保质期：1个月 ');
 assert.equal(normalizeDraft({productionDate:'2026-10-20',shelfLife:{value:7,unit:'days'},shelfLifeRaw:'7天'}).draft.expiryDate,null);
});

test('only matching printed package counts can override the default single inventory portion',()=>{
 const counted=normalizeDraft({quantity:6,unit:'袋',quantityRaw:'内装6袋，每袋200克'});assert.equal(counted.draft.quantity,6);assert.equal(counted.draft.unit,'袋');
 for(const input of [{quantity:200,unit:'份',quantityRaw:'200ml'},{quantity:200,unit:'份',quantityRaw:'净含量200g'},{quantity:6,unit:'袋'},{quantity:6,unit:'袋',quantityRaw:'内装3袋'},{quantity:6,unit:'袋',quantityRaw:'-6袋'},{quantity:6,unit:'袋',quantityRaw:'1e6袋'},{quantity:12,unit:'袋',quantityRaw:'6–12袋'},{quantity:6,unit:'个',quantityRaw:'保质期6个月'}]){
  const result=normalizeDraft(input);assert.equal(result.draft.quantity,1);assert.equal(result.draft.unit,'份');
 }
});

test('opening-window advice never becomes unopened shelf life added to production date',()=>{
 for(const raw of ['开封后3天内饮用','开启后3日内用完','启封后3天','打开后3天']){
  const result=normalizeDraft({productionDate:'2026-10-20',productionRaw:'生产日期2026.10.20',shelfLife:{value:3,unit:'days'},shelfLifeRaw:raw,openedAdvice:raw});
  assert.equal(result.draft.shelfLife,null,raw);assert.equal(result.draft.expiryDate,null,raw);assert.equal(result.draft.openedAdvice,raw);assert.equal(result.draft.shelfLifeRaw,raw);assert.ok(result.warnings.length>0);
 }
});
