import {validDate,dateConflict,resolveExpiryFacts} from '../shared/date-facts.mjs';
import {categoryNames,locationNames,units,shelfLifeUnits,MAX_NAME_LENGTH,validQuantity,MAX_QUANTITY,MAX_SHELF_LIFE,isActiveItem} from '../shared/item-fields.mjs';
import {classifyBarcode} from '../shared/barcode.mjs';
export {classifyBarcode};
export {categoryNames,locationNames};
export function barcodeIdentity(candidate){
  return {name:String(candidate.name||'').trim().slice(0,MAX_NAME_LENGTH),brand:String(candidate.brand||'').trim().slice(0,MAX_NAME_LENGTH),category:Object.hasOwn(categoryNames,candidate.category)?candidate.category:'other',unit:units.includes(candidate.unit)?candidate.unit:'份'};
}
// Presentation metadata stays in memory and never enters the item payload.
export function editorSources(state) {
  const values=Object.fromEntries(Object.entries(state.fields).map(([field,cell])=>[field,cell.value]));
  const channels={manual:'user','label-ai':'ai','barcode-history':'barcode',saved:'record',default:'default',computed:'ai',supplement:'supplement',voice:'voice'};
  return Object.fromEntries(Object.entries(state.fields).map(([field,cell])=>{
    let channel=channels[cell.origin]||'unknown';
    if(channel==='ai'&&((field==='category'&&cell.value==='other')||(['quantity','unit'].includes(field)&&values.quantity===1&&values.unit==='份'&&!String(values.quantityRaw||'').trim())||(field==='location'&&cell.value==='pantry'&&!String(values.storageHint||'').trim())))channel='default';
    return [field,{channel,dateSource:values.expirySource}];
  }));
}
function reviewSource(field,values,sources) {
  const source=sources[field];if(!source)return field==='expiryDate'?'来源待核对':'';
  if(field==='expiryDate') {
    if(source.channel==='record')return values.expirySource==='computed'?'已有记录 · 系统计算':values.expirySource==='manual'?'已有记录 · 用户确认日期':values.expirySource==='label'?'已有记录':'来源待核对';
    if(source.channel==='user')return '用户填写';
    if(source.channel==='voice')return '语音补充 · 待核对';
    if(values.expirySource==='computed')return '系统计算 · 待核对';
    if(source.channel==='ai'&&values.expirySource==='label'&&String(values.expiryRaw||'').trim())return '包装识别 · 待核对';
    return '来源待核对';
  }
  return {user:'用户填写',ai:'AI 草稿 · 待核对',barcode:'历史同款 · 待核对',record:'已有记录',default:'默认值',supplement:'用户补充',voice:'语音补充 · 待核对'}[source.channel]||'';
}
export function reviewSummary(values,sources={}) {
  const source=field=>reviewSource(field,values,sources);
  const countSource=source('quantity'),unitSource=source('unit');
  const preview=resolveExpiryFacts(values);
  const dateDetail=preview.expirySource==='computed'?'生产日期 + 保质期 · '+values.productionDate+' + '+values.shelfLife.value+({days:' 天',months:' 个月',years:' 年'}[values.shelfLife.unit]):values.expiryPending&&!values.expiryDate?(sources.expiryPending?.channel==='voice'?'语音日期不明确，保持待确认，未选择范围中的某一天。':'包装日期不完整或有冲突，保持待确认，暂不自动计算。'):values.expirySource==='computed'&&values.expiryDate?'依据：生产日期 + 保质期':values.expiryDate&&values.expirySource==='label'&&sources.expiryDate?.channel==='ai'&&values.expiryRaw?`包装原文：${[...values.expiryRaw].slice(0,90).join('')}`:!values.expiryDate&&values.productionDate&&values.shelfLife?.value?'保存时按已填写事实计算；摘要暂不推算日期。':'';
  return [
    {field:'name',label:'食品名称',value:String(values.name||'').trim()||'未填写',source:String(values.name||'').trim()?source('name'):''},
    {field:'expiryDate',label:'到期日期',value:preview.expiryDate||'待确认',source:preview.expirySource==='computed'?(sources.expiryDate?.channel==='record'?'已有记录 · 系统计算':'系统推算 · 待核对'):source('expiryDate'),detail:dateDetail},
    {field:'quantity',label:'数量与单位',value:`${values.quantity??''} ${values.unit||''}`.trim(),source:countSource===unitSource?countSource:[countSource?`数量：${countSource}`:'',unitSource?`单位：${unitSource}`:''].filter(Boolean).join('；')},
    {field:'location',label:'实际存放位置',value:locationNames[values.location]||'待确认',source:source('location')},
  ];
}
function matchesStatus(item, filter) {
  if (filter==='all') return true;
  if (filter==='soon') return ['expired','today','soon'].includes(item.status);
  if (filter==='upcoming') return ['today','soon'].includes(item.status);
  if (filter==='opened') return !!item.openedAt;
  return item.status===(filter==='near'?'soon':filter);
}

