# Flux 0.4.0 持续创作验证记录

2026-12-26 在 Linux 本机开发。本地开发仓库为 BuckyOS 0.7.1（`1e636054e`），实机 Workflow 和 Task Manager 日志报告 `0.7.1+build261223.main.5947275a833e`（nightly）。本机 WebSDK 为 0.7.233，打包使用该 SDK 随附的 Deno。实机网关、独立测试服务和模拟响应分别记录。

## 应用升级

原应用是单个 `web` 子包。0.4.0 沿用 `did:bns:flux.lurenpluto`、`single` 实例和 objects、assets、series 三个桶，改为单个 `script` 子包。服务入口为 `main.ts`，按节点注入的端口监听，SDK 按 AppService 模式使用实例登录断言并管理续期。服务只对外提供浏览器资源和 `/runtime.json`，后者仅有版本与扫描状态。浏览器仍用用户自己的应用会话。没有启动创作、读取作品或发送通知的匿名 HTTP 接口。

`service/runner.js` 在启动时扫描一次，上一轮完成约 20 秒后再次扫描。逐个计划执行，一项耗时较长时后面的计划会延后。任务按计划时区的当地日期去重。已投递的生图任务可继续取回，未出图的旧日排队记录不会触发新生图。恢复时使用 OOD 记录中的幂等键，模型服务最终是否受理仍以 AICC 回执为准。后台接收内联图片、具名对象和 BuckyOS 桶地址，拒绝直接下载外部模型返回的任意网页地址。详见[存储说明](storage.md)。

