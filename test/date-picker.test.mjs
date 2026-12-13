import test from 'node:test';
import assert from 'node:assert/strict';
import {calendarMonth,installDatePicker} from '../public/date-picker.js';
test('calendar stays in its requested month, validates range and accounts for leap days',()=>{
 const feb=calendarMonth(2026,2);assert.equal(feb.offset,6);assert.equal(feb.dates.length,28);assert.equal(feb.dates[0],'2026-02-01');assert.equal(feb.dates.at(-1),'2026-02-28');assert.equal(calendarMonth(2028,2).dates.length,29);assert.throws(()=>calendarMonth(2026,13));
});
function environment(){
 class Node{constructor(){this.value='';this.dataset={};this.children=[];this.events={};this.open=false;this.isConnected=true;this.disabled=false;}addEventListener(n,f){(this.events[n]??=[]).push(f);}emit(n,event={}){for(const f of this.events[n]||[])f({target:this,preventDefault(){},...event});}append(...nodes){this.children.push(...nodes);}replaceChildren(...nodes){this.children=nodes;}setAttribute(){}closest(){return this.dataset.date?this:null;}focus(){this.focused=true;}showModal(){this.open=true;}close(){this.open=false;this.emit('close');}dispatchEvent(e){this.emit(e.type);}}
 const nodes=new Map(),node=id=>{if(!nodes.has(id))nodes.set(id,new Node());return nodes.get(id);},input=new Node(),button=new Node();input.value='2026-11-05';let context='a',editable=true,changes=0;input.addEventListener('input',()=>changes++);
 const picker=installDatePicker({doc:{getElementById:node,createElement:()=>new Node()},fields:[{input,button}],getToday:()=>'2026-10-28',context:()=>context,isEditable:()=>editable});
 return {node,input,button,picker,changes:()=>changes,context:v=>context=v,editable:v=>editable=v};
}
test('date selection, cancel and reopen use one active control and stale editors cannot receive a date',()=>{
 const e=environment();e.button.emit('click');assert.equal(e.node('date-dialog').open,true);assert.equal(e.node('calendar-month').value,'11');const day=e.node('calendar-grid').children.find(n=>n.dataset.date==='2026-11-06');e.node('calendar-grid').emit('click',{target:day});assert.equal(e.input.value,'2026-11-06');assert.equal(e.changes(),1);assert.equal(e.node('date-dialog').open,false);
 e.button.emit('click');e.node('calendar-cancel').emit('click');assert.equal(e.input.value,'2026-11-06');e.button.emit('click');e.context('b');e.node('calendar-grid').emit('click',{target:day});assert.equal(e.input.value,'2026-11-06');assert.equal(e.changes(),1);
});
test('manual invalid dates remain in picker for correction and clearing is explicit',()=>{
 const e=environment();e.button.emit('click');e.node('calendar-manual').value='20260230';e.node('calendar-apply').emit('click');assert.equal(e.input.value,'2026-11-05');assert.equal(e.node('date-dialog').open,true);assert.match(e.node('calendar-error').textContent,/完整|有效/);
 e.node('calendar-manual').value='20261109';e.node('calendar-apply').emit('click');assert.equal(e.input.value,'2026-11-09');e.button.emit('click');e.node('calendar-clear').emit('click');assert.equal(e.input.value,'');
});
