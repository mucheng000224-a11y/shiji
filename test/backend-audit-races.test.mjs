import test from 'node:test';
import assert from 'node:assert/strict';
import {Store} from '../src/store.mjs';
import {createReminderRunner} from '../src/reminders.mjs';
import {createApp} from '../src/server.mjs';

const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};

for(const change of ['disable','postpone','narrow','consume','remove'])test(`queued reminder rechecks ${change} before sending to the next recipient`,{timeout:3000},async()=>{
 const now=new Date('2026-11-15T01:00:00Z'),store=new Store(':memory:',now),started=deferred(),release=deferred(),sent=[];
 const users=['first@example.com','second@example.com'].map(email=>{
  const {user}=store.createSession(now);store.issueOTP(user.id,email,'123456',now);
  const verified=store.verifyOTP(user.id,email,'123456',now).user;
  store.write(user.id,{id:user.id,name:'测试食品',expiryDate:'2026-11-16',createdAt:now.toISOString()},null);
  store.setSettings(user.id,{enabled:true,time:'09:00',daysBefore:3});return verified;
 });
 const runner=createReminderRunner({store,now:()=>now,mailer:{configured:true,send:async message=>{
  sent.push(message.to);if(sent.length===1){started.resolve(message.to);await release.promise;}return {accepted:[message.to]};
 }}});
 const running=runner();
 try{
  const first=await started.promise,target=users.find(user=>user.email!==first);
  if(change==='disable')store.setSettings(target.id,{enabled:false,time:'09:00',daysBefore:3});
  if(change==='postpone')store.setSettings(target.id,{enabled:true,time:'18:00',daysBefore:3});
  if(change==='narrow')store.setSettings(target.id,{enabled:true,time:'09:00',daysBefore:0});
  if(change==='consume')store.write(target.id,{...store.item(target.id,target.id,'2026-11-15'),consumedAt:now.toISOString()});
  if(change==='remove')store.remove(target.id,target.id,now);
  release.resolve();await running;
  assert.deepEqual(sent,[first]);
  assert.equal(store.settings(target.id).lastSentAt,null);
  assert.equal(store.one('SELECT * FROM outbox WHERE userId=?',target.id),undefined);
 }finally{release.resolve();await running;store.close();}
});

test('a failed older email request cannot invalidate a newer accepted verification code',{timeout:3000},async()=>{
 const firstStarted=deferred(),firstSend=deferred(),messages=[];
 const app=createApp({dbPath:':memory:',ai:{configured:false},speech:{configured:false},mailer:{configured:true,send:async message=>{
  messages.push(message);if(messages.length===1){firstStarted.resolve();return firstSend.promise;}return {accepted:[message.to]};
 }}});
 await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
 const base='http://127.0.0.1:'+app.address().port;
 let token;
 const request=async(path,body)=>{
  const response=await fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(body)});
  return {status:response.status,...await response.json()};
 };
 let first;
 try{
  token=(await request('/api/session',{})).token;
  first=request('/api/email/request',{email:'student@example.com'});await firstStarted.promise;
  assert.equal((await request('/api/email/request',{email:'student@example.com'})).status,200);
  firstSend.reject(new Error('test transport failure'));
  assert.equal((await first).status,502);
  const code=messages[1].text.match(/\b\d{6}\b/)[0];
  const verified=await request('/api/email/verify',{email:'student@example.com',code});
  assert.equal(verified.status,200);
  assert.equal(verified.user.emailVerified,true);
 }finally{firstSend.reject(new Error('test cleanup'));await first;await new Promise(resolve=>app.close(resolve));}
});
