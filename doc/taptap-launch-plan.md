# 《仙途追杀》TapTap 小游戏上线计划

**目标：中国大陆 TapTap 内直接玩的 H5 小游戏，不需要 APK。** [官方 H5 适配指南](https://developer.taptap.cn/minigameapidoc/dev/engine/h5-adaptation/)支持 H5 发布。按 [TapTap CLI 的 H5 参考](https://cdn.jsdelivr.net/npm/@taptap/cli@2026.12.17/skills/taptap-package-management/references/h5-directory-upload.md)，输入目录根部包含 `index.html`；预打包 ZIP 则须恰好一层游戏目录，例如 `xtzs/index.html`。首发使用当前 Canvas 2D 内容：序章、20 关主线、完成首轮后解锁无尽试炼。63 关 Cocos 战役不是这个包的内容，不用于商店宣传。

| 阶段 | 工作与验收 |
| --- | --- |
| 1. 确定路线 | 采用官方 H5 ZIP，不使用安卓 APK、微信模板或仅提交网址。开发者在[后台创建小游戏](https://developer.taptap.cn/minigameapidoc/quick-start/guide/creation-improvement/)并核对账号可见的 H5 接入、SDK 和备案要求。 |
| 2. 构建候选 | 运行 `pwsh -NoProfile -File .\build-taptap-h5.ps1`，生成 `dist/xtzs-taptap-h5.zip`；脚本检查 ZIP 目录与文件哈希，包含 22 首配乐及音效精灵。候选不请求浏览器全屏，不读取调试参数或加载 3D；普通网页和调试版保留原路径。通过离线产物检查、玩法回归与 H5 自测。 |
| 3. 开发包上传 | 按[官方上传与自测指南](https://developer.taptap.cn/minigameapidoc/dev/engine/cli-guide/package-upload/)上传 H5 开发包，等待处理并生成自测二维码。记录 ZIP SHA-256 与后台版本；不上传密钥或借用其他主体。 |
| 4. TapTap 真机验收 | 用 Android、iOS 的 TapTap 客户端分别验收首启、横竖屏与安全区、触控、音效、切后台恢复、同一账号/宿主中的存档继续、主线末关解锁无尽和无尽持续运行。若后台审核要求平台 API，按实际要求接入后重打同一套测试。 |
| 5. 合规与上线 | 核对发行主体和[小游戏前置备案](https://developer.taptap.cn/minigameapidoc/quick-start/guide/pre-filing/)，审计素材授权和真实数据行为，准备图标、实机截图、简介与隐私材料。按[版本提审流程](https://developer.taptap.cn/minigameapidoc/quick-start/guide/game-publish/version/)送审，审核通过后确认在 TapTap 内可直接进入游戏。 |

本地候选不等同于 TapTap 客户端实测或可正式上线。后台的项目权限、应用标识、备案及审核必须由发行方确认。H5 宿主注入 `window.tap`，本地包不引入第三方 SDK 或自建登录服务；官方通用创建指南要求接入 TapTap 登录，尚未确认纯单机 H5 是否豁免。若后台要求登录，按官方 `tap.login` / 服务端 `code2Session` 流程实现，应用密钥只放服务端，不能嵌入 ZIP。

开发包预检（登录的是开发者 CLI，不是游戏内玩家；用真实后台 ID 替换占位值）：

```powershell
taptap-cli auth login
taptap-cli upload-h5-package .\dist\h5-qa --dev-id DEV_ID --app-id APP_ID --screen-orientation 0 --dry-run
```

预检通过且有上传权限后，去掉 `--dry-run`，按交互确认实际上传。`0` 指横屏。不要把 APK 上传到小游戏条目。

## 历史方案：Android APK（本次不采用）

首发范围：Cocos Creator 3.8.8、Android ARM64、横屏单人玩法，以玄剑宗无尽试炼为主。保留现有 63 关战役和关间存档，但不宣称与 Canvas 网页版等价；如果战役不能通过真机验收，则先修复再提交，不把未验收内容当作正式功能宣传。首个交付是内部验证包，不等同于 TapTap 预约、公开测试或正式上线。

| 阶段 | 实施工作 | 完成标准 |
| --- | --- | --- |
| 1. 固定基线 | 在 `Kenny-Jin-update` 收敛回归；保留网页双入口、原生试炼、原生 63 关验证。 | 生成物一致、构建和回归通过；明确仍有差异的玩法、视听与剧情。 |
| 2. Android 验证包 | 用现有无签名构建流程打出独立测试包名的 ARM64 Release；核对目标 SDK、ZIP 和所有 ARM64 ELF 的 16 KiB 对齐。 | 记录源码提交、包名、版本、APK SHA-256；测试标识和未签名包不上传商店。 |
| 3. 真机与缺陷闭环 | 在至少一台中低端和一台近期 ARM64 真机验收；条件允许在 16 KiB 环境另测。测试冷启动、刘海和横屏、触控、切后台、声音、无尽持续 20–30 分钟、阵眼和长老、死亡重开，以及序章、战役存读档。修复后重打和复测。 | 无可复现崩溃、黑屏、输入卡死、存档损坏或阻塞进度；记录设备、系统、帧率/发热和精确 APK 哈希。 |
| 4. 商店与合规 | 发行人并行确认大陆或国际渠道、测试/正式资格、主体、包名、所需审批与商店材料。逐项盘点美术、字体、音乐、音效授权及合作贡献者发行权；核对实际 APK 权限、SDK、网络和数据行为，再定稿隐私披露。 | 以对应 TapTap 后台要求和发行人的授权确认作为验收依据；未核实条件不按豁免处理。准备图标、实机截图、简介与反馈渠道。 |
| 5. 正式候选 | 用批准的包名和递增版本重建；由发行人在受控环境用正式密钥签名。验签、核对证书指纹和哈希，并将同一个 APK 做干净安装与覆盖安装（如有旧版）。 | 最终候选包签名、兼容性和真机记录可追溯。密钥与口令不进入 Git、聊天或构建日志。 |
| 6. 审核与上线 | 在对应开发者后台创建条目、上传最终 APK、提交审核；按反馈迭代。审核通过后再由发行人确认发布与回滚预案。 | TapTap 后台显示已上线，目标地区能够从商店页下载并启动正式包。 |

## 上传前的待确认项

- 当前构建使用 min SDK 21、target SDK 36；这不是 TapTap 要求的证明。发布时按批准的值验包。
- 构建号 943 的验证 APK 已确认桌面名称为「仙途追杀」。正式包仍须替换模板图标，使用经授权的最终图标并检查安装效果。
- 已清理历史 APK 合并引入的 Google Play Billing 和网络权限，构建号 943 的 APK 未声明权限。后续集成渠道组件时必须重新审计最终包的权限和实际数据行为，再定稿隐私披露。
- 本轮构建号 943：`com.example.xtzs.verify`，`0.94.2-qa`，ARM64，min SDK 21 / target SDK 36。测试签名 APK SHA-256：`FE3CCF1480BB6A38BB11A0E7C3288C735F852424DF2A0C65AA538A439A93011E`。已通过 ZIP/ELF 对齐与测试签名检查；未连接真机，不可用于商店。
- 每次真机验收记录：APK SHA-256、包名、版本、设备/系统、冷启动/触控/前后台/存档结果、无尽持续时间、掉帧或发热、缺陷编号。回归通过不代替此记录。

详见 [Android/TapTap 发布与验包手册](./android-taptap-release.md)。禁止用验证包冒充正式包；未获得发行主体、目标地区、发布密钥、真机验收及后台审核结果时，不标记为可上线。
