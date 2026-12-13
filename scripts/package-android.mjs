import { access, mkdir, copyFile, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { syncAndroid, run } from './android-sync.mjs';
import { projectRoot } from './build-web.mjs';
import {fileURLToPath} from 'node:url';
import {previewPackage,verifyApk} from './verify-android.mjs';

export function gradleDebugCommand(platform, root) {
  const windows=platform==='win32';
  const wrapper=windows?'gradlew.bat':'sh';
  const args=windows?[]:['gradlew'];
  const pathOptions=windows&&/[^\x00-\x7f]/.test(root)?['-Pandroid.overridePathCheck=true']:[];
  return {wrapper,args:[...args,'--no-daemon','-Pandroid.builder.sdkDownload=false',...pathOptions,'assembleDebug'],shell:windows};
}

async function packageAndroid() {
const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
if (!sdk) throw new Error('Android SDK 未配置。请按 docs/android.md 准备项目本地 SDK 并设置当前进程 ANDROID_HOME；脚本不会接受 SDK 许可。');
try {
  await access(path.join(sdk, 'platforms', 'android-36', 'android.jar'));
  await access(path.join(sdk, 'build-tools', '35.0.0', process.platform === 'win32' ? 'aapt2.exe' : 'aapt2'));
} catch { throw new Error('Android SDK 缺少 platforms;android-36 或 build-tools;35.0.0。请按 docs/android.md 完成经批准的安装；脚本不自动安装 SDK。'); }
if (!process.env.JAVA_HOME) throw new Error('请将当前进程 JAVA_HOME 指向现有 JDK 21（见 docs/android.md）。');
await access(path.join(process.env.JAVA_HOME, 'bin', process.platform === 'win32' ? 'java.exe' : 'java'));
await run(process.execPath,['--disable-warning=ExperimentalWarning','--test','test/*.test.mjs']);
await syncAndroid();
await run(process.execPath,['scripts/check-optimization.mjs']);
const manifest = await readFile(path.join(projectRoot, 'android', 'app', 'src', 'main', 'AndroidManifest.xml'), 'utf8');
const exactPermissions = manifest.match(/<uses-permission\b[^>]*(?:SCHEDULE_EXACT_ALARM|USE_EXACT_ALARM)[^>]*>/g) ?? [];
if (exactPermissions.some(permission => !/tools:node="remove"/.test(permission))) throw new Error('Unexpected exact-alarm permission in app manifest');
await mkdir(path.join(projectRoot, 'work', 'gradle'), { recursive: true });
const {wrapper,args,shell}=gradleDebugCommand(process.platform,projectRoot);
await run(wrapper,args,{cwd:path.join(projectRoot,'android'),shell,env:{...process.env,
  GRADLE_USER_HOME:path.join(projectRoot,'work','gradle'),
  ANDROID_USER_HOME:process.env.ANDROID_USER_HOME||path.join(projectRoot,'work','android-user')
}});
const built=path.join(projectRoot,'android','app','build','outputs','apk','debug','app-debug.apk');
const info=await verifyApk(built,{sdk,jdk:process.env.JAVA_HOME,packageName:previewPackage,
  expectedDigest:process.env.SHIJI_PREVIEW_CERT_SHA256});
const output = path.join(projectRoot, 'work', 'artifacts', 'shiji-debug.apk');
await mkdir(path.dirname(output), { recursive: true });
await copyFile(built,output);
await writeFile(path.join(path.dirname(output),'shiji-debug.build.json'),JSON.stringify(info,null,2)+'\n');
console.log(JSON.stringify(info,null,2));
console.log(`试用 APK ${output}`);
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))await packageAndroid();