export function inventoryPresentation(items,{query='',location='all',filter='all',previewLimit=3}={}) {
  const term=query.trim().toLocaleLowerCase();
  const counts={total:0,upcoming:0,expired:0,opened:0,today:0,near:0,unknown:0,attention:0};
  const visible=[],pending=[],upcoming=[],byDate=new Map();
  const exactDate=validDate(filter);
  let total=0,visibleAttention=0;
  for(const item of items){
    if(!isActiveItem(item))continue;
    total++;
    if(location!=='all'&&item.location!==location)continue;
    if(term&&!`${item.name} ${item.brand||''} ${categoryNames[item.category]||''}`.toLocaleLowerCase().includes(term))continue;
    counts.total++;
    if(item.openedAt)counts.opened++;
    const attention=matchesStatus(item,'soon');
    if(attention)counts.attention++;
    if(item.status==='expired')counts.expired++;
    if(item.status==='today')counts.today++;
    if(item.status==='soon')counts.near++;
    if(item.status==='unknown')counts.unknown++;
    if(matchesStatus(item,'upcoming')){
      counts.upcoming++;
      if(upcoming.length<previewLimit)upcoming.push(item);
    }
    // The calendar and the status tabs share the same search and location scope.
    const dated=item.status!=='unknown'&&!item.expiryPending&&validDate(item.expiryDate);
    if(dated)byDate.set(item.expiryDate,(byDate.get(item.expiryDate)||0)+1);
    if(exactDate?(!dated||item.expiryDate!==filter):!matchesStatus(item,filter))continue;
    if(attention)visibleAttention++;
    (item.status==='unknown'?pending:visible).push(item);
  }
  return {total,counts,byDate,upcoming,visible:visible.concat(pending),visibleAttention};
}

