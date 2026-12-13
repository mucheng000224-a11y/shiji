import test from 'node:test';
import assert from 'node:assert/strict';
import {ApiClient} from '../public/api.js';

test('default browser fetch retains its required global receiver',async()=>{
  const original=globalThis.fetch;
  globalThis.fetch=async function(){
    assert.equal(this,globalThis,'Window.fetch must be called with the window receiver');
    return Response.json({ok:true});
  };
  try { assert.deepEqual(await new ApiClient().request('/api/health'),{ok:true}); }
  finally { globalThis.fetch=original; }
});
test('private photo uses bearer and returns a blob',async()=>{
  let request;
  const client=new ApiClient({base:'https://food.example',token:'opaque',fetchFn:async(url,init)=>{request={url,init};return new Response('image',{headers:{'Content-Type':'image/png'}});}});
  const photo=await client.photo('private id');
  assert.equal(request.url,'https://food.example/api/items/private%20id/photo');
  assert.equal(request.init.headers.Authorization,'Bearer opaque');
  assert.equal(photo.type,'image/png');
});
test('session expired is explicit and never silently overwrites a private session',async()=>{
  const client=new ApiClient({token:'expired',fetchFn:async()=>new Response(JSON.stringify({error:{code:'UNAUTHORIZED',message:'请重新连接'}}),{status:401})});
  await assert.rejects(client.request('/api/items'),error=>error.status===401&&error.code==='UNAUTHORIZED');
  assert.equal(client.token,'expired');
});
test('session creation is the only unauthenticated API request',async()=>{
  let request;
  const client=new ApiClient({fetchFn:async(url,init)=>{request=init;return Response.json({token:'new-session',user:{id:'one'}});}});
  const session=await client.createSession();
  assert.equal(request.headers.Authorization,undefined);
  assert.equal(client.token,'new-session');
  assert.equal(session.user.id,'one');
});
test('concurrent guest creation shares one request and cannot replace the resulting guest',async()=>{
  const responses=[];
  const client=new ApiClient({fetchFn:()=>new Promise(resolve=>responses.push(resolve))});
  const first=client.createSession();
  const second=client.createSession();
  assert.equal(responses.length,1,'only one guest account may be created for this client');
  responses[0](Response.json({token:'guest-a',user:{id:'a'}}));
  assert.equal((await first).user.id,'a');
  assert.equal((await second).user.id,'a');
  assert.equal(client.token,'guest-a');
});
test('failed guest creation can be retried',async()=>{
  let calls=0;
  const client=new ApiClient({fetchFn:async()=>++calls===1?Response.json({error:{message:'retry'}},{status:503}):Response.json({token:'guest-b',user:{id:'b'}})});
  await assert.rejects(client.createSession(),/retry/);
  assert.equal((await client.createSession()).user.id,'b');
});

test('already cancelled requests never send private data',async()=>{
  const controller=new AbortController();controller.abort();
  const client=new ApiClient({token:'private',fetchFn:async()=>assert.fail('cancelled request must not be sent')});
  await assert.rejects(client.request('/api/identify',{method:'POST',body:{imageDataUrl:'private'},signal:controller.signal}),error=>error.name==='AbortError'&&error.code==='CANCELLED');
});

test('caller cancellation aborts the transport with an explicit cancellation error and removes its listener',async()=>{
  const controller=new AbortController();let transportSignal,added=0,removed=0;
  const add=controller.signal.addEventListener.bind(controller.signal),remove=controller.signal.removeEventListener.bind(controller.signal);
  controller.signal.addEventListener=(...args)=>{added++;return add(...args);};controller.signal.removeEventListener=(...args)=>{removed++;return remove(...args);};
  const client=new ApiClient({fetchFn:async(url,{signal})=>{transportSignal=signal;return new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));}});
  const pending=client.request('/api/identify',{signal:controller.signal});controller.abort();
  assert.equal(transportSignal.aborted,true);
  await assert.rejects(pending,error=>error.name==='AbortError'&&error.code==='CANCELLED');
  assert.equal(transportSignal.aborted,true);assert.equal(added,1);assert.equal(removed,1);
});

test('cancellation during response decoding stays cancellation instead of a malformed-response error',async()=>{
  const controller=new AbortController();
  const client=new ApiClient({fetchFn:async()=>({ok:true,json:async()=>{controller.abort();throw new Error('body aborted');}})});
  await assert.rejects(client.request('/api/items',{signal:controller.signal}),error=>error.name==='AbortError'&&error.code==='CANCELLED');
});

test('request timeouts remain bounded without AbortSignal.any and release their timers',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  for(const [path,milliseconds] of [['/api/items',20000],['/api/identify',65000]]){
    let signal;
    const client=new ApiClient({fetchFn:async(url,options)=>{signal=options.signal;return new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));}});
    const pending=client.request(path);t.mock.timers.tick(milliseconds-1);assert.equal(signal.aborted,false);t.mock.timers.tick(1);assert.equal(signal.aborted,true);
    await assert.rejects(pending,error=>error.code==='TIMEOUT'&&error.code!=='CANCELLED');assert.equal(signal.aborted,true);
  }
  let completedSignal;
  const client=new ApiClient({fetchFn:async(url,{signal})=>{completedSignal=signal;return Response.json({ok:true});}});
  assert.deepEqual(await client.request('/api/items'),{ok:true});t.mock.timers.tick(65000);assert.equal(completedSignal.aborted,false);
});
