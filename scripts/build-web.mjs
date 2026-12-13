import {normalizeServerUrl} from '../public/model.js';
import {NATIVE_API_BASE} from '../public/build-config.js';
import { build, context } from 'esbuild';
import { mkdir, readdir, cp, rm, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {createHash} from 'node:crypto';
import pkg from '../package.json' with {type:'json'};

export const projectRoot = fileURLToPath(new URL('../', import.meta.url));

const excluded = new Set(['assets/pantry-welcome.png','assets/mint/stat-calendar.png','assets/mint/stat-storage.png','assets/icons/home']);
export function publishWebFile(source, file) {
  const relative = path.relative(source, file).split(path.sep).join('/');
  return !excluded.has(relative) && !relative.startsWith('assets/icons/home/');
}

export async function fileManifest(directory) {
  const names = (await readdir(directory,{recursive:true,withFileTypes:true}))
    .filter(entry=>entry.isFile())
    .map(entry=>path.relative(directory,path.join(entry.parentPath,entry.name)).split(path.sep).join('/')).sort();
  return Object.fromEntries(await Promise.all(names.map(async name=>[
    name,createHash('sha256').update(await readFile(path.join(directory,name))).digest('hex')
  ])));
}

async function writeBuildInfo(output) {
  const files=await fileManifest(output);
  const buildId=createHash('sha256').update(JSON.stringify([pkg.version,files])).digest('hex');
  await writeFile(path.join(output,'build-info.json'),JSON.stringify({version:pkg.version,buildId,files},null,2)+'\n');
}

export async function buildWeb({ watch = false } = {}) {
  const source = path.join(projectRoot, 'public');
  const output = path.join(projectRoot, 'dist');
  if (path.dirname(output) !== path.resolve(projectRoot)) throw new Error('Invalid build output path');
  await rm(output, { recursive: true, force: true });
  await mkdir(output, { recursive: true });
  for (const entry of await readdir(source, { withFileTypes: true })) {
    if (!entry.name.endsWith('.js') || entry.name === 'sw.js') await cp(path.join(source, entry.name), path.join(output, entry.name), { recursive: true, filter:file=>publishWebFile(source,file) });
  }
  const nativeApiBase=normalizeServerUrl(process.env.SHIJI_NATIVE_API_BASE||NATIVE_API_BASE);
  if(process.env.SHIJI_DEVELOPER_SERVER_CONFIG&&!['true','false'].includes(process.env.SHIJI_DEVELOPER_SERVER_CONFIG))throw Error('SHIJI_DEVELOPER_SERVER_CONFIG must be true or false');
  const options = { define:{__SHIJI_NATIVE_API_BASE__:JSON.stringify(nativeApiBase),__SHIJI_DEVELOPER_SERVER_CONFIG__:String(process.env.SHIJI_DEVELOPER_SERVER_CONFIG==='true')}, entryPoints: [path.join(source, 'bootstrap.js')], bundle: true, format: 'esm', platform: 'browser',
    target: ['chrome108'], outfile: path.join(output, 'app.js'), minify: !watch, sourcemap: false, logLevel: 'info' };
  if (watch) { const builder = await context(options); await builder.rebuild(); await builder.watch(); return builder; }
  await build(options);
  await writeBuildInfo(output);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await buildWeb();
}