export function filterItems(items,options) {
  return inventoryPresentation(items,{...options,previewLimit:0}).visible;
}
export function validateDraft(input) {
  if(Object.hasOwn(input,'shelfLife')&&!Object.hasOwn(input,'shelfLifeValue'))input={...input,shelfLifeValue:input.shelfLife?.value??'',shelfLifeUnit:input.shelfLife?.unit||'days'};
  const errors=[],errorFields=[];
  function error(field,message){errorFields.push(field);errors.push(message);}
  const value={};
  const barcode=classifyBarcode(input.barcode);
  value.barcode=barcode.value||null;
  if(!['empty','exact'].includes(barcode.mode))error('barcode','条码请填写 8、12、13 或 14 位数字，5 位仅用于查找；也可清空后保存');
  for(const key of ['name','brand','storageHint','openedAdvice']) value[key]=String(input[key]||'').trim();
  for(const key of ['expiryRaw','productionRaw','shelfLifeRaw','quantityRaw']) value[key]=String(input[key]||'');
  value.productionDateRaw=String(input.productionDateRaw??value.productionRaw);
  value.productionRaw=value.productionDateRaw;
  if(!value.name) error('name','请填写食品名称');
  if(value.name.length>MAX_NAME_LENGTH) error('name','食品名称请控制在 100 字以内');
  if(value.brand.length>MAX_NAME_LENGTH) error('brand','品牌请控制在 100 字以内');
  value.quantity=input.quantity===undefined?1:Number(input.quantity);
  if(input.quantity===''||input.quantity===null) error('quantity','请填写食品数量');
  else if(!validQuantity(value.quantity)) error('quantity','数量需在 0.01 至 100000 之间，最多两位小数');
  for(const key of ['expiryDate','productionDate','openedAt']) {
    value[key]=input[key]||null;
    if(value[key]&&!validDate(value[key])) error(key,`${key==='expiryDate'?'到期':key==='productionDate'?'生产':'开封'}日期不完整或不存在`);
  }
  value.category=Object.hasOwn(categoryNames,input.category)?input.category:'other';
  value.location=Object.hasOwn(locationNames,input.location)?input.location:'pantry';
  value.unit=units.includes(input.unit)?input.unit:'份';
  value.shelfLife=null;
  if(input.shelfLifeValue!==''&&input.shelfLifeValue!=null){
    const amount=Number(input.shelfLifeValue);
    if(!Number.isInteger(amount)||amount<=0||amount>MAX_SHELF_LIFE||!shelfLifeUnits.includes(input.shelfLifeUnit)) error('shelfLifeValue','保质期请填写 1–36500 的整数和单位');
    else value.shelfLife={value:amount,unit:input.shelfLifeUnit};
  }
  value.expirySource=value.expiryDate?(['computed','manual'].includes(input.expirySource)?input.expirySource:'label'):null;
  value.expiryPending=input.expiryPending===true&&!value.expiryDate;
  const conflict=dateConflict({...value,...resolveExpiryFacts(value)});
  if(conflict)error(conflict.startsWith('开封')?'openedAt':'expiryDate',conflict);
  return {value,errors,errorFields};
}
export function normalizeServerUrl(input) {
  let url;
  try { url=new URL(input); } catch { throw new Error('请填写完整的 HTTPS 服务器地址'); }
  if(url.protocol!=='https:'||url.username||url.password||url.pathname!=='/'||url.search||url.hash) throw new Error('服务器需使用 HTTPS，且不含账号、路径或参数');
  return url.origin;
}
export function dueText(item){
  if(item.status==='unknown') return '日期待确认';
  if(item.status==='expired') return `已过标注日期 ${Math.abs(item.daysLeft)} 天`;
  if(item.status==='today') return '今天到期';
  return `${item.daysLeft} 天后到期`;
}
export function formatArchiveTimestamp(value){
 if(typeof value!=='string')return '时间待确认';
 if(/^\d{4}-\d{2}-\d{2}$/.test(value))return value;
 if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(value))return '时间待确认';
 const date=new Date(value);if(!Number.isFinite(+date))return '时间待确认';
 const parts=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(date).map(part=>[part.type,part.value]));
 return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
}
// Reconcile a mutation response with the server's expiry/creation ordering.
// Only projected server fields are used; pending dates have no date sort key.
export function orderInventoryItems(items){
 const expiry=item=>item.status==='unknown'?'9999':item.expiryDate||'9999';
 return [...items].sort((a,b)=>expiry(a).localeCompare(expiry(b))||String(a.createdAt||'').localeCompare(String(b.createdAt||'')));
}
export function nativeStatusDescription(status,enabled){
  if(!status.isNative)return '网页版不提供关闭页面后的系统通知。可使用邮件提醒，或安装 Android 应用。';
  if(status.error)return `${status.error}${status.testError&&status.testError!==status.error?`；${status.testError}`:''}。当前提醒安排尚未确认，请重试同步后再检查手机实际接收情况。`;
  if(!status.available)return status.reason||'此设备的通知功能暂不可用。';
  if(status.permission==='granted')return `通知权限已允许。${enabled?`已安排 ${status.scheduled||0} 条本机提醒。`:'尚未开启本机提醒。'}请使用测试按钮确认手机实际接收情况。`;
  return status.permission==='denied'?'通知权限未允许。请在手机系统设置中允许食记通知。':'本机通知需要你的允许，点击“允许通知”后继续。';
}
