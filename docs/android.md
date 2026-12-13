# Android 开发与验收

Android 客户端使用与网页相同的本地界面，通过 HTTPS 访问用户自己的后端。APK 内嵌 `dist/`，没有远程 WebView 页面地址；服务器不能向客户端下发替代界面脚本。最低 Android 7 / API 24，目标与编译 API 36。

## 默认服务器与首次启动

2026年10月31日起，普通安装包构建预设 `https://175.178.219.223`，启动自动创建或复用访客会话并进入首页；网络失败展示重试，不再要求用户填写地址。地址编辑仅开发构建启用，详见 [自动连接说明](android-auto-connect.md)。下文涉及手动配置的旧步骤仅供开发环境参考。

## 当前验证边界

已生成 Capacitor Android 工程，使用真实 App、Local Notifications、Preferences 插件。纯日期规划与桥接调用顺序由本地测试覆盖。2026-10-26 用户已明确同意项目内 SDK 安装、对应许可与测试 APK 生成，取代 10 月 24 日暂缓决定。已安装命令行工具 22.0、platforms;android-36 r2、build-tools;35.0.0、platform-tools 37.0.1，使用现有 JDK 21 与项目内 Gradle 8.14.3。仅接受所选组件的 android-sdk-license。最终 APK 编译成功，内嵌资源已与本轮构建核对一致；实际手机安装及通知送达仍未验证。

## 本地网页与资源构建

需要 Node 24 和项目依赖。命令从仓库根目录运行：

```text
pnpm install --frozen-lockfile
pnpm dev
pnpm build
pnpm android:sync
```

`dev` 先构建资源，再启动 Node 后端并监听界面与后端变化。`build` 生成可部署的 `dist/`，`android:sync` 构建并将本地资源和插件复制到 Android 工程。SDK 尚未安装时仍可以生成及同步工程。

## 项目本地 SDK 准备（需要用户批准许可）

