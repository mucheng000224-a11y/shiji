// Short, explicit opt-in recording. No audio is persisted by the application.
export function createRecordedSpeech({getMedia=()=>navigator.mediaDevices.getUserMedia({audio:true}),Recorder=globalThis.MediaRecorder,secureContext=globalThis.isSecureContext===true,transcribe,onState=()=>{},encode=blob=>new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=reject;reader.readAsDataURL(blob);}),setTimeout:later=globalThis.setTimeout,clearTimeout:cancel=globalThis.clearTimeout}={}){
 let version=0,active=false,phase='idle',recorder,stream,chunks=[],timer,controller;
 const publish=(next,message)=>{phase=next;onState({phase,message,active});};
 const format=()=>['audio/webm;codecs=opus','audio/mp4','audio/ogg;codecs=opus'].find(type=>Recorder?.isTypeSupported?.(type));
 const availability=()=>secureContext&&typeof Recorder==='function'&&!!format();
 function release(){cancel(timer);timer=null;controller?.abort();controller=null;if(recorder&&recorder.state!=='inactive'){recorder.onstop=null;try{recorder.stop();}catch{}}stream?.getTracks().forEach(track=>track.stop());recorder=null;stream=null;chunks=[];}
 function stop(message='已停止语音输入，未完成的录音已丢弃。'){version++;active=false;release();publish(message?'cancelled':'idle',message);}
 async function start({consent=false,isCurrent=()=>true,onResult=()=>{}}={}){
  stop('');if(!consent){publish('cancelled','未同意上传语音，未启动麦克风。');return;}
  if(!availability()){publish('unsupported','此环境无法录音，请使用 HTTPS、允许麦克风，或手动输入。');return;}
  const token=++version,current=()=>token===version&&isCurrent();active=true;
  const fail=message=>{if(token!==version)return;version++;active=false;release();publish('error',message);};
  publish('starting','请允许麦克风权限，正在准备录音…');timer=later(()=>fail('等待麦克风超时，请检查权限后重试。'),15000);
  try{
   const media=await getMedia();if(!current()){media.getTracks().forEach(track=>track.stop());if(token===version)stop();return;}stream=media;cancel(timer);
   const mimeType=format();recorder=new Recorder(stream,{mimeType,audioBitsPerSecond:48000});let size=0;
   recorder.ondataavailable=event=>{if(!current()||!event.data?.size)return;size+=event.data.size;if(size>2*1024*1024){fail('语音超过2MB限制，请缩短后重试。');return;}chunks.push(event.data);};
   recorder.onerror=()=>fail('录音失败，请检查麦克风后重试或手动输入。');
   recorder.onstop=async()=>{
    if(!current()){if(token===version)stop();return;}stream?.getTracks().forEach(track=>track.stop());stream=null;
    const blob=new Blob(chunks,{type:mimeType.split(';')[0]});chunks=[];recorder=null;if(!blob.size){fail('没有录到声音，请重试或手动输入。');return;}
    publish('processing','正在上传本次语音至阿里云百炼转写，可取消。');controller=new AbortController();
    try{const audioDataUrl=await encode(blob);if(!current())return;const result=await transcribe({audioDataUrl,consent:true},controller.signal);if(!current())return;
     if(typeof result.text!=='string'||!result.text.trim()){fail('未识别到清晰语音，请重试。');return;}
     version++;active=false;release();publish('complete','语音识别完成，请核对文字；不会自动保存。');onResult(result.text.trim());
    }catch(error){if(current())fail(error.message||'转写失败，请重试或手动输入。');}
   };
   recorder.start(500);publish('listening','正在录音 · 请说普通话，点击“完成识别”提交；最多30秒。');timer=later(()=>stop('录音已达30秒，已停止且未上传。请缩短后重新录入。'),30000);
  }catch(error){if(current())fail(error.name==='NotAllowedError'?'麦克风权限被拒绝，请在站点设置允许后重试，或手动输入。':error.name==='NotFoundError'?'未找到麦克风，请检查设备或手动输入。':'无法启动麦克风，请检查HTTPS、系统权限和麦克风占用。');}
 }
 function finish(){if(active&&phase==='listening'&&recorder){cancel(timer);publish('processing','录音完成，正在准备转写，可取消。');try{recorder.stop();}catch{stop('录音未完成，请重试。');}}}
 return {start,stop,finish,availability,get active(){return active;},get phase(){return phase;}};
}
