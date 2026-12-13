import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createApp} from '../src/server.mjs';

test('all ten home WebP decorations are served intact with an image MIME type',async()=>{
 const paths=['background/kitchen-bg','voice/microphone','voice/receipt','actions/camera-package','actions/manual-pencil','stats/stock','stats/calendar','stats/expired','stats/opened','decorations/leaves'];
 const app=createApp({dbPath:':memory:',ai:{configured:false},speech:{configured:false},mailer:{configured:false}});
 await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
 try{
  for(const path of paths){
   const response=await fetch(`http://127.0.0.1:${app.address().port}/assets/images/home/${path}.webp`);
   assert.equal(response.status,200,path);assert.equal(response.headers.get('content-type'),'image/webp');
   const source=await readFile(new URL(`../public/assets/images/home/${path}.webp`,import.meta.url));
   assert.deepEqual(Buffer.from(await response.arrayBuffer()),source,path);
  }
 }finally{await new Promise(resolve=>app.close(resolve));}
});
