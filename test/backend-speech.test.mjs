import test from 'node:test';
import assert from 'node:assert/strict';
import {createApp} from '../src/server.mjs';
import {createSpeech,parseAudio} from '../src/speech.mjs';
import {Store} from '../src/store.mjs';

async function server(options,run){const app=createApp({dbPath:':memory:',ai:{configured:false},mailer:{configured:false},...options});await new Promise(r=>app.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+app.address().port;try{await run(origin);}finally{await new Promise(r=>app.close(r));}}
test('compatible speech reaches its own authenticated consent-gated endpoint, never packaging AI',async()=>{
 let calls=0;await server({speech:{configured:true,transcribe:async(body,user)=>{calls++;assert.equal(body.consent,true);assert.ok(user);return {text:'牛奶'};}}},async origin=>{
  const call=(path,body,token)=>fetch(origin+path,{method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(body)});
  assert.equal((await call('/api/speech/transcribe',{consent:true})).status,401);
  const {token}=await (await call('/api/session',{})).json();
  assert.equal((await call('/api/speech/transcribe',{consent:false},token)).status,400);assert.equal(calls,0);
  const response=await call('/api/speech/transcribe',{consent:true,audioDataUrl:'test-audio'},token);
  assert.equal(response.status,200);assert.deepEqual(await response.json(),{text:'牛奶'});assert.equal(calls,1);
 });
});

const wav=()=>{const data=Buffer.alloc(64);data.write('RIFF');data.write('WAVE',8);return 'data:audio/wav;base64,'+data.toString('base64');};
test('speech validates audio, uses Qwen ASR and shares ledger/deduplicates without storing audio',async()=>{
 const store=new Store(':memory:');let calls=0;
 const speech=createSpeech({apiKey:'private-test-key',store,budgetCny:'unlimited',fetch:async(url,options)=>{calls++;assert.equal(url,'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions');const body=JSON.parse(options.body);assert.equal(body.model,'qwen3-asr-flash');assert.equal(body.messages[0].content[0].input_audio.data,wav());assert.equal(body.asr_options.language,'zh');return new Response(JSON.stringify({choices:[{message:{content:'纯牛奶'}}],usage:{prompt_tokens:10,completion_tokens:3}}));}});
 try{await assert.rejects(speech.transcribe({consent:false,audioDataUrl:wav()},'owner'),{code:'SPEECH_CONSENT_REQUIRED'});for(const invalid of ['https://untrusted.test/audio.wav','data:audio/wav;base64,dGVzdA=='])assert.throws(()=>parseAudio(invalid),{code:'INVALID_AUDIO'});
  const [a,b]=await Promise.all([speech.transcribe({consent:true,audioDataUrl:wav()},'owner'),speech.transcribe({consent:true,audioDataUrl:wav()},'owner')]);assert.equal(a.text,'纯牛奶');assert.equal(b.reused,true);assert.equal(calls,1);assert.equal(store.one('SELECT COUNT(*) AS n FROM ai_usage').n,1);assert.equal(store.one('SELECT SUM(reserved) AS n FROM ai_usage').n,.1);
  await speech.transcribe({consent:true,audioDataUrl:wav()},'another-owner');assert.equal(calls,2);
 }finally{store.close();}
});
test('speech provider failures, response limit and budget refusal preserve manual fallback',async()=>{
 for(const kind of ['budget','provider','oversize','empty']){const store=new Store(':memory:');let calls=0;const speech=createSpeech({apiKey:'test',store,budgetCny:kind==='budget'?.01:5,fetch:async()=>{calls++;return kind==='provider'?new Response('',{status:503}):new Response(JSON.stringify({choices:[{message:{content:''}}]}),{headers:kind==='oversize'?{'Content-Length':'70000'}:{}});}});
  try{await assert.rejects(speech.transcribe({consent:true,audioDataUrl:wav()},'u'),{code:kind==='budget'?'AI_BUDGET_EXCEEDED':kind==='empty'?'NO_SPEECH':'SPEECH_UNAVAILABLE'});if(kind==='budget')assert.equal(calls,0);}finally{store.close();}}
});
