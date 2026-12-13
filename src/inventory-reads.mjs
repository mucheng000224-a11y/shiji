import {classifyBarcode} from '../shared/barcode.mjs';
import {dateConflict,reminderDue} from '../shared/date-facts.mjs';
import {stageFor} from './dates.mjs';

const compareInventoryDates=(a,b)=>(a.expiryDate||'9999').localeCompare(b.expiryDate||'9999')
 ||String(a.createdAt||'').localeCompare(String(b.createdAt||''));

function list(store,userId,today,condition){
  const daysBefore=store.settings(userId).daysBefore;
  const rows=store.all('SELECT id,data,deleted,photo IS NOT NULL AS hasPhoto FROM items WHERE userId=? AND '+condition,userId);
  if(!rows.length)return [];
  const photos=new Map();
  for(const photo of store.all('SELECT p.itemId,p.id FROM items AS i JOIN item_photos AS p ON p.itemId=i.id WHERE i.userId=? AND '+condition+' ORDER BY p.itemId,p.position',userId)){
   if(!photos.has(photo.itemId))photos.set(photo.itemId,[]);
   photos.get(photo.itemId).push(photo);
  }
  return rows.map(row=>store.present(row,today,daysBefore,photos.get(row.id)??(row.hasPhoto?[{id:row.id}]:[])));
 }
export function listItems(store,userId,today){
  return list(store,userId,today,"deleted=0 AND json_extract(data,'$.consumedAt') IS NULL").sort(compareInventoryDates);
 }
export function listArchive(store,userId,state,today){
  const key=state==='removed'?'removedAt':'consumedAt',stamp=value=>Number.isFinite(Date.parse(value))?Date.parse(value):0;
  return list(store,userId,today,state==='removed'?"deleted=1":"deleted=0 AND json_extract(data,'$.consumedAt') IS NOT NULL AND json_extract(data,'$.discardedAt') IS "+(state==='discarded'?'NOT NULL':'NULL'))
   .sort((a,b)=>stamp(b[key])-stamp(a[key])||stamp(b.createdAt)-stamp(a.createdAt)||a.id.localeCompare(b.id));
 }
export function listReminderItems(store,userId,today,daysBefore){
  return store.all(`SELECT json_extract(data,'$.snoozeUntil') AS snoozeUntil,json_extract(data,'$.productionDate') AS productionDate,json_extract(data,'$.openedAt') AS openedAt,json_extract(data,'$.name') AS name,json_extract(data,'$.expiryDate') AS expiryDate,
    json_extract(data,'$.createdAt') AS createdAt FROM items WHERE userId=? AND deleted=0
    AND json_extract(data,'$.consumedAt') IS NULL AND json_extract(data,'$.expiryPending') IS NOT 1
    AND json_extract(data,'$.expiryDate') IS NOT NULL AND COALESCE(json_extract(data,'$.snoozeUntil'),'')<=?`,userId,today)
   .filter(item=>!dateConflict(item))
   .map(({productionDate,openedAt,...item})=>({...item,...stageFor(item.expiryDate,today,daysBefore)}))
   .filter(item=>reminderDue(item.daysLeft,daysBefore,item.snoozeUntil===today))
   .map(({snoozeUntil,...item})=>item).sort(compareInventoryDates);
 }

export function lookupBarcode(store,userId,barcode){
  const {mode}=classifyBarcode(barcode),groups=new Map();
  // Sort explicitly by creation time, then ID: metadata and result order must
  // remain repeatable even when records share a creation timestamp.
  const compare=(a,b)=>a<b?-1:a>b?1:0;
  const match=mode==='exact'?"json_extract(data,'$.barcode')":"substr(json_extract(data,'$.barcode'),-5)";
  const records=store.all('SELECT id,data FROM items WHERE userId=? AND deleted=0 AND '+match+'=?',userId,barcode).map(row=>({...JSON.parse(row.data),id:row.id}));
  const time=item=>typeof item.createdAt==='string'&&item.createdAt&&Number.isFinite(Date.parse(item.createdAt))?item.createdAt:null;
  records.sort((a,b)=>compare(time(b)||'',time(a)||'')||compare(a.id,b.id));
  for(const item of records){
   if(typeof item.barcode!=='string'||classifyBarcode(item.barcode).mode!=='exact')continue;
   const key=JSON.stringify([item.barcode,item.name,item.brand]);
   let group=groups.get(key);
   if(!group){group={barcode:item.barcode,name:item.name,brand:item.brand,category:item.category,unit:item.unit,activeCount:0,consumedCount:0,lastSeenAt:time(item)};groups.set(key,group);}
   if(item.discardedAt)group.discardedCount=(group.discardedCount??0)+1;
   else if(item.consumedAt)group.consumedCount++;
   else group.activeCount++;
  }
  return {mode,matches:[...groups.values()].slice(0,20),truncated:groups.size>20};
 }
