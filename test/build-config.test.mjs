import test from 'node:test';
import assert from 'node:assert/strict';
import {nativeConnection} from '../public/build-config.js';

test('native connection uses the preset and scopes saved credentials to that exact origin',()=>{
 assert.deepEqual(nativeConnection({}),{base:'https://175.178.219.223',token:'',notificationsEnabled:false});
 assert.equal(nativeConnection({apiBase:'https://175.178.219.223/',token:'kept'}).token,'kept');
 assert.equal(nativeConnection({apiBase:'https://other.example',token:'private'}).token,'');
 assert.equal(nativeConnection({apiBase:'not a URL',token:'private'}).base,'https://175.178.219.223');
});

test('only an explicit developer build can use a saved custom server',()=>{
 const config={apiBase:'https://development.example',token:'dev',notificationsEnabled:true};
 assert.equal(nativeConnection(config).base,'https://175.178.219.223');
 assert.deepEqual(nativeConnection(config,'https://175.178.219.223',true),{base:'https://development.example',token:'dev',notificationsEnabled:true});
 assert.throws(()=>nativeConnection({},'http://unsafe.example'),/HTTPS/);
});
