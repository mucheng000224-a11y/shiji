import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Store} from '../src/store.mjs';
import {createReminderRunner} from '../src/reminders.mjs';
test('digest retries persisted failures, respects schedule and skips unverified recipients',async()=>{
 const store=new Store(':memory:');let now=new Date('2026-10-24T00:30Z');let calls=0;
 const mailer={configured:true,send:async()=>{calls++;if(calls===1)throw Object.assign(Error('sensitive upstream failure'),{code:'EENVELOPE',command:'RCPT TO',responseCode:550});return {accepted:['a@example.com']};}};
 try{
  const a=store.createSession(now).user,b=store.createSession(now).user;
  store.issueOTP(a.id,'a@example.com','123456',now);store.verifyOTP(a.id,'a@example.com','123456',now);
  for(const user of [a,b]){store.write(user.id,{id:user.id,name:'奶',expiryDate:'2026-10-25',createdAt:now.toISOString()},null);store.setSettings(user.id,{enabled:true,time:'09:00',daysBefore:3});}
  let run=createReminderRunner({store,mailer,now:()=>now});await run();assert.equal(calls,0);
  now=new Date('2026-10-24T01:00Z');await run();assert.equal(calls,1);assert.match(store.settings(a.id).lastError,/稍后重试/);
  run=createReminderRunner({store,mailer,now:()=>now});await run();assert.equal(calls,1);
  now=new Date(+now+5*60000);await run();assert.equal(calls,2);assert.equal(store.settings(a.id).lastError,null);await run();assert.equal(calls,2);
 }finally{store.close();}
});


const morning = new Date('2026-12-12T01:00Z');
const day = '2026-12-12';
function recipient(store,name,withFood=true) {
 const {id}=store.createSession(morning).user;
 store.run('UPDATE users SET email=?,verified=1 WHERE id=?',name+'@example.invalid',id);
 store.setSettings(id,{enabled:true,time:'09:00',daysBefore:3});
 if(withFood)store.write(id,{id,name,expiryDate:day,createdAt:morning.toISOString()});
 return id;
}
const job=(store,id)=>store.one('SELECT status,attempts FROM outbox WHERE userId=? AND day=?',id,day);
const smtpAccept={accepted:['example@example.invalid']};

test('accepted mail retries bookkeeping only and remaining recipients are still scanned',async()=>{
 const store=new Store(':memory:');
 let time=morning, sends=0, fail=true;
 try{
  const first=recipient(store,'first'), second=recipient(store,'second');
  const original=store.run.bind(store);
  store.run=(sql,...args)=>{
   if(fail&&args[0]==='sent'&&args[2]===first)throw Error('sensitive local failure');
   return original(sql,...args);
  };
  const runner=createReminderRunner({store,now:()=>time,mailer:{configured:true,send:async()=>{sends++;return smtpAccept;}}});
  await runner();
  assert.equal(sends,2);
  assert.equal(job(store,first).status,'sending');
  assert.equal(job(store,second).status,'sent');
  assert.equal(runner.status().awaitingReview,1);
  assert.equal(runner.status().failedScans,1);
  time=new Date(+time+300000);fail=false;
  await runner();
  assert.equal(sends,2);
  assert.equal(job(store,first).status,'sent');
  assert.equal(job(store,first).attempts,1);
  assert.equal(runner.status().awaitingReview,0);
  assert.equal(runner.status().lastSuccessfulScan,time.toISOString());
 }finally{store.close();}
});

test('interrupted bookkeeping stays uncertain across restart without another SMTP call',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'shiji-outbox-'));
 const path=join(dir,'data.sqlite');
 let store=new Store(path,morning),time=morning,sends=0;
 try{
  const id=recipient(store,'restart');
  const original=store.run.bind(store);
  store.run=(sql,...args)=>{if(args[0]==='sent')throw Error('commit');return original(sql,...args);};
  const mailer={configured:true,send:async()=>{sends++;return smtpAccept;}};
  const runner=()=>createReminderRunner({store,mailer,now:()=>time});
  await runner()();
  store.close();
  time=new Date(+time+300000);
  store=new Store(path,time);
  assert.match(store.settings(id).lastError,/待确认/);
  await runner()();
  assert.equal(sends,1);
  assert.equal(job(store,id).status,'sending');
 }finally{store.close();await rm(dir,{recursive:true,force:true});}
});

test('ambiguous SMTP timeout is held and explicit rejection stops at three attempts',async()=>{
 const store=new Store(':memory:');
 let time=morning;
 try{
  const unknown=recipient(store,'timeout'),rejected=recipient(store,'rejected');
  const runner=createReminderRunner({store,now:()=>time,mailer:{configured:true,send:async({to})=>{
   if(to.startsWith('timeout'))throw Object.assign(Error('DATA response lost'),{code:'ETIMEDOUT'});
   return {accepted:[]};
  }}});
  await runner();
  assert.equal(job(store,unknown).status,'sending');
  assert.equal(store.one('SELECT nextAttempt FROM outbox WHERE userId=? AND day=?',unknown,day).nextAttempt,-1);
  assert.match(store.settings(unknown).lastError,/当天不会自动重发/);
  for(let i=0;i<4;i++){time=new Date(+time+300000);await runner();}
  assert.equal(job(store,unknown).attempts,1);
  assert.equal(job(store,rejected).attempts,3);
  assert.match(store.settings(rejected).lastError,/上限/);
 }finally{store.close();}
});

test('concurrent runners respect claims and reread disabled settings before sending',async()=>{
 const store=new Store(':memory:');
 try{
  const first=recipient(store,'claim'), disabled=recipient(store,'disabled');
  let resume;
  const waiting=new Promise(resolve=>{resume=resolve;});
  const sent=[];
  const options={store,now:()=>morning,mailer:{configured:true,send:async({to})=>{sent.push(to);await waiting;return smtpAccept;}}};
  const active=createReminderRunner(options)();
  assert.equal(job(store,first).status,'sending');
  store.setSettings(disabled,{enabled:false,time:'09:00',daysBefore:3});
  await createReminderRunner(options)();
  resume();await active;
  assert.deepEqual(sent,['claim@example.invalid']);
  assert.equal(job(store,disabled),undefined);
 }finally{store.close();}
});

test('sent accounts skip inventory and new records can trigger the first email',async()=>{
 const store=new Store(':memory:');
 try{
  const sent=recipient(store,'sent'), empty=recipient(store,'empty',false);
  const visits=[];
  const load=store.reminderItems.bind(store);
  store.reminderItems=(id,...args)=>{visits.push(id);return load(id,...args);};
  store.items=store.photoMetadata=()=>assert.fail('unneeded list or photo read');
  const runner=createReminderRunner({store,now:()=>morning,mailer:{configured:true,send:async()=>smtpAccept}});
  await runner();
  assert.equal(job(store,sent).status,'sent');
  assert.equal(job(store,empty),undefined);
  visits.length=0;
  for(const [id,extra] of [['added',{}],['pending',{expiryPending:true}],['consumed',{consumedAt:morning.toISOString()}],['removed',{}]]){
   store.write(empty,{id,name:id,expiryDate:day,createdAt:morning.toISOString(),...extra});
  }
  store.remove(empty,'removed',morning);
  assert.deepEqual(load(empty,day,3).map(item=>item.name),['added']);
  await runner();
  assert.deepEqual(visits,[empty]);
  assert.equal(job(store,empty).status,'sent');
 }finally{store.close();}
});
