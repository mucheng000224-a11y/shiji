import { spawn } from 'node:child_process';
import { watch } from 'node:fs';
import { cp } from 'node:fs/promises';
import path from 'node:path';
import { buildWeb, projectRoot, publishWebFile } from './build-web.mjs';

const builder = await buildWeb({ watch: true });
// Static documents and CSS also refresh in dist while the JavaScript bundle is watched.
const assets = watch(path.join(projectRoot, 'public'), { recursive: true }, async (_, name) => {
  if (!name || (name.endsWith('.js') && name !== 'sw.js')) return;
  const source = path.resolve(projectRoot, 'public', name);
  if (!source.startsWith(path.join(projectRoot, 'public') + path.sep)) return;
  const publicDir=path.join(projectRoot,'public');
  if(!publishWebFile(publicDir,source))return;
  try { await cp(source, path.join(projectRoot, 'dist', name), { recursive: true,filter:file=>publishWebFile(publicDir,file) }); } catch { /* Next build removes deleted assets. */ }
});
const server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', '--env-file-if-exists=.env', '--watch', 'src/server.mjs'],
  { cwd: projectRoot, stdio: 'inherit' });
let closing = false;
async function close(code = 0) {
  if (closing) return;
  closing = true;
  assets.close();
  server.kill();
  await builder.dispose();
  process.exitCode = code;
}
server.on('error', () => close(1));
server.on('exit', code => close(code ?? 1));
process.on('SIGINT', () => close());
process.on('SIGTERM', () => close());
