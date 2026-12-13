import {MIN_DATE,MAX_DATE,validDate,shanghaiToday} from '../shared/date-facts.mjs';

import {normalizePackagingDate} from '../shared/label-date.mjs';

const firstYear=Number(MIN_DATE.slice(0,4)),lastYear=Number(MAX_DATE.slice(0,4));

export function calendarMonth(year,month){
 if(!Number.isInteger(year)||year<firstYear||year>lastYear||!Number.isInteger(month)||month<1||month>12)throw new Error('Invalid calendar month');
 const count=new Date(Date.UTC(year,month,0)).getUTCDate(),prefix=`${year}-${String(month).padStart(2,'0')}-`;
 return {offset:(new Date(Date.UTC(year,month-1,1)).getUTCDay()+6)%7,dates:Array.from({length:count},(_,i)=>prefix+String(i+1).padStart(2,'0'))};
}
export function installDatePicker({doc=document,fields,getToday,context,isEditable}){
 const $=id=>doc.getElementById(id),dialog=$('date-dialog'),year=$('calendar-year'),month=$('calendar-month'),grid=$('calendar-grid');let active=null;
 for(let value=firstYear;value<=lastYear;value++){const option=doc.createElement('option');option.value=String(value);option.textContent=String(value)+'年';year.append(option);}
 for(let value=1;value<=12;value++){const option=doc.createElement('option');option.value=String(value);option.textContent=String(value)+'月';month.append(option);}
 const current=()=>active&&active.key===context()&&isEditable()&&!active.input.disabled;
 function render(){
  const data=calendarMonth(Number(year.value),Number(month.value));grid.replaceChildren();
  for(let i=0;i<data.offset;i++){const blank=doc.createElement('span');blank.setAttribute('aria-hidden','true');grid.append(blank);}
  const focusDate=data.dates.includes(active?.input.value)?active.input.value:data.dates[0];
  for(const date of data.dates){const button=doc.createElement('button');button.type='button';button.tabIndex=date===focusDate?0:-1;button.dataset.date=date;button.textContent=String(Number(date.slice(-2)));button.setAttribute('aria-label',date);button.setAttribute('aria-pressed',String(date===active?.input.value));grid.append(button);}
  $('calendar-previous').disabled=Number(year.value)===firstYear&&month.value==='1';$('calendar-next').disabled=Number(year.value)===lastYear&&month.value==='12';
 }
 function close(restore=true){const prior=active;active=null;if(dialog.open)dialog.close();if(restore&&prior&&prior.key===context()&&isEditable()&&!prior.input.disabled)prior.input.focus({preventScroll:true});}
 function open(input){
  if(!isEditable()||input.disabled)return;close(false);active={input,key:context()};const initial=validDate(input.value)?input.value:validDate(getToday())?getToday():shanghaiToday();
  year.value=initial.slice(0,4);month.value=String(Number(initial.slice(5,7)));$('calendar-manual').value=input.value;$('calendar-error').textContent='';render();dialog.showModal();$('calendar-month').focus();
 }
 function apply(value){if(!current()){close(false);return;}const input=active.input;input.value=value;input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}));close();}
 for(const field of fields){field.button.addEventListener('click',event=>{event.preventDefault();open(field.input);});field.input.addEventListener('click',()=>open(field.input));field.input.addEventListener('keydown',event=>{if(['Enter',' ','ArrowDown'].includes(event.key)){event.preventDefault();open(field.input);}});}
 for(const control of [year,month])control.addEventListener('change',render);
 for(const [id,step] of [['calendar-previous',-1],['calendar-next',1]])$(id).addEventListener('click',()=>{const date=new Date(Date.UTC(Number(year.value),Number(month.value)-1+step,1));if(date.getUTCFullYear()<firstYear||date.getUTCFullYear()>lastYear)return;year.value=String(date.getUTCFullYear());month.value=String(date.getUTCMonth()+1);render();});
 grid.addEventListener('click',event=>{const day=event.target.closest('[data-date]');if(day&&validDate(day.dataset.date))apply(day.dataset.date);});
 grid.addEventListener('keydown',event=>{const moves={ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7};if(!(event.key in moves)&&!['Home','End'].includes(event.key))return;const days=[...grid.children].filter(node=>node.dataset.date),index=days.indexOf(event.target);if(index<0)return;event.preventDefault();const next=event.key==='Home'?0:event.key==='End'?days.length-1:Math.max(0,Math.min(days.length-1,index+moves[event.key]));for(const day of days)day.tabIndex=-1;days[next].tabIndex=0;days[next].focus();});
 $('calendar-apply').addEventListener('click',()=>{const raw=$('calendar-manual').value,date=normalizePackagingDate(raw,raw);if(!date){$('calendar-error').textContent='请输入完整有效日期，例如2026-11-05；未修改原日期。';return;}apply(date);});
 $('calendar-clear').addEventListener('click',()=>apply(''));$('calendar-cancel').addEventListener('click',()=>close());
 dialog.addEventListener('cancel',event=>{event.preventDefault();close();});dialog.addEventListener('close',()=>{active=null;});
 return {open,close};
}
