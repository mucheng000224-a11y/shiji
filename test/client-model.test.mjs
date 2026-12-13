import test from 'node:test';
import assert from 'node:assert/strict';

test('recognition evidence survives the editable draft without completing partial labels',()=>{
  const result=validateDraft({name:'示例食品',expiryRaw:' 2026.10 ',productionRaw:'生产日期\n2026-10-20 ',shelfLifeRaw:' 保质期7天',quantityRaw:'净含量200克'});
  assert.equal(result.value.expiryDate,null);
  assert.equal(result.value.productionRaw,'生产日期\n2026-10-20 ');
  assert.equal(result.value.shelfLifeRaw,' 保质期7天');
  assert.equal(result.value.quantityRaw,'净含量200克');
  assert.equal(result.value.expiryRaw,' 2026.10 ');
});
import {filterItems, validateDraft, normalizeServerUrl} from '../public/model.js';
import * as barcodeModel from '../public/model.js';
import {createDraftState,editField} from '../public/draft-state.js';

test('review provenance follows real operations and does not turn defaults into AI facts',()=>{
 let state=createDraftState();let sources=barcodeModel.editorSources(state);assert.equal(sources.quantity.channel,'default');assert.equal(sources.location.channel,'default');
 state=editField(state,'quantity','1').state;sources=barcodeModel.editorSources(state);assert.equal(sources.quantity.channel,'user');
 const normalized=createDraftState({name:'牛奶',category:'other',quantity:1,unit:'份',location:'pantry'},{origin:'label-ai'});sources=barcodeModel.editorSources(normalized);assert.equal(sources.name.channel,'ai');for(const field of ['category','quantity','unit','location'])assert.equal(sources[field].channel,'default');
 const actual=createDraftState({quantity:2,unit:'盒',quantityRaw:'2盒',location:'fridge'},{origin:'label-ai'});sources=barcodeModel.editorSources(actual);assert.equal(sources.quantity.channel,'ai');assert.equal(sources.location.channel,'ai');
});
test('review dates distinguish user label computed and unknown historical provenance',()=>{
 const row=(values,origin)=>{const state=createDraftState(values,{origin});return barcodeModel.reviewSummary({...values,quantity:1,unit:'份',location:'pantry'},barcodeModel.editorSources(state))[1];};
 assert.equal(row({expiryDate:'2026-10-28',expirySource:'manual'},'saved').source,'已有记录 · 用户确认日期');
 assert.equal(row({expiryDate:'2026-10-28',expirySource:'label',expiryRaw:'日期 2026-10-28'},'saved').source,'已有记录');
 assert.equal(row({expiryDate:'2026-10-28',expirySource:null},'saved').source,'来源待核对');
 assert.equal(row({expiryDate:'2026-10-28',expirySource:'label'},'label-ai').source,'来源待核对');
 assert.equal(row({expiryDate:'2026-10-28',expirySource:'label',expiryRaw:'日期 2026-10-28'},'label-ai').source,'包装识别 · 待核对');
 const computed=row({expiryDate:'2026-10-28',expirySource:'computed',expiryRaw:'到期见封口'},'computed');assert.equal(computed.source,'系统计算 · 待核对');assert.equal(computed.detail,'依据：生产日期 + 保质期');assert.ok(!computed.detail.includes('封口'));
 assert.equal(row({expiryDate:'2026-10-28',expirySource:'manual'},'manual').source,'用户填写');
 assert.equal(row({expiryDate:'2026-10-28',expirySource:null},'unproven').source,'来源待核对');
});
test('review summary never computes dates and keeps mixed count/unit sources accurate',()=>{
 const state=createDraftState({name:'食品',productionDate:'2026-10-01',shelfLife:{value:30,unit:'days'}});state.fields.unit={...state.fields.unit,value:'盒',origin:'barcode-history'};
 const rows=barcodeModel.reviewSummary({name:'食品',productionDate:'2026-10-01',shelfLife:{value:30,unit:'days'},quantity:1,unit:'盒',location:'freezer'},barcodeModel.editorSources(state));assert.equal(rows[1].value,'2026-10-31');assert.match(rows[1].detail,/2026-10-01.*30 天/);assert.match(rows[1].source,/系统推算/);assert.equal(rows[2].value,'1 盒');assert.equal(rows[2].source,'数量：默认值；单位：历史同款 · 待核对');assert.equal(rows[3].value,'冷冻');
});
test('pending date review describes incomplete packaging evidence as well as conflicts',()=>{
 const rows=barcodeModel.reviewSummary({name:'食品',expiryDate:null,expiryPending:true,expiryRaw:'2026.10',quantity:1,unit:'份',location:'pantry'});
 assert.equal(rows[1].value,'待确认');
 assert.match(rows[1].detail,/不完整/);
 assert.match(rows[1].detail,/暂不自动计算/);
});

test('barcode drafts retain strings, nullable empty and advisory checksums while rejecting query-only values',()=>{
  for(const barcode of ['00123456','123456789012','6901234567892','00123456789012'])assert.equal(validateDraft({name:'茶',barcode}).value.barcode,barcode);
  assert.equal(validateDraft({name:'茶',barcode:'  '}).value.barcode,null);
  for(const barcode of ['12345','123','abc',12345678])assert.ok(validateDraft({name:'茶',barcode}).errors.some(e=>e.includes('条码')));
  assert.equal(validateDraft({name:'茶',barcode:'12345678'}).errors.length,0);
});
test('history identity helper whitelists and normalizes only four packaging fields',()=>{
  assert.deepEqual(barcodeModel.barcodeIdentity({name:' 茶 ',brand:' 山 ',category:'drink',unit:'瓶',quantity:9,expiryDate:'2020-01-01',barcode:'12345678'}),{name:'茶',brand:'山',category:'drink',unit:'瓶'});
  assert.deepEqual(barcodeModel.barcodeIdentity({name:'x'.repeat(101),brand:'x'.repeat(101),category:'bad',unit:'bad'}),{name:'x'.repeat(100),brand:'x'.repeat(100),category:'other',unit:'份'});
});

