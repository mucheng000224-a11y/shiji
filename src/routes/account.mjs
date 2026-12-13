import {randomInt} from 'node:crypto';
import {acceptedMail} from '../mailer.mjs';
import {apiError} from '../errors.mjs';

const fail=(code,message,status=400)=>{throw apiError(code,message,status);};

export async function accountRoutes({path,req,res,user,token,store,mailer,now,send,readJSON,clientIP}) {
   if(path==='/api/email/request'&&req.method==='POST'){
    const body=await readJSON(req),email=typeof body.email==='string'?body.email.trim().toLowerCase():'';
    const mailbox=/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$/;
    const local=email.split('@')[0];
    if(email.length>254||local.length>64||local.startsWith('.')||local.endsWith('.')||local.includes('..')||!mailbox.test(email))fail('INVALID_EMAIL','邮箱格式无效');
    if(!mailer.configured)fail('SMTP_NOT_CONFIGURED','尚未配置邮件服务',503);
    if(!store.limit(`otp-user:${user.id}`,now(),3,3600000)||!store.limit(`otp-email:${email}`,now(),3,3600000)||!store.limit(`otp-ip:${clientIP(req)}`,now(),10,3600000))fail('RATE_LIMIT','验证码请求过于频繁，请稍后再试',429);
    const code=String(randomInt(0,1000000)).padStart(6,'0'),otpSalt=store.issueOTP(user.id,email,code,now());
    try{await acceptedMail(mailer,{to:email,subject:'食记 · 邮箱验证码',text:`你的食记验证码是 ${code}，10分钟内有效。请勿将验证码分享给他人。`});}catch(e){store.run('DELETE FROM otps WHERE userId=? AND salt=?',user.id,otpSalt);throw e;}send(res,200,{ok:true});return;
   }
   if(path==='/api/email/verify'&&req.method==='POST'){
    const body=await readJSON(req),email=typeof body.email==='string'?body.email.trim().toLowerCase():'',code=String(body.code||'');if(!/^\d{6}$/.test(code))fail('INVALID_CODE','验证码无效或已过期');const result=store.verifyOTP(user.id,email,code,now(),token);if(!result)fail('INVALID_CODE','验证码无效或已过期');send(res,200,result);return;
   }
   if(path==='/api/email/confirm-merge'&&req.method==='POST'){const body=await readJSON(req);send(res,200,store.confirmMerge(user.id,token,body.mergeToken,now()));return;}
}
