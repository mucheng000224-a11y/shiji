import test from 'node:test';
import assert from 'node:assert/strict';
import {orderInventoryItems} from '../public/model.js';
test('acknowledged inventory updates use server expiry and creation fields, keeping pending dates separate',()=>{
 const items=[{id:'later',status:'later',expiryDate:'2026-11-09',createdAt:'2026-10-01'},{id:'early',status:'soon',expiryDate:'2026-11-01',createdAt:'2026-10-02'},{id:'pending',status:'unknown',expiryDate:'2000-01-01'},{id:'first',status:'soon',expiryDate:'2026-11-01',createdAt:'2026-10-01'}];assert.deepEqual(orderInventoryItems(items).map(item=>item.id),['first','early','later','pending']);assert.equal(items[0].id,'later');
});
import {inventoryOverview,voiceEntryDraft} from '../public/home.js';

test('voice food facts parse unpunctuated speech and local relative expiry dates',()=>{
 const result=voiceEntryDraft('牛奶两瓶明天过期',{today:'2026-10-31'});
 assert.equal(result.valid,true);assert.equal(result.patch.name,'牛奶');assert.equal(result.patch.quantity,2);assert.equal(result.patch.unit,'瓶');assert.equal(result.patch.expiryDate,'2026-11-01');assert.equal(result.patch.expirySource,'manual');
 const yogurt=voiceEntryDraft('三盒酸奶放冰箱，五天后过期',{today:'2026-10-31'});
 assert.equal(yogurt.patch.name,'酸奶');assert.equal(yogurt.patch.quantity,3);assert.equal(yogurt.patch.location,'fridge');assert.equal(yogurt.patch.expiryDate,'2026-11-05');
 const vague=voiceEntryDraft('麻薯可以放个两三天',{today:'2026-10-31'});assert.equal(vague.patch.name,'麻薯');assert.equal(vague.patch.expiryDate,undefined);assert.equal(vague.patch.shelfLifeValue,undefined);assert.match(vague.message,/2.*3.*待确认|两三.*待确认/);
});

test('voice entry separates complete date and actual storage from a single food without calendar guesses',()=>{
 const result=voiceEntryDraft('纯牛奶，两瓶，2026年11月5日到期，放冷藏');
 assert.equal(result.valid,true);assert.equal(result.patch.name,'纯牛奶');assert.equal(result.patch.quantity,2);assert.equal(result.patch.unit,'瓶');assert.equal(result.patch.expiryDate,'2026-11-05');assert.equal(result.patch.expiryRaw,'2026年11月5日到期');assert.equal(result.patch.location,'fridge');
 for(const phrase of ['11月5日到期','明天到期','2026年2月30日到期']){const r=voiceEntryDraft(`纯牛奶，两瓶，${phrase}`);assert.equal(r.patch.name,'纯牛奶');assert.equal(r.patch.quantity,2);assert.equal(r.patch.expiryDate,undefined);assert.equal(r.patch.expiryPending,true);assert.equal(r.patch.expiryRaw,phrase);}
 const conflict=voiceEntryDraft('纯牛奶，两瓶，2026年11月5日到期，2026年11月6日到期');assert.equal(conflict.patch.expiryDate,undefined);assert.equal(conflict.patch.expiryPending,true);
 const production=voiceEntryDraft('面包，一袋，生产日期2026年10月28日，放冷冻');assert.equal(production.patch.productionDate,'2026-10-28');assert.equal(production.patch.productionRaw,'生产日期2026年10月28日');assert.equal(production.patch.expiryDate,undefined);assert.equal(production.patch.location,'freezer');
 const fridge=voiceEntryDraft('牛奶，两瓶，放冰箱');assert.equal(fridge.patch.location,'fridge');assert.match(fridge.message,/核对/);
});

test('overview trusts server status, never guesses dates and uses the existing ordering',()=>{
 const items=[{id:'later',status:'later',daysLeft:8},{id:'unknown',status:'unknown',expiryDate:'2026-01-01',openedAt:'2026-01-02'},{id:'soon',status:'soon',daysLeft:2},{id:'expired',status:'expired',daysLeft:-3},{id:'today',status:'today',daysLeft:0,openedAt:'2026-10-28'}];
 const summary=inventoryOverview(items);
 assert.deepEqual(summary.counts,{total:5,upcoming:2,expired:1,opened:2});
 assert.deepEqual(summary.upcoming.map(item=>item.id),['soon','today']);
 assert.equal(inventoryOverview([]).upcoming.length,0);
});
test('attention includes expired records while upcoming and selected overview remain explicit subsets',()=>{
 const items=[{id:'e',status:'expired'},{id:'t',status:'today'},{id:'s',status:'soon',openedAt:'2026-10-30'},{id:'l',status:'later'},{id:'p',status:'unknown'}];
 const attention=inventoryOverview(items,{filter:'soon'});assert.deepEqual(attention.counts,{total:3,upcoming:2,expired:1,opened:1});assert.deepEqual(attention.upcoming.map(item=>item.id),['t','s']);
 const expired=inventoryOverview(items,{filter:'expired'});assert.deepEqual(expired.counts,{total:1,upcoming:0,expired:1,opened:0});assert.deepEqual(expired.upcoming,[]);
 const pending=inventoryOverview(items,{filter:'unknown'});assert.deepEqual(pending.counts,{total:1,upcoming:0,expired:0,opened:0});
});
test('voice draft recognizes a single explicit quantity while keeping confirmation and dates separate',()=>{
 for(const sentence of ['牛奶，两瓶','两瓶牛奶','买了两瓶牛奶','牛奶，数量两瓶'])assert.deepEqual(voiceEntryDraft(sentence).patch,{name:'牛奶',quantity:2,unit:'瓶',category:'dairy'});
 assert.deepEqual(voiceEntryDraft('全麦面包').patch,{name:'全麦面包',category:'bread'});
 assert.deepEqual(voiceEntryDraft('酸奶，一百零二盒').patch,{name:'酸奶',quantity:102,unit:'盒',category:'dairy'});
});
test('uncertain quantities, dates and unrelated fields are never invented',()=>{
 for(const sentence of ['牛奶，两瓶或三瓶','两瓶牛奶或三瓶牛奶','两瓶牛奶三袋面包','牛奶 两瓶 酸奶 三盒','两瓶牛奶剩一瓶','两瓶半牛奶','一袋半面包','两瓶左右的牛奶','两瓶牛奶左右','两瓶上下牛奶','两瓶多牛奶','两瓶牛奶差不多','牛奶，500毫升','牛奶，20261028']){
  const result=voiceEntryDraft(sentence);assert.equal(result.patch.quantity,undefined,sentence);assert.equal(result.patch.expiryDate,undefined,sentence);assert.match(result.message,/核对|分开/);
 }
 for(const sentence of ['','  ','牛奶和面包','牛奶、面包','牛奶，两瓶，面包，一袋','a'.repeat(201)])assert.equal(voiceEntryDraft(sentence).valid,false,sentence);
 assert.deepEqual(voiceEntryDraft('牛奶，零瓶').patch,{name:'牛奶',category:'dairy'});
});
