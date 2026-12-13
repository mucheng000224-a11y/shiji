// Only text crosses the Android bridge. Audio stays with the selected OS service.
export function createNativeRecognition(plugin){
 return class NativeRecognition {
  constructor(){this.sessionId=globalThis.crypto.randomUUID();this.cancelled=false;}
  async start(){
   try{
    const {available}=await plugin.available();if(this.cancelled)return;
    if(!available){this.onerror?.({error:'speech-unavailable'});return;}
    const listener=await plugin.addListener('speechState',event=>{if(this.cancelled||event.sessionId!==this.sessionId)return;if(event.phase==='listening')this.onstart?.();if(event.phase==='processing')this.onspeechend?.();});
    this.listener=listener;if(this.cancelled){await listener.remove();return;}
    const result=await plugin.start({sessionId:this.sessionId,language:'zh-CN'});if(this.cancelled)return;
    this.onresult?.({results:[Object.assign([{transcript:result.text}],{isFinal:true})]});
   }catch(error){if(!this.cancelled)this.onerror?.({error:error.code||'unknown'});}
   finally{await this.listener?.remove().catch(()=>{});this.listener=null;}
  }
  abort(){this.cancelled=true;this.listener?.remove().catch(()=>{});this.listener=null;plugin.stop({sessionId:this.sessionId}).catch(()=>{});}
 };
}
