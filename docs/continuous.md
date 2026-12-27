# Flux 持续创作验证记录

2026-12-26 在 Linux 本机开发。本地开发仓库为 BuckyOS 0.7.1（`1e636054e`），实机 Workflow 和 Task Manager 日志报告 `0.7.1+build261223.main.5947275a833e`（nightly）。本机 WebSDK 为 0.7.233，打包使用该 SDK 随附的 Deno。实机网关、独立测试服务和模拟响应分别记录。

## 应用升级

原应用是单个 `web` 子包。0.4.0 沿用 `did:bns:flux.lurenpluto`、`single` 实例和 objects、assets、series 三个桶，改为单个 `script` 子包。服务入口为 `main.ts`，按节点注入的端口监听，SDK 按 AppService 模式使用实例登录断言并管理续期。服务只对外提供浏览器资源和 `/runtime.json`，后者仅有版本与扫描状态。浏览器仍用用户自己的应用会话。没有启动创作、读取作品或发送通知的匿名 HTTP 接口。

`service/runner.js` 在启动时扫描一次，上一轮完成约 20 秒后再次扫描。逐个计划执行，一项耗时较长时后面的计划会延后。任务按计划时区的当地日期去重。已投递的生图任务可继续取回，未出图的旧日排队记录不会触发新生图。恢复时使用 OOD 记录中的幂等键，模型服务最终是否受理仍以 AICC 回执为准。后台接收内联图片、具名对象和 BuckyOS 桶地址，拒绝直接下载外部模型返回的任意网页地址。详见[存储说明](storage.md)。

