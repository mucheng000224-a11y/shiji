import {validDate,addShelfLife} from './date-facts.mjs';
import {normalizePackagingDate} from './label-date.mjs';
import {parseSpokenInteger} from './spoken-integer.mjs';

const number='[0-9零〇一二三四五六七八九十百千万两]+';
const date='(?:\\d{4}年\\d{1,2}月\\d{1,2}[日号]?|\\d{4}[-./]\\d{1,2}[-./]\\d{1,2}|\\d{8}|\\d{1,2}月\\d{1,2}[日号]?)';
const places={冷藏:'fridge',冷冻:'freezer',常温:'pantry'};
const doubtful=/不是|不要|不能|不放|没|未|不确定|可能|也许|大概|大约|差不多|左右|上下|至少|最多|不到|开封后|开启后|如果|若/;
const empty=value=>value==null||value==='';

// Device-local calendar date, passed explicitly to the pure parser. UTC is
// only used below to do calendar arithmetic without DST changing day lengths.
export function localToday(now=new Date()){
 return `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`;
}
export function daysUntil(date,today){return validDate(date)&&validDate(today)?Math.round((Date.parse(date)-Date.parse(today))/86400000):null;}
function afterDays(today,days){return validDate(today)&&Number.isInteger(days)&&days>=0&&days<=36500?(days===0?today:addShelfLife(today,{value:days,unit:'days'})?.date||null):null;}
function relativeDate(text,today){
 if(!validDate(today))return null;
 const offset=({今天:0,明天:1,后天:2,大后天:3})[text];if(offset!==undefined)return afterDays(today,offset);
 const next=/^下(?:个)?(?:周|星期)([一二三四五六日天1-7])$/.exec(text);
 if(next){const day='一二三四五六日'.indexOf(next[1].replace('天','日'))+1||Number(next[1]);const weekday=(new Date(`${today}T00:00:00Z`).getUTCDay()+6)%7+1;return afterDays(today,7-weekday+day);}
 const count=new RegExp(`^(${number})天(?:以)?后$`).exec(text);return count?afterDays(today,parseSpokenInteger(count[1])):null;
}
function categoryOf(name){
 if(/饼干|麻薯|坚果|糖果|薯片|巧克力/.test(name))return 'snack';
 if(/面包|蛋糕|吐司/.test(name))return 'bread';
 if(/牛奶|酸奶|奶酪|奶油/.test(name))return 'dairy';
 if(/果汁|可乐|汽水|豆奶|豆浆|饮料|矿泉水/.test(name))return 'drink';
}
function rangeLabel(value){
 const pair=value.match(new RegExp(`^(${number})(?:到|至|[-~～])(${number})$`))||(/^[两二三四五六七八九][三四五六七八九十]$/.test(value)?[value,value[0],value[1]]:null);
 if(!pair)return null;const low=parseSpokenInteger(pair[1]),high=parseSpokenInteger(pair[2]);return low&&high&&low<high?`${low}–${high}`:null;
}

