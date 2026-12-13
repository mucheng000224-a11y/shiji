import test from 'node:test';
import assert from 'node:assert/strict';
import {parseFoodSpeech,localToday,daysUntil} from '../shared/voice-food.mjs';
import {resolveExpiryFacts} from '../shared/date-facts.mjs';

const today='2026-10-31';
test('relative expiry uses an explicit local calendar anchor across month year leap and weekday boundaries',()=>{
 for(const [phrase,anchor,expected] of [['明天过期',today,'2026-11-01'],['后天过期',today,'2026-11-02'],['三天后过期',today,'2026-11-03'],['下周五过期',today,'2026-11-06'],['下星期一过期',today,'2026-11-02'],['还能放五天',today,'2026-11-05'],['明天到期','2026-12-31','2027-01-01'],['明天过期','2028-02-28','2028-02-29'],['今天到期',today,today]]){
  const result=parseFoodSpeech(phrase,{today:anchor});assert.equal(result.valid,true,phrase);assert.equal(result.patch.expiryDate,expected,phrase);assert.equal(result.patch.expirySource,'manual');assert.equal(result.patch.expiryPending,false);assert.equal(result.usesLocalDate,true);
 }
 assert.equal(daysUntil('2026-11-05',today),5);assert.equal(localToday({getFullYear:()=>2026,getMonth:()=>9,getDate:()=>31}),'2026-10-31');
 for(const anchor of [undefined,'2026-02-30','2200-12-31']){const result=parseFoodSpeech('明天到期',{today:anchor});assert.equal(result.patch.expiryDate,undefined);assert.equal(result.patch.expiryPending,true);}
});
test('ranges conflicting and negated dates stay pending without selecting one alternative',()=>{
 for(const text of ['麻薯可以放个两三天','麻薯可以放2-3天','牛奶明天或后天过期','牛奶，明天到期，后天到期','牛奶不是明天到期','牛奶，下下周五过期','牛奶，大概五天后过期']){
  const result=parseFoodSpeech(text,{today});assert.equal(result.patch.expiryDate,undefined,text);assert.equal(result.patch.expiryPending,true,text);assert.equal(result.patch.shelfLifeValue,undefined,text);assert.ok(result.warnings.length,text);
 }
 const mochi=parseFoodSpeech('麻薯可以放个两三天',{today});assert.equal(mochi.patch.name,'麻薯');assert.match(mochi.patch.shelfLifeRaw,/两三天/);assert.match(mochi.message,/2–3天/);
 const agree=parseFoodSpeech('牛奶，明天到期，2026年11月1日到期',{today});assert.equal(agree.patch.expiryDate,'2026-11-01');
});
test('food facts do not confuse remaining days net content or unsupported units with total shelf life and inventory',()=>{
 const remaining=parseFoodSpeech('三盒酸奶放冰箱，五天后过期',{today});assert.equal(remaining.patch.category,'dairy');assert.equal(remaining.patch.location,'fridge');assert.equal(remaining.patch.quantity,3);assert.equal(remaining.patch.shelfLifeValue,undefined);
 const shelf=parseFoodSpeech('面包，生产日期2026年10月28日，保质期五天',{today});assert.equal(shelf.patch.productionDate,'2026-10-28');assert.equal(shelf.patch.shelfLifeValue,5);assert.equal(shelf.patch.expiryDate,undefined);assert.equal(resolveExpiryFacts({...shelf.patch,shelfLife:{value:5,unit:'days'}}).expiryDate,'2026-11-02');
 const raw=parseFoodSpeech('牛奶，500毫升，明天到期',{today});assert.equal(raw.patch.quantity,undefined);assert.equal(raw.patch.expiryDate,'2026-11-01');
 const multi=parseFoodSpeech('牛奶两瓶，面包一袋',{today,requireName:true});assert.equal(multi.valid,false);
 const correction=parseFoodSpeech('不是牛奶是酸奶',{today,requireName:true});assert.equal(correction.valid,false);
 const incomplete=parseFoodSpeech('酸奶，11月5日到期',{today});assert.equal(incomplete.patch.expiryDate,undefined);assert.equal(incomplete.patch.expiryRaw,'11月5日到期');
});
