import test from 'node:test';
import assert from 'node:assert/strict';
import {createRecordedSpeech} from '../public/recorded-speech.js';
import {createNativeRecognition} from '../public/native-speech.js';

const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
function setup(overrides={}){
 const sessions=[],states=[],results=[],calls=[];let stopped=0;
 const stream={getTracks:()=>[{stop(){stopped++;}}]};
 class Recorder {static isTypeSupported(type){return type.startsWith('audio/webm');}constructor(){this.state='inactive';sessions.push(this);}start(){this.state='recording';}stop(){this.state='inactive';this.ondataavailable?.({data:new Blob(['sample'])});this.done=Promise.resolve(this.onstop?.());}}
 const input=createRecordedSpeech({secureContext:true,Recorder,getMedia:async()=>stream,encode:async()=> 'data:audio/webm;base64,dGVzdA==',transcribe:async(body,signal)=>{calls.push({body,signal});return {text:'纯牛奶'};},onState:s=>states.push(s),setTimeout:()=>1,clearTimeout:()=>{},...overrides});
 return {input,stream,sessions,states,results,calls,stopped:()=>stopped,start:options=>input.start({consent:true,onResult:text=>results.push(text),...options})};
}
test('compatible recording requires consent, finishes once and releases microphone before upload',async()=>{
 const s=setup();await s.input.start({consent:false});assert.equal(s.sessions.length,0);await s.start();assert.equal(s.input.phase,'listening');assert.equal(s.calls.length,0);
 s.input.finish();await s.sessions[0].done;assert.equal(s.calls.length,1);assert.equal(s.calls[0].body.consent,true);assert.deepEqual(s.results,['纯牛奶']);assert.equal(s.input.active,false);assert.ok(s.stopped()>0);assert.equal(s.states.at(-1).phase,'complete');
});
test('permission denial and unsupported recording never upload audio',async()=>{
 for(const override of [{getMedia:async()=>{throw Object.assign(Error(),{name:'NotAllowedError'});}},{secureContext:false},{Recorder:undefined}]){const s=setup(override);await s.start();assert.equal(s.calls.length,0);assert.deepEqual(s.results,[]);assert.match(s.states.at(-1).message,/权限被拒绝|无法录音/);}
});
test('cancel during permission, recording or upload discards data and ignores late results',async()=>{
 const media=deferred(),a=setup({getMedia:()=>media.promise});const pending=a.start();a.input.stop();media.resolve(a.stream);await pending;assert.ok(a.stopped());assert.equal(a.sessions.length,0);
 const b=setup();await b.start();b.input.stop();assert.ok(b.stopped());assert.equal(b.calls.length,0);
 const request=deferred(),c=setup({transcribe:()=>request.promise});await c.start();c.input.finish();await Promise.resolve();c.input.stop();request.resolve({text:'迟到文字'});await c.sessions[0].done;assert.deepEqual(c.results,[]);assert.equal(c.input.active,false);
});
test('recording can be restarted; manual field changes prevent upload and overwrite',async()=>{
 let current=true;const s=setup();await s.start({isCurrent:()=>current});current=false;s.input.finish();await s.sessions[0].done;assert.equal(s.calls.length,0);assert.equal(s.input.active,false);
 current=true;await s.start();s.input.finish();await s.sessions[1].done;assert.deepEqual(s.results,['纯牛奶']);
});
test('30 second deadline stops and discards recording without silently uploading',async()=>{
 const timers=new Map();let id=0;const s=setup({setTimeout:(fn,ms)=>{timers.set(++id,{fn,ms});return id;},clearTimeout:key=>timers.delete(key)});await s.start();const deadline=[...timers.values()].find(t=>t.ms===30000);assert.ok(deadline);deadline.fn();assert.equal(s.input.active,false);assert.equal(s.calls.length,0);assert.ok(s.stopped());assert.match(s.states.at(-1).message,/未上传/);
});
test('Android adapter uses OS bridge, filters session events and rejects late permission/result',async()=>{
 const final=deferred(),events=[];let listener,removed=0,stopped=0;
 const plugin={available:async()=>({available:true}),addListener:async(name,fn)=>{listener=fn;return {remove:async()=>{removed++;}};},start:()=>final.promise,stop:async()=>{stopped++;}};
 const Recognition=createNativeRecognition(plugin),r=new Recognition();r.onstart=()=>events.push('listening');r.onresult=e=>events.push(e.results[0][0].transcript);
 const run=r.start();await Promise.resolve();await Promise.resolve();listener({sessionId:'other',phase:'listening'});listener({sessionId:r.sessionId,phase:'listening'});r.abort();final.resolve({text:'旧文字'});await run;
 assert.deepEqual(events,['listening']);assert.ok(removed);assert.equal(stopped,1);
});