不需要修改系统 PATH，不需要全局安装 Gradle。不自动接受 SDK 条款。请先由用户阅读并批准 [Android SDK 许可和官方工具下载页](https://developer.android.com/studio#command-tools)，再下载和安装。

截至 2026-10-24，官方 Windows 工具包是 [commandlinetools-win-15859902_latest.zip](https://dl.google.com/android/repository/commandlinetools-win-15859902_latest.zip)，SHA-256：

```text
90ae805d20434428bffcb699c290860f19bb5f66a67e6b330067e3de801fb04a
```

只下载到忽略目录 `work/tooling/`。解压到 `work/android-sdk/cmdline-tools/latest/`，其中应有 `bin/sdkmanager.bat`、`lib/`、`NOTICE.txt`、`source.properties`。先核对下载校验值；工具版本后续改变时重新核对官方下载页。

只为当前 PowerShell 进程设置环境（示例 JDK 路径为本机已有安装；其他电脑使用自己的 JDK 21）：

```powershell
$env:JAVA_HOME = 'C:\Program Files\Java\latest\jdk-21'
$env:ANDROID_HOME = Join-Path (Get-Location) 'work/android-sdk'
$env:GRADLE_USER_HOME = Join-Path (Get-Location) 'work/gradle'
$env:ANDROID_USER_HOME = Join-Path (Get-Location) 'work/android-user'
# 在用户批准许可后执行；交互阅读并接受所需条款，不使用自动 yes 管道。
& "$env:ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager.bat" --sdk_root="$env:ANDROID_HOME" 'platform-tools' 'platforms;android-36' 'build-tools;35.0.0'
pnpm android:apk
```

SDK 包选择依据生成工程的 `compileSdkVersion=36` 和 [AGP 8.13.0 兼容表](https://developer.android.com/build/releases/agp-8-13-0-release-notes)，默认 Build Tools 35.0.0。工程附带 Gradle 8.14.3 Wrapper；首次编译还会下载 Gradle 及 Google/Maven Central 依赖。无需模拟器、NDK、CMake 或 Google 账号。可选的 Android Studio 必须另行批准后安装。

`android:apk` 将 debug APK 放到被 Git 忽略的 `work/artifacts/shiji-debug.apk`。这是调试签名包，用于试用，发布签名密钥不得进入 Git。调试密钥存于项目忽略的 work/android-user/，不改全局 SDK/JDK 配置。Windows 中文工作区由打包脚本仅在本次进程传入 android.overridePathCheck=true；以实际编译及 APK 校验结果为准，不把跳过目录警告当作构建成功。缺少 SDK/JDK 时脚本明确失败，不假报编译成功。

### 0.1.7 发布核对

试用包显示“食记试用版”，包名为 `cn.shiji.foodinventory.preview`。打包先执行本地测试，再构建并同步 Web、由 Gradle 调试签名，最后检查版本、包名、v2 签名、精确闹钟权限和每个 Web 文件的摘要。定义 `SHIJI_PREVIEW_CERT_SHA256` 可将试用签名固定到现有试用证书。通过校验后才生成 `work/artifacts/shiji-debug.apk` 和同名构建记录。

正式版保留包名 `cn.shiji.foodinventory`。先在隔离环境运行测试、同步 Web 和使用 `assembleRelease` 构建候选包。只在通过授权的受保护环境执行签名。使用独立取得的证书 SHA-256 设置当前进程的 `SHIJI_RELEASE_CERT_SHA256`，再执行 `pnpm android:verify-release <签名APK路径>`。校验完包名、证书、版本和与同次构建对应的资源后，仍需在实体机完成安装、升级与送达验收。

原 0.1.5 APK 实际使用试用包名，其证书与本轮试用证书不同。未绑定邮箱的旧访客须在旧应用仍可打开时先完成邮箱绑定和库存找回验证。具体版本与证书见本轮记录。[0.1.7 验收记录](../.scratch/project-optimization-20261212/verification.md)

## 服务器与私密配置

首次打开安装的应用时填写有效 HTTPS 后端地址。API 地址是 JSON API 的基址，不能使用含用户名、密码、查询字符串或片段的 URL。默认配置禁止 HTTP 与混合内容。后端允许打包应用的 `https://localhost` Origin，不能允许任意网站读取带会话的库存。

API 基址、设备 bearer 会话与本机通知开关使用 Android Preferences（SharedPreferences）；不是服务端 AI/SMTP 私钥的存放位置。应用禁止云备份和设备迁移备份以避免复制设备会话。卸载/清除应用数据会丢失本机配置；服务端库存按账号策略保留。生产环境仍需评估设备失窃、屏幕锁和会话撤销。

## 本地通知行为

- 本机通知开关独立于邮件通知；没有 SMTP 仍可启用 Android 通知。启动只检查权限，用户点“允许通知”才请求权限。
- 库存刷新、增加、编辑、开封、消费或撤销、返回前台、切换账号或服务器之后重新同步。同一会话内复用内容一致且仍在系统队列中的提醒。变更项单独撤换，失败时显示同步状态并允许重试。退出、更换会话、关闭本机提醒或发现通知权限已撤销时清理旧提醒。
- 默认按 Asia/Shanghai 每天 09:00 安排，尊重设置的时间与提前天数。每个日期最多一条汇总，包含件数，不在锁屏展示食品名称或邮箱。完整有效的包装日期才参与；已消费、已删除、日期未知的记录不参与。
- 每次打开和联网刷新后滚动规划接下来最多 30 天。请至少每月打开应用并成功联网同步；超过 30 天一直不再打开应用，后续本地提醒不会自动续期。界面提醒设置中显示此说明。邮件提醒可独立继续工作；其他设备的库存变化也要本机刷新后才更新本机计划。
- 日期提醒和约 10 秒后的测试通知都明确设为非精确调度，不请求精确闹钟权限。清单通过 manifest merger 删除插件贡献的精确权限。Doze、省电限制、系统强行停止、用户关闭通知频道等可能延迟或阻止显示。
- “测试通知已安排”仅表示插件接受调度。应关闭界面并检查通知中心/锁屏，不能据此声称实际送达。浏览器明确提示 Android 功能不可用，不模拟系统通知。

行为依据 [Capacitor Local Notifications](https://capacitorjs.com/docs/apis/local-notifications)、[Preferences](https://capacitorjs.com/docs/apis/preferences)、[App 前后台事件](https://capacitorjs.com/docs/apis/app)。安装版本 8.3.1 默认会尝试精确调度，因此所有请求显式设置 `isExactNotification:false`。

## 真机验收记录要求

在至少一台 Android 13+ 手机和实际试用品牌手机记录：设备型号/Android 版本、应用版本、系统通知权限和频道状态、通知测试安排时间/实际收到时间、锁屏与后台状态、省电设置。依次验证：

1. 首次启动无自动权限弹窗；拒绝权限后不安排通知，显式允许后可重试。
2. 测试通知安排后按 Home/关闭界面，记录通知中心和锁屏是否收到。
3. 实际未来的日期汇总在非精确时间窗口内收到；重启后计划是否仍存在。
4. 食品消费/删除、关闭本机提醒、退出账号后旧计划和通知被清除；换账号不显示前账号内容。
5. 网络不可用时错误可见；恢复网络/返回前台后库存与计划更新。

没有真机记录时统一标为“未验证”，不得以单元测试、工程同步或模拟器日志替代。

通知权限、提醒天数与本机测试位于独立的“提醒设置”；服务器连接位于“我的账号”。

## 软键盘与表单

2026-10-28 新版接入官方Keyboard8插件、resizeOnFullScreen与adjustResize。原生键盘显示时隐藏整个底栏，关闭后恢复；网页使用visualViewport与触屏焦点后备。输入框/相邻按钮按可见区域滚动，食品弹窗也会缩到实际可见高度。需要覆盖安装新APK才能获得原生事件。真机键盘/横屏/大字仍需检查，详见[验收记录](keyboard-avoidance-report.md)。
