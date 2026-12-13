import test from 'node:test';
import assert from 'node:assert/strict';
import {createVoiceInput} from '../public/speech.js';

function clock(){let id=0;const timers=new Map();return {timers,setTimeout:(fn,ms)=>{timers.set(++id,{fn,ms});return id;},clearTimeout:key=>timers.delete(key),run(ms){const entry=[...timers].find(([,t])=>t.ms===ms);assert.ok(entry,`missing ${ms} timer`);timers.delete(entry[0]);entry[1].fn();}};}
function recognition(){const sessions=[];class Recognition{constructor(){sessions.push(this);}start(){this.starts=(this.starts||0)+1;}abort(){this.aborted=(this.aborted||0)+1;}}return {sessions,Recognition};}
function result(text,isFinal=true){return {resultIndex:0,results:[Object.assign([{transcript:text}],{isFinal})]};}
test('voice input starts only with informed consent, emits editable final text once and releases audio',()=>{
 const fake=recognition(),states=[],texts=[],time=clock();const input=createVoiceInput({getRecognition:()=>fake.Recognition,secureContext:true,onState:s=>states.push(s),...time});
 input.start({consent:false,onResult:t=>texts.push(t)});assert.equal(fake.sessions.length,0);
 input.start({consent:true,onResult:t=>texts.push(t)});const session=fake.sessions[0];assert.equal(session.lang,'zh-CN');session.onstart();session.onresult(result('牛奶',false));assert.equal(texts.length,0);session.onspeechend();session.onresult(result('原味牛奶'));session.onresult(result('重复结果'));
 assert.deepEqual(texts,['原味牛奶']);assert.ok(session.aborted);assert.equal(input.active,false);assert.deepEqual(states.slice(-4).map(s=>s.phase),['listening','recognizing','processing','complete']);assert.equal(time.timers.size,0);
});
test('voice unsupported, insecure context and denied permissions never fill fields',()=>{
 for(const config of [{getRecognition:()=>undefined,secureContext:true},{getRecognition:()=>{throw Error('not queried on insecure origin');},secureContext:false}]){const states=[];const input=createVoiceInput({...config,onState:s=>states.push(s)});input.start({consent:true,onResult:()=>assert.fail('unexpected text')});assert.equal(input.active,false);assert.equal(states.at(-1).phase,'unsupported');}
 for(const error of ['not-allowed','service-not-allowed','audio-capture','network','no-speech','language-not-supported','unknown']){const fake=recognition(),states=[],time=clock();const input=createVoiceInput({getRecognition:()=>fake.Recognition,secureContext:true,onState:s=>states.push(s),...time});input.start({consent:true,onResult:()=>assert.fail('unexpected text')});fake.sessions[0].onerror({error});assert.equal(states.at(-1).phase,'error');assert.ok(fake.sessions[0].aborted);assert.equal(time.timers.size,0);}
});
test('voice cancellation, context change and replacement reject late results',()=>{
 const fake=recognition(),texts=[],time=clock();let current=true;const input=createVoiceInput({getRecognition:()=>fake.Recognition,secureContext:true,...time});input.start({consent:true,isCurrent:()=>current,onResult:t=>texts.push(t)});const old=fake.sessions[0];input.stop();old.onresult(result('迟到'));assert.deepEqual(texts,[]);
 input.start({consent:true,isCurrent:()=>current,onResult:t=>texts.push(t)});current=false;fake.sessions[1].onresult(result('旧账号'));assert.deepEqual(texts,[]);assert.equal(input.active,false);assert.ok(fake.sessions[1].aborted);
 current=true;input.start({consent:true,onResult:t=>texts.push(t)});old.onerror({error:'network'});assert.equal(input.active,true);input.stop();assert.equal(time.timers.size,0);
});
test('voice deadlines release the microphone at startup, listening and processing',()=>{
 for(const phase of ['startup','listening','processing']){const fake=recognition(),time=clock(),states=[];const input=createVoiceInput({getRecognition:()=>fake.Recognition,secureContext:true,onState:s=>states.push(s),...time});input.start({consent:true});if(phase!=='startup')fake.sessions[0].onstart();if(phase==='processing')fake.sessions[0].onspeechend();time.run({startup:12000,listening:30000,processing:15000}[phase]);assert.equal(states.at(-1).phase,'error');assert.equal(input.active,false);assert.ok(fake.sessions[0].aborted);}
});

test('Android recognition works without a browser SpeechRecognition implementation',()=>{
 const fake=recognition(),texts=[],states=[],time=clock();
 const input=createVoiceInput({getRecognition:()=>undefined,nativeRecognition:()=>fake.Recognition,secureContext:false,onState:s=>states.push(s),...time});
 input.start({consent:true,onResult:t=>texts.push(t)});
 assert.equal(fake.sessions.length,1,'Android must reach the native microphone recognizer rather than unsupported WebView');
 fake.sessions[0].onstart();fake.sessions[0].onresult(result('纯牛奶'));
 assert.deepEqual(texts,['纯牛奶']);assert.equal(states.at(-1).phase,'complete');
});
