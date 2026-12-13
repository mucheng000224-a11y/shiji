import test from 'node:test';
import assert from 'node:assert/strict';
import {matchPackageCount,matchShelfLife} from '../shared/label-evidence.mjs';
import {validateDraft} from '../public/model.js';

test('packaging evidence distinguishes a documented quantity from defaults, ranges and shelf units',()=>{
  for(const [raw,expected] of [['1 个',true],['1 个月',false],['2 至 3 袋',false],['1 个、2 袋',false],['',false]]){
    assert.equal(Boolean(matchPackageCount(1,'个',raw)),expected,raw);
  }
  for(const [raw,value,unit,expected] of [['开封后 3 天',3,'days',false],['未开封 6 个月',6,'months',true],['6 个月 3 年',6,'months',false]]){
    assert.equal(Boolean(matchShelfLife({value,unit},raw)),expected,raw);
  }
  assert.deepEqual(validateDraft({name:'样本',expiryDate:'1899-12-31',openedAt:'2201-01-01'}).errorFields,['expiryDate','openedAt']);
  assert.deepEqual(validateDraft({name:'样本',quantity:1.5,expiryDate:'2200-12-31',productionDate:'1900-01-01'}).errors,[]);
});
