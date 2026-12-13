import {validDate} from './date-facts.mjs';

// Match the whole field, never pull eight digits out of a batch code or sentence.
function completeDate(value) {
  if(typeof value!=='string')return null;
  const text=value.trim();
  let match=/^(\d{4})(\d{2})(\d{2})$/.exec(text);
  if(!match){const separated=/^(\d{4})([-./])(\d{1,2})\2(\d{1,2})$/.exec(text);if(separated)match=[separated[0],separated[1],separated[3],separated[4]];}
  if(!match)match=/^(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日$/.exec(text);
  if(!match)return null;
  const date=`${match[1]}-${match[2].padStart(2,'0')}-${match[3].padStart(2,'0')}`;
  return validDate(date)?date:null;
}

const labelPrefix=/^(?:生产日期|生产时间|生产|包装日期|到期日期|到期|有效期至|保质期至|有效日期|限期使用日期|最佳食用日期|MFG|EXP)\s*[:：]?\s*/i;
export function normalizePackagingDate(candidate,raw,{allowRawFallback=false}={}) {
  if(typeof raw!=='string'||!raw.trim())return null;
  const evidence=raw.trim().replace(labelPrefix,'').split(/\r?\n/).map(line=>line.trim()).filter(Boolean).map(line=>completeDate(line.replace(labelPrefix,'')));
  if(!evidence.length||evidence.some(date=>!date)||new Set(evidence).size!==1)return null;
  if(candidate==null||candidate==='')return allowRawFallback?evidence[0]:null;
  const date=completeDate(candidate);
  return date===evidence[0]?date:null;
}
