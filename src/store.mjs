import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomBytes, randomUUID, createHash, timingSafeEqual } from 'node:crypto';
import {listItems,listArchive,listReminderItems,lookupBarcode} from './inventory-reads.mjs';
import {readPhotoMetadata,readPhoto,readPhotoCollection} from './photo-reads.mjs';
import {apiError} from './errors.mjs';
import {parseAIBudget} from './ai-budget.mjs';
import {dateConflict} from '../shared/date-facts.mjs';
import { stageFor } from './dates.mjs';
import {defaultAvatar,validateProfile} from '../shared/profile.mjs';
export const hash=value=>createHash('sha256').update(value).digest('hex');
function photoFingerprints(){
 const hashes=new WeakMap();
 return ({bytes})=>{
  if(!hashes.has(bytes))hashes.set(bytes,hash(bytes));
  return hashes.get(bytes);
 };
}
export class Store {
 constructor(path,now=new Date()) {
  if(path!==':memory:') mkdirSync(dirname(path),{recursive:true,mode:0o700});
  this.db=new DatabaseSync(path);this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
  CREATE TABLE IF NOT EXISTS create_requests(userId TEXT NOT NULL,requestId TEXT NOT NULL,payloadHash TEXT NOT NULL,itemId TEXT NOT NULL,PRIMARY KEY(userId,requestId));
  CREATE TABLE IF NOT EXISTS account_merges(tokenHash TEXT PRIMARY KEY,sessionHash TEXT NOT NULL,guestId TEXT NOT NULL,targetId TEXT NOT NULL,email TEXT NOT NULL,expires INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,email TEXT UNIQUE,verified INTEGER NOT NULL DEFAULT 0);
  CREATE TABLE IF NOT EXISTS sessions(tokenHash TEXT PRIMARY KEY,userId TEXT NOT NULL REFERENCES users(id),createdAt TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS profiles(userId TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,avatarId TEXT NOT NULL,nickname TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS items(id TEXT PRIMARY KEY,userId TEXT NOT NULL REFERENCES users(id),data TEXT NOT NULL,photo BLOB,mime TEXT,deleted INTEGER DEFAULT 0);
  CREATE INDEX IF NOT EXISTS items_by_owner_state ON items(userId,deleted);
  CREATE INDEX IF NOT EXISTS items_removed ON items(id) WHERE deleted=1;
  CREATE TABLE IF NOT EXISTS item_photos(id TEXT NOT NULL,itemId TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,position INTEGER NOT NULL,bytes BLOB NOT NULL,mime TEXT NOT NULL,PRIMARY KEY(itemId,id));
  CREATE TABLE IF NOT EXISTS settings(userId TEXT PRIMARY KEY REFERENCES users(id),enabled INTEGER DEFAULT 0,time TEXT DEFAULT '09:00',daysBefore INTEGER DEFAULT 3,lastSentAt TEXT,lastError TEXT);
  CREATE TABLE IF NOT EXISTS otps(userId TEXT PRIMARY KEY,email TEXT NOT NULL,codeHash TEXT NOT NULL,salt TEXT NOT NULL,expires INTEGER NOT NULL,attempts INTEGER DEFAULT 0);
  CREATE TABLE IF NOT EXISTS limits(key TEXT PRIMARY KEY,started INTEGER NOT NULL,count INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS ai_usage(id INTEGER PRIMARY KEY,at TEXT NOT NULL,reserved REAL NOT NULL);
  CREATE TABLE IF NOT EXISTS ai_results(requestId TEXT PRIMARY KEY,status TEXT NOT NULL,promptTokens INTEGER NOT NULL DEFAULT 0,completionTokens INTEGER NOT NULL DEFAULT 0);
  CREATE TABLE IF NOT EXISTS outbox(userId TEXT NOT NULL,day TEXT NOT NULL,status TEXT NOT NULL,attempts INTEGER NOT NULL DEFAULT 0,nextAttempt INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(userId,day));`);
  this.transaction(()=>{for(const row of this.all('SELECT id,data FROM items WHERE deleted=1')){const data=JSON.parse(row.data);if(!Number.isFinite(Date.parse(data.removedAt))){data.removedAt=now.toISOString();this.run('UPDATE items SET data=? WHERE id=?',JSON.stringify(data),row.id);}}});
  // SMTP acceptance and a local commit cannot be atomic. Do not resend an
  // interrupted attempt automatically; surface its uncertain result instead.
  this.run("UPDATE settings SET lastError=? WHERE EXISTS(SELECT 1 FROM outbox WHERE outbox.userId=settings.userId AND outbox.status='sending' AND outbox.day > COALESCE(date(settings.lastSentAt,'+8 hours'),'0000-00-00'))",'上次提醒的邮件接收状态待确认；当天不会自动重发，可能少收到一次提醒。');
 }
 transaction(fn){this.db.exec('BEGIN IMMEDIATE');try{const v=fn();this.db.exec('COMMIT');return v;}catch(e){this.db.exec('ROLLBACK');throw e;}}
 run(sql,...args){return this.db.prepare(sql).run(...args);}
 one(sql,...args){return this.db.prepare(sql).get(...args);}
 all(sql,...args){return this.db.prepare(sql).all(...args);}
 user(id){const u=this.one('SELECT * FROM users WHERE id=?',id),p=u?this.one('SELECT avatarId,nickname FROM profiles WHERE userId=?',id):null;return u?{id:u.id,email:u.email,emailVerified:!!u.verified,avatarId:p?.avatarId||defaultAvatar,nickname:p?.nickname||''}:null;}
 setProfile(userId,body){return this.transaction(()=>{let profile;try{profile=validateProfile(body,this.user(userId));}catch(error){throw apiError('INVALID_PROFILE',error.message,400);}this.run('INSERT INTO profiles(userId,avatarId,nickname) VALUES(?,?,?) ON CONFLICT(userId) DO UPDATE SET avatarId=excluded.avatarId,nickname=excluded.nickname',userId,profile.avatarId,profile.nickname);return this.user(userId);});}
 session(token){if(typeof token!=='string'||token.length>128)return null;const s=this.one('SELECT userId FROM sessions WHERE tokenHash=?',hash(token));return s?this.user(s.userId):null;}
 newToken(userId,now){const token=randomBytes(32).toString('base64url');this.run('INSERT INTO sessions VALUES(?,?,?)',hash(token),userId,now.toISOString());return token;}
 createSession(now){return this.transaction(()=>{const id=randomUUID();this.run('INSERT INTO users(id) VALUES(?)',id);return {token:this.newToken(id,now),user:this.user(id)};});}
 revoke(token){this.run('DELETE FROM sessions WHERE tokenHash=?',hash(token));}
 item(userId,id,today){const row=this.one('SELECT id,data,deleted,photo IS NOT NULL AS hasPhoto FROM items WHERE userId=? AND id=?',userId,id);return row?this.present(row,today,this.settings(userId).daysBefore,this.photoMetadata(row.id,row.hasPhoto)):null;}
 present(row,today,daysBefore,photos){const data=JSON.parse(row.data);return {...data,expiryPending:data.expiryPending??false,productionDateRaw:data.productionDateRaw??data.productionRaw??'',productionRaw:data.productionDateRaw??data.productionRaw??'',photos:photos.map(p=>({id:p.id})),photoRevision:this.photoRevision(photos),removedAt:data.removedAt??null,isRemoved:!!row.deleted,barcode:data.barcode??null,expirySource:data.expirySource??(data.expiryDate?'label':null),hasPhoto:photos.length>0,...stageFor(data.expiryPending||dateConflict(data)?null:data.expiryDate,today,daysBefore)};}
 items(userId,today){return listItems(this,userId,today);}
 archive(userId,state,today){return listArchive(this,userId,state,today);}
 reminderItems(userId,today,daysBefore){return listReminderItems(this,userId,today,daysBefore);}
 barcodeLookup(userId,barcode){return lookupBarcode(this,userId,barcode);}
 remove(userId,id,now){return this.run("UPDATE items SET deleted=1,data=json_set(data,'$.removedAt',?,'$.removedOperationId',?,'$.revision',?) WHERE userId=? AND id=? AND deleted=0",now.toISOString(),randomUUID(),randomUUID(),userId,id).changes===1;}
 restore(userId,id,{preserveConsumed=false}={}){this.run("UPDATE items SET deleted=0,data="+(preserveConsumed?"json_set(data,'$.removedAt',NULL,'$.removedOperationId',NULL)":"json_set(data,'$.removedAt',NULL,'$.removedOperationId',NULL,'$.consumedAt',NULL,'$.consumedOperationId',NULL)")+" WHERE userId=? AND id=?",userId,id);}
 unopen(userId,id,openedAt,today,expectedOperationId,expectedRevision){return this.transaction(()=>{const item=this.item(userId,id,today);if(!item)throw apiError('NOT_FOUND','记录不存在',404);if(item.isRemoved)throw apiError('ITEM_REMOVED','请先恢复这份记录',409);if((expectedRevision!==undefined&&expectedRevision!==(item.revision??null))||item.consumedAt||item.openedAt!==openedAt||(expectedOperationId!==undefined&&item.openedOperationId!==expectedOperationId))throw apiError('ITEM_CHANGED','开封日期已变化，请刷新后重新核对',409);const prev=item.previousOpen;
  const row=this.one('SELECT data FROM items WHERE userId=? AND id=?',userId,id);
  const next={...JSON.parse(row.data),openedAt:prev?.openedAt??null,openedOperationId:prev?.openedAt?randomUUID():null,revision:randomUUID()};
  delete next.openedQuantity;delete next.previousOpen;delete next.previousQuantity;delete next.previousOpening;
  if(prev?.openedQuantity)next.openedQuantity=prev.openedQuantity;
  this.run('UPDATE items SET data=? WHERE userId=? AND id=?',JSON.stringify(next),userId,id);return this.item(userId,id,today);});}
 purgeRemoved(now){return this.transaction(()=>{let count=0;for(const row of this.all("SELECT id,json_extract(data,'$.removedAt') AS removedAt FROM items WHERE deleted=1")){const at=Date.parse(row.removedAt);if(Number.isFinite(at)&&at<=+now-30*86400000){this.run('DELETE FROM items WHERE id=?',row.id);count++;}}return count;});}
 photoMetadata(itemId,hasLegacy){return readPhotoMetadata(this,itemId,hasLegacy);}
 photos(itemId){return readPhotoCollection(this,itemId);}
 photo(userId,itemId,photoId){return readPhoto(this,userId,itemId,photoId);}
 photoRevision(photos){return hash(JSON.stringify(photos.map(p=>p.id)));}
 resolvePhotos(userId,itemId,entries,revision,requireRevision=true){
  if(!Array.isArray(entries)||entries.length>5)throw apiError('INVALID_PHOTOS','最多添加5张照片',400);
  let current=[];if(itemId){const row=this.one('SELECT id FROM items WHERE id=? AND userId=?',itemId,userId);if(!row)throw apiError('NOT_FOUND','记录不存在',404);current=this.photos(itemId);if(requireRevision&&revision!==this.photoRevision(current))throw apiError('PHOTO_CHANGED','照片已变化，请刷新后重新核对',409);}
  const fingerprint=photoFingerprints();
  const output=[];
  for(const entry of entries){let photo;if(entry?.id){photo=current.find(p=>p.id===entry.id);if(!photo)throw apiError('INVALID_PHOTO_REFERENCE','照片不属于这份记录',400);}else if(entry?.bytes&&entry?.mime)photo=current.find(p=>fingerprint(p)===fingerprint(entry))||{...entry,id:randomUUID()};else throw apiError('INVALID_PHOTOS','照片格式无效',400);
   output.push(photo);
  }return this.validatePhotoCollection(output,fingerprint);
 }
 validatePhotoCollection(photos,fingerprint=photoFingerprints()){const seen=new Set();let total=0;const result=[];for(const photo of photos){if(photo.bytes.length>5*1024*1024)throw apiError('INVALID_PHOTOS','单张照片不能超过5MB',400);const digest=fingerprint(photo);if(seen.has(digest))continue;seen.add(digest);total+=photo.bytes.length;result.push(photo);}if(result.length>5||total>12*1024*1024)throw apiError('INVALID_PHOTOS','最多5张照片，照片总大小不能超过12MB',400);return result;}
 write(userId,item,photo,photoOptions){
  if(!this.db.isTransaction)return this.transaction(()=>this.write(userId,item,photo,photoOptions));
  const exists=this.one('SELECT userId,deleted FROM items WHERE id=?',item.id);if(exists&&(exists.userId!==userId||exists.deleted))throw apiError(exists.userId!==userId?'NOT_FOUND':'ITEM_REMOVED','记录不可修改',exists.userId!==userId?404:409);
  let photos;
  if(photoOptions)photos=this.resolvePhotos(userId,exists?item.id:null,photoOptions.photos,photoOptions.photoRevision,!!exists);
  else if(photo!==undefined){const current=exists?this.photos(item.id):[],fingerprint=photoFingerprints();const existing=photo&&current.find(p=>fingerprint(p)===fingerprint(photo));photos=photo?(existing&&current.slice(1).some(p=>p.id===existing.id)?current.slice(1):[{...photo,id:existing?.id||randomUUID()},...current.slice(1)]):current.slice(1);photos=this.validatePhotoCollection(photos,fingerprint);}
  this.run('INSERT INTO items(id,userId,data) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data WHERE items.userId=excluded.userId AND items.deleted=0',item.id,userId,JSON.stringify({...item,revision:randomUUID()}));
  if(photos){this.run('DELETE FROM item_photos WHERE itemId=?',item.id);photos.forEach((p,i)=>this.run('INSERT INTO item_photos VALUES(?,?,?,?,?)',p.id,item.id,i,p.bytes,p.mime));this.run('UPDATE items SET photo=NULL,mime=NULL WHERE id=?',item.id);}
 }
 requestItem(userId,requestId,today){const row=this.one('SELECT itemId FROM create_requests WHERE userId=? AND requestId=?',userId,requestId);if(!row)throw apiError('REQUEST_NOT_FOUND','未找到这次保存请求，请刷新库存核对记录',404);const item=this.item(userId,row.itemId,today);if(!item)throw apiError('REQUEST_EXPIRED','这次保存的记录已超过移除保留期并被清理，无法恢复',410);return item;}
 createItem(userId,item,photo,requestId,payloadHash,today,photoOptions){return this.transaction(()=>{if(requestId){const row=this.one('SELECT payloadHash FROM create_requests WHERE userId=? AND requestId=?',userId,requestId);if(row){if(row.payloadHash!==payloadHash)throw apiError('REQUEST_ID_CONFLICT','此保存请求已有不同内容，请先核对已保存记录',409);return {item:this.requestItem(userId,requestId,today),replayed:true};}}this.write(userId,item,photo,photoOptions);if(requestId)this.run('INSERT INTO create_requests VALUES(?,?,?,?)',userId,requestId,payloadHash,item.id);return {item:this.item(userId,item.id,today),replayed:false};});}
 settings(userId){const s=this.one('SELECT * FROM settings WHERE userId=?',userId);return s?{enabled:!!s.enabled,time:s.time,daysBefore:s.daysBefore,lastSentAt:s.lastSentAt,lastError:s.lastError}:{enabled:false,time:'09:00',daysBefore:3,lastSentAt:null,lastError:null};}
 setSettings(userId,settings){this.run('INSERT INTO settings(userId,enabled,time,daysBefore) VALUES(?,?,?,?) ON CONFLICT(userId) DO UPDATE SET enabled=excluded.enabled,time=excluded.time,daysBefore=excluded.daysBefore',userId,+settings.enabled,settings.time,settings.daysBefore);}
 limit(key,now,max=3,window=60000){return this.transaction(()=>{let s=this.one('SELECT * FROM limits WHERE key=?',key);if(!s||+now-s.started>=window){this.run('INSERT OR REPLACE INTO limits VALUES(?,?,1)',key,+now);return true;}if(s.count>=max)return false;this.run('UPDATE limits SET count=count+1 WHERE key=?',key);return true;});}
 issueOTP(userId,email,code,now){const salt=randomBytes(16).toString('hex');this.run('INSERT OR REPLACE INTO otps VALUES(?,?,?,?,?,0)',userId,email,hash(salt+code),salt,+now+10*60000);return salt;}
 verifyOTP(userId,email,code,now,token){return this.transaction(()=>{
  const current=this.user(userId);if(current?.emailVerified&&current.email!==email)throw apiError('ACCOUNT_ALREADY_VERIFIED','当前账号已验证邮箱，不能直接改绑其他邮箱',400);
  const otp=this.one('SELECT * FROM otps WHERE userId=?',userId);
  if(!otp||otp.expires<=+now||otp.attempts>=5||otp.email!==email)return null;
  this.run('UPDATE otps SET attempts=attempts+1 WHERE userId=?',userId);
  if(!timingSafeEqual(Buffer.from(otp.codeHash),Buffer.from(hash(otp.salt+code))))return null;
  this.run('DELETE FROM otps WHERE userId=?',userId);
  const existing=this.one('SELECT id FROM users WHERE email=? AND verified=1',email);
  if(existing&&existing.id!==userId){
   if(!token||this.session(token)?.id!==userId)throw apiError('INVALID_MERGE','请在当前访客会话中重新验证邮箱后确认合并',400);
   const mergeToken=randomBytes(32).toString('base64url');this.run('DELETE FROM account_merges WHERE guestId=?',userId);
   this.run('INSERT INTO account_merges VALUES(?,?,?,?,?,?)',hash(mergeToken),hash(token),userId,existing.id,email,+now+5*60000);
   const count=id=>this.one('SELECT COUNT(*) AS n FROM items WHERE userId=?',id).n;
   return {requiresMergeConfirmation:true,mergeToken,email,guestCount:count(userId),targetCount:count(existing.id)};
  }
  this.run('UPDATE users SET email=?,verified=1 WHERE id=?',email,userId);
  this.run('DELETE FROM sessions WHERE userId=?',userId);this.run('DELETE FROM account_merges WHERE guestId=?',userId);
  return {user:this.user(userId),token:this.newToken(userId,now)};
 });}
 confirmMerge(userId,token,mergeToken,now){return this.transaction(()=>{
  const m=typeof mergeToken==='string'?this.one('SELECT * FROM account_merges WHERE tokenHash=?',hash(mergeToken)):null;
  if(!m||m.expires<=+now||m.guestId!==userId||m.sessionHash!==hash(token)||this.session(token)?.id!==userId)throw apiError('INVALID_MERGE','合并确认已过期或无效，请重新验证邮箱',400);
  this.run('UPDATE items SET userId=? WHERE userId=?',m.targetId,userId);
  for(const table of ['sessions','settings','otps','create_requests','outbox'])this.run('DELETE FROM '+table+' WHERE userId=?',userId);
  this.run('DELETE FROM account_merges WHERE guestId=?',userId);this.run('DELETE FROM users WHERE id=?',userId);
  return {user:this.user(m.targetId),token:this.newToken(m.targetId,now)};
 });}
 aiAvailability(amount,budgetCny=5){
  const budget=parseAIBudget(budgetCny);
  if(!Number.isFinite(amount)||amount<=0||amount>5)return {available:false,reason:'budget'};
  if(budget==='unlimited')return {available:true,reason:null};
  const projected=this.one('SELECT COALESCE(SUM(reserved),0) AS total FROM ai_usage').total+amount;
  // Permit floating-point rounding at this scale without relaxing small caps.
  const tolerance=Number.EPSILON*Math.max(projected,budget)*4;
  return !Number.isFinite(projected)||projected-budget>tolerance?{available:false,reason:'budget'}:{available:true,reason:null};
 }
 reserveAI(amount,requestId,budgetCny=5){return this.transaction(()=>{if(!this.aiAvailability(amount,budgetCny).available)return false;this.run('INSERT INTO ai_usage(at,reserved) VALUES(?,?)',new Date().toISOString(),amount);if(requestId)this.run("INSERT INTO ai_results(requestId,status) VALUES(?,'reserved')",requestId);return true;});}
 recordAI(requestId,{status,promptTokens=0,completionTokens=0}){this.run('UPDATE ai_results SET status=?,promptTokens=?,completionTokens=? WHERE requestId=?',status,Math.max(0,Math.floor(Number(promptTokens)||0)),Math.max(0,Math.floor(Number(completionTokens)||0)),requestId);}
 close(){this.db.close();}
}
