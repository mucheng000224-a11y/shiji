import test from 'node:test';
import assert from 'node:assert/strict';
import {createBarcodeScanner} from '../public/barcode-scanner.js';

const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
const flush=async()=>{for(let i=0;i<12;i++)await Promise.resolve();};
function fixture({frames=[],media,formats=['ean_8','upc_a','ean_13','itf'],detect,Detector:override}={}) {
 const timers=new Map(),status=[],values=[],active=[];let next=0,stops=0,cameraCalls=0,detectCalls=0;
 const track={stop(){stops++;},addEventListener(){}};
 const stream={getTracks:()=>[track],getVideoTracks:()=>[track]};
 const video={readyState:4,srcObject:null,play:async()=>{},pause(){}};
 class Detector{static async getSupportedFormats(){return formats;}async detect(){detectCalls++;return detect?detect():frames.shift()||[];}}
 const scanner=createBarcodeScanner({video,Detector:override===null?null:override||Detector,secureContext:true,mediaDevices:{getUserMedia:async constraints=>{cameraCalls++;assert.equal(constraints.audio,false);return media?media():stream;}},onStatus:text=>status.push(text),onActive:value=>active.push(value),setTimeout:(fn,ms)=>{timers.set(++next,{fn,ms});return next;},clearTimeout:id=>timers.delete(id)});
 async function tick(ms=250){const found=[...timers].find(([,timer])=>timer.ms===ms);assert.ok(found,`timer ${ms} exists`);timers.delete(found[0]);await found[1].fn();await flush();}
 return {scanner,status,values,video,stream,timers,active,tick,stops:()=>stops,cameraCalls:()=>cameraCalls,detectCalls:()=>detectCalls,start:(current=()=>true)=>scanner.start({isCurrent:current,onResult:value=>values.push(value)})};
}

test('one valid frame fills a string barcode once and releases the camera before delivering',async()=>{
 const f=fixture({frames:[[{format:'ean_8',rawValue:'00123456'},{format:'ean_8',rawValue:'00123456'}]]});
 await f.start();await flush();
 assert.deepEqual(f.values,['00123456']);assert.equal(f.stops(),1);assert.equal(f.video.srcObject,null);assert.equal(f.scanner.active,false);assert.equal(f.detectCalls(),1);assert.equal(f.timers.size,0);
});

test('all four native formats retain complete strings, and checksum mismatch stays advisory',async()=>{
 for(const [format,rawValue] of [['ean_8','00123456'],['upc_a','001234567890'],['ean_13','0123456789012'],['itf','00012345678901']]){
  const f=fixture({frames:[[{format,rawValue}]]});await f.start();assert.deepEqual(f.values,[rawValue]);assert.equal(f.stops(),1);
 }
});

test('multiple, missing and illegal frames wait without choosing or filling a value',async()=>{
 const f=fixture({frames:[[{format:'ean_8',rawValue:'00123456'},{format:'ean_13',rawValue:'0123456789012'}],[],[{format:'itf',rawValue:'00123456'}],[{format:'ean_8',rawValue:'12345'}],[{format:'ean_13',rawValue:'not-a-code'}],[{format:'ean_8',rawValue:'00123456'}]]});
 await f.start();assert.match(f.status.at(-1),/多个/);assert.deepEqual(f.values,[]);
 await f.tick();assert.match(f.status.at(-1),/暂未/);
 for(let i=0;i<3;i++){await f.tick();assert.match(f.status.at(-1),/不符合/);assert.deepEqual(f.values,[]);}
 await f.tick();assert.deepEqual(f.values,['00123456']);
});

test('unsupported browsers/formats do not request a camera',async()=>{
 for(const options of [{Detector:null},{formats:['qr_code']}]){const f=fixture(options);const support=await f.scanner.availability();assert.equal(support.available,false);await f.start();assert.equal(f.cameraCalls(),0);assert.match(f.status.at(-1),/手动输入/);}
});

test('permission rejection and camera/scan deadlines release resources with clear manual fallback',async()=>{
 const denied=fixture({media:()=>Promise.reject(Object.assign(new Error(),{name:'NotAllowedError'}))});await denied.start();assert.match(denied.status.at(-1),/权限未允许/);assert.equal(denied.scanner.active,false);
 const permission=deferred(),waiting=fixture({media:()=>permission.promise});const opening=waiting.start();await flush();await waiting.tick(15000);assert.match(waiting.status.at(-1),/等待相机超时/);permission.resolve(waiting.stream);await opening;assert.equal(waiting.stops(),1);assert.equal(waiting.video.srcObject,null);
 const empty=fixture();await empty.start();await empty.tick(20000);assert.match(empty.status.at(-1),/扫描超时/);assert.equal(empty.stops(),1);assert.equal(empty.timers.size,0);
});

test('stop while permission or decode is pending prevents late filling and closes acquired tracks',async()=>{
 const permission=deferred(),f=fixture({media:()=>permission.promise});const opening=f.start();await flush();f.scanner.stop('已停止');permission.resolve(f.stream);await opening;assert.deepEqual(f.values,[]);assert.equal(f.stops(),1);
 const decode=deferred(),g=fixture({detect:()=>decode.promise});const reading=g.start();await flush();g.scanner.stop('已停止');decode.resolve([{format:'ean_8',rawValue:'00123456'}]);await reading;assert.deepEqual(g.values,[]);assert.equal(g.stops(),1);assert.equal(g.timers.size,0);
});

test('expired callbacks from a stopped run cannot stop a new camera run',async()=>{
 const f=fixture();await f.start();const oldDeadline=[...f.timers.values()].find(t=>t.ms===20000).fn;f.scanner.stop();await f.start();await oldDeadline();assert.equal(f.scanner.active,true);assert.equal(f.stops(),1);f.scanner.stop();
});

test('device and decode failures stop the camera without returning a barcode',async()=>{
 for(const [name,word] of [['NotFoundError','未找到'],['NotReadableError','占用']]){
  const f=fixture({media:()=>Promise.reject(Object.assign(new Error(),{name}))});await f.start();assert.match(f.status.at(-1),new RegExp(word));assert.equal(f.scanner.active,false);assert.deepEqual(f.values,[]);
 }
 const f=fixture({detect:()=>Promise.reject(new Error('decoder failed'))});await f.start();assert.match(f.status.at(-1),/识别暂时失败/);assert.equal(f.stops(),1);assert.deepEqual(f.values,[]);
});
