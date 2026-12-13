import test from 'node:test';
import assert from 'node:assert/strict';
import {installKeyboardAvoidance} from '../public/keyboard.js';

class Events {constructor(){this.events=new Map();}addEventListener(name,fn){if(!this.events.has(name))this.events.set(name,new Set());this.events.get(name).add(fn);}removeEventListener(name,fn){this.events.get(name)?.delete(fn);}emit(name,event={}){for(const fn of this.events.get(name)||[])fn(event);}}
function environment({touch=true,width=360}={}){
 const win=new Events(),doc=new Events(),viewport=new Events(),narrow=new Events();
 let id=0;const timers=new Map(),scrolls=[],native=new Map(),properties=new Map();
 Object.assign(win,{innerWidth:width,innerHeight:800,navigator:{maxTouchPoints:touch?1:0},visualViewport:viewport,setTimeout(fn,ms){timers.set(++id,{fn,ms});return id;},clearTimeout(key){timers.delete(key);},getComputedStyle:()=>({fontSize:'16px',overflowY:'visible'}),scrollBy(options){scrolls.push(options.top);}});
 Object.assign(viewport,{height:800,width,offsetTop:0,scale:1});narrow.matches=width<=900;win.matchMedia=query=>query.includes('max-width')?narrow:{matches:touch};
 const nav={hidden:false,inert:false,attributes:new Map(),setAttribute(k,v){this.attributes.set(k,v);},removeAttribute(k){this.attributes.delete(k);},getAttribute(k){return this.attributes.get(k)??null;}};
 doc.documentElement={dataset:{},style:{setProperty(k,v){properties.set(k,v);},removeProperty(k){properties.delete(k);}}};doc.querySelector=()=>nav;doc.activeElement=null;
 const keyboard={async addListener(name,fn){native.set(name,fn);return {remove:async()=>native.delete(name)};}};
 function field(type='email',top=600,bottom=644,buttonBottom=708){const button={getBoundingClientRect:()=>({top:buttonBottom-44,bottom:buttonBottom,height:44})},form={querySelector:()=>button};return {tagName:'INPUT',type,disabled:false,readOnly:false,isConnected:true,parentElement:null,closest:selector=>selector==='form'?form:null,getBoundingClientRect:()=>({top,bottom,height:bottom-top})};}
 function focus(target){const previous=doc.activeElement;doc.activeElement=target;if(previous)doc.emit('focusout',{target:previous,relatedTarget:target});if(target)doc.emit('focusin',{target});}
 function flush(){const pending=[...timers.values()];timers.clear();for(const task of pending)task.fn();}
 return {win,doc,viewport,narrow,nav,keyboard,native,scrolls,properties,field,focus,flush,timers};
}

test('mobile email focus and visual keyboard hide every bottom-navigation entry, then restore while input stays focused',()=>{
 const e=environment();const control=installKeyboardAvoidance(e);e.focus(e.field());e.viewport.height=480;e.viewport.emit('resize');e.flush();
 assert.equal(e.nav.hidden,true,'keyboard must remove the fixed bottom navigation');assert.equal(e.nav.inert,true);
 e.viewport.height=800;e.viewport.emit('resize');e.flush();assert.equal(e.nav.hidden,false,'keyboard closing must restore even without blur');control.destroy();
});

