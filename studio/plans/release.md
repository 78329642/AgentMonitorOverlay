# Windows 和 Android 发布、安装和回退

状态　长期使用。2026-12-14 起使用 GitHub 独立包，旧版本和原安装路径原样保留。

## Android 发布（2026-12-14）

在源码版「设置 → 环境与维护 → 版本发布 → 新建发布」选择 AMO Android，也可以在发布 Studio 时勾选「同时发布 Android」。组合发布共用提交和公开说明，先检查两个目标，再依次发布。两条记录分别保留，第二项失败时只重试 Android。转正式版沿用已验收附件。

- 首次准备 JDK 17、Android SDK 36 和 Build Tools 36.0.0。优先使用 `JAVA_HOME` 和 `ANDROID_HOME`，也可在本机 `studio/.data/android-sdk.json` 填写 `jdk`、`sdk` 两个路径。保留原签名 `studio/release/direct/local-debug.keystore`，也可用 `AMO_ANDROID_KEYSTORE` 指向原文件。另行安全备份，切勿提交、上传或发给用户。
- 选高于已发版本和源码基准的 X.Y.Z。发布只修改隔离构建目录，versionCode 为 X × 1000000 + Y × 1000 + Z。GitHub 标签为 `amo-android-vX.Y.Z`，附件为 `Studio-Remote-X.Y.Z.apk` 和 `android.json`。
- 发布成功后分享 APK 直链或安装二维码。0.3.1 及更早版本首次需手动覆盖安装。新版手机默认检查正式版，测试人员可在「设置 → 检查更新」选择「正式版和测试版」。下载后仍由 Android 系统确认安装。

## Windows 发布

1. 在干净的源码目录完成验证，提交并推送需要分发的改动。Studio 只在源码版显示「设置 → 环境与维护 → 版本发布」。
2. 选工具、版本和测试版，核对 GitHub origin、分支、提交及公开说明。确认实际下载者能看到的内容后，再勾选确认。公有仓库的测试版也公开。
3. 发布脚本用已确认的提交导出隔离源码，执行 `npm ci`、类型检查、单测和独立构建，上传程序 ZIP 与 JSON 清单。只接受唯一、读写一致的 github.com origin；fork 不回退上游。发布需 GitHub CLI 和对应仓库的写权限。
4. 测试版验收后，选「转为正式版」沿用原附件。不要重新打包同一个版本。源码版的「本地 ZIP」打包本机工作区，包含未提交内容，只用于本地分享。

```powershell
npm run release -- status
npm run release -- github studio 0.9.48 <完整提交SHA> --dry-run
npm run release -- github studio 0.9.48 <完整提交SHA>
npm run release -- github-promote studio 0.9.48
```

命令中的版本与提交需要替换为实际值。只有第二行是预检，第三行会创建公开测试版，第四行会转正式。工具 id 为 `studio`、`reviewer`、`notes`。标签使用 `amo-<工具>-v<版本>`，附件使用 `<标签>-standalone-win.zip` 和 `<标签>-standalone.json`。带旧格式附件的标签不参加新客户端更新，仍不可重复使用。上传前再次核对写权限和目标仓库。

## 安装与检查

- 新用户解压独立 ZIP 后运行程序，保留该文件夹作为入口。Studio 自带的 Reviewer 和便签随 Studio 升级。单独下载的工具分别管理自己的更新。
- 每个工具只读配置仓库的公开 Releases，按稳定或测试通道选择最高版本。更新由用户确认。后台检查每 30 分钟一次，遇到 GitHub 限流显示可重试时间。客户端不读取发布机的 GitHub 凭据。
- 程序首先保留原版，按 GitHub 记录核对 ZIP 和清单的大小与 SHA-256。解压后按清单核验每个文件，并检查程序名、版本与仓库。切换只发生在校验通过之后。
- 每个仓库和每个工具分别在 `%LOCALAPPDATA%\AMO\standalone` 下保存版本、当前指向和通道设置。保留上一版。正常重启后原入口会指向选中的程序。回退只切换程序，不还原数据库。
- 运行中的会话不会因为下载完成被自动终止。只有用户确认、Host 复查没有运行中会话后，Studio 才重启。

## 失败排查

发布结果按步骤显示，完整日志写到 Studio 数据目录下的 `logs/releases`，包括预检、标准输出、错误流、失败用例和调用栈。日志不作为附件发布。升级失败后保留原程序，核对当前仓库、文件权限与检查时间，再重试。未同步提交应先核对，不自动推送。