const foods = [
  {id:'unknown',name:'饼干',brand:'山间',category:'snack',location:'pantry',status:'unknown',expiryDate:null},
  {id:'later',name:'牛奶',brand:'晨光',category:'dairy',location:'fridge',status:'later',expiryDate:'2026-11-02'},
  {id:'soon',name:'酸奶',brand:'晨光',category:'dairy',location:'fridge',status:'soon',expiryDate:'2026-10-25'},
  {id:'done',name:'酸奶',category:'dairy',status:'expired',expiryDate:'2026-10-23',consumedAt:'2026-10-24'},
];
test('inventory search combines location and date filter and never shows consumed food',()=>{
  assert.deepEqual(filterItems(foods,{query:'晨光',location:'fridge',filter:'soon'}).map(x=>x.id),['soon']);
});
test('inventory partitions pending dates after known dates while preserving server order',()=>{
  assert.deepEqual(filterItems(foods,{}).map(x=>x.id),['later','soon','unknown']);
  assert.equal(foods[0].id,'unknown');
  const ordered=[foods[0],{...foods[1],id:'same-z',name:'Z'},foods[2],{...foods[1],id:'same-a',name:'A'},{...foods[0],id:'pending-two'}];
  assert.deepEqual(filterItems(ordered).map(x=>x.id),['same-z','soon','same-a','unknown','pending-two']);
});
test('pending labels can be saved without inventing a date',()=>{
  const result=validateDraft({name:' 茶饮 ',quantity:'1',expiryDate:'',productionDate:'',expiryRaw:'见瓶盖 10/25',shelfLifeValue:'',shelfLifeUnit:'months'});
  assert.equal(result.errors.length,0);
  assert.equal(result.value.expiryDate,null);
  assert.equal(result.value.expiryRaw,'见瓶盖 10/25');
  assert.equal(result.value.name,'茶饮');
});
test('invalid calendar dates, empty names and negative quantity are rejected',()=>{
  assert.ok(validateDraft({name:'',quantity:'-1',expiryDate:'2026-02-31'}).errors.length>=3);
});
test('native remote server requires HTTPS and excludes credentials and subpaths',()=>{
  assert.equal(normalizeServerUrl('https://foods.example.cn/'),'https://foods.example.cn');
  for(const url of ['http://foods.example.cn','https://a:b@example.cn','https://example.cn/path','javascript:alert(1)']) assert.throws(()=>normalizeServerUrl(url));
});
test('manual complete date facts remain facts for the server without generating an expiry',()=>{
  const result=validateDraft({name:'饼干',productionDate:'2026-01-31',shelfLifeValue:'1',shelfLifeUnit:'months'});
  assert.equal(result.errors.length,0);
  assert.equal(result.value.productionDate,'2026-01-31');
  assert.deepEqual(result.value.shelfLife,{value:1,unit:'months'});
  assert.equal(result.value.expiryDate,null);
  assert.equal(result.value.expirySource,null);
});
test('label expiry takes precedence and server computed provenance is preserved without recalculation',()=>{
  const base={name:'食品',expiryDate:'2026-02-28',productionDate:'2026-02-01',shelfLifeValue:'1',shelfLifeUnit:'months'};
  assert.equal(validateDraft(base).value.expiryDate,'2026-02-28');
  assert.equal(validateDraft(base).value.expirySource,'label');
  const computed=validateDraft({...base,expirySource:'computed'}).value;
  assert.equal(computed.expiryDate,'2026-02-28');assert.equal(computed.expirySource,'computed');
  const incomplete=validateDraft({...base,expiryDate:'',expirySource:'computed',productionDate:''});
  assert.equal(incomplete.value.expiryDate,null);assert.equal(incomplete.value.expirySource,null);
});
test('overview shortcuts filter upcoming and opened records without guessing dates or exposing archived items',()=>{
  const records=[
    {id:'today',name:'牛奶',location:'fridge',status:'today'},
    {id:'soon',name:'酸奶',location:'fridge',status:'soon',openedAt:'2026-11-14'},
    {id:'expired',name:'面包',location:'pantry',status:'expired',openedAt:'2026-11-13'},
    {id:'pending',name:'奶粉',location:'pantry',status:'unknown',openedAt:'2026-11-12',expiryDate:'2000-01-01'},
    {id:'eaten',name:'牛奶',location:'fridge',status:'soon',openedAt:'2026-11-14',consumedAt:'2026-11-15'},
    {id:'removed',name:'牛奶',location:'fridge',status:'today',openedAt:'2026-11-14',removedAt:'2026-11-15'},
  ];
  assert.deepEqual(filterItems(records,{filter:'upcoming'}).map(item=>item.id),['today','soon']);
  assert.deepEqual(filterItems(records,{filter:'opened'}).map(item=>item.id),['soon','expired','pending']);
  assert.deepEqual(filterItems(records,{filter:'opened',location:'fridge',query:'酸'}).map(item=>item.id),['soon']);
});
