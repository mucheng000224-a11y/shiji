import {apiError} from './errors.mjs';

const MAX_IMAGE=5*1024*1024;
const fail=(code,message)=>{throw apiError(code,message);};
export function parseImage(value){
 if(typeof value!=='string'||value.length>Math.ceil(MAX_IMAGE/3)*4+100)fail('INVALID_IMAGE','图片须为不超过5MB的JPEG、PNG或WebP');
 const m=/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
 if(!m||m[2].length%4!==0)fail('INVALID_IMAGE','图片格式不正确');
 const bytes=Buffer.from(m[2],'base64');if(bytes.length>MAX_IMAGE||bytes.toString('base64')!==m[2])fail('INVALID_IMAGE','图片格式或大小不正确');
 let width=0,height=0;
 if(m[1]==='image/png'){
  if(bytes.length<33||bytes.subarray(0,8).toString('hex')!=='89504e470d0a1a0a'||bytes.subarray(12,16).toString()!=='IHDR')fail('INVALID_IMAGE','PNG图片无效');
  width=bytes.readUInt32BE(16);height=bytes.readUInt32BE(20);
 }else if(m[1]==='image/jpeg'){
  if(bytes.length<12||bytes[0]!==255||bytes[1]!==216||bytes[bytes.length-2]!==255||bytes.at(-1)!==217)fail('INVALID_IMAGE','JPEG图片无效');
  let p=2;while(p+4<bytes.length){if(bytes[p]!==255)break;const marker=bytes[p+1];if(marker===217||marker===218)break;const n=bytes.readUInt16BE(p+2);if(n<2||p+2+n>bytes.length)break;if([192,193,194,195,197,198,199,201,202,203,205,206,207].includes(marker)&&n>=7){height=bytes.readUInt16BE(p+5);width=bytes.readUInt16BE(p+7);break;}p+=2+n;}
 }else{
  if(bytes.length<30||bytes.subarray(0,4).toString()!=='RIFF'||bytes.subarray(8,12).toString()!=='WEBP'||bytes.readUInt32LE(4)+8!==bytes.length)fail('INVALID_IMAGE','WebP图片无效');
  const kind=bytes.subarray(12,16).toString();
  if(kind==='VP8X'){width=1+bytes.readUIntLE(24,3);height=1+bytes.readUIntLE(27,3);}
  else if(kind==='VP8 '&&bytes.subarray(23,26).toString('hex')==='9d012a'){width=bytes.readUInt16LE(26)&16383;height=bytes.readUInt16LE(28)&16383;}
  else if(kind==='VP8L'&&bytes[20]===47){const bits=bytes.readUInt32LE(21);width=(bits&16383)+1;height=((bits>>>14)&16383)+1;}
 }
 if(!width||!height||width>8192||height>8192||width*height>40000000)fail('INVALID_IMAGE','图片尺寸无效或过大');
 return {bytes,mime:m[1]};
}
export function photoInput(body,validatedUrls){
 if(Object.hasOwn(body,'photos')&&Object.hasOwn(body,'imageDataUrl'))fail('INVALID_PHOTOS','不能同时提交单张和多张照片');
 if(!Object.hasOwn(body,'photos'))return undefined;
 if(!Array.isArray(body.photos)||body.photos.length>5)fail('INVALID_PHOTOS','最多添加5张照片');
 let total=0;return {photos:body.photos.map(p=>{if(!p||typeof p!=='object'||Array.isArray(p)||Object.keys(p).length!==1)fail('INVALID_PHOTOS','照片格式无效');if(Object.hasOwn(p,'id')){if(typeof p.id!=='string'||!p.id)fail('INVALID_PHOTOS','照片标识无效');return {id:p.id};}if(Object.hasOwn(p,'imageDataUrl')){const parsed=parseImage(p.imageDataUrl);validatedUrls?.set(parsed.bytes,p.imageDataUrl);total+=parsed.bytes.length;if(total>12*1024*1024)fail('INVALID_PHOTOS','照片总大小不能超过12MB');return parsed;}fail('INVALID_PHOTOS','照片格式无效');}),photoRevision:body.photoRevision};
}
