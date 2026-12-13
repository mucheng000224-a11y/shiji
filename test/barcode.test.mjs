import test from 'node:test';
import assert from 'node:assert/strict';
import {classifyBarcode} from '../shared/barcode.mjs';
test('barcode classification preserves strings and checks GTIN digits',()=>{
 for(const value of ['96385074','036000291452','4006381333931','10012345000017'])assert.deepEqual(classifyBarcode(` ${value} `),{value,mode:'exact',checksumValid:true});
 assert.deepEqual(classifyBarcode('00000001'),{value:'00000001',mode:'exact',checksumValid:false});
 assert.deepEqual(classifyBarcode('00123'),{value:'00123',mode:'suffix',checksumValid:null});
 for(const value of [null,undefined,'','  '])assert.deepEqual(classifyBarcode(value),{value:'',mode:'empty',checksumValid:null});
 for(const value of [12345678,{},[],true,'１２３４５','1234','123456','123456789','12345678901','123456789012345','1234 5678','+1234567'])assert.equal(classifyBarcode(value).mode,'invalid');
});
