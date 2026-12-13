// Recognition lifecycle shared by browser and the project's Android adapter.
export function createVoiceInput({getRecognition=()=>globalThis.SpeechRecognition||globalThis.webkitSpeechRecognition,nativeRecognition=()=>null,secureContext=globalThis.isSecureContext===true,onState=()=>{},setTimeout:later=globalThis.setTimeout,clearTimeout:cancel=globalThis.clearTimeout}={}){
 let version=0,active=false,session=null,timer;
 const publish=(phase,message)=>onState({phase,message,active});
 function release(){cancel(timer);timer=undefined;const previous=session;session=null;try{previous?.abort();}catch{}}
 function stop(message='已取消语音输入，原内容保留。'){version++;active=false;release();publish(message?'cancelled':'idle',message);}
 const recognition=()=>nativeRecognition()||(secureContext?getRecognition():null);
 function availability(){return typeof recognition()==='function';}
 function start({consent=false,isCurrent=()=>true,onResult=()=>{}}={}){
  stop('');if(!consent){publish('cancelled','未同意音频处理，未启动麦克风。');return;}
  if(!availability()){publish('unsupported','此浏览器或 Android WebView 不支持语音输入，请手动输入，或使用系统键盘的语音输入。');return;}
  if(!isCurrent())return;
  const token=++version;const current=()=>token===version&&isCurrent();active=true;
  const finish=(phase,message)=>{if(token!==version)return;version++;active=false;release();publish(phase,message);};
  const deadline=(ms,message)=>{cancel(timer);timer=later(()=>finish('error',message),ms);};
  publish('starting','正在启动语音输入，请允许浏览器使用麦克风。再次点击可取消。');
  try{
   const Recognition=recognition();session=new Recognition();const recognizer=session;
   recognizer.lang='zh-CN';recognizer.continuous=false;recognizer.interimResults=true;recognizer.maxAlternatives=1;
   recognizer.onstart=()=>{if(!current()){if(token===version)stop();return;}publish('listening','正在聆听 · 请说普通话，再次点击可取消。');deadline(30000,'聆听已超时，未填入内容。请重试或手动输入。');};
   recognizer.onspeechend=()=>{if(!current())return;publish('processing','正在识别，请稍候；可取消并保留原内容。');deadline(15000,'语音服务未及时返回结果，请重试或手动输入。');};
   recognizer.onresult=event=>{
    if(!current()){if(token===version)stop();return;}
    const final=[],interim=[];
    for(let i=0;i<(event.results?.length||0);i++){const r=event.results[i],text=r?.[0]?.transcript;if(typeof text==='string')(r.isFinal?final:interim).push(text);}
    const transcript=final.join('').trim();
    if(transcript){finish('complete','语音识别完成，请修改并核对文字；不会自动保存。');onResult(transcript);}
    else publish('recognizing',interim.length?'正在识别语音，请继续；临时结果尚未填入。':'尚未识别到文字，请继续或取消。');
   };
   recognizer.onerror=event=>{if(token!==version)return;const messages={'not-allowed':'麦克风权限未允许，请在浏览器设置允许后重试，或手动输入。','service-not-allowed':'设备未允许语音服务，请检查系统设置或手动输入。','speech-unavailable':'此手机未安装或未启用系统语音服务，请使用兼容语音、系统键盘语音或手动输入。','recognizer-busy':'系统语音正被占用，请停止其他录音应用后重试。','audio-capture':'未找到可用麦克风，可能正被占用。请检查后重试或手动输入。','network':'语音服务连接失败，请检查网络后重试，或手动输入。','no-speech':'未听到清晰语音，请重试或手动输入。','language-not-supported':'当前语音服务不支持普通话，请手动输入。','aborted':'语音输入已取消，原内容保留。'};finish(event?.error==='aborted'?'cancelled':'error',messages[event?.error]||'语音识别失败，原内容保留。请重试或手动输入。');};
   recognizer.onend=()=>{if(token===version)finish('error','未取得最终识别文字，原内容保留。请重试或手动输入。');};
   deadline(12000,'等待麦克风或语音服务超时，未填入内容。请检查权限后重试，或手动输入。');recognizer.start();
  }catch{finish('error','无法启动语音识别，请检查麦克风权限和系统语音服务，或手动输入。');}
 }
 return {availability,start,stop,get active(){return active;}};
}