export function parseFoodSpeech(input,{today,requireName=false}={}){
 const original=typeof input==='string'?input.normalize('NFKC').trim():'';
 const fail=message=>({valid:false,patch:{},original,today,message,warnings:[]});
 if(!original||original.length>200)return fail('请说出一件食品或补充信息，最多200字。');
 let work=original,usesLocalDate=false;const patch={},warnings=[],expiries=[],productions=[],quantities=[],locations=[],shelves=[],categories=[];
 const clause=index=>{const left=original.slice(0,index).search(/[^，,；;。\n]*$/);const right=original.slice(index).search(/[，,；;。\n]/);return original.slice(left,right<0?original.length:index+right);};
 const take=(pattern,fn)=>{work=work.replace(pattern,(...args)=>{const raw=args[0],index=args.at(-2);fn(raw,args.slice(1,-2),clause(index),index);return ' '.repeat(raw.length);});};
 const addDate=(list,value,raw,context)=>list.push({value:doubtful.test(context)||/或者|或/.test(context)?null:value,raw});
 take(new RegExp(`(生产日期|生产时间|到期日期|到期日|有效期至|保质期至)(?:是|为|[:：])?\\s*(${date})(?![\\d年月日./-])`,'g'),(raw,[kind,value],context)=>addDate(kind.startsWith('生产')?productions:expiries,normalizePackagingDate(value,value),raw,context));
 take(new RegExp(`(${date})\\s*(?:到期|过期|截止)`,'g'),(raw,[value],context)=>addDate(expiries,normalizePackagingDate(value,value),raw,context));
 take(/(?:下下|这|本)(?:个)?(?:周|星期)[一二三四五六日天1-7]\s*(?:到期|过期|截止)/g,raw=>expiries.push({value:null,raw}));
 // Ranges must be consumed before the exact-duration matcher: 两三 != 三.
 take(new RegExp(`(?:保质期(?:是|为)?|(?:还(?:能|可以)?|可以|能|可)(?:再)?(?:放|保存|存放)(?:个)?)(\\s*(?:${number}(?:到|至|[-~～])${number}|[两二三四五六七八九][三四五六七八九十]))\\s*(天|日|周|个月|月|年)`,'g'),(raw,[value,unit])=>{
  const range=rangeLabel(value.trim());patch.shelfLifeRaw=raw;warnings.push(`保质期约${range||value}${unit}，具体日期待确认；未选择范围中的某一天。`);
  if(!raw.startsWith('保质期'))expiries.push({value:null,raw});
 });
 take(new RegExp(`(大后天|后天|明天|今天|${number}天(?:以)?后|下(?:个)?(?:周|星期)[一二三四五六日天1-7])\\s*(?:到期|过期|截止)`,'g'),(raw,[value],context)=>{usesLocalDate=true;addDate(expiries,relativeDate(value,today),raw,context);});
 take(new RegExp(`(?:还(?:能|可以)?|可以|能|可)(?:再)?(?:放|保存|存放)(?:个)?\\s*(${number})\\s*天`,'g'),(raw,[value],context)=>{usesLocalDate=true;addDate(expiries,afterDays(today,parseSpokenInteger(value)),raw,context);});
 take(new RegExp(`(?:还有|还剩|剩余)\\s*(${number})\\s*天(?:到期|过期)?`,'g'),(raw,[value],context)=>{usesLocalDate=true;addDate(expiries,afterDays(today,parseSpokenInteger(value)),raw,context);});
 take(new RegExp(`保质期(?:是|为|有|[:：])?\\s*(${number})\\s*(天|日|周|个月|月|年)`,'g'),(raw,[value,unit],context)=>{
  let amount=parseSpokenInteger(value);if(unit==='周'&&amount)amount*=7;
  shelves.push({value:amount&&amount<=36500&&!doubtful.test(context)?{shelfLifeValue:amount,shelfLifeUnit:unit==='年'?'years':['个月','月'].includes(unit)?'months':'days'}:null,raw});
 });
 take(/(?:实际)?(?:存放位置|存放|位置)(?:是|为|在|[:：])?\s*(?:冰箱)?(冷藏|冷冻|常温)(?:室|区)?|放(?:在|进|到|入)?(?:冰箱)?(冷藏|冷冻|常温)(?:室|区)?|放(?:在|进|到|入)?冰箱|冷藏|冷冻|常温/g,(raw,values,context)=>locations.push(doubtful.test(context)?null:places[values[0]||values[1]||raw]||'fridge'));
 take(/(?:类别|分类)(?:是|为|[:：])?\s*(乳品|奶制品|烘焙|零食|饮品|其他)/g,(_raw,[value],context)=>categories.push(doubtful.test(context)?null:({乳品:'dairy',奶制品:'dairy',烘焙:'bread',零食:'snack',饮品:'drink',其他:'other'})[value]));
 take(new RegExp(`(?:数量(?:是|为|[:：])?|一共|共)?(${number})(份|盒|瓶|袋|个(?!月)|包)`,'g'),(raw,[count,unit],context,index)=>{
  const value=parseSpokenInteger(count),before=original[index-1]||'',after=original[index+raw.length]||'';
  quantities.push({value:value&&!/[\d.]/.test(before)&&!/[半多余]/.test(after)&&!doubtful.test(context)&&!/或者|或|剩|喝掉|吃掉|消耗|用掉/.test(context)?{quantity:value,unit}:null,raw});
 });
 take(new RegExp(`(?:每[份盒瓶袋个包])?(?:净含量)?${number}(?:\\.\\d+)?(?:千克|公斤|毫升|克|升|kg|g|ml|mL|L)`,'g'),raw=>warnings.push(`“${raw}”是净含量，未换算库存数量。`));
 take(/\b\d{4}(?:[-./年]\d{1,2})?(?:[-./月]\d{1,2}[日号]?)?\b|\d{8}/g,raw=>warnings.push(`“${raw}”未明确是生产或到期日期，请核对。`));
 const names=work.split(/[，,；;。!！?？\n]+/).map(value=>value.trim().replace(/^(?:(?:请)?(?:帮我)?(?:记一下|记录|新增)|(?:我)?买了|这个是|这是|食品名称|食品名|名称)(?:是|为|叫|[:：])?\s*/,'').replace(/^(?:或者|或|左右的?|上下|大概|大约)/,'').replace(/(?:左右|上下|差不多|剩|多|半)$/,'').trim()).filter(Boolean);
 const candidates=names.filter(name=>{if(/放|保质期|过期|到期|生产日期|不能|不是|不要|不确定|^不|^没|^未|^\d|^数量|^或者|^或/.test(name)){warnings.push(`“${name}”未可靠解析，请在对应字段核对。`);return false;}return true;});
 if(candidates.some(name=>/.+和.+|以及|还有|另外|、/.test(name))||candidates.length>1)return fail('请一次记录一件食品；多件食品请分开录入。');
 if(candidates[0]){if(candidates[0].length>100)return fail('食品名称超过 100 字，原内容保留，请缩短后重试。');patch.name=candidates[0];}
 if(requireName&&!patch.name)return fail('未识别到食品名称，请补充名称后重新生成。');
 const distinct=values=>[...new Set(values)];
 if(quantities.length){const known=quantities.filter(q=>q.value);if(known.length===quantities.length&&distinct(known.map(q=>JSON.stringify(q.value))).length===1)Object.assign(patch,known[0].value);else warnings.push('数量待确认，未选择不明确的数量。');}
 if(locations.length){if(locations.every(Boolean)&&distinct(locations).length===1)patch.location=locations[0];else warnings.push('存放位置待确认，未覆盖位置。');}
 if(categories.length){if(categories.every(Boolean)&&distinct(categories).length===1)patch.category=categories[0];else warnings.push('类别待确认。');}else if(patch.name&&categoryOf(patch.name))patch.category=categoryOf(patch.name);
 for(const [kind,facts] of [['expiry',expiries],['production',productions]])if(facts.length){patch[kind==='expiry'?'expiryRaw':'productionRaw']=facts.map(fact=>fact.raw).join('；');if(facts.every(fact=>fact.value)&&distinct(facts.map(fact=>fact.value)).length===1){patch[kind==='expiry'?'expiryDate':'productionDate']=facts[0].value;if(kind==='expiry'){patch.expirySource='manual';patch.expiryPending=false;}}else{if(kind==='expiry')patch.expiryPending=true;warnings.push(`${kind==='expiry'?'到期':'生产'}日期待确认；日期不完整、存在歧义或缺少有效的设备日期，未自动选择。`);}}
 if(shelves.length){patch.shelfLifeRaw=shelves.map(fact=>fact.raw).join('；');if(shelves.every(fact=>fact.value)&&distinct(shelves.map(fact=>JSON.stringify(fact.value))).length===1)Object.assign(patch,shelves[0].value);else warnings.push('保质期待确认，原话已保留。');}
 if(Object.values(patch).every(empty))return fail('未可靠识别食品信息，原内容保留，请补充说明或手动填写。');
 return {valid:true,patch,original,today,usesLocalDate,remainingDays:daysUntil(patch.expiryDate,today),warnings,message:`已解析为未保存草稿，请核对名称、数量、日期和位置。${warnings.length?'待核对：'+warnings.join('；'):''}`};
}