`msg-center/notify` 是唯一额外声明的权限，且为可选项。计划指定通知时，只向当前实例所有者发应用通知，普通完成通知包含系列名、日期和回到执行记录的链接。连载互动会附上故事正文和选项。0.4.1 加入失败通知，包含失败步骤和已保留的结果类型。通知关闭时标记为已关闭，不自动重试。没有向私人 AI Thread 写入，相关授权需求见 [#965](https://github.com/buckyos/buckyos/issues/965)。0.4.3 起允许用户按计划启用 HomeStation 自动发布。

## 已验证

| 环境 | 观察 |
| --- | --- |
| 本机 BuckyOS 包工具 | `npm run pack:ood` 完成 doctor、构建、打包、读取包信息和摘要核对。只有 script 子包，含 deno.json、main.ts、service、web 和本地 SDK。 |
| 独立 Deno 与 NFS | `npm run test:daily` 用临时测试密钥、独立 nfs-server、回环端口和离线脚本目录。真实 SDK 向模拟 Verify Hub 交换应用登录断言。独立 NFS 的 TestKey 模式拒绝普通应用登记，测试仅对 NFS 使用临时测试 Control Panel 会话。生产入口只使用实例会话。 |
| 旧版数据 | 通过 0.3.2 旧版网页模块写入图片配方，新版以该版本建计划，再修改原配方，后台仍使用原版本。复测可将 `FLUX_OLD_WEB` 指向旧的已构建网页目录，再运行 `npm run test:daily`。 |
| 无浏览器运行 | 到点计划启动前没有当天记录。后台发起衍生、参考图生图和看图文案，校验原图、保存到系列并通知。重启后没有重复推理。AICC 和通知响应由测试提供，不消耗真实模型额度。 |
| 跨端与异常 | 两个隔离的浏览器上下文验证创建、暂停、手动执行、作品回链和分享文案预填。单测覆盖时区、夏令时、并发、月上限、错过日期、响应丢失、失败重试和连续失败暂停。 |
| 0.4.1 恢复测试 | 在独立 NFS 中模拟参考图生图超时，核对失败通知与重启去重。浏览器打开通知回链并复制详情、提示词和配方 JSON。用 0.4.0 格式的失败记录验证任务详情回查、手机端换模型、过期版本写入被拒、复用原提示词、只提交一次新生图、原图校验、提示词文案与成功通知。模型和通知接口使用测试响应。 |
| 0.4.3 计划管理 | 两台浏览器编辑同一份 v1 计划，保留原作、历史和暂停状态，检查主题、时间、策略、模型及 Skill，旧版本的条件写被拒绝。 |
| 0.4.3 发布 | 模拟发布协议未同意和已同意。Deno 中用模拟 RPC 验证看图文案、附件登记、受众与成功通知。独立 HomeStation 测试站验证真实好友可见图文和同键回执，附件经测试站暂存桶登记。 |
| 0.4.4 目录 | Deno 用模拟应用会话直接写入私有桶原图，再绑定到文档区 Pictures。验证应用与同一用户回读、跨账号隔离，以及浏览器对「整理作品目录」的确认与结果。 |
| 0.4.3 归档 | 独立 NFS 使用文件管理器的 NFSP 接口读取手动生图和持续创作的 Pictures 映射，核对只读标志和文件摘要，验证删除、补齐和拒绝覆盖同名文件。 |
| 0.4.2 回执与面板 | 模拟 AICC 仅返回 `named_object`，实际将原图写入独立 NFS，确认首次保存回执、下载、保存到系列、文案与通知完成。保持执行面板打开，检查排队至失败、离线后重连、配方选区、完成后的详情复制及关闭面板后显示原图。 |
| Workflow 诊断脚本 | 真实 SDK 配合隔离的模拟 RPC。成功时归档，子任务连续 24 次停在 Accepted 时标记未完成并请求取消，再归档本次计划。父任务不匹配时不发送取消请求。 |
| 本机 Script App 升级 | 实例从 0.3.2 静态网页升级到 0.4.0。节点启动了 script 容器，安装目录与打包目录逐文件一致，网关探测及后台扫描通过。 |
| 本机 Workflow | 无会话与无效会话的列表访问均被拒绝。登录后单次 `service.rpc` 通过校验、按时触发，但绑定给 Workflow 的子任务在观察期内未完成。已提交 [BuckyOS #967](https://github.com/buckyos/buckyos/issues/967)。 |

## 0.4.0 本机创作与 0.4.1 验收

在 0.4.0 上，关闭网页后 OOD 按计划触发，衍生完成。参考图生图任务从创建到失败共 257.211 秒，AICC 两次尝试均未返回图片，错误中的 600 秒来自超时配置。任务没有进入保存作品、写文案和成功通知阶段。已提交 [BuckyOS #968](https://github.com/buckyos/buckyos/issues/968)，上游为何提前中断仍待排查。

0.4.1 的分步耗时取自 Flux 后台，包含该步骤的本地处理、请求和等待。任务中心计时及服务商单次请求的耗时可能不同。旧记录仍可读取已有中间结果，不追发旧通知。失败通知、桌面实际展示与跳转、临时模型的可用性和计费仍需实机验证。若打算重试，用仍处于当地创作日且已开启的计划，确认模型、提示词和费用后提交。次日检查仍按原配置执行。

## 0.4.3 接口核对和实机验证范围

本机运行版本的 [HomeStation 身份解析](https://github.com/buckyos/buckyos/blob/5947275a833e0f88151daa5f6a2c54e9b6d52a03/src/frame/homestation/src/auth.rs#L98-L129)会把普通应用会话解析到所属账号，[受限会话](https://github.com/buckyos/buckyos/blob/5947275a833e0f88151daa5f6a2c54e9b6d52a03/src/frame/homestation/src/host.rs#L496-L516)不能直接发布。[对象登记](https://github.com/buckyos/buckyos/blob/5947275a833e0f88151daa5f6a2c54e9b6d52a03/src/frame/homestation/src/http.rs#L125-L138)需要调用方能读取原图。[发布任务](https://github.com/buckyos/buckyos/blob/5947275a833e0f88151daa5f6a2c54e9b6d52a03/src/frame/homestation/src/publish.rs#L1179-L1233)按账号和请求键去重。Flux 不代替用户接受协议，不在权限失败时切换身份。

原图写入和附件登记存在一个权限区别。仅有桶键的读取权限时，独立测试中可以读取桶文件，但 HomeStation 用于验证原图的 NDM 请求返回 403。根据 [NFS 登记写入方的持有记录](https://github.com/buckyos/buckyos/blob/5947275a833e0f88151daa5f6a2c54e9b6d52a03/src/frame/nfs_server/src/bucket/http.rs#L99-L134)，Flux 通过自己的会话直接上传原图后，同一账号的 Flux 脚本和网页会话均能通过 `/ndm/v1/store/get_object` 验证，另一用户仍返回 403。测试桶对模拟应用开放 `series` 桶的 `media/v1/renders/` 和 `assets` 桶的 `renders/` 前缀的读写，系统没有修改。不能据此推断其他应用写入的文件也能直接登记。

本轮没有使用实机账号发帖或调用计费模型。独立测试无法证明当前 Zone 的脚本身份能直接登记图片、发布或向关注者完成投递。真实使用前建议先手动核对一次图片和文案，再为一个计划选择合适的范围。发布失败时查看该记录的「执行详情」。确认系统文件管理器中显示的应用名，路径见[存储说明](storage.md)。

## 0.4.1 重试与 0.4.2 修复

2026-12-26 的实机重试中，AICC 只收到一次新的图生图任务，85.857 秒后成功。Flux 的运行记录在生成阶段一度中断，约 40 秒后取回该任务的输出，随后完成原图和作品对象绑定、三条文案与通知。消息中心记录为已投递。中断后的「生成图片」用时只覆盖恢复阶段，查原始生成用时请核对任务中心。同一任务 ID 在恢复前后只统计一次用量。

在隔离环境复现了两处问题。第一处是 AICC 即时响应只含图片对象 ID 时，旧代码把可选的桶地址写成 `ref: undefined`，SDK 无法将其编码为 JSON 对象。0.4.2 省略缺失字段，保留对象 ID 和任务 ID，继续按本人应用桶路径读取并核对。第二处是打开详情弹窗后列表暂停刷新，弹窗也没有检查新版本。现在面板仅跟踪打开的执行记录，关闭后同步列表。该修复不改变对象格式或已有计划。

桌面提示「Mock 数据加载失败」来自 BuckyOS Desktop 的通用错误页。登录续期成功和应用任务完成都不能证明桌面初始化成功。排查同类问题时，先单独检查 Flux 的执行记录和作品，再核对桌面初始化时的浏览器日志与 `apps.list` 请求。请勿分享会话、请求头、指令或图片原文。

## 0.5.0 连载和互动通知

- `npm test` 覆盖章节衔接、角色编辑、不同来源的选择、主动让 AI 决定、无人回答、无权读通知、无效输出、失败恢复、排期结束、夏令时与每月额度。
- `npm run test:daily` 使用打包脚本、独立 NFS 和两端浏览器。AICC 与消息中心模拟返回，检查是否用上章选择和线索衍生、是否在保存后发送下一题，以及画室改选、翻页和记忆编辑。
- `npm run test:notify-ui` 在 Chromium 加载 BuckyOS Desktop 的 `NotifyCard` 和 `NotifyWatch`。测试替换任务后端，点选两条走向和「交给 AI」，检查 Flux 能否读取桌面写出的答案，并验证过期时隐藏选项。
- `npm run test:notify -- --probe` 通过安装的 SDK 请求本机网关 `notify.get`，检查匿名与无效登录会话被拒绝。2026-12-26 分别收到 `AUTH_REQUIRED` 与 `INVALID_SESSION`。这项探测不能证明登录后的消息投递或回答成功。

### 用本人账号验证消息中心

在已安装 Flux 且已允许本人通知的机器上运行以下命令。无需先升级。它通过本机节点网关登录当前用户的 Flux 应用会话，密码隐藏输入，无需管理员权限。只向本人发两道测试题，不创建计划、不调用 AI、不发布动态。

```sh
cd /home/bucky/work/Flux
npm run test:notify
```

1. 在消息中心回答「Flux · 互动测试」第 1 章。脚本重复提交同一请求检查去重。30 秒内没有人回答时，脚本尝试通过 SDK 答第一项。检查 `notify.get` 结果、同题再次作答时首个结果是否保留。
2. 第 2 章不要回答。它设置 12 秒到期，脚本等待消息中心的过期扫描。结束时仅尝试取消本次创建而尚未结束的通知。消息中心可能保留已结束的测试记录。
3. 日志为 `.local/notify-dv.log`，仅记录测试步骤和结果。看到 `SDK answer` 表示走了自动答题路径。只有人工点选才验证了真实桌面交互。授权关闭时先核对用户通知设置与应用权限。
4. 该脚本使用登录用户的 Flux 会话。要覆盖后台 Script App 的实例身份，升级后可另建真实连载计划，在第一章的通知中作答，等下一次排期检查「剧情走向」显示的来源。再留一章不答，验证按时续写。这一步使用计划中的实际模型，可能计费。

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

安装后两次 `npm run probe` 均通过，HTTPS 网关的 `/runtime.json` 返回 `{"version":"0.4.0","scheduler":"ready"}`。这确认了应用登录、启动和计划扫描路径。此次安装探测未调用真实模型。之后单独开启的计划见上方本机创作记录，通知投递和会话长期续期仍需实机验证。

在运行构建的[触发处理](https://github.com/buckyos/buckyos/blob/5947275a833e0f88151daa5f6a2c54e9b6d52a03/src/kernel/workflow/src/server.rs#L2022-L2073)中，单次计划在创建子任务后即进入 Canceled。判断 RPC 完成仍要跟踪子任务的 Terminal 和 outcome。[子任务绑定](https://github.com/buckyos/buckyos/blob/5947275a833e0f88151daa5f6a2c54e9b6d52a03/src/kernel/workflow/src/scheduled_task_manager.rs#L555-L625)使用 Workflow 本身的应用身份。[服务启动入口](https://github.com/buckyos/buckyos/blob/5947275a833e0f88151daa5f6a2c54e9b6d52a03/src/kernel/workflow/src/main.rs#L254-L285)中的消息执行器[只轮询发送消息的任务](https://github.com/buckyos/buckyos/blob/5947275a833e0f88151daa5f6a2c54e9b6d52a03/src/kernel/workflow/src/send_message_executor.rs#L57-L74)，尚未确认谁接手 RPC 任务。复现范围和验收建议见 [#967](https://github.com/buckyos/buckyos/issues/967)，第三方授权唤醒另见 [#943](https://github.com/buckyos/buckyos/issues/943)。

Flux 0.4.0 继续使用自己的 Script App 扫描计划。Workflow 诊断未观察到成功时，组合命令会以非零状态退出，已完成的应用升级仍然生效。
