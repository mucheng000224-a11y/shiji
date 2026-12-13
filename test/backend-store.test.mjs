import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Store} from '../src/store.mjs';
import {createReminderRunner} from '../src/reminders.mjs';
test('inventory metadata reads omit photo bytes and consumed rows while retaining photo presence',()=>{
 const store=new Store(':memory:'),now=new Date('2026-10-24T03:00Z'),user=store.createSession(now).user;
 try{
  const data={id:'photo-item',name:'奶',expiryDate:null,createdAt:now.toISOString(),consumedAt:null};
  store.write(user.id,data,{bytes:Buffer.from('private image bytes'),mime:'image/png'});
  store.write(user.id,{...data,id:'consumed-item',consumedAt:now.toISOString()},{bytes:Buffer.from('historical image'),mime:'image/png'});
  const raw=[];for(const method of ['one','all']){const original=store[method].bind(store);store[method]=(...args)=>{const result=original(...args);raw.push(...(Array.isArray(result)?result:[result]));return result;};}
  assert.equal(store.item(user.id,data.id,'2026-10-24').hasPhoto,true);
  const items=store.items(user.id,'2026-10-24');assert.equal(items.length,1);assert.equal(items[0].hasPhoto,true);
  assert.equal(raw.filter(row=>row&&Object.hasOwn(row,'data')).length,2,'consumed records must be filtered before metadata materialization');
  for(const row of raw){assert.equal(Object.hasOwn(row||{},'photo'),false);assert.equal(Object.hasOwn(row||{},'mime'),false);}
 }finally{store.close();}
});
test('OTP exhausts attempts and leaves a different verified account private during account switch',()=>{
 const store=new Store(':memory:');const now=new Date('2026-10-24T03:00Z');
 try{
  const a=store.createSession(now),b=store.createSession(now);
  store.issueOTP(a.user.id,'a@example.com','123456',now);assert.ok(store.verifyOTP(a.user.id,'a@example.com','123456',now));
  store.issueOTP(b.user.id,'b@example.com','123456',now);assert.ok(store.verifyOTP(b.user.id,'b@example.com','123456',now));
  store.write(a.user.id,{id:'private-a',name:'private',expiryDate:null,createdAt:now.toISOString()},null);
  store.issueOTP(a.user.id,'b@example.com','123456',now);assert.throws(()=>store.verifyOTP(a.user.id,'b@example.com','123456',now),{code:'ACCOUNT_ALREADY_VERIFIED'});
  assert.equal(store.session(a.token),null);
  assert.equal(store.items(b.user.id,'2026-10-24').length,0);assert.equal(store.items(a.user.id,'2026-10-24').length,1);
  store.issueOTP(b.user.id,'b@example.com','123456',now);for(let i=0;i<5;i++)assert.equal(store.verifyOTP(b.user.id,'b@example.com','999999',now),null);
  assert.equal(store.verifyOTP(b.user.id,'b@example.com','123456',now),null);
 }finally{store.close();}
});
test('global AI reservation persists across restarts and never overspends CNY5',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'food-budget-'));let store=new Store(join(dir,'db'));
 try{for(let i=0;i<4;i++)assert.equal(store.reserveAI(1),true);store.close();store=new Store(join(dir,'db'));assert.equal(store.reserveAI(1),true);assert.equal(store.reserveAI(1),false);assert.equal(store.reserveAI(-1),false);}
 finally{store.close();await rm(dir,{recursive:true,force:true});}
});
test('interrupted digest leaves a visible uncertain delivery state after restart',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'food-outbox-'));let store=new Store(join(dir,'db'));const user=store.createSession(new Date()).user;
 try{store.setSettings(user.id,{enabled:true,time:'09:00',daysBefore:3});store.run("INSERT INTO outbox(userId,day,status,attempts) VALUES(?,?,'sending',1)",user.id,'2026-10-24');store.close();store=new Store(join(dir,'db'));assert.match(store.settings(user.id).lastError,/确认/);}
 finally{store.close();await rm(dir,{recursive:true,force:true});}
});
test('AI ledger records provider token counts separately from reserved trial budget',()=>{
 const store=new Store(':memory:');
 try{assert.equal(store.reserveAI(1,'request-1'),true);store.recordAI('request-1',{status:'accepted',promptTokens:123,completionTokens:45});const row=store.one('SELECT * FROM ai_results WHERE requestId=?','request-1');assert.equal(row.promptTokens,123);assert.equal(row.completionTokens,45);assert.equal(row.status,'accepted');assert.equal(store.one('SELECT SUM(reserved) AS total FROM ai_usage').total,1);}
 finally{store.close();}
});
test('a later successful digest prevents historical interrupted warning resurrection',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'food-outbox-later-'));let store=new Store(join(dir,'db'));const dayA=new Date('2026-10-24T01:00Z'),dayB=new Date('2026-10-25T01:00Z');const user=store.createSession(dayA).user;
 try{
  store.issueOTP(user.id,'a@example.com','123456',dayA);store.verifyOTP(user.id,'a@example.com','123456',dayA);
  store.write(user.id,{id:'later-item',name:'奶',expiryDate:'2026-10-26',createdAt:dayA.toISOString()},null);
  store.setSettings(user.id,{enabled:true,time:'09:00',daysBefore:3});
  store.run("INSERT INTO outbox(userId,day,status,attempts) VALUES(?,?,'sending',1)",user.id,'2026-10-24');
  store.close();store=new Store(join(dir,'db'));assert.match(store.settings(user.id).lastError,/确认/);
  let sent=0;await createReminderRunner({store,mailer:{configured:true,send:async()=>{sent++;return {accepted:['a@example.com']};}},now:()=>dayB})();
  assert.equal(sent,1);assert.equal(store.settings(user.id).lastSentAt,dayB.toISOString());assert.equal(store.settings(user.id).lastError,null);
  store.close();store=new Store(join(dir,'db'));assert.equal(store.settings(user.id).lastError,null);
 }finally{store.close();await rm(dir,{recursive:true,force:true});}
});
