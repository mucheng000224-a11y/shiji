/*! @capacitor/keyboard 8.0.6
Copyright 2020-present Ionic
https://ionic.io

MIT License

Permission is hereby granted, free of charge, to any person obtaining
a copy of this software and associated documentation files (the
"Software"), to deal in the Software without restriction, including
without limitation the rights to use, copy, modify, merge, publish,
distribute, sublicense, and/or sell copies of the Software, and to
permit persons to whom the Software is furnished to do so, subject to
the following conditions:

The above copyright notice and this permission notice shall be
included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE
LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION
OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION
WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
*/
import { Capacitor } from '@capacitor/core';
import { Keyboard } from '@capacitor/keyboard';

const textField=node=>node&&!node.disabled&&!node.readOnly&&
 (node.isContentEditable||node.tagName==='TEXTAREA'||node.tagName==='INPUT'&&!['hidden','checkbox','radio','file','button','submit','reset','image','color','range','date','datetime-local','month','week','time'].includes(node.type));

// Real viewport/IME signals own visibility; focus is only a touch-device fallback.
export function installKeyboardAvoidance({win=window,doc=document,keyboard=Keyboard,isNative=Capacitor.getPlatform()==='android'}={}){
 const root=doc.documentElement,nav=doc.querySelector('.mobile-nav'),viewport=win.visualViewport;
 const narrow=win.matchMedia('(max-width: 900px)'),touch=isNative||win.navigator?.maxTouchPoints>0||win.matchMedia('(any-pointer: coarse)').matches;
 const initial={hidden:nav?.hidden,inert:nav?.inert,aria:nav?.getAttribute('aria-hidden')};
 const listeners=[],nativeListeners=[];let destroyed=false,open=false,blurTimer,revealTimer,hideTimer;
 const measure=()=>({width:win.innerWidth,height:win.innerHeight,visualHeight:viewport?.height||win.innerHeight,top:viewport?.offsetTop||0,scale:viewport?.scale||1});
 let baseline=measure(),trustedBaseline=!textField(doc.activeElement),lastField=null,suppressed=false,geometryOpen=false,geometrySeen=false,nativeVisible=null,nativeHeight=0;
 const listen=(target,event,fn)=>{target?.addEventListener?.(event,fn);listeners.push(()=>target?.removeEventListener?.(event,fn));};

 function bounds(){
  const m=measure();let bottom=m.top+m.visualHeight;
  // A resized WebView has already lost the IME height: never subtract it twice.
  if(nativeVisible&&nativeHeight>0&&trustedBaseline)bottom=Math.min(bottom,baseline.height-nativeHeight);
  const padding=parseFloat(win.getComputedStyle(root).fontSize)||16;
  return {top:m.top+padding,bottom:Math.max(m.top+padding,bottom-padding),height:Math.max(1,bottom-m.top),offset:m.top};
 }
 function reveal(){
  if(destroyed||!open)return;const field=doc.activeElement;if(!textField(field)||!field.isConnected)return;
  const visible=bounds(),rect=field.getBoundingClientRect();let top=rect.top,bottom=rect.bottom;
  // A sticky title can cover a focused control even when it intersects the viewport.
  // Only bring the submit button along if both fit below the title.
  const header=field.closest('dialog')?.querySelector('.dialog-header');
  if(header&&['sticky','fixed'].includes(win.getComputedStyle(header).position)){
   visible.top=Math.max(visible.top,header.getBoundingClientRect().bottom+8);
  }
  const submit=field.closest('form')?.querySelector('button[type="submit"]:not([disabled])');
  if(submit){const button=submit.getBoundingClientRect();if(button.top>=top&&button.bottom-top<=visible.bottom-visible.top)bottom=Math.max(bottom,button.bottom);}
  const delta=top<visible.top?top-visible.top:bottom>visible.bottom?Math.min(bottom-visible.bottom,top-visible.top):0;
  if(Math.abs(delta)<1)return;
  for(let parent=field.parentElement;parent&&parent!==doc.body&&parent!==root;parent=parent.parentElement){
   if(/auto|scroll/.test(win.getComputedStyle(parent).overflowY)&&parent.scrollHeight>parent.clientHeight+1){parent.scrollBy({top:delta,behavior:'instant'});return;}
  }
  win.scrollBy({top:delta,behavior:'instant'});
 }
 function settle(){win.clearTimeout(revealTimer);revealTimer=win.setTimeout(reveal,120);}
 function refresh({scroll=true,reset=false}={}){
  if(destroyed)return;const m=measure(),field=textField(doc.activeElement)?doc.activeElement:null;
  if(reset||Math.abs(m.width-baseline.width)>baseline.width*.2){baseline=m;trustedBaseline=!field;geometryOpen=false;geometrySeen=false;}
  const zoom=Math.abs(m.scale-1)>.05,loss=(baseline.visualHeight-m.visualHeight)/Math.max(1,baseline.visualHeight);
  if(!trustedBaseline&&open&&nativeVisible===null&&!zoom&&m.visualHeight>baseline.visualHeight*1.18){suppressed=true;geometrySeen=false;geometryOpen=false;baseline=m;trustedBaseline=true;}
  if(!zoom&&(field||open)&&loss>=.18){geometryOpen=true;geometrySeen=true;}
  else if(zoom||loss<=.1){if(geometrySeen&&!zoom)suppressed=true;geometryOpen=false;}
  open=!!(narrow.matches&&touch&&(nativeVisible===null?(geometryOpen||field&&!suppressed):nativeVisible));
  root.dataset.keyboard=open?'open':'closed';
  if(nav){nav.hidden=open||!!initial.hidden;nav.inert=open||!!initial.inert;if(open)nav.setAttribute('aria-hidden','true');else if(initial.aria===null)nav.removeAttribute('aria-hidden');else nav.setAttribute('aria-hidden',initial.aria);}
  if(open){const visible=bounds();root.style.setProperty('--keyboard-viewport-height',`${visible.height}px`);root.style.setProperty('--keyboard-viewport-top',`${visible.offset}px`);if(scroll)settle();}
  else{win.clearTimeout(revealTimer);root.style.removeProperty('--keyboard-viewport-height');root.style.removeProperty('--keyboard-viewport-top');if(!field||nativeVisible===false){baseline=m;trustedBaseline=true;geometrySeen=false;}}
 }
 function focus(){
  win.clearTimeout(blurTimer);const field=textField(doc.activeElement)?doc.activeElement:null;
  if(field&&field!==lastField){suppressed=false;geometrySeen=false;if(nativeVisible===false)nativeVisible=null;}
  lastField=field;refresh();
 }
 listen(doc,'focusin',focus);
 listen(doc,'focusout',()=>{win.clearTimeout(blurTimer);blurTimer=win.setTimeout(()=>{lastField=textField(doc.activeElement)?doc.activeElement:null;refresh();},120);});
 listen(viewport,'resize',()=>refresh());
 // Do not pull the user back to the input while they deliberately scroll.
 listen(viewport,'scroll',()=>refresh({scroll:false}));
 listen(win,'resize',()=>refresh());listen(win,'orientationchange',()=>refresh({reset:true}));listen(narrow,'change',()=>refresh({reset:true}));
 listen(win,'pageshow',()=>refresh({reset:true}));
 listen(win,'pagehide',event=>{if(!event.persisted)destroy();});
 listen(doc,'visibilitychange',()=>{if(doc.visibilityState==='hidden'){nativeVisible=null;nativeHeight=0;suppressed=true;geometryOpen=false;geometrySeen=false;win.clearTimeout(hideTimer);refresh({scroll:false,reset:true});}else refresh({scroll:false,reset:true});});
 if(isNative){
  const show=info=>{if(doc.visibilityState==='hidden')return;win.clearTimeout(hideTimer);nativeVisible=true;nativeHeight=Math.max(0,Number(info?.keyboardHeight)||0);refresh();};
  const hide=()=>{win.clearTimeout(revealTimer);win.clearTimeout(hideTimer);hideTimer=win.setTimeout(()=>{nativeVisible=false;nativeHeight=0;suppressed=true;geometryOpen=false;geometrySeen=false;refresh({scroll:false});},120);};
  for(const [event,fn] of [['keyboardWillShow',show],['keyboardDidShow',show],['keyboardDidHide',hide]]){
   Promise.resolve().then(()=>keyboard.addListener(event,fn)).then(handle=>{if(destroyed)handle.remove().catch(()=>{});else nativeListeners.push(handle);}).catch(()=>{});
  }
 }
 refresh({scroll:false});
 function destroy(){if(destroyed)return;destroyed=true;win.clearTimeout(blurTimer);win.clearTimeout(revealTimer);win.clearTimeout(hideTimer);for(const remove of listeners)remove();for(const handle of nativeListeners)handle.remove().catch(()=>{});delete root.dataset.keyboard;root.style.removeProperty('--keyboard-viewport-height');root.style.removeProperty('--keyboard-viewport-top');if(nav){nav.hidden=initial.hidden;nav.inert=initial.inert;if(initial.aria===null)nav.removeAttribute('aria-hidden');else nav.setAttribute('aria-hidden',initial.aria);}}
 return {refresh,destroy};
}
