import test from 'node:test';
import assert from 'node:assert/strict';
import {createApp} from '../src/server.mjs';

async function withApp(trustedProxyIPs,fn){
  const sent=[];
  const app=createApp({dbPath:':memory:',trustedProxyIPs,ai:{configured:false},mailer:{configured:true,send:async message=>{sent.push(message);return {accepted:[message.to]};}}});
  await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
  let visitor=0;
  const request=async(path,body,forwarded,token)=>{
    const response=await fetch(`http://127.0.0.1:${app.address().port}${path}`,{method:'POST',headers:{'Content-Type':'application/json',...(forwarded===undefined?{}:{'X-Forwarded-For':forwarded}),...(token?{Authorization:`Bearer ${token}`}:{})},body:JSON.stringify(body)});
    return {status:response.status,body:await response.json()};
  };
  const otp=async forwarded=>{const session=await request('/api/session',{},forwarded);assert.equal(session.status,201);return request('/api/email/request',{email:`visitor${++visitor}@example.com`},forwarded,session.body.token);};
  try{await fn({request,otp,sent});}finally{await new Promise(resolve=>app.close(resolve));}
}

test('explicitly trusted proxy keeps two visitor OTP quotas independent and normalizes mapped IPv4',async()=>{
  await withApp('::ffff:127.0.0.1',async({otp,sent})=>{
    for(let i=0;i<10;i++)assert.equal((await otp(i%2?'::ffff:192.0.2.1':'192.0.2.1')).status,200);
    assert.equal((await otp('192.0.2.1')).status,429);
    for(let i=0;i<10;i++)assert.equal((await otp('192.0.2.2')).status,200);
    assert.equal((await otp('192.0.2.2')).status,429);assert.equal(sent.length,20);
  });
});

for(const trustedProxyIPs of ['', '192.0.2.99'])test(`untrusted peer cannot bypass OTP quota with forwarding headers (${trustedProxyIPs||'default none'})`,async()=>{
  await withApp(trustedProxyIPs,async({otp,sent})=>{
    for(let i=0;i<10;i++)assert.equal((await otp(`192.0.2.${i+1}`)).status,200);
    assert.equal((await otp('198.51.100.1')).status,429);assert.equal(sent.length,10);
  });
});

test('trusted peer with invalid or multiple forwarded addresses falls back to one peer quota',async()=>{
  await withApp('127.0.0.1',async({otp,sent})=>{
    const invalid=[undefined,'not-an-IP','192.0.2.1, 198.51.100.1','192.0.2.2:1234','unknown'];
    for(let i=0;i<10;i++)assert.equal((await otp(invalid[i%invalid.length])).status,200);
    assert.equal((await otp('203.0.113.1, 203.0.113.2')).status,429);assert.equal(sent.length,10);
  });
});

test('trusted visitor session quota is separate while untrusted spoofing keeps the peer quota',async()=>{
  for(const trustedProxyIPs of ['127.0.0.1',''])await withApp(trustedProxyIPs,async({request})=>{
    for(let i=0;i<30;i++)assert.equal((await request('/api/session',{},'192.0.2.1')).status,201);
    assert.equal((await request('/api/session',{},'192.0.2.1')).status,429);
    assert.equal((await request('/api/session',{},'192.0.2.2')).status,trustedProxyIPs?201:429);
  });
});

test('trusted forwarding retains per-account and per-mailbox OTP limits',async()=>{
  await withApp('127.0.0.1',async({request})=>{
    const session=await request('/api/session',{},'192.0.2.1');
    for(let i=0;i<3;i++)assert.equal((await request('/api/email/request',{email:`account${i}@example.com`},`192.0.2.${i+1}`,session.body.token)).status,200);
    assert.equal((await request('/api/email/request',{email:'account3@example.com'},'192.0.2.4',session.body.token)).status,429);
    for(let i=0;i<4;i++){
      const visitor=await request('/api/session',{},`198.51.100.${i+1}`);
      assert.equal((await request('/api/email/request',{email:'same@example.com'},`198.51.100.${i+1}`,visitor.body.token)).status,i===3?429:200);
    }
  });
});

test('TRUSTED_PROXY_IPS environment is explicit and rejects wildcards, CIDRs and hostnames',async()=>{
  const previous=process.env.TRUSTED_PROXY_IPS;
  try{
    for(const invalid of ['*','127.0.0.0/8','localhost'])assert.throws(()=>createApp({dbPath:':memory:',trustedProxyIPs:invalid}),/explicit IP/);
    process.env.TRUSTED_PROXY_IPS='127.0.0.1';
    await withApp(undefined,async({otp})=>{
      for(let i=0;i<10;i++)assert.equal((await otp('192.0.2.1')).status,200);
      assert.equal((await otp('192.0.2.2')).status,200);
    });
  }finally{if(previous===undefined)delete process.env.TRUSTED_PROXY_IPS;else process.env.TRUSTED_PROXY_IPS=previous;}
});
