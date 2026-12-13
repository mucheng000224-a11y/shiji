import {randomUUID} from 'node:crypto';
import {addShelfLife,validDate,shanghaiToday,dateConflict} from '../shared/date-facts.mjs';
import {validQuantity} from '../shared/item-fields.mjs';
import {apiError} from './errors.mjs';

const invalid=msg=>{throw apiError('INVALID_INPUT',msg,400)};
const cents=n=>Math.round(n*100);
const snapshot=item=>({openedAt:item.openedAt,openedQuantity:item.openedQuantity??null});
export function openAmount(updated,current,body,today){
 const date=body.openedAt||today;
 if(!validDate(date)||date>today||current.productionDate&&date<current.productionDate)
   throw apiError('INVALID_DATE','开封日期不能早于生产日期或晚于今天',400);
 if(body.amount!==undefined){
   const prior=current.openedQuantity??0;
   if(!validQuantity(body.amount)||!validQuantity(current.quantity))invalid('请输入有效的开封数量');
   if(current.openedAt&&!prior&&body.reconcile!==true)invalid('请先核对旧记录的已开封数量');
   if(cents(body.amount)+cents(prior)>cents(current.quantity))invalid('开封数量超过未开封余量');
   updated.previousOpen=snapshot(current);
   updated.openedQuantity=(cents(prior)+cents(body.amount))/100;
 }else if(updated.quantity<=1)updated.openedQuantity=updated.quantity;
 updated.openedAt=current.openedAt||date;
 updated.openedOperationId=randomUUID();
}
export function useAmount(updated,current,amount,undo){
 // The last opening can only be undone against the same stock balance.
 delete updated.previousOpen;
 if(undo){
   updated.quantity=current.previousQuantity;
   if(current.previousOpening){
     const before=current.previousOpening;
     updated.openedAt=before.openedAt;
     updated.openedOperationId=before.openedAt?randomUUID():null;
     if(before.previousOpen)updated.previousOpen=before.previousOpen;
     if(before.openedQuantity)updated.openedQuantity=before.openedQuantity;
     else delete updated.openedQuantity;
   }
   return;
 }
 updated.previousQuantity=current.quantity;
 updated.previousOpening=snapshot(current);
 if(current.previousOpen)updated.previousOpening.previousOpen=current.previousOpen;
 updated.quantity=(cents(current.quantity)-cents(amount))/100;
 if(current.openedQuantity){
   const left=Math.max(0,cents(current.openedQuantity)-cents(amount))/100;
   if(left){updated.openedQuantity=left;updated.openedOperationId=randomUUID()}
   else{delete updated.openedQuantity;updated.openedAt=null;updated.openedOperationId=null}
 }
}
export function changeDisposition(updated,action,body,today,now){
 if(action==='discard'){
   const reason=body.reason??'未说明';
   if(!['忘记使用','买多了','包装破损','其他','未说明'].includes(reason))invalid('请选择丢弃原因');
   updated.discardReason=reason;
   // A terminal timestamp keeps old shelf readers from reactivating a discarded record.
   updated.discardedAt=updated.consumedAt=now.toISOString();
   updated.consumedOperationId=randomUUID();
 }else{
   if(![0,1,3,7].includes(body.days))invalid('暂停天数无效');
   updated.snoozeUntil=body.days?addShelfLife(today,{value:body.days,unit:'days'}).date:null;
 }
}
export function monthlyReport(store,userId,month,daysBefore){
 if(!validDate(month+'-01'))invalid('请选择有效月份');
 const report={month,added:0,consumed:0,discarded:0,near:0,pending:0,forgotten:{},daysBefore};
 const local=t=>t&&Number.isFinite(Date.parse(t))?shanghaiToday(new Date(t)):'';
 for(const {data} of store.all('SELECT data FROM items WHERE userId=? AND deleted=0',userId)){
   const item=JSON.parse(data);
   const dated=validDate(item.expiryDate)&&!item.expiryPending&&!dateConflict(item);
   if(local(item.createdAt).startsWith(month)){
     report.added++;
     if(!dated)report.pending++;
   }
   const day=local(item.consumedAt);
   if(!day.startsWith(month))continue;
   if(item.discardedAt){
     report.discarded++;
     if(item.discardReason==='忘记使用'){
       const key=item.category||'other';
       report.forgotten[key]=(report.forgotten[key]||0)+1;
     }
   }else{
     report.consumed++;
     const days=(Date.parse(item.expiryDate)-Date.parse(day))/86400000;
     if(dated&&days>=0&&days<=daysBefore)report.near++;
   }
 }
 return report;
}
