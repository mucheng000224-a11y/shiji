import {openAmount,useAmount,monthlyReport,changeDisposition} from '../inventory-actions.mjs';
import {validQuantity} from '../../shared/item-fields.mjs';
import {randomUUID} from 'node:crypto';
import {classifyBarcode} from '../../shared/barcode.mjs';
import {hash} from '../store.mjs';
import {apiError} from '../errors.mjs';
import {parseImage,photoInput} from '../photo-input.mjs';
import {validateItem} from '../item-input.mjs';

const fail=(code,message,status=400)=>{throw apiError(code,message,status);};
function validateRequestId(value){if(typeof value!=='string'||! /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value))fail('INVALID_REQUEST_ID','保存请求标识无效，请刷新页面后重试');}
function canonical(value){if(Array.isArray(value))return '['+value.map(canonical).join(',')+']';if(value&&typeof value==='object')return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}';return JSON.stringify(value);}

function checkRevision(body,current) {
  if(!current)fail('NOT_FOUND','记录不存在',404);
  if(Object.hasOwn(body,'expectedRevision')&&body.expectedRevision!==(current.revision??null)){
    fail('ITEM_CHANGED','库存已变化，请刷新后重新核对',409);
  }
}

export async function inventoryRoutes({path,url,req,res,user,store,now,today,send,readJSON}) {
   if(path==='/api/items/report'&&req.method==='GET'){
     const month=url.searchParams.get('month')||today.slice(0,7);
     send(res,200,{report:monthlyReport(store,user.id,month,store.settings(user.id).daysBefore)});return;
   }
   if(path==='/api/items/barcode-lookup'&&req.method==='GET'){
    const barcode=classifyBarcode(url.searchParams.get('barcode'));if(!['exact','suffix'].includes(barcode.mode))fail('INVALID_BARCODE','请输入完整条码或末尾5位数字');
    send(res,200,store.barcodeLookup(user.id,barcode.value));return;
   }
   if(path==='/api/items/archive'&&req.method==='GET'){const state=url.searchParams.get('state');if(!['consumed','discarded','removed'].includes(state))fail('INVALID_INPUT','归档类型无效，请选择已吃完、已丢弃或已移除');send(res,200,{items:store.archive(user.id,state,today),today});return;}
   if(path.startsWith('/api/items/requests/')&&req.method==='GET'){const requestId=path.slice('/api/items/requests/'.length);validateRequestId(requestId);send(res,200,{item:store.requestItem(user.id,requestId,today)});return;}
   if(path==='/api/items'){
    if(req.method==='GET'){const items=store.items(user.id,today);send(res,200,{items,summary:{total:items.length,soon:items.filter(x=>['today','soon'].includes(x.status)).length,expired:items.filter(x=>x.status==='expired').length,unknown:items.filter(x=>x.status==='unknown').length},today});return;}
    // Keep generated opening IDs out of the fingerprint using the legacy null value.
    if(req.method==='POST'){const body=await readJSON(req),item=validateItem(body,{},now());const photoOptions=photoInput(body),photo=photoOptions?undefined:(body.imageDataUrl?parseImage(body.imageDataUrl):null);if(Object.hasOwn(body,'requestId'))validateRequestId(body.requestId);const payload={...item,openedOperationId:null,...(photoOptions?{photos:body.photos}:{imageDataUrl:body.imageDataUrl||null})};delete payload.id;delete payload.createdAt;delete payload.openedQuantity;const result=store.createItem(user.id,item,photo,body.requestId,hash(canonical(payload)),today,photoOptions);send(res,result.replayed?200:201,result);return;}
   }
   const photoRoute=/^\/api\/items\/([a-f0-9-]{36})\/(?:photo|photos\/([a-f0-9-]{36}))$/.exec(path);
   if(photoRoute&&req.method==='GET'){
    const [,id,photoId]=photoRoute,photo=store.photo(user.id,id,photoId);
    if(!photo)fail('NOT_FOUND','图片不存在',404);
    res.writeHead(200,{'Content-Type':photo.mime,'Cache-Control':'private, no-store','Content-Disposition':'inline'});
    res.end(photo.bytes);return;
   }
   const itemRoute=/^\/api\/items\/([a-f0-9-]{36})(?:\/(photo|open|unopen|consume|portion|restore|discard|snooze))?$/.exec(path);
   if(itemRoute){const [,id,action]=itemRoute,item=store.item(user.id,id,today);if(!item)fail('NOT_FOUND','记录不存在',404);
    if(!action&&req.method==='GET'){send(res,200,{item});return;}
    if(item.isRemoved&&((!action&&req.method==='PATCH')||['open','unopen','consume'].includes(action)))fail('ITEM_REMOVED','请先恢复这份记录',409);
    if(['discard','snooze'].includes(action)&&req.method==='POST'){
     const body=await readJSON(req);
     const result=store.transaction(()=>{
       const current=store.item(user.id,id,today);
       if(!body||!Object.hasOwn(body,'expectedRevision')||!current||current.isRemoved||current.consumedAt)
         fail('ITEM_CHANGED','记录已变化，请刷新',409);
       checkRevision(body,current);
       const updated=validateItem({},current,now());
       changeDisposition(updated,action,body,today,now());
       store.write(user.id,updated);
       return store.item(user.id,id,today);
     });
     send(res,200,{item:result});return;
    }
    if(action==='portion'&&req.method==='POST'){
     const body=await readJSON(req);
     const result=store.transaction(()=>{
      const current=store.item(user.id,id,today);
      if(!current||current.isRemoved||current.consumedAt||!body||!Object.hasOwn(body,'expectedRevision')||
         body.expectedRevision!==(current.revision??null))fail('ITEM_CHANGED','库存已变化，请刷新后重新核对',409);
      const updated=validateItem({},current,now());
      if(body.undo===true){
       if(!current.previousQuantity)fail('ITEM_CHANGED','这次用量已无法撤销',409);
       useAmount(updated,current,null,true);
      }else{
       if(!validQuantity(body.amount)||!validQuantity(current.quantity)||body.amount>=current.quantity)
        fail('INVALID_INPUT','用量必须小于当前余量，最多两位小数');
       useAmount(updated,current,body.amount,false);
      }
      store.write(user.id,updated);
      return store.item(user.id,id,today);
     });
     send(res,200,{item:result});return;
    }
    if(!action&&req.method==='PATCH'){const body=await readJSON(req);const photoOptions=photoInput(body),photo=Object.hasOwn(body,'imageDataUrl')?(body.imageDataUrl?parseImage(body.imageDataUrl):null):undefined;const updated=store.transaction(()=>{const current=store.item(user.id,id,today);if(!current)fail('NOT_FOUND','记录不存在',404);if(current.isRemoved)fail('ITEM_REMOVED','请先恢复这份记录',409);checkRevision(body,current);
     store.write(user.id,validateItem(body,current,now()),photo,photoOptions);return store.item(user.id,id,today);});send(res,200,{item:updated});return;}
    if(!action&&req.method==='DELETE'){
     const body=await readJSON(req);
     const removed=store.transaction(()=>{
       checkRevision(body,store.item(user.id,id,today));
       const didRemove=store.remove(user.id,id,now());
       return {didRemove,item:store.item(user.id,id,today)};
     });
     send(res,200,{ok:true,...removed});return;
    }
    if(['open','unopen','consume','restore'].includes(action)&&req.method==='POST'){
     const body=await readJSON(req);if(action==='unopen'){
       send(res,200,{item:store.unopen(user.id,id,body.openedAt,today,body.expectedOpenedOperationId,body.expectedRevision)});return;
     }const result=store.transaction(()=>{const current=store.item(user.id,id,today);if(!current)fail('NOT_FOUND','记录不存在',404);if(current.isRemoved&&action!=='restore')fail('ITEM_REMOVED','请先恢复这份记录',409);checkRevision(body,current);
     if(action==='consume'&&current.discardedAt)fail('ITEM_CHANGED','已丢弃，请先恢复记录',409);
     if(action==='open'&&current.consumedAt)fail('ITEM_CHANGED',current.discardedAt?'已丢弃，请先恢复记录':'这份记录已吃完，请先恢复',409);
     if(action==='open'&&body.amount!==undefined&&!Object.hasOwn(body,'expectedRevision'))fail('ITEM_CHANGED','请刷新后重试',409);
     if(action==='open'&&current.openedAt&&body.amount===undefined||action==='consume'&&current.consumedAt)return current;
     if(action==='restore'&&Object.hasOwn(body,'expectedConsumedAt')&&(typeof body.expectedConsumedAt!=='string'||!body.expectedConsumedAt||current.isRemoved||current.consumedAt!==body.expectedConsumedAt||(Object.hasOwn(body,'expectedConsumedOperationId')&&current.consumedOperationId!==body.expectedConsumedOperationId)))fail('ITEM_CHANGED','这次吃完操作已失效，请刷新后核对记录',409);const undoRemoval=action==='restore'&&(Object.hasOwn(body,'expectedRemovedAt')||Object.hasOwn(body,'expectedRemovedOperationId'));if(undoRemoval&&(!current.isRemoved||typeof body.expectedRemovedAt!=='string'||!body.expectedRemovedAt||typeof body.expectedRemovedOperationId!=='string'||!body.expectedRemovedOperationId||current.removedAt!==body.expectedRemovedAt||current.removedOperationId!==body.expectedRemovedOperationId))fail('ITEM_CHANGED','这次移除操作已失效，请刷新后核对记录',409);let updated=validateItem({},current,now());
     if(action==='open')openAmount(updated,current,body,today);
     if(action==='consume'&&!updated.consumedAt){updated.consumedAt=now().toISOString();updated.consumedOperationId=randomUUID();}if(action==='restore'){store.restore(user.id,id,{preserveConsumed:undoRemoval});if(!undoRemoval){delete updated.discardedAt;delete updated.discardReason;updated.consumedAt=null;updated.consumedOperationId=null;}updated.removedAt=null;updated.removedOperationId=null;}
     store.write(user.id,updated);return store.item(user.id,id,today);});send(res,200,{item:result});return;
    }
   }
}
