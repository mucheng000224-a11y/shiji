import {calendarMonth} from './date-picker.js';
import {MIN_DATE,MAX_DATE,validDate} from '../shared/date-facts.mjs';

export function nextSevenDays(today) {
  if(!validDate(today))return [];
  const start=Date.parse(today);
  return Array.from({length:7},(_,i)=>new Date(start+i*86400000).toISOString().slice(0,10))
    .filter(day=>day<=MAX_DATE);
}

function adjacentMonth(month,step) {
  const [year,index]=month.split('-').map(Number);
  return new Date(Date.UTC(year,index-1+step,1)).toISOString().slice(0,7);
}

const monthLabel=key=>key.slice(0,4)+' 年 '+Number(key.slice(5))+' 月';
const dayLabel=key=>Number(key.slice(-2))+'日';
const displayCount=n=>n>99?'99+':String(n);

// Date keys are server calendar days. No device-local conversion or client-side
// reminder threshold is applied to the stored packaging facts.
export function createExpiryCalendar({$,element,action,open,close,select}) {
  const dialog=$('expiry-calendar'),week=$('expiry-week'),grid=$('expiry-grid');
  let month='',today='',filter='',byDate=new Map(),pending=0,scoped=false;
  const choose=value=>{
    if(dialog.open)close(dialog,false);
    select(value);
  };
  function dayButton(day,caption,compact) {
    const n=byDate.get(day)||0;
    const button=action('',()=>choose(filter===day?'all':day),'expiry-day');
    button.dataset.day=day;
    button.disabled=!n&&filter!==day;
    button.setAttribute('aria-pressed',String(filter===day));
    if(day===today)button.setAttribute('aria-current','date');
    button.setAttribute('aria-label',day+' 到期 '+n+' 条'+(day===filter?'，再次点击取消筛选':''));
    button.append(element('span','',caption),element('strong','',n?displayCount(n)+(compact||n>99?'':'条'):compact?'–':''));
    return button;
  }

  function showMonth(key) {
    month=key;
    const [year,index]=key.split('-').map(Number);
    const {dates,offset}=calendarMonth(year,index);
    $('expiry-prev').disabled=key===MIN_DATE.slice(0,7);
    $('expiry-next').disabled=key===MAX_DATE.slice(0,7);
    $('expiry-month').textContent=monthLabel(key);
    const days=Array.from({length:offset},()=>element('span'));
    let count=0;
    for(const day of dates){
      count+=byDate.get(day)||0;
      days.push(dayButton(day,String(Number(day.slice(-2))),false));
    }
    grid.replaceChildren(...days);
    $('expiry-summary').textContent=(scoped?'按搜索和位置筛选，':'')+
      (count?'本月有 '+count+' 条到期记录，点日期查看。':'这个月没有到期记录。');
    $('expiry-jump').value='';
  }

  function drawPanel() {
    const months=new Map();
    for(const [date,n] of byDate){
      const key=date.slice(0,7);
      months.set(key,(months.get(key)||0)+n);
    }
    const jump=$('expiry-jump');
    jump.hidden=!months.size;
    const options=[element('option','','跳到有记录的月份')];
    options[0].value='';
    for(const key of Array.from(months.keys()).sort()){
      const option=element('option','',monthLabel(key)+' · '+months.get(key)+' 条');
      option.value=key;
      options.push(option);
    }
    jump.replaceChildren(...options);
    $('expiry-pending').textContent='待确认 '+pending;
    $('expiry-pending').disabled=!pending;
    showMonth(month);
  }

  $('open-calendar').addEventListener('click',()=>{
    open(dialog.id);
    month=(validDate(filter)?filter:today).slice(0,7);
    drawPanel();
  });
  $('expiry-prev').addEventListener('click',()=>showMonth(adjacentMonth(month,-1)));
  $('expiry-next').addEventListener('click',()=>showMonth(adjacentMonth(month,1)));
  $('expiry-jump').addEventListener('change',event=>{if(event.target.value)showMonth(event.target.value);});
  $('expiry-current').addEventListener('click',()=>showMonth(today.slice(0,7)));
  $('expiry-pending').addEventListener('click',()=>choose('unknown'));
  $('expiry-all').addEventListener('click',()=>choose('all'));

  function render(overview,state) {
    ({today,filter}=state);
    scoped=!!state.query.trim()||state.location!=='all';
    byDate=overview.byDate;
    pending=overview.counts.unknown;
    $('expiry-strip').hidden=!overview.total||state.loading||!validDate(today);
    const dates=$('expiry-strip').hidden?[]:nextSevenDays(today);
    week.replaceChildren(...dates.map((day,i)=>dayButton(day,i===0?'今天':i===1?'明天':dayLabel(day),true)));
    if(dialog.open)drawPanel();
  }
  function reset() {
    month=today=filter='';
    pending=0;
    byDate=new Map();
    for(const node of [week,grid,$('expiry-jump'),$('expiry-summary'),$('expiry-month'),$('expiry-pending')])node.replaceChildren();
    $('expiry-strip').hidden=true;
  }
  return {render,reset};
}