test('email and verification controls scroll into the visible area without a hardcoded keyboard offset',()=>{
 const e=environment();const control=installKeyboardAvoidance(e);e.focus(e.field('email',600,644,708));e.viewport.height=480;e.viewport.emit('resize');e.flush();
 // Visible bottom 480 - one 16px text line = 464; submit bottom 708 needs 244px.
 assert.deepEqual(e.scrolls,[244]);assert.equal(e.properties.get('--keyboard-viewport-height'),'480px');
 e.focus(e.field('text',100,144,208));e.flush();assert.deepEqual(e.scrolls,[244],'already visible verification input must not jump');control.destroy();
});
test('switching email to code keeps navigation hidden; blur restores after the keyboard settles',()=>{
 const e=environment();const control=installKeyboardAvoidance(e);e.focus(e.field());e.viewport.height=480;e.viewport.emit('resize');e.flush();
 e.focus(e.field('text',200,244,308));assert.equal(e.nav.hidden,true);e.flush();assert.equal(e.nav.hidden,true);
 e.focus(null);assert.equal(e.nav.hidden,true);e.viewport.height=800;e.viewport.emit('resize');e.flush();assert.equal(e.nav.hidden,false);control.destroy();
});
test('Android IME events hide/restore even when visualViewport does not resize, without double subtracting a resized WebView',async()=>{
 const e=environment({touch:false});const control=installKeyboardAvoidance({...e,isNative:true});for(let i=0;i<4;i++)await Promise.resolve();
 e.focus(e.field());e.native.get('keyboardWillShow')({keyboardHeight:300});e.flush();assert.equal(e.nav.hidden,true);assert.equal(e.properties.get('--keyboard-viewport-height'),'500px');
 e.win.innerHeight=500;e.viewport.height=500;e.viewport.emit('resize');e.flush();assert.equal(e.properties.get('--keyboard-viewport-height'),'500px');
 e.win.innerHeight=800;e.viewport.height=800;e.native.get('keyboardDidHide')();e.flush();assert.equal(e.nav.hidden,false);control.destroy();await Promise.resolve();assert.equal(e.native.size,0);
});
test('desktop and narrow desktop hardware-keyboard input retain normal navigation',()=>{
 for(const options of [{width:1280,touch:true},{width:360,touch:false}]){const e=environment(options);const control=installKeyboardAvoidance(e);e.focus(e.field());e.viewport.height=450;e.viewport.emit('resize');e.flush();assert.equal(e.nav.hidden,false);assert.deepEqual(e.scrolls,[]);control.destroy();}
});
test('small browser chrome changes, pinch zoom and ordinary scrolling are not keyboard signals',()=>{
 const e=environment();const control=installKeyboardAvoidance(e);e.viewport.height=730;e.viewport.emit('resize');assert.equal(e.nav.hidden,false);
 e.viewport.scale=2;e.viewport.height=365;e.viewport.emit('resize');assert.equal(e.nav.hidden,false);
 e.viewport.scale=1;e.viewport.height=800;e.viewport.emit('resize');e.focus(e.field());e.viewport.height=480;e.viewport.emit('resize');e.flush();const count=e.scrolls.length;e.viewport.offsetTop=20;e.viewport.emit('scroll');e.flush();assert.equal(e.scrolls.length,count,'manual scrolling must not snap back to input');control.destroy();
});
test('page restored while an input already has keyboard focus can detect dismissal without blur',()=>{
 const e=environment();e.doc.activeElement=e.field();e.viewport.height=480;e.win.innerHeight=480;const control=installKeyboardAvoidance(e);assert.equal(e.nav.hidden,true);
 e.viewport.height=800;e.win.innerHeight=800;e.viewport.emit('resize');e.flush();assert.equal(e.nav.hidden,false);control.destroy();
});
test('food form scrolls the modal, prioritizes its field over a distant save button and respects viewport panning',()=>{
 const e=environment(),modalScroll=[];const modal={parentElement:null,scrollHeight:1600,clientHeight:480,scrollBy:options=>modalScroll.push(options.top)};
 e.win.getComputedStyle=node=>node===modal?{overflowY:'auto'}:{fontSize:'16px',overflowY:'visible'};
 const input=e.field('text',650,694,1500);input.parentElement=modal;const control=installKeyboardAvoidance(e);e.focus(input);e.viewport.height=480;e.viewport.offsetTop=100;e.viewport.emit('resize');e.flush();
 assert.deepEqual(modalScroll,[130]);assert.deepEqual(e.scrolls,[]);assert.equal(e.properties.get('--keyboard-viewport-top'),'100px');control.destroy();
});
test('rotation resets geometry and cleanup removes all handlers and stale native registrations',async()=>{
 const e=environment();const control=installKeyboardAvoidance({...e,isNative:true});control.destroy();for(let i=0;i<6;i++)await Promise.resolve();assert.equal(e.native.size,0);assert.equal(e.doc.events.get('focusin').size,0);assert.equal(e.viewport.events.get('resize').size,0);assert.equal(e.doc.documentElement.dataset.keyboard,undefined);
 const next=installKeyboardAvoidance(e);e.win.innerWidth=800;e.win.innerHeight=360;e.viewport.height=360;e.viewport.emit('resize');e.win.emit('orientationchange');e.flush();assert.equal(e.nav.hidden,false);next.destroy();
});
test('native hide/show during field switching is coalesced and does not briefly restore the dock',async()=>{
 const e=environment();const control=installKeyboardAvoidance({...e,isNative:true});for(let i=0;i<4;i++)await Promise.resolve();e.focus(e.field());e.native.get('keyboardDidShow')({keyboardHeight:300});e.flush();
 e.native.get('keyboardDidHide')();assert.equal(e.nav.hidden,true);e.focus(e.field('text',100,144,208));e.native.get('keyboardWillShow')({keyboardHeight:280});e.flush();assert.equal(e.nav.hidden,true);control.destroy();
});
test('background and page teardown restore hidden controls without leaving subscriptions behind',async()=>{
 const e=environment();const control=installKeyboardAvoidance(e);e.focus(e.field());e.viewport.height=480;e.viewport.emit('resize');e.flush();assert.equal(e.nav.hidden,true);
 e.doc.visibilityState='hidden';e.doc.emit('visibilitychange');assert.equal(e.nav.hidden,false);e.doc.visibilityState='visible';e.viewport.height=800;e.doc.emit('visibilitychange');e.flush();assert.equal(e.nav.hidden,false);
 e.win.emit('pagehide',{persisted:false});assert.equal(e.doc.events.get('focusin').size,0);assert.equal(e.doc.documentElement.dataset.keyboard,undefined);control.destroy();
});
test('late Android show events while backgrounded cannot leave the dock hidden on resume',async()=>{
 const e=environment();const control=installKeyboardAvoidance({...e,isNative:true});for(let i=0;i<4;i++)await Promise.resolve();e.focus(e.field());e.native.get('keyboardDidShow')({keyboardHeight:300});e.flush();
 e.doc.visibilityState='hidden';e.doc.emit('visibilitychange');e.native.get('keyboardDidShow')({keyboardHeight:300});assert.equal(e.nav.hidden,false);
 e.viewport.height=800;e.doc.visibilityState='visible';e.doc.emit('visibilitychange');e.flush();assert.equal(e.nav.hidden,false);control.destroy();
});
test('a fresh verification-field focus re-enables touch fallback after a previous keyboard dismissal',()=>{
 const e=environment();const control=installKeyboardAvoidance(e);e.focus(e.field());e.viewport.height=480;e.viewport.emit('resize');e.flush();e.viewport.height=800;e.viewport.emit('resize');e.flush();assert.equal(e.nav.hidden,false);
 e.focus(e.field('text',100,144,208));assert.equal(e.nav.hidden,true,'old dismissal geometry must not suppress the new focus session');control.destroy();
});
