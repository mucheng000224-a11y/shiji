import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';

const modules=[
  'public/bootstrap.js','public/thumbnails.js','shared/item-fields.mjs','shared/label-evidence.mjs',
  'src/errors.mjs','src/reminders.mjs','src/mailer.mjs','src/dashscope-response.mjs',
  'tests/local-app.mjs','tests/playwright.config.mjs'
];

for(const module of modules){
  const url=new URL('../'+module,import.meta.url);
  const contents=await readFile(url,'utf8');
  if(!contents.endsWith('\n')||/[ \t]+\r?$/m.test(contents)||contents.startsWith('\uFEFF')){
    throw new Error('模块格式检查失败 '+module);
  }
}

const files=JSON.parse(await readFile(new URL('../dist/build-info.json',import.meta.url),'utf8'));
for(const [name,digest] of Object.entries(files.files)){
  const bytes=await readFile(new URL('../dist/'+name,import.meta.url));
  if(createHash('sha256').update(bytes).digest('hex')!==digest)throw new Error('构建清单不符 '+name);
}
console.log(`已校验 ${modules.length} 个迁移模块的文本格式和 ${Object.keys(files.files).length} 个发布文件摘要。`);
