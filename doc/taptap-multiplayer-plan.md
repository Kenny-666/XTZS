# TapTap H5 双人试炼与云存档实施计划

范围：中国大陆 TapTap 小游戏 H5。首版为好友按房间号加入的双人 PvE 试炼，四波敌人、共享胜负；不联网改造整段单人战役，不接排行榜、匹配或跨局奖励。掉线、切后台或对端长时间无响应时结束本局，不做重连或房主迁移。

| 步骤 | 实施内容 | 验收条件 |
| --- | --- | --- |
| 1. 确认平台契约 | 联机用 TapTap 登录、`getOnlineBattleManager`、建房/加房、自定义消息和房间事件；云档用 `getCloudSaveManager` 与本项目的身份交换服务。 | 官方文档支持目标宿主；开发者后台确认测试应用实际开通能力。CLI 的 `reference_only` 不代表已开通。 |
| 2. 走通联机 | 房主维护试炼的战斗状态；客机发送输入、插值显示房主快照。使用版本化双人房间；房主只信任来自同房队友的输入，客机只接受房主快照。 | 两人独立移动和攻击；共同消灭敌人并看到相同结果；离房、后台与断线正确释放监听和连接。 |
| 3. 隔离进度 | 试炼只保留内存状态，不调用战役保存、云同步或正式奖励逻辑。云端读写继续使用单人检查点。 | 两端单人检查点、解锁和历史成绩不变；没有联机云档写入。 |
| 4. 验证云存档 | 部署 HTTPS 身份服务，先用独立测试应用开只读包，再用隔离账号验证读写、并发、切号、超时和回退。 | 跨设备恢复正确，不发生串号或无提示的进度覆盖；原生更新若不支持条件写入，不把双设备并发写当成安全功能。详见[云存档方案](./taptap-cloud-save-plan.md)。 |
| 5. 打包与小范围验收 | 默认包关闭两项能力；独立启用联机测试、云档只读。记录包哈希、TapTap 版本和设备组合。 | 自动化、H5 验包及两台真机/两个账号的验收分别通过，才考虑上线。 |

## 开发包与真机验收

```powershell
$env:XTZS_TAPTAP_COOP_MODE = 'test'
pwsh -NoProfile -File .\build-taptap-h5.ps1
Remove-Item Env:XTZS_TAPTAP_COOP_MODE
```

联机与云档开关相互独立；如需同一个隔离测试包，同时按云档方案配置身份服务和只读模式。检查默认包没有联机入口；联机测试包只在宿主提供联机和登录 API 时显示入口。测试版可用房间号邀请，不等同于 TapTap 提供带密码的私密房间。

1. 两台设备安装同一个开发包，用不同授权账号；A 创建房间、B 输入房间号，A 开局。交换房主再测一次。
2. 中国大陆 Android / iOS：房主在等待好友时点「邀请 TapTap 好友」，在 TapTap 面板中选择并发送。好友点消息后进入「双人试炼」，核对预填的房间号，再点「加入」。分别测试冷启动和从后台返回，并确认好友面板打开期间房间仍可加入。PC H5 或宿主不支持好友接口时，继续用房间号。此流程用 [TapRelation `inviteTeam`](https://developer.taptap.cn/minigameapidoc/dev/api/open-api/relation/tap.getRelationManager/)，不拉取或保存好友列表。若真机的邀请消息未传入房间号，仍可手填；需要核对实际启动参数及后台邀请落地配置。
3. 两端同时移动并施放攻击，确认敌人血量、波次和结果一致；分别测试通关、全队倒下、主动退出、切后台和断网。验证异常结束可返回主页并创建新房。
4. 登录隔离云档测试账号，验证开局前后的单人档不变；换另一账号和设备验收云档归属及恢复。未经验证，不给生产包启用云写入。

网络预算：每端尝试发送不超过约 7 次/秒，不调用 `updateRoomProperties`；每条消息不超过 2048 UTF‑8 字节。房主可篡改房主状态，所以试炼结果不计入持久奖励或排名。

[联机教程](https://developer.taptap.cn/minigameapidoc/dev/tutorial/open-capabilities/multiplayer-battle-tutorial/multiplayer-battle/) · [联机 API](https://developer.taptap.cn/minigameapidoc/dev/api/multiplayer-overview/) · [云档管理器](https://developer.taptap.cn/minigameapidoc/dev/api/open-api/cloudsave/tap.getCloudSaveManager/)
