# 食记 · Shiji

[在线体验](https://175.178.219.223/) · [使用指南](docs/product-guide.md) · [版本记录](CHANGELOG.md) · [v0.4.1 验收报告](docs/release-0.4.1.md)

食记是一款个人食品库存管理工具，支持网页和 Android。买了三盒酸奶，只开一盒，喝完后还剩两盒未开封。食记分别记录总余量和已开封余量，让你下次打开冰箱前就知道还有多少、哪份该先看。

| 食品架 | 手动录入 | 到期日历 |
| :---: | :---: | :---: |
| ![按日期查看库存与余量](docs/screenshots/inventory.png) | ![只填名称即可保存，日期可留空](docs/screenshots/entry.png) | ![按月查看有到期记录的日期](docs/screenshots/calendar.png) |

截图来自 v0.4.1 的 Chrome 移动视口，使用虚构库存。

## 用一分钟试试

1. 以访客身份进入，点「手动」，填入「原味酸奶」，把数量改成 3 盒，选择冷藏。先不填日期，保存后在「待确认」里找到它。
2. 点「开 1 盒」，再点「记用量」用掉 1 盒。剩下的 2 盒会显示为未开封。点「撤销」可以恢复。
3. 打开详情补上包装日期，回到首页点「到期日历」。如果只有生产日期和保质期，可先查看推算结果，再核对保存。

## 记录与提醒

- **包装识别**　经同意上传包装照片后，可对照原图和标签原文核对结果。日期由程序按日历规则计算。只有年月时不补猜具体日期，待确认记录不进入日期提醒。
- **条码查找**　用完整条码或末五位查找本人历史库存。同款可以复用商品资料，本次购买的日期单独填写。
- **库存与月报**　分别记录吃完、丢弃和误录移除。恢复归档后，月报按当前记录重新统计。
- **提醒与无障碍**　支持大字、语音输入、验证邮箱后的邮件提醒和 Android 本机通知。安卓通知按最近同步结果安排未来最多 30 天，跨设备修改后需重新同步。

食记记录包装信息和日期，不能据此判断食品是否安全食用。未绑定邮箱的访客请保留站点数据，换设备前先验证邮箱。

## 本地运行

使用 Node.js 24 和 pnpm 11.25.0。在项目根目录执行以下命令。

~~~sh
pnpm install --frozen-lockfile
pnpm build
pnpm start
~~~

打开 [本地食记](http://127.0.0.1:3417/)。手动录入和库存管理无需配置外部服务。开发时可用 `pnpm dev` 监听文件变化。

需要识别或发信时，在服务器端参考 [.env.example](.env.example) 创建私有的 `.env`。不要将密钥、个人照片、数据库或签名材料提交到仓库。报告问题时请使用虚构数据。

## 项目结构

| 目录 | 职责 |
| --- | --- |
| [public](public/) | 原生 HTML、CSS 和 JavaScript 界面，由网页和 Android 共用 |
| [shared](shared/) | 日期、标签证据、条码与字段规则 |
| [src](src/) | Node.js HTTP 服务、SQLite、会话隔离、识别与邮件提醒 |
| [android](android/) | Capacitor 工程、原生语音输入与本机通知 |
| [test](test/) 和 [tests/browser](tests/browser/) | Node.js 测试和 Chrome 交互测试 |

[接口约定](docs/api.md) · [Android 构建](docs/android.md) · [服务器部署](docs/deployment.md) · [术语](GLOSSARY.md)

## 验证改动

完成上述依赖安装和网页构建后，在安装了 Chrome 的环境运行以下命令。

~~~sh
pnpm test
npm ci --prefix tests
npm test --prefix tests -- --workers=3
node scripts/check-optimization.mjs
~~~

v0.4.1 发布时通过 531 项 Node.js 测试和 43 项浏览器测试。Android 真机安装、锁屏通知、相机、麦克风和真实邮件收件仍需单独验证。详见[已知限制](docs/known-limitations.md)。

## 参与项目

欢迎通过 [Issues](https://github.com/mucheng000224-a11y/shiji/issues) 提交复现步骤、设备型号、浏览器版本及预期结果。请勿公开账号、验证码或未脱敏的截图。

## 开源许可

食记的原创代码和配套文档采用 [MIT 许可证](LICENSE)。欢迎学习、修改、分发和商业使用。分发软件副本或实质性部分时，请保留版权声明和许可声明。

第三方代码、依赖和素材遵循各自的许可。图标及字体许可见 [Lucide](public/assets/lucide-license.txt)、[Noto Sans SC](public/assets/noto-sans-sc-OFL.txt) 和 [Noto Serif SC](public/assets/noto-serif-sc-OFL.txt)。图片、截图中的品牌标识及测试照片不在本项目的 MIT 授权范围内。
