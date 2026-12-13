import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import * as voice from '../public/speech.js';
import * as model from '../public/model.js';

const html=await readFile(new URL('../public/index.html',import.meta.url),'utf8');
const app=await readFile(new URL('../public/app.js',import.meta.url),'utf8');
test('entry keeps real photo actions, one upload disclosure and dynamic feedback without redundant panels',()=>{
 assert.doesNotMatch(html,/class="ai-note"|class="photo-privacy"|照片与隐私说明|识别生成草稿，请核对后保存/);
 for(const id of ['identify','cancel-identify','take-photo','replace-photo','photo-input','camera-input','photo-thumbnails','ai-status','confirm-dialog','confirm-draft'])assert.match(html,new RegExp(`id="${id}"`));
 assert.match(html,/识别需上传照片至阿里云百炼/);
 assert.match(html,/id="ai-status"[^>]*hidden/);
});
test('speech input remains available while all playback exports and UI hooks are removed',()=>{
 assert.deepEqual(Object.keys(voice),['createVoiceInput']);assert.equal('speechOverview' in model,false);
 assert.doesNotMatch(html,/speak-overview|speech-status|stop-speech|settings-speak|detail-speech|i-speaker|读给我听|朗读/);
 assert.doesNotMatch(app,/createSpeechReader|speechSynthesis|SpeechSynthesis|stopSpeech|speechOverview|speakOverview|speechState/);
 for(const id of ['voice-name','voice-brand','voice-storageHint','voice-openedAdvice','voice-search','large-text','settings-large'])assert.match(html,new RegExp(`id="${id}"`));
});
test('literal app element references resolve to real retained markup',()=>{
 const ids=new Set([...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]));
 const missing=[...new Set([...app.matchAll(/\$\('([^']+)'\)/g)].map(m=>m[1]))].filter(id=>!ids.has(id));
 assert.deepEqual(missing,[]);
});
