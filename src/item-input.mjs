import {dateConflict} from '../shared/date-facts.mjs';
import {randomUUID} from 'node:crypto';
import {classifyBarcode} from '../shared/barcode.mjs';
import {categoryNames,locationNames,units,shelfLifeUnits,MAX_NAME_LENGTH,validQuantity,MAX_QUANTITY,MAX_SHELF_LIFE} from '../shared/item-fields.mjs';
import {validDate,shanghaiToday,resolveExpiryFacts} from './dates.mjs';
import {apiError} from './errors.mjs';

const fail=(code,message)=>{throw apiError(code,message);};
export function validateItem(body,current={},now){
 if(!body||typeof body!=='object'||Array.isArray(body))fail('INVALID_INPUT','请输入有效记录');
 const defaults={barcode:null,name:'',brand:'',category:'other',quantity:1,unit:'份',location:'pantry',expiryDate:null,expirySource:null,expiryPending:false,productionDate:null,shelfLife:null,expiryRaw:'',productionRaw:'',shelfLifeRaw:'',quantityRaw:'',storageHint:'',openedAdvice:'',openedAt:null};
 if(Object.hasOwn(body,'productionDateRaw')&&Object.hasOwn(body,'productionRaw')&&body.productionDateRaw!==body.productionRaw)fail('INVALID_INPUT','生产日期原文不一致');
 body={...body};if(Object.hasOwn(body,'productionDateRaw'))body.productionRaw=body.productionDateRaw;
 const out={...defaults};for(const k of Object.keys(defaults))if(current[k]!==undefined)out[k]=current[k];
 out.productionRaw=current.productionDateRaw??current.productionRaw??'';
 for(const k of Object.keys(defaults))if(Object.hasOwn(body,k))out[k]=body[k];
 for(const k of ['name','brand','expiryRaw','productionRaw','shelfLifeRaw','quantityRaw','storageHint','openedAdvice']){if(typeof out[k]!=='string'||out[k].length>(['name','brand'].includes(k)?MAX_NAME_LENGTH:10000))fail('INVALID_INPUT','文字字段无效或过长');if(!k.endsWith('Raw'))out[k]=out[k].trim();}
 const barcode=classifyBarcode(out.barcode);if(!['empty','exact'].includes(barcode.mode))fail('INVALID_BARCODE','请输入8、12、13或14位完整条码，或清空条码');out.barcode=barcode.value||null;
 if(!out.name)fail('INVALID_INPUT','请输入食品名称');
 if(!Object.hasOwn(categoryNames,out.category)||!Object.hasOwn(locationNames,out.location)||!units.includes(out.unit))fail('INVALID_INPUT','分类、位置或单位无效');
 if(out.quantity!==current.quantity&&!validQuantity(out.quantity))fail('INVALID_INPUT','数量需在 0.01 至 100000 之间，最多两位小数');
 if(typeof out.quantity!=='number'||!Number.isFinite(out.quantity)||out.quantity<=0||out.quantity>MAX_QUANTITY)fail('INVALID_INPUT','数量无效');
 for(const k of ['expiryDate','productionDate','openedAt']){if(out[k]===''||out[k]===null)out[k]=null;else if(!validDate(out[k]))fail('INVALID_DATE','请输入完整且有效的年月日');}
 if(out.openedAt&&out.openedAt>shanghaiToday(now))fail('INVALID_DATE','开封日期不能晚于今天');
 if(out.shelfLife!==null){const s=out.shelfLife;if(!s||typeof s!=='object'||!Number.isInteger(s.value)||s.value<1||s.value>MAX_SHELF_LIFE||!shelfLifeUnits.includes(s.unit))fail('INVALID_INPUT','保质期格式无效');out.shelfLife={value:s.value,unit:s.unit};}
 if(typeof out.expiryPending!=='boolean')fail('INVALID_INPUT','日期待确认状态无效');
 if(out.expiryDate)out.expiryPending=false;
 if(![null,'label','computed','manual'].includes(out.expirySource))fail('INVALID_INPUT','日期来源无效');
 // A changed explicit expiry in a plain PATCH is a new label fact. Editors
 // that pass a derived preview back retain computed provenance explicitly.
 if(!Object.hasOwn(body,'expirySource')&&Object.hasOwn(body,'expiryDate')&&out.expiryDate&&out.expiryDate!==current.expiryDate)out.expirySource='label';
 Object.assign(out,resolveExpiryFacts(out));
 const conflict=dateConflict(out);
 if(conflict&&(!current.id||['expiryDate','productionDate','openedAt'].some(k=>current[k]!==out[k])))fail('DATE_CONFLICT',conflict);
 // Preserve optional state only from the authenticated record. New clients
 // cannot change disposition or silence reminders by submitting a draft.
 for(const key of ['discardReason','discardedAt','snoozeUntil'])if(current[key])out[key]=current[key];
 if(out.openedAt){
  if(current.previousOpen&&current.openedAt===out.openedAt&&current.unit===out.unit&&current.quantity===out.quantity)
    out.previousOpen=current.previousOpen;
  if(current.openedAt&&current.unit===out.unit&&validQuantity(current.openedQuantity)){
   out.openedQuantity=Math.min(out.quantity,current.openedQuantity);
  }else if(out.quantity<=1)out.openedQuantity=out.quantity;
 }
 if(current.snoozeUntil&&current.expiryDate!==out.expiryDate)delete out.snoozeUntil;
 const openedOperationId=out.openedAt?(out.openedAt!==current.openedAt?randomUUID():current.openedOperationId||null):null;
 return {...out,productionDateRaw:out.productionRaw,id:current.id||randomUUID(),createdAt:current.createdAt||now.toISOString(),consumedAt:current.consumedAt||null,consumedOperationId:current.consumedOperationId||null,openedOperationId,removedAt:current.removedAt||null,removedOperationId:current.removedOperationId||null};
}
