export const avatars=[{id:'panda',name:'熊猫'},{id:'cat',name:'橘猫'},{id:'rabbit',name:'兔子'},{id:'fox',name:'狐狸'},{id:'bear',name:'小熊'},{id:'penguin',name:'企鹅'}];
export const defaultAvatar='panda';
export function validateProfile(body,current={avatarId:defaultAvatar,nickname:''}){
 if(!body||typeof body!=='object'||Array.isArray(body)||!Object.keys(body).length||Object.keys(body).some(k=>!['avatarId','nickname'].includes(k)))throw Error('个人资料字段无效');
 const result={avatarId:current.avatarId||defaultAvatar,nickname:current.nickname||''};
 if(Object.hasOwn(body,'avatarId')){if(!avatars.some(a=>a.id===body.avatarId))throw Error('请选择列表中的头像');result.avatarId=body.avatarId;}
 if(Object.hasOwn(body,'nickname')){if(typeof body.nickname!=='string')throw Error('昵称格式无效');const name=body.nickname.trim().normalize('NFC'),length=Array.from(name).length;if(name&&(length<2||length>20||/[\p{Cc}\p{Cf}]/u.test(name)))throw Error('昵称请输入 2–20 个字符，不含控制字符');result.nickname=name;}
 return result;
}
