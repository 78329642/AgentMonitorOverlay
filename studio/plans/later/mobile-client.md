# 移动端后续

状态　以后推进。2026-12-14 已将 Android 直连与桌面接入放到 [设备连接](../done/device-connection.md)，工作台与设置见 [直连版 0.2.0](../done/mobile-workbench.md)。本页只保留暂未实施的范围。

旧版 Android / iOS 工程在 `studio/mobile/`，使用旧登录、转发和配对服务，无法连接独立版。新客户端位于 `studio/android-direct/`，有独立包名、设备密钥及本地调试签名。配置和实测入口见 [构建与联调](../../android-direct/README.md)。

- 正式签名及 GitHub APK 测试版与正式版通道尚未接入。签名材料不入库。当前仅显式指定 `--with-android` 的测试包随附手机签名包，由手机发起检查和安装。Windows 安装器不执行 APK。
- iOS、新消息后台推送、跨公网中转和跨项目文件浏览均待后续评估。
