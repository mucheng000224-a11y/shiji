import test from 'node:test';
import assert from 'node:assert/strict';
import {createApp} from '../src/server.mjs';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
test('profile persists after server restart and verified-mailbox login from a new device',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'profile-')),sent=[],mailer={configured:true,send:async message=>{sent.push(message);return {accepted:[message.to]};}};let app;
 const start=async()=>{app=createApp({dbPath:join(dir,'data.sqlite'),ai:{configured:false},speech:{configured:false},mailer});await new Promise(r=>app.listen(0,'127.0.0.1',r));};
 const req=async(path,method='GET',body,token)=>{const r=await fetch(`http://127.0.0.1:${app.address().port}${path}`,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:`Bearer ${token}`}:{})},...(body?{body:JSON.stringify(body)}:{})});assert.ok(r.ok);return r.json();};
 try{
  await start();const first=await req('/api/session','POST');await req('/api/profile','PATCH',{avatarId:'cat',nickname:'小橘子'},first.token);
  await req('/api/email/request','POST',{email:'profile@example.com'},first.token);const code=sent.at(-1).text.match(/\b\d{6}\b/)[0];const bound=await req('/api/email/verify','POST',{email:'profile@example.com',code},first.token);
  await new Promise(r=>app.close(r));await start();assert.equal((await req('/api/session','GET',null,bound.token)).user.nickname,'小橘子');
  const other=await req('/api/session','POST');await req('/api/profile','PATCH',{avatarId:'bear',nickname:'访客昵称'},other.token);await req('/api/email/request','POST',{email:'profile@example.com'},other.token);
  const challenge=await req('/api/email/verify','POST',{email:'profile@example.com',code:sent.at(-1).text.match(/\b\d{6}\b/)[0]},other.token);const login=await req('/api/email/confirm-merge','POST',{mergeToken:challenge.mergeToken},other.token);
  assert.equal(login.user.nickname,'小橘子');assert.equal(login.user.avatarId,'cat');
 }finally{await new Promise(r=>app.close(r));await rm(dir,{recursive:true,force:true});}
});
test('profile belongs to the authenticated user and survives new sessions without changing inventory',async()=>{
 const app=createApp({dbPath:':memory:',ai:{configured:false},speech:{configured:false},mailer:{configured:false}});await new Promise(r=>app.listen(0,'127.0.0.1',r));
 const req=async(path,token,body)=>{const r=await fetch(`http://127.0.0.1:${app.address().port}${path}`,{method:body?'PATCH':'GET',headers:{'Content-Type':'application/json',...(token?{Authorization:`Bearer ${token}`}:{})},...(body?{body:JSON.stringify(body)}:{})});return {status:r.status,...await r.json()};};
 const guest=async()=>{const r=await fetch(`http://127.0.0.1:${app.address().port}/api/session`,{method:'POST'});return r.json();};
 try{
  const a=await guest(),b=await guest();assert.equal((await req('/api/profile')).status,401);
  assert.equal((await req('/api/session',a.token)).user.avatarId,'panda');
  assert.equal((await req('/api/profile',a.token,{avatarId:'fox',nickname:'小狐狸'})).user.nickname,'小狐狸');
  assert.equal((await req('/api/session',a.token)).user.avatarId,'fox');assert.equal((await req('/api/session',b.token)).user.avatarId,'panda');
  for(const body of [{nickname:'一'},{nickname:'x'.repeat(21)},{avatarId:'../cat'},{nickname:42},{userId:b.user.id}])assert.equal((await req('/api/profile',a.token,body)).status,400);
  assert.equal((await req('/api/session',a.token)).user.nickname,'小狐狸');assert.equal((await req('/api/items',a.token)).items.length,0);
  assert.equal((await req('/api/profile',a.token,{nickname:''})).user.nickname,'');
 }finally{await new Promise(r=>app.close(r));}
});