`msg-center/notify` 是唯一额外声明的权限，且为可选项。计划指定通知时，只向当前实例所有者发应用通知，正文包含系列名、日期和回到作品的链接。通知关闭时标记为已关闭，不自动重试。没有向私人 AI Thread 写入，也没有自动发布到 HomeStation。对应的授权与撤销需求见 [#965](https://github.com/buckyos/buckyos/issues/965)。

## 已验证

| 环境 | 观察 |
| --- | --- |
| 本机 BuckyOS 包工具 | `npm run pack:ood` 完成 doctor、构建、打包、读取包信息和摘要核对。只有 script 子包，含 deno.json、main.ts、service、web 和本地 SDK。 |
| 独立 Deno 与 NFS | `npm run test:daily` 用临时测试密钥、独立 nfs-server、回环端口和离线脚本目录。真实 SDK 向模拟 Verify Hub 交换应用登录断言。独立 NFS 的 TestKey 模式拒绝普通应用登记，测试仅对 NFS 使用临时测试 Control Panel 会话。生产入口只使用实例会话。 |
| 旧版数据 | 通过 0.3.2 旧版网页模块写入图片配方，0.4.0 以该版本建计划，再修改原配方，后台仍使用原版本。复测可将 `FLUX_OLD_WEB` 指向旧的已构建网页目录，再运行 `npm run test:daily`。 |
| 无浏览器运行 | 到点计划启动前没有当天记录。后台发起衍生、参考图生图和看图文案，校验原图、保存到系列并通知。重启后没有重复推理。AICC 和通知响应由测试提供，不消耗真实模型额度。 |
| 跨端与异常 | 两个隔离的浏览器上下文验证创建、暂停、手动执行、作品回链和分享文案预填。单测覆盖时区、夏令时、并发、月上限、错过日期、响应丢失、失败重试和连续失败暂停。 |
| Workflow 诊断脚本 | 真实 SDK 配合隔离的模拟 RPC。成功时归档，子任务连续 24 次停在 Accepted 时标记未完成并请求取消，再归档本次计划。父任务不匹配时不发送取消请求。 |
| 本机 Script App 升级 | 实例从 0.3.2 静态网页升级到 0.4.0。节点启动了 script 容器，安装目录与打包目录逐文件一致，网关探测及后台扫描通过。 |
| 本机 Workflow | 无会话与无效会话的列表访问均被拒绝。登录后单次 `service.rpc` 通过校验、按时触发，但绑定给 Workflow 的子任务在观察期内未完成。已提交 [BuckyOS #967](https://github.com/buckyos/buckyos/issues/967)。 |

## 在自己的 OOD 上验证

使用本机普通用户终端，Node.js 22.18 或更新版本。以下命令操作真实 Zone，部署后通过一次短期登录额外运行一次只读 RPC 的调度试验。输入密码时不回显。

```sh
cd /home/bucky/work/Flux
npm run deploy:verify
```

- 仅安装或升级时用 `npm run deploy`。确认原实例升级、安装版本和摘要、HTTPS 页面和后台状态。若已提交但尚未就绪，先查安装任务，再用 `npm run probe` 检查。部署探测要求后台完成扫描。初始化失败、应用身份读取桶失败或未切换到新服务都需要检查。
- 打开原先的系列，核对旧图和配方。可选择一份配方，设置当天稍后的时间并把本月上限设为一张，确认 AI 配置和可能的费用后开启，关闭网页。检查通知是否只到本人、能否返回当天作品、原图能否在另一端取回。此步骤需要真实模型，部署和 Workflow 验证均不会自动创建创作计划。
- 仅检查 Workflow 权限和参数时运行 `node scripts/workflow-dv.ts --probe`。已经部署后也可单独运行 `node scripts/workflow-dv.ts` 验证调度。它先用相同会话直接查询 Workflow 的 `get_capabilities`，再以 Control Panel 本人身份创建单次任务，目标是相同的只读查询。约 9 秒后触发，每 3 秒观察一次，最多 24 次。只在确认归属且子任务仍是 Accepted 时请求取消，最后归档本次计划。无 AI 或对外发布。
- 匿名结果在 `.local/workflow-probe.log`，登录测试在 `.local/workflow-dv.log`。检查触发历史、子任务类型、执行方、阶段和结果。应用部署后如果只有 Workflow 验证失败，请单独复查这段日志。没有必要为了重测定时任务重新部署 Flux。

## 2026-12-26 实机升级与 Workflow 诊断

以下时间为 UTC。使用 `npm run deploy:verify`，先升级 Flux 再单独测试 Workflow。

| 时间 | 证据 |
| --- | --- |
| 16:05:57.591 | node_daemon 记录 `buckyos-app-flux` 容器启动，类型为 `script`。 |
| 16:06:01.783 | Control Panel 记录安装包的 SHA-256 与本地 `flux-0.4.0.pikg` 一致，摘要为 `e8f46218191ea518e905530c1eb68c0ead85a486c41d296bcc65d65da8557184`。 |
| 16:06:03.206–16:06:03.284 | 同一 Control Panel 会话直接查询 Workflow 的 `get_capabilities` 成功，单次目标校验成功，计划进入 Running。 |
| 16:06:12.842 | 任务中心记录创建 `workflow.execute_rpc/v1`，初始状态 Promised、Unbound。 |
| 16:06:15.321–16:07:15.494 | 21 次采样跨越 60.173 秒。触发记录为 `task_created`，子任务执行方为 `workflow`，始终处于 Accepted，revision 为 2，无 outcome。同期 Workflow 持续上报心跳。 |
| 16:07:15.512–16:07:15.523 | 请求取消本次子任务后立即回读仍为 Accepted。计划归档返回 Canceled，子任务最终状态未确认。 |

安装后两次 `npm run probe` 均通过，HTTPS 网关的 `/runtime.json` 返回 `{"version":"0.4.0","scheduler":"ready"}`。这确认了应用登录、启动和计划扫描路径。本次诊断未调用真实模型，未验证实际创作写入、通知投递和会话长期续期。

在运行构建的[触发处理](https://github.com/buckyos/buckyos/blob/5947275a833e0f88151daa5f6a2c54e9b6d52a03/src/kernel/workflow/src/server.rs#L2022-L2073)中，单次计划在创建子任务后即进入 Canceled。判断 RPC 完成仍要跟踪子任务的 Terminal 和 outcome。[子任务绑定](https://github.com/buckyos/buckyos/blob/5947275a833e0f88151daa5f6a2c54e9b6d52a03/src/kernel/workflow/src/scheduled_task_manager.rs#L555-L625)使用 Workflow 本身的应用身份。[服务启动入口](https://github.com/buckyos/buckyos/blob/5947275a833e0f88151daa5f6a2c54e9b6d52a03/src/kernel/workflow/src/main.rs#L254-L285)中的消息执行器[只轮询发送消息的任务](https://github.com/buckyos/buckyos/blob/5947275a833e0f88151daa5f6a2c54e9b6d52a03/src/kernel/workflow/src/send_message_executor.rs#L57-L74)，尚未确认谁接手 RPC 任务。复现范围和验收建议见 [#967](https://github.com/buckyos/buckyos/issues/967)，第三方授权唤醒另见 [#943](https://github.com/buckyos/buckyos/issues/943)。

Flux 0.4.0 继续使用自己的 Script App 扫描计划。Workflow 诊断未观察到成功时，组合命令会以非零状态退出，已完成的应用升级仍然生效。
