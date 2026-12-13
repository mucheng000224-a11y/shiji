import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {requireWebBuild} from '../src/server.mjs';

test('clean startup reports the missing build before opening any application database',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'shiji-empty-web-'));
  try{
    assert.throws(()=>requireWebBuild(dir),/pnpm build/);
    await writeFile(join(dir,'index.html'),'<!doctype html>');
    assert.throws(()=>requireWebBuild(dir),/pnpm build/);
    await writeFile(join(dir,'app.js'),'void 0;');
    assert.doesNotThrow(()=>requireWebBuild(dir));
  }finally{await rm(dir,{recursive:true,force:true});}
});
