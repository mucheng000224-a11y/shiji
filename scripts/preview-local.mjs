import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {createApp} from '../src/server.mjs';

// An isolated, persistent preview for manual use, with no external paid services.
process.env.PUBLIC_ORIGIN='';
const project=fileURLToPath(new URL('../',import.meta.url));
const app=createApp({dbPath:join(project,'work','self-preview','inventory.sqlite'),trustedProxyIPs:'',ai:{configured:false},speech:{configured:false},mailer:{configured:false}});
app.prependListener('request',(_request,response)=>response.setHeader('X-Shiji-Preview','local-20261029'));
app.on('error',error=>{console.error(error.message);process.exitCode=1;});
app.listen(3418,'127.0.0.1',()=>console.log('Local preview: http://127.0.0.1:3418/#inventory'));
const stop=()=>app.close(()=>process.exit(0));
process.on('SIGINT',stop);process.on('SIGTERM',stop);
