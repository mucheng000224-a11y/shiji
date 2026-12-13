import {normalizeServerUrl} from './model.js';

// Public deployment settings only. Credentials never belong in the bundle.
export const NATIVE_API_BASE=typeof __SHIJI_NATIVE_API_BASE__==='string'?__SHIJI_NATIVE_API_BASE__:'https://175.178.219.223';
export const DEVELOPER_SERVER_CONFIG=typeof __SHIJI_DEVELOPER_SERVER_CONFIG__==='boolean'?__SHIJI_DEVELOPER_SERVER_CONFIG__:false;

export function nativeConnection(config={},base=NATIVE_API_BASE,developer=DEVELOPER_SERVER_CONFIG){
 const preset=normalizeServerUrl(base);
 let saved='';try{if(config.apiBase)saved=normalizeServerUrl(config.apiBase);}catch{/* Invalid legacy input cannot block the preset. */}
 const selected=developer&&saved?saved:preset;
 // Tokens and local notification settings are scoped to their original server.
 const sameServer=saved===selected;
 return {base:selected,token:sameServer?config.token||'':'',notificationsEnabled:sameServer&&config.notificationsEnabled===true};
}
