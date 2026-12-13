import {acceptedMail} from '../mailer.mjs';
import {apiError} from '../errors.mjs';

const fail=(code,message,status=400)=>{throw apiError(code,message,status);};

export async function reminderRoutes({path,req,res,user,store,mailer,now,publicOrigin,settings,send,readJSON}) {
   if(path==='/api/reminders'){
    if(req.method==='GET'){send(res,200,settings(user));return;}
    if(req.method==='PATCH'){const body=await readJSON(req),s={...store.settings(user.id)};for(const k of ['enabled','time','daysBefore'])if(Object.hasOwn(body,k))s[k]=body[k];if(typeof s.enabled!=='boolean'||typeof s.time!=='string'||!/^([01]\d|2[0-3]):[0-5]\d$/.test(s.time)||!Number.isInteger(s.daysBefore)||s.daysBefore<0||s.daysBefore>30)fail('INVALID_INPUT','提醒设置无效');if(s.enabled&&(!user.emailVerified||!mailer.configured))fail('EMAIL_VERIFICATION_REQUIRED','启用提醒需要已验证邮箱和邮件服务');store.setSettings(user.id,s);send(res,200,settings(user));return;}
   }
   if(path==='/api/reminders/test'&&req.method==='POST'){
    if(!user.emailVerified)fail('EMAIL_VERIFICATION_REQUIRED','请先验证邮箱');if(!mailer.configured)fail('SMTP_NOT_CONFIGURED','尚未配置邮件服务',503);if(!store.limit(`test-mail:${user.id}`,now(),3,3600000))fail('RATE_LIMIT','测试邮件请求过于频繁',429);await acceptedMail(mailer,{to:user.email,subject:'食记 · 提醒测试',text:'这是食记的提醒测试邮件，仅用于确认邮件传输。'+(publicOrigin?'\n'+publicOrigin+'/#inventory':'')});send(res,200,{ok:true});return;
   }
}
