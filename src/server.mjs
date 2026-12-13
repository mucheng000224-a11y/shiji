import http from 'node:http';
import {readFile,stat} from 'node:fs/promises';
import {existsSync,readFileSync} from 'node:fs';
import pkg from '../package.json' with {type:'json'};
import {resolve,join,extname,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {isIP} from 'node:net';
import {Store} from './store.mjs';
import {shanghaiToday} from './dates.mjs';
import {createAI} from './ai.mjs';
import {apiError} from './errors.mjs';
import {createSpeech} from './speech.mjs';
import {createMailer} from './mailer.mjs';
import {createReminderRunner} from './reminders.mjs';
import {parseImage,photoInput} from './photo-input.mjs';
import {inventoryRoutes} from './routes/inventory.mjs';
import {accountRoutes} from './routes/account.mjs';
import {reminderRoutes} from './routes/reminders.mjs';
const root=resolve(fileURLToPath(new URL('..',import.meta.url)));
const MAX_BODY=17*1024*1024;
const fail=(code,message,status=400)=>{throw apiError(code,message,status);};
async function readJSON(req,limit=MAX_BODY){
 if(!String(req.headers['content-type']||'').toLowerCase().startsWith('application/json')){
  // Empty POST actions do not need a JSON content type.
  if(Number(req.headers['content-length']||0)===0&&!req.headers['transfer-encoding'])return {};
  fail('INVALID_CONTENT_TYPE','请使用JSON请求',415);
 }
 if(Number(req.headers['content-length'])>limit)fail('REQUEST_TOO_LARGE','请求内容过大',413);
 const chunks=[];let size=0;for await(const chunk of req){size+=chunk.length;if(size>limit)fail('REQUEST_TOO_LARGE','请求内容过大',413);chunks.push(chunk);}
 if(!size)return {};
 try{const body=JSON.parse(Buffer.concat(chunks).toString('utf8'));if(!body||typeof body!=='object'||Array.isArray(body))throw Error();return body;}catch{fail('INVALID_JSON','JSON格式无效');}
}
function normalizeIP(value){
 if(typeof value!=='string'||!isIP(value)||value.includes('%'))return null;
 if(isIP(value)===4)return value;
 const canonical=new URL(`http://[${value}]/`).hostname.slice(1,-1);
 const mapped=/^::ffff:([a-f0-9]{1,4}):([a-f0-9]{1,4})$/.exec(canonical);
 if(!mapped)return canonical;
 const high=parseInt(mapped[1],16),low=parseInt(mapped[2],16);return `${high>>>8}.${high&255}.${low>>>8}.${low&255}`;
}
export function createApp({dbPath=join(process.env.DATA_DIR||join(root,'work','runtime'),'inventory.sqlite'),ai,speech,mailer,now=()=>new Date(),trustedProxyIPs=process.env.TRUSTED_PROXY_IPS||'',staticDir=join(root,'dist')}={}){
 let buildId=null;
 try{buildId=JSON.parse(readFileSync(join(staticDir,'build-info.json'),'utf8')).buildId;}catch(error){if(error.code!=='ENOENT')throw error;}
 const trustedProxies=new Set(String(trustedProxyIPs).split(',').map(value=>value.trim()).filter(Boolean).map(value=>{
  const ip=normalizeIP(value);if(!ip)throw new Error('TRUSTED_PROXY_IPS must contain only explicit IP addresses');return ip;
 }));
 const clientIP=req=>{
  const peer=normalizeIP(req.socket.remoteAddress)||req.socket.remoteAddress;
  // The trusted proxy must overwrite X-Forwarded-For with one visitor IP.
  const header=req.headers['x-forwarded-for'];
  return trustedProxies.has(peer)&&typeof header==='string'?(normalizeIP(header.trim())||peer):peer;
 };
 let publicOrigin=null;
 if(process.env.PUBLIC_ORIGIN){const u=new URL(process.env.PUBLIC_ORIGIN);if(u.protocol!=='https:'||u.origin!==process.env.PUBLIC_ORIGIN)throw new Error('PUBLIC_ORIGIN must be an HTTPS origin without path');publicOrigin=u.origin;}
 const allowedHosts=new Set(['localhost','127.0.0.1','[::1]']);if(publicOrigin)allowedHosts.add(new URL(publicOrigin).hostname);
 const budgetCny=process.env.AI_BUDGET_CNY??'unlimited';
 const store=new Store(dbPath,now());store.purgeRemoved(now());ai??=createAI({store,budgetCny});speech??=createSpeech({store,budgetCny});mailer??=createMailer();
 const settings=user=>({...store.settings(user.id),email:user.email,emailVerified:user.emailVerified,smtpConfigured:!!mailer.configured});
 const capabilities=()=>{const a=ai.availability?.()||{available:!!ai.configured,reason:ai.configured?null:'not-configured'};return {inventoryV4:true,portionEnabled:true,aiConfigured:!!ai.configured,aiAvailable:a.available,aiUnavailableReason:a.reason,smtpConfigured:!!mailer.configured,speechConfigured:!!speech.configured};};
 const send=(res,status,body)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(body));};
 const app=http.createServer(async(req,res)=>{
  res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');
  try{
   const host=String(req.headers.host||'');let hostname;try{hostname=new URL(`http://${host}`).hostname;}catch{fail('HOST_DENIED','此主机不受支持',403);}
   if(/[\s/@\\]/.test(host)||!allowedHosts.has(hostname))fail('HOST_DENIED','此主机不受支持',403);
   const origin=req.headers.origin;
   if(origin){const allowed=['https://localhost','capacitor://localhost',`http://${host}`,`https://${host}`];if(publicOrigin)allowed.push(publicOrigin);if(!allowed.includes(origin))fail('ORIGIN_DENIED','此来源不受支持',403);res.setHeader('Access-Control-Allow-Origin',origin);res.setHeader('Vary','Origin');res.setHeader('Access-Control-Allow-Headers','Authorization, Content-Type');res.setHeader('Access-Control-Allow-Methods','GET, POST, PATCH, DELETE, OPTIONS');}
   if(req.method==='OPTIONS'){res.writeHead(204);res.end();return;}
   const url=new URL(req.url,'http://localhost'),path=url.pathname,today=shanghaiToday(now());
   if(path==='/api/health'&&req.method==='GET'){send(res,200,{ok:true,version:pkg.version,buildId,today,...capabilities()});return;}
   if(path==='/api/session'&&req.method==='POST'){
    if(!store.limit(`session:${clientIP(req)}`,now(),30,60000))fail('RATE_LIMIT','请求过于频繁',429);
    send(res,201,store.createSession(now()));return;
   }
   if(!path.startsWith('/api/')){
    if(req.method!=='GET'&&req.method!=='HEAD')fail('NOT_FOUND','页面不存在',404);
    let decoded;try{decoded=decodeURIComponent(path);}catch{fail('NOT_FOUND','页面不存在',404);}
    if(decoded.includes('\\')||decoded.split('/').some(x=>x.startsWith('.')))fail('NOT_FOUND','页面不存在',404);
    const sharedModule=['/shared/date-facts.mjs','/shared/barcode.mjs','/shared/label-date.mjs','/shared/profile.mjs','/shared/item-fields.mjs'].includes(decoded);
    const file=sharedModule?join(root,decoded.slice(1)):resolve(staticDir,'.'+(decoded==='/'?'/index.html':decoded));if(!sharedModule&&!file.startsWith(resolve(staticDir)+sep))fail('NOT_FOUND','页面不存在',404);
    const types={'.woff2':'font/woff2','.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.webmanifest':'application/manifest+json','.webp':'image/webp','.png':'image/png','.ico':'image/x-icon'};
    if(/^\/assets\/(noto-(sans|serif)-sc-OFL|lucide-license)\.txt$/.test(decoded))types['.txt']='text/plain; charset=utf-8';
    if(decoded==='/build-info.json')types['.json']='application/json; charset=utf-8';
    if(!types[extname(file)])fail('NOT_FOUND','页面不存在',404);
    let content;try{if(!(await stat(file)).isFile())throw Error();content=await readFile(file);}catch{fail('NOT_FOUND','页面不存在',404);}
    res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");res.writeHead(200,{'Content-Type':types[extname(file)],'Cache-Control':'no-cache'});res.end(req.method==='HEAD'?undefined:content);return;
   }
   const match=/^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.authorization||'');const token=match?.[1],user=token?store.session(token):null;
   if(!user)fail('UNAUTHORIZED','会话已失效，请重新进入',401);
   if(path==='/api/profile'&&req.method==='PATCH'){send(res,200,{user:store.setProfile(user.id,await readJSON(req))});return;}
   if(path==='/api/speech/transcribe'&&req.method==='POST'){
    const body=await readJSON(req,2800100);if(body.consent!==true)fail('SPEECH_CONSENT_REQUIRED','请先同意向阿里云百炼上传本次语音');
    const controller=new AbortController(),cancel=()=>{if(!res.writableEnded)controller.abort();};res.on('close',cancel);
    try{send(res,200,await speech.transcribe(body,user.id,controller.signal));}finally{res.off('close',cancel);}return;
   }
   if(path==='/api/session'){
    if(req.method==='GET'){send(res,200,{user,capabilities:capabilities(),today});return;}
    if(req.method==='DELETE'){store.revoke(token);send(res,200,{ok:true});return;}
   }
   if(path==='/api/items'||path.startsWith('/api/items/')){
    await inventoryRoutes({path,url,req,res,user,store,now,today,send,readJSON});
    if(res.headersSent)return;
   }
   if(path==='/api/identify'&&req.method==='POST'){const body=await readJSON(req);let images;
    const shapes=['imageDataUrl','imageDataUrls','photos'].filter(k=>Object.hasOwn(body,k));if(shapes.length!==1)fail('INVALID_PHOTOS','请选择一种照片输入方式');
    if(shapes[0]==='imageDataUrl'){parseImage(body.imageDataUrl);images=body.imageDataUrl;}
    else {let entries,itemId=null,revision;const validatedUrls=new Map();
     if(shapes[0]==='imageDataUrls'){if(!Array.isArray(body.imageDataUrls))fail('INVALID_PHOTOS','照片格式无效');entries=photoInput({photos:body.imageDataUrls.map(imageDataUrl=>({imageDataUrl}))},validatedUrls).photos;}
     else {if(typeof body.itemId!=='string')fail('INVALID_PHOTOS','请选择记录');itemId=body.itemId;const input=photoInput(body,validatedUrls);entries=input.photos;revision=input.photoRevision;}
     const resolved=store.resolvePhotos(user.id,itemId,entries,revision,!!itemId);if(!resolved.length)fail('INVALID_PHOTOS','请至少添加一张照片');images=resolved.map(photo=>{
      if(validatedUrls.has(photo.bytes))return validatedUrls.get(photo.bytes);
      const dataUrl='data:'+photo.mime+';base64,'+Buffer.from(photo.bytes).toString('base64');
      parseImage(dataUrl);return dataUrl;
     });
    }
    if(!ai.configured)fail('AI_NOT_CONFIGURED','尚未配置识别服务，请手动录入',503);send(res,200,await ai.identify(images,user.id));return;}
   if(path.startsWith('/api/email/')){
    await accountRoutes({path,req,res,user,token,store,mailer,now,send,readJSON,clientIP});
    if(res.headersSent)return;
   }
   if(path.startsWith('/api/reminders')){
    await reminderRoutes({path,req,res,user,store,mailer,now,publicOrigin,settings,send,readJSON});
    if(res.headersSent)return;
   }
   fail('NOT_FOUND','接口不存在',404);
  }catch(error){if(!res.headersSent)send(res,error.status||500,{error:{code:error.code&&error.status?error.code:'INTERNAL_ERROR',message:error.status?error.message:'服务暂时不可用，请稍后重试'}});else res.end();}
 });
 app.requestTimeout=30000;app.headersTimeout=10000;
 app.runReminders=createReminderRunner({store,mailer,now,publicOrigin});
 app.purgeRemoved=()=>store.purgeRemoved(now());
 const close=app.close.bind(app);let closed=false;app.close=(callback)=>close(error=>{if(!closed){closed=true;mailer.close?.();store.close();}callback?.(error);});
 return app;
}
export function requireWebBuild(directory=join(root,'dist')) {
 for (const asset of ['index.html','app.js']) {
  if(!existsSync(join(directory,asset)))throw new Error('缺少 Web 构建，请先运行 pnpm build，或用 pnpm dev 启动。');
 }
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 requireWebBuild();
 if(process.env.DASHSCOPE_API_KEY){
  const budget=process.env.AI_BUDGET_CNY??'unlimited';
  console.log(budget.trim()==='unlimited'?'食记 AI 总额模式 unlimited，仍记录用量并执行单次和频率限制。':'食记 AI 使用显式配置的有限总额。');
 }
 const app=createApp();
 const scan=async()=>{
  const before=app.runReminders.status();
  await app.runReminders();
  const status=app.runReminders.status();
  if(status.failedScans!==before.failedScans||status.awaitingReview!==before.awaitingReview)console.warn('食记提醒扫描',status);
 };
 const timer=setInterval(scan,60000);timer.unref();
 const cleanup=setInterval(()=>{
  try{app.purgeRemoved();}catch{console.warn('食记归档清理失败');}
 },60000);cleanup.unref();
 const port=Number(process.env.PORT||3417);
 app.listen(port,process.env.HOST||'127.0.0.1',()=>{
  console.log(`食记服务已启动，端口 ${port}`);
  void scan();
 });
 const stop=()=>{clearInterval(timer);clearInterval(cleanup);app.close(()=>process.exit(0));};
 process.on('SIGINT',stop);process.on('SIGTERM',stop);
}
