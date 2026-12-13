import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { fileManifest, projectRoot } from './build-web.mjs';
import pkg from '../package.json' with {type:'json'};

const execute = promisify(execFile);
const exe = process.platform === 'win32' ? '.exe' : '';
const {androidVersionCode:versionCode} = pkg.shiji;
export const formalPackage = 'cn.shiji.foodinventory';
export const previewPackage = formalPackage + '.preview';

export async function inspectApk(file, {sdk, jdk}) {
  const tools = join(sdk,'build-tools','35.0.0');
  const [{stdout:badge},{stdout:signature}] = await Promise.all([
    execute(join(tools,'aapt2'+exe),['dump','badging',file]),
    execute(join(jdk,'bin','java'+exe),['-jar',join(tools,'lib','apksigner.jar'),'verify','--verbose','--print-certs',file])
  ]);
  const match = /^package: name='([^']+)' versionCode='(\d+)' versionName='([^']+)'/m.exec(badge);
  const digests = [...signature.matchAll(/^Signer #\d+ certificate SHA-256 digest: ([a-f0-9]{64})/gmi)].map(([,digest])=>digest.toLowerCase());
  if (!match || digests.length!==1 || !/^Verified using v2 scheme .*: true\s*$/m.test(signature)) {
    throw new Error('APK 缺少可核验的包名、版本或唯一的 v2 签名。');
  }
  const appLabel=/^application-label:'([^']+)'/m.exec(badge)?.[1];
  const exactAlarmPermission=/uses-permission[^\n]*\.(?:SCHEDULE_EXACT_ALARM|USE_EXACT_ALARM)/.test(badge);
  return {packageName:match[1],versionCode:Number(match[2]),version:match[3],appLabel,
    certificateSha256:digests[0],exactAlarmPermission};
}

export async function verifyApk(file, {sdk,jdk,packageName,expectedDigest}){
  const dist=join(projectRoot,'dist');
  const info=JSON.parse(await readFile(join(dist,'build-info.json'),'utf8'));
  const {['build-info.json']:metadataHash,...current}=await fileManifest(dist);
  if (!metadataHash || JSON.stringify(current)!==JSON.stringify(info.files)) throw new Error('dist 文件与构建清单不符。');
  const apk=await inspectApk(file,{sdk,jdk});
  if(apk.packageName!==packageName||apk.version!==info.version||apk.versionCode!==versionCode)throw new Error('APK 包名或版本与本轮构建不符。');
  if(apk.exactAlarmPermission)throw new Error('APK 请求了精确闹钟权限。');
  if(packageName===previewPackage&&apk.appLabel!=='食记试用版')throw new Error('试用 APK 的应用名称与发布策略不符。');
  if(expectedDigest&&apk.certificateSha256!==expectedDigest.toLowerCase())throw new Error('APK 签名证书与预期指纹不符。');
  const directory=await mkdtemp(join(tmpdir(),'shiji-apk-'));
  try{
    await execute(join(jdk,'bin','jar'+exe),['--extract','--file',file,'assets/public'],{cwd:directory});
    const assets=await fileManifest(join(directory,'assets','public'));
    // Capacitor generates two optional JS bridges on top of the shared bundle.
    delete assets['cordova.js'];
    delete assets['cordova_plugins.js'];
    const expected={...info.files,'build-info.json':metadataHash};
    if(Object.keys(assets).length!==Object.keys(expected).length||Object.entries(expected).some(([name,digest])=>assets[name]!==digest)){
      throw new Error('APK 内 Web 资源与 dist 逐文件比对失败。');
    }
    return {...apk,buildId:info.buildId,matchedWebFiles:Object.keys(expected).length};
  } finally {
    await rm(directory,{recursive:true,force:true});
  }
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const file=process.argv[2],expectedDigest=process.env.SHIJI_RELEASE_CERT_SHA256;
  const sdk=process.env.ANDROID_HOME||process.env.ANDROID_SDK_ROOT,jdk=process.env.JAVA_HOME;
  if(!file||!sdk||!jdk||!/^[a-f0-9]{64}$/i.test(expectedDigest??'')){
    throw new Error('请提供候选 APK 路径、现有 SDK/JDK 和已核准的 SHIJI_RELEASE_CERT_SHA256。');
  }
  console.log(JSON.stringify(await verifyApk(resolve(file),{sdk,jdk,packageName:formalPackage,expectedDigest}),null,2));
}
