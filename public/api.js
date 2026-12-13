export class ApiClient {
  constructor({base='',token='',fetchFn=globalThis.fetch.bind(globalThis)}={}) { this.base=base; this.token=token; this.fetchFn=fetchFn; }
  async request(path,{method='GET',body,auth=true,blob=false,signal}={}) {
    const headers={};
    if(auth&&this.token) headers.Authorization=`Bearer ${this.token}`;
    if(body!==undefined) headers['Content-Type']='application/json';
    const controller=new AbortController();let cancelled=false;
    const cancel=()=>{if(!controller.signal.aborted){cancelled=true;controller.abort();}};
    const checkAbort=()=>{if(controller.signal.aborted){const error=new Error(cancelled?'操作已取消':'连接超时，请稍后重试');error.name=cancelled?'AbortError':'TimeoutError';error.code=cancelled?'CANCELLED':'TIMEOUT';throw error;}};
    if(signal?.aborted)cancel();else signal?.addEventListener('abort',cancel,{once:true});
    const timer=setTimeout(()=>controller.abort(),path==='/api/identify'?65000:20000);
    try {
      checkAbort();
      let response;
      try { response=await this.fetchFn(`${this.base}${path}`,{method,headers,body:body===undefined?undefined:JSON.stringify(body),cache:'no-store',signal:controller.signal}); }
      catch { checkAbort();const error=new Error('网络连接失败，请重试');error.code='NETWORK_ERROR';throw error; }
      checkAbort();
      if(response.ok&&blob){const data=await response.blob();checkAbort();return data;}
      let data;
      try { data=await response.json(); } catch { checkAbort();throw new Error('服务器返回了无法读取的内容'); }
      checkAbort();
      if(!response.ok){
        const error=new Error(data.error?.message||'操作未完成，请稍后重试');
        error.code=data.error?.code; error.status=response.status; throw error;
      }
      return data;
    } catch(error){checkAbort();throw error;}
    finally {
      clearTimeout(timer);signal?.removeEventListener('abort',cancel);
    }
  }
  async photo(id,photoId,signal) { return this.request(`/api/items/${encodeURIComponent(id)}/${photoId?`photos/${encodeURIComponent(photoId)}`:"photo"}`,{blob:true,signal}); }
  async createSession() {
    if(!this.sessionRequest)this.sessionRequest=(async()=>{
      try {const data=await this.request('/api/session',{method:'POST',auth:false});this.token=data.token;return data;}
      finally {this.sessionRequest=null;}
    })();
    return this.sessionRequest;
  }
}
