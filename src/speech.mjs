import {regionalEndpoint,readDashScopeResponse} from './dashscope-response.mjs';
import {createHash,randomUUID} from 'node:crypto';
import {apiError} from './errors.mjs';
import {parseAIBudget} from './ai-budget.mjs';

export function parseAudio(value){
 const invalid=()=>{throw apiError('INVALID_AUDIO','请录制不超过30秒、2MB的语音后重试');};
 if(typeof value!=='string'||value.length>2800000)invalid();
 const match=/^data:audio\/(webm|ogg|wav|mp4);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);if(!match||match[2].length%4)invalid();
 const bytes=Buffer.from(match[2],'base64');if(bytes.length<16||bytes.length>2*1024*1024||bytes.toString('base64')!==match[2])invalid();
 const format=match[1];
 if(format==='webm'&&bytes.subarray(0,4).toString('hex')!=='1a45dfa3'||format==='ogg'&&bytes.subarray(0,4).toString()!=='OggS'||format==='wav'&&(bytes.subarray(0,4).toString()!=='RIFF'||bytes.subarray(8,12).toString()!=='WAVE')||format==='mp4'&&bytes.subarray(4,8).toString()!=='ftyp')invalid();
 return {data:value,digest:createHash('sha256').update(bytes).digest('hex')};
}

export function createSpeech({apiKey=process.env.DASHSCOPE_API_KEY,baseURL=process.env.AI_BASE_URL||'https://dashscope.aliyuncs.com/compatible-mode/v1',store,fetch:transport=globalThis.fetch,budgetCny=process.env.AI_BUDGET_CNY,timeoutMs=15000}={}){
 baseURL=regionalEndpoint(baseURL,'Speech requires an official Alibaba regional endpoint');
 budgetCny=parseAIBudget(budgetCny);const cache=new Map(),reserveCny=.1;
 async function recognize(audio,userId,signal){
  if(!store?.limit(`speech:${userId}`,new Date(),6,600000))throw apiError('SPEECH_RATE_LIMIT','语音使用过于频繁，请稍后重试或手动输入',429);
  const requestId=randomUUID();if(!store.reserveAI(reserveCny,requestId,budgetCny))throw apiError('AI_BUDGET_EXCEEDED','试用额度不足，请手动输入',429);
  const controller=new AbortController(),cancel=()=>controller.abort();if(signal?.aborted)cancel();else signal?.addEventListener('abort',cancel,{once:true});const timer=setTimeout(cancel,timeoutMs);
  try{
   const response=await transport(baseURL+'/chat/completions',{method:'POST',redirect:'error',signal:controller.signal,headers:{Authorization:`Bearer ${apiKey}`,'Content-Type':'application/json'},body:JSON.stringify({model:'qwen3-asr-flash',messages:[{role:'user',content:[{type:'input_audio',input_audio:{data:audio.data}}]}],stream:false,asr_options:{language:'zh',enable_itn:false}})});
   if(!response.ok)throw apiError('SPEECH_UNAVAILABLE','兼容语音服务暂不可用，请重试或手动输入',502);
   const responseText=await readDashScopeResponse(response,()=>Error('Response limit'));
   const result=JSON.parse(responseText),text=result.choices?.[0]?.message?.content;
   if(typeof text!=='string'||text.length>10000||!text.trim())throw apiError('NO_SPEECH','未识别到清晰语音，请重试或手动输入',422);
   store.recordAI(requestId,{status:'accepted',promptTokens:result.usage?.prompt_tokens,completionTokens:result.usage?.completion_tokens});
   return {text:text.trim(),usage:{reservedCny:reserveCny},provider:'aliyun',model:'qwen3-asr-flash'};
  }catch(error){store.recordAI(requestId,{status:'failed'});if(error.status)throw error;throw apiError('SPEECH_UNAVAILABLE','语音连接失败或超时，请重试或手动输入',502);}
  finally{clearTimeout(timer);signal?.removeEventListener('abort',cancel);}
 }
 return {configured:!!apiKey,async transcribe(body,userId,signal){
  if(body.consent!==true)throw apiError('SPEECH_CONSENT_REQUIRED','请先同意向阿里云百炼上传本次语音');
  if(!apiKey)throw apiError('SPEECH_NOT_CONFIGURED','服务器未配置兼容语音，请手动输入',503);
  const audio=parseAudio(body.audioDataUrl),key=userId+':'+audio.digest,now=Date.now();
  for(const [id,entry] of cache)if(!entry.pending&&entry.until<now)cache.delete(id);
  if(cache.has(key))return cache.get(key).promise.then(result=>({...result,reused:true,usage:{reservedCny:0}}));
  if(cache.size>=64){const first=[...cache].find(([,v])=>!v.pending);if(!first)throw apiError('SPEECH_BUSY','语音服务忙，请稍后重试',429);cache.delete(first[0]);}
  const entry={pending:true,until:Infinity};cache.set(key,entry);
  entry.promise=recognize(audio,userId,signal).then(result=>{entry.pending=false;entry.until=Date.now()+60000;return result;},error=>{entry.pending=false;entry.until=Date.now()+10000;throw error;});
  return entry.promise;
 }};
}
