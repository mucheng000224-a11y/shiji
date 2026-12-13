import test from 'node:test';
import assert from 'node:assert/strict';
import {gradleDebugCommand} from '../scripts/package-android.mjs';
import {readFile} from 'node:fs/promises';

test('POSIX packaging invokes a shell so checkout executable mode is unnecessary',()=>{
  const result=gradleDebugCommand('linux','/project');
  assert.equal(result.wrapper,'sh');assert.equal(result.args[0],'gradlew');
  assert.ok(result.args.includes('-Pandroid.builder.sdkDownload=false'));
  assert.equal(result.shell,false);
});
test('Windows packaging retains its batch wrapper',()=>{
  const result=gradleDebugCommand('win32','/project');
  assert.equal(result.wrapper,'gradlew.bat');assert.equal(result.shell,true);
});

test('Android declares every permission required by Capacitor WebView audio capture',async()=>{
 const manifest=await readFile(new URL('../android/app/src/main/AndroidManifest.xml',import.meta.url),'utf8');
 const bridge=await readFile(new URL('../node_modules/@capacitor/android/capacitor/src/main/java/com/getcapacitor/BridgeWebChromeClient.java',import.meta.url),'utf8');
 const audio=bridge.slice(bridge.indexOf('contains("android.webkit.resource.AUDIO_CAPTURE")'),bridge.indexOf('if (!permissionList.isEmpty())'));
 const required=[...audio.matchAll(/permissionList\.add\(Manifest\.permission\.([A-Z_]+)\)/g)].map(match=>match[1]);
 assert.deepEqual(required.sort(),['MODIFY_AUDIO_SETTINGS','RECORD_AUDIO']);
 for(const permission of required)assert.match(manifest,new RegExp('<uses-permission\\s+android:name="android\\.permission\\.'+permission+'"\\s*/>'));
});

test('photo capture input matches the native WebView camera intent contract',async()=>{
 const html=await readFile(new URL('../public/index.html',import.meta.url),'utf8');
 const input=html.match(/<input\b[^>]*id="camera-input"[^>]*>/)?.[0];
 assert.match(input,/accept="image\/\*"/);assert.match(input,/capture="environment"/);
 assert.match(html.match(/<button\b[^>]*id="take-photo"[^>]*>/)?.[0],/type="button"/);
 const manifest=await readFile(new URL('../android/app/src/main/AndroidManifest.xml',import.meta.url),'utf8');
 assert.match(manifest,/<queries>[\s\S]*android\.media\.action\.IMAGE_CAPTURE[\s\S]*<\/queries>/);
});

test('Android barcode video declares the camera permission required by Capacitor and keeps hardware optional',async()=>{
 const manifest=await readFile(new URL('../android/app/src/main/AndroidManifest.xml',import.meta.url),'utf8');
 const bridge=await readFile(new URL('../node_modules/@capacitor/android/capacitor/src/main/java/com/getcapacitor/BridgeWebChromeClient.java',import.meta.url),'utf8');
 const video=bridge.slice(bridge.indexOf('contains("android.webkit.resource.VIDEO_CAPTURE")'),bridge.indexOf('contains("android.webkit.resource.AUDIO_CAPTURE")'));
 assert.match(video,/permissionList\.add\(Manifest\.permission\.CAMERA\)/);
 assert.match(manifest,/<uses-permission\s+android:name="android\.permission\.CAMERA"\s*\/>/);
 assert.match(manifest,/<uses-feature\s+android:name="android\.hardware\.camera"\s+android:required="false"\s*\/>/);
 assert.match(manifest,/<uses-feature\s+android:name="android\.hardware\.camera\.autofocus"\s+android:required="false"\s*\/>/);
});
