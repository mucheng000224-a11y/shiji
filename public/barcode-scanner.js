import {classifyBarcode} from '../shared/barcode.mjs';

const lengths={ean_8:8,upc_a:12,ean_13:13,itf:14};
const names={ean_8:'EAN-8',upc_a:'UPC-A',ean_13:'EAN-13',itf:'ITF-14'};
const stopTracks=stream=>{for(const track of stream?.getTracks?.()||[])track.stop();};

// The browser adapter owns all camera/decoder work; it never uploads a frame.
export function createBarcodeScanner({video,Detector=globalThis.BarcodeDetector,mediaDevices=globalThis.navigator?.mediaDevices,secureContext=globalThis.isSecureContext===true,onStatus=()=>{},onActive=()=>{},setTimeout:later=globalThis.setTimeout,clearTimeout:cancel=globalThis.clearTimeout}={}) {
 let support,version=0,active=false,stream=null,poll,deadline;
 const status=message=>onStatus(message);
 function stop(message='') {
  version++;active=false;cancel(poll);cancel(deadline);poll=deadline=undefined;
  const previous=stream;stream=null;stopTracks(previous);video.pause?.();video.srcObject=null;onActive(false);
  if(message)status(message);
 }
 async function availability() {
  if(!support)support=(async()=>{
   if(!secureContext)return {available:false,formats:[],reason:'扫码需要 HTTPS 安全连接，请先手动输入条码。'};
   if(!Detector?.getSupportedFormats||!mediaDevices?.getUserMedia)return {available:false,formats:[],reason:'当前浏览器不支持原生摄像头扫码，请手动输入条码。'};
   try {const reported=await Detector.getSupportedFormats();const formats=Object.keys(lengths).filter(format=>reported.includes(format));return formats.length?{available:true,formats,reason:`支持 ${formats.map(format=>names[format]).join(' / ')}；其他条码可手动输入。`}:{available:false,formats:[],reason:'当前浏览器不支持所需条码格式，请手动输入条码。'};}
   catch{return {available:false,formats:[],reason:'无法启用浏览器条码识别，请手动输入条码。'};}
  })();
  return support;
 }
 async function start({isCurrent=()=>true,onResult=()=>{}}={}) {
  if(active)return;
  const token=++version;const current=()=>token===version&&isCurrent();
  const capability=await availability();if(!current())return;
  if(!capability.available){status(capability.reason);return;}
  active=true;onActive(true);status('正在请求相机权限；可随时停止并手动输入。');
  deadline=later(()=>{if(token!==version)return;if(current())stop('等待相机超时，请检查浏览器权限后重试，或手动输入条码。');else stop();},15000);
  try {
   const detector=new Detector({formats:capability.formats});
   const acquired=await mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}},audio:false});
   if(!current()){stopTracks(acquired);if(token===version)stop();return;}
   stream=acquired;video.srcObject=stream;video.muted=true;
   for(const track of stream.getVideoTracks?.()||[])track.addEventListener?.('ended',()=>{if(current())stop('相机已中断，请重新扫描或手动输入条码。');},{once:true});
   await video.play();if(!current()){if(token===version)stop();return;}
   cancel(deadline);deadline=later(()=>{if(token!==version)return;if(current())stop('扫描超时，尚未确认单个完整条码。请调整距离后重试，或手动输入。');else stop();},20000);
   status('请将一个条码完整放入画面，保持光线清晰。');
   async function frame() {
    if(!current()){if(token===version)stop();return;}
    try {
     if(video.readyState>=2){
      const detected=await detector.detect(video);if(!current()){if(token===version)stop();return;}
      const visible=[...new Map((Array.isArray(detected)?detected:[]).filter(code=>capability.formats.includes(code?.format)&&typeof code.rawValue==='string'&&code.rawValue).map(code=>[`${code.format}:${code.rawValue}`,code])).values()];
      if(visible.length>1)status('同时发现多个条码，请只保留一个条码在画面中。');
      else if(!visible.length)status('画面中暂未识别到条码，请对准包装条码或手动输入。');
      else {
       const found=visible[0],code=classifyBarcode(found.rawValue);
       if(code.mode!=='exact'||code.value.length!==lengths[found.format])status('条码内容不符合完整商品条码格式，未填入；请调整画面或手动输入。');
       else {stop();status(`已识别 ${names[found.format]}，相机已停止。请核对条码。`);await onResult(code.value);return;}
      }
     }
     if(current())poll=later(frame,250);
    } catch {if(token===version)stop('条码识别暂时失败，请重试或手动输入条码。');}
   }
   await frame();
  } catch(error) {
   if(token!==version)return;
   const message=error?.name==='NotAllowedError'||error?.name==='SecurityError'?'相机权限未允许。可在浏览器设置中允许后重试，或手动输入条码。':error?.name==='NotFoundError'?'未找到可用相机，请手动输入条码。':error?.name==='NotReadableError'?'相机无法使用，可能正被其他应用占用。请重试或手动输入。':'无法启动相机扫码，请重试或手动输入条码。';
   stop(message);
  }
 }
 return {availability,start,stop,get active(){return active;}};
}
