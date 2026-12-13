import {defineConfig} from '@playwright/test';

export default defineConfig({
  testDir:'./browser',
  use:{channel:'chrome',headless:true,viewport:{width:390,height:844},locale:'zh-CN',timezoneId:'Asia/Shanghai',serviceWorkers:'block'},
  outputDir:'../work/optimization-browser',
  reporter:'line'
});
