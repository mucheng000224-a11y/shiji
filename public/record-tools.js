import {resolveExpiryFacts,dateConflict,validDate} from '../shared/date-facts.mjs';
import {categoryNames} from '../shared/item-fields.mjs';
import {planNotifications} from './native-planner.js';

export function previewDate(value){
 const {expiryDate,expirySource}=resolveExpiryFacts(value);
 const error=dateConflict({...value,expiryDate});
 if(error)return {error,text:error};
 if(expirySource!=='computed'||!expiryDate)return null;
 const {unit,value:n}=value.shelfLife;
 return {text:'生产日期 '+value.productionDate+' + '+n+({days:' 天',months:' 个月',years:' 年'}[unit])+' → '+expiryDate+'（系统推算，请核对起算方式）'};
}
export function openingText(item){
 if(!item.openedAt)return '';
 if(item.openedQuantity==null)return item.quantity>1?'已开封 · 份数待核对':'已开封';
 const remaining=Math.round((item.quantity-item.openedQuantity)*100)/100;
 return remaining>0?item.openedQuantity+' '+item.unit+'已开 · '+remaining+' '+item.unit+'未开':'已开封';
}
export function upcomingText(items,settings,user,enabled,now){
 if(!user||!settings.enabled&&!enabled)return '未开启提醒渠道。准时送达情况需在设备或收件箱确认。';
 const list=planNotifications({accountId:user.id,items,settings:{...settings,enabled:true},now});
 return list.length?'下次预计 '+list[0].extra.date+' '+settings.time+'（北京时间） · 以同步后的库存为准':'未来 30 天暂无待安排的日期提醒。';
}
export function recordTools({$,element,action,open,close,context,current,error}){
 let sequence=0;
 const evidence=$('photo-evidence'),report=$('report-body');
 function showEvidence(groups,photos){
  evidence.replaceChildren();evidence.hidden=true;
  if(!Array.isArray(groups)||groups.length!==photos.length)return;
  groups.forEach((fields,index)=>{
   const lines=Object.entries({production:'生产',life:'保质期',expiry:'到期',quantity:'数量'}).filter(([key])=>fields?.[key]);
   if(!lines.length)return;
   const photo=photos[index];
   const button=action('',()=>{
     if(photo.preview||photo.imageDataUrl){
      $('source-photo').src=photo.preview||photo.imageDataUrl;
      $('source-text').textContent=lines.map(([key,name])=>name+' · '+fields[key]).join(' / ');
      open('source-dialog');
     }else{$('editor-photos').open=true;$('editor-photos').scrollIntoView({block:'nearest'});}
   },'proof-row');
   button.append(element('strong','','照片 '+(index+1)),element('span','',lines.map(([key,name])=>name+' · '+fields[key]).join(' / ')));
   evidence.append(button);evidence.hidden=false;
  });
  if(!evidence.hidden)evidence.append(action('补拍或从相册追加',()=>{$('editor-photos').open=true;$('editor-photos').scrollIntoView({block:'start'});},'text-button'));
 }
 async function load(month){
  const owner=context(),request=++sequence;
  const valid=()=>current(owner)&&request===sequence&&$('report-dialog').open;
  report.replaceChildren(element('p','help-text','正在读取本月记录…'));
  if(!validDate(month+'-01')){report.textContent='请选择有效月份。';return}
  try{
   const {report:r}=await owner.client.request('/api/items/report?month='+month);
   if(!valid())return;
   const rows=element('dl','report-list');
   const add=(label,value)=>rows.append(element('dt','',label),element('dd','',value));
   const summary=element('div','report-summary');
   if(r.added){
     const complete=r.added-r.pending;
     const progress=element('progress');
     progress.max=r.added;progress.value=complete;
     progress.setAttribute('aria-label','新增记录中有完整日期的比例');
     summary.append(element('strong','',complete+' / '+r.added+' 条新增记录有完整日期'),progress);
   }else{
     summary.textContent=r.consumed||r.discarded?'本月没有新增记录，以下为先前入库的食品。':'这个月还没有新增或归档记录。';
   }
   add('新增记录',r.added+' 条');
   if(r.added)add('其中日期待补',r.pending+' 条');
   add('已吃完',r.consumed+' 条');
   if(r.consumed)add(r.daysBefore?'其中在到期前 '+r.daysBefore+' 天内或当天用完':'其中在到期当天用完',r.near+' 条');
   add('已丢弃',r.discarded+' 条');
   for(const [key,n] of Object.entries(r.forgotten))add('忘记使用 · '+categoryNames[key],n+' 条');
   report.replaceChildren(summary,rows,element('p','help-text','按北京时间分别统计入库和归档。每条记录只计一次使用结果，恢复或移除后更新。'));
  }catch(e){if(valid())report.replaceChildren(element('p','form-error',error(e)),action('重试',()=>load(month)))}
 }
 $('report-month').addEventListener('change',()=>load($('report-month').value));
 $('source-dialog').addEventListener('close',()=>{$('source-photo').removeAttribute('src');$('source-text').textContent=''});
 return {showEvidence,showReport(today){$('report-month').value=today.slice(0,7);open('report-dialog');void load($('report-month').value)},
 reset(){sequence++;report.replaceChildren();showEvidence();for(const id of ['source-dialog','report-dialog'])if($(id).open)close($(id),false)}};
}
