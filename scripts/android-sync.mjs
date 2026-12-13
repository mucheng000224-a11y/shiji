import { access } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildWeb, projectRoot } from './build-web.mjs';

export function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: projectRoot, stdio: 'inherit', ...options });
    child.on('error', reject);
    child.on('exit', code => code === 0 ? resolve() : reject(new Error(`Build step exited with code ${code}`)));
  });
}

export async function syncAndroid() {
  await buildWeb();
  const cli = path.join(projectRoot, 'node_modules', '@capacitor', 'cli', 'bin', 'capacitor');
  try { await access(path.join(projectRoot, 'android', 'app', 'build.gradle')); }
  catch { await run(process.execPath, [cli, 'add', 'android']); }
  await run(process.execPath, [cli, 'sync', 'android']);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await syncAndroid();
