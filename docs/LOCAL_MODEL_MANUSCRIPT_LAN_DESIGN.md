# 手稿：局域网本地模型与长篇上下文减负（设计草案）

基线：[`main @ 3a65d5e`](https://github.com/Aryuan026/AetherOS/tree/3a65d5eac60e5242110fb2c46507e91e811dbca2)（#28 已合入）。只讨论下一轮选择，**本文不增加运行能力，不改变现有部署，不与 #21–26 的开放设计或剧情分支叠放**。

目标：先让家中电脑上的已有轻量写作模型服务能够被同网设备的 AetherOS 使用，减少经公网远程推理的等待；再单独验证能否把酒馆式长提示削减到小模型可承受的规模，同时保留人物、情节和文笔。真实使用优先为短提示扩写：人类只输入两三句情节或人物行为方向，写手扩成可直接接稿的双主角完整小说场景（不是扮演角色一问一答、不是提纲）。延续人物语气、视角、既定事实、场景与叙述节奏，默认沿用现行约600–1200字的写作要求，尊重显式长度。两项增益必须分别量化，不能把换网络误当成模型速度提升，或把少发文字误当成创作质量不变。

## 1. 源码现状与最短改法

| 现有 owner / 入口 | 当前行为及需验证的缺口 |
| --- | --- |
| [README](https://github.com/Aryuan026/AetherOS/blob/3a65d5eac60e5242110fb2c46507e91e811dbca2/README.md#L385-L395) / [vite.config.ts](https://github.com/Aryuan026/AetherOS/blob/3a65d5eac60e5242110fb2c46507e91e811dbca2/vite.config.ts#L95-L153) | 静态网页、本机 IndexedDB、相对资源路径，公开站不转发聊天模型请求。不同 origin / 浏览器 / APK 的 IndexedDB 不会共享。 |
| [Settings.fetchModels](https://github.com/Aryuan026/AetherOS/blob/3a65d5eac60e5242110fb2c46507e91e811dbca2/apps/Settings.tsx#L344-L369) / [API 预设](https://github.com/Aryuan026/AetherOS/blob/3a65d5eac60e5242110fb2c46507e91e811dbca2/utils/apiPresets.ts) / [NovelApp](https://github.com/Aryuan026/AetherOS/blob/3a65d5eac60e5242110fb2c46507e91e811dbca2/apps/NovelApp.tsx#L346-L359) | 现有 Base URL / model / key、`GET /models` 和显式保存并启用。手稿沿用当前全局 `apiConfig`；切换全局预设会影响其他消费者，并非已有「仅这一部书专用模型」开关。 |
| [NovelWriter.runGeneration](https://github.com/Aryuan026/AetherOS/blob/3a65d5eac60e5242110fb2c46507e91e811dbca2/components/novel/NovelWriter.tsx#L142-L262) | 浏览器直接 `POST <baseUrl>/chat/completions`，读完整 JSON，正文送回现有稿件 owner。每轮拼全部旧章摘要和当前章全部正文；`max_tokens=8000` 只是输出参数，未见手稿总输入预算。 |
| [章末归档](https://github.com/Aryuan026/AetherOS/blob/3a65d5eac60e5242110fb2c46507e91e811dbca2/components/novel/NovelWriter.tsx#L337-L402) | 另一次现有调用：此前各章摘要各取前300字符，本章请求前200000字符；总量仍可增长。玩家确认后才保存 summary segment。不能把截断后的摘要当全章证据。 |
| [buildPlainNovelPrompt](https://github.com/Aryuan026/AetherOS/blob/3a65d5eac60e5242110fb2c46507e91e811dbca2/utils/novelUtils.ts#L18-L72) / [世界书投影](https://github.com/Aryuan026/AetherOS/blob/3a65d5eac60e5242110fb2c46507e91e811dbca2/utils/worldbookRuntime.ts) | 作品、人物、已确认方向、现场、创作方案和按需资料有各自输入。手稿现行世界书预算为总1800字符、最多4条、单条650字符；查询使用本轮要求及上文末4000字符。选中角色提供资料范围，不把整张角色聊天人设当写作要求。 |
| [Tavern 导入](https://github.com/Aryuan026/AetherOS/blob/3a65d5eac60e5242110fb2c46507e91e811dbca2/utils/tavernImport.ts) / [创作方案](https://github.com/Aryuan026/AetherOS/blob/3a65d5eac60e5242110fb2c46507e91e811dbca2/utils/creativeSchemeRuntime.ts) | 现有角色卡 V2/V3 与世界书分组合同已能保留材料。不要再写酒馆导入器或启用未知脚本；创作方案按已选择版本投影，不叠两套方案。 |
| [NovelWorkspace](https://github.com/Aryuan026/AetherOS/blob/3a65d5eac60e5242110fb2c46507e91e811dbca2/components/novel/NovelWorkspace.tsx) / [任务路由](https://github.com/Aryuan026/AetherOS/blob/3a65d5eac60e5242110fb2c46507e91e811dbca2/utils/aiRuntime/routing.ts) / [sceneLifecycle](https://github.com/Aryuan026/AetherOS/blob/3a65d5eac60e5242110fb2c46507e91e811dbca2/domain/narrative/sceneLifecycle.ts#L124-L178) | 故事线主持已走独立系统主持预设；正文/章节总结当前直接用 apiConfig。故事经历需玩家确认，正文、建议、已确认经历不是一个权威。 |
| [NovelBook/Segment](https://github.com/Aryuan026/AetherOS/blob/3a65d5eac60e5242110fb2c46507e91e811dbca2/types.ts#L580-L617) / [novelPersistence](https://github.com/Aryuan026/AetherOS/blob/3a65d5eac60e5242110fb2c46507e91e811dbca2/utils/novelPersistence.ts) | 稿件持久化先落库才提交状态；世界书递送回执在正文持久化后记录。没有必要另建模型端会话数据库。 |

## 2. 第一阶段：局域网直连，不先动正文编排

### P0：先验现有 API 预设就够不够

```text
设备浏览器 / APK（现有稿件、世界书、场景状态与请求组装）
  -> 同网经授权的 OpenAI-compatible /v1（Mac / 局域网模型运行器）
  <- JSON 模型响应 -> 现有稿件持久化 + 原回执
```

海外 VPS / GitHub Pages 在这种形态下只是下载网页的来源，不在手稿推理数据路径上。因此先用开发/独立测试页面测到 **实际 endpoint**，再对已打开的部署网页测。浏览器访问 `localhost` 指本设备，手机的 localhost 不是 Mac；实际 LAN 服务地址与可达性由操作者确认。不通过 Home 中转，不要求后台服务器常驻新的对话栈。

- 优先复用操作者已安装的 Ollama / MLX 或其他确实实现 OpenAI Chat Completions 的运行器；模型是否真能写中文由同题测试决定。先选已有轻量模型和其可验证的有效上下文/生成参数；不主动下载大模型。
- 用隔离浏览器配置或已授权测试环境，显式填写本地预设；确认 `/models` 和非流式 `/chat/completions` 返回现有解析器所需字段，然后只用合成素材写一段并读回。保留原预设供手动恢复，测试时不让普通 Chat/主动来信误消费试验配置。**先不增加设置项**；确需作文与主持独立模型，才按现有 preset owner/任务路由给手稿入口显式绑定。不能凭空声称手稿已支持单独预设。
- 同网访问是一次显式授权，不是公网模型服务。模型监听限制在受控网络；优先服务端验专用限权、可撤销令牌（如果运行器没有鉴权，隔离单机回环试验先可测，同网接入前需现有可信代理提供鉴权）。不要把厂商密钥放入公开页面、环境构建产物、Git、日志或分享备份。浏览器中可用的 LAN token 不是服务端主密钥，服务不接受客户端指定上游 URL 或动态透传其他接口。
- 已部署 HTTPS origin 请求私网地址需要实际验证 TLS / mixed content、跨域预检（含 Authorization、Content-Type）和浏览器 Local Network Access 权限，按可信具体 origin 放行。优先现有受信 HTTPS 或本地同源测试；若浏览器拒绝，停下换经授权且可验证的入口。不关浏览器安全检查、不设任意 origin、无公网暴露、不自动探测内网或后台向 LAN 发请求。已打开网页能否继续使用与下线后能否新启动 online-first 网页是两件事，不宣称离线壳已实现。
- 跨 origin 的新页面不要复制旧 IndexedDB；需跨设备迁移时走原整机备份/恢复，含配置的备份只由用户持有。运行器仅负责此次推理，不保管本书剧情历史，不将 AetherOS 的虚构作品写进其他系统。

浏览器规则参考：[Chrome Local Network Access](https://developer.chrome.com/docs/modern-web-guidance/guides/security/local-network-access)、[MDN CORS](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CORS)。不同手机浏览器/PWA/WebView行为必须实测。

### 同一局域网服务的其他客户端候选（不共享存档）

[TauriTavern 官方架构说明](https://tauritavern.github.io/en/guide/introduction)采用 Tauri 原生端处理网络请求，网络权限与浏览器 AetherOS 不同。[官方 Release](https://github.com/Darkatse/TauriTavern/releases) v2.5.1 有 iOS arm64 与 TestFlight IPA 文件；[公开 TestFlight 邀请](https://testflight.apple.com/join/gpqAdeTm)于本稿日期显示 beta 已满，[维护者说明 #237](https://github.com/Darkatse/TauriTavern/issues/237)又明确公测版存在模型通道/扩展限制，因此不据此承诺可安装或自定义 LAN API 可用。若实际合法安装版本允许自定义 OpenAI-compatible provider，验同一个 LAN endpoint profile（baseURL / model / 独立可撤销 client token）；两端各一次合成输入，检查各自请求实到、响应、原件读回及失败无公网自动降级。TT 的剧情、AetherOS 的稿件仍各归原 owner；不新增 TT 代码、跨端协议或共享记忆。iOS 真机安装与网络连通尚未实测。

### P0 验收（仅在用户批准后实际运行）

1. 同一台模型主机、同一模型/量化/上下文/采样与合成输入：Mac 直接调用、同网另一设备经现有页面调用；仅当已存在同一后端的远程合法路径，才加远程对照。分别记录模型加载/热机、首包/完整响应、生成 token/s 和端到端耗时，按真实路径记录而非假设 「海外慢」。现有手稿非流式，不能从完整 JSON 的返回时间推算模型首 token；若运行器单独有流式探针，可记真实 TTFT，前台流式呈现不在本阶段。
2. 利用合成稿验证成功保存并能够原件读回；认证失败、模型名不存在、拒绝 LNA / CORS、断网、中途断连、资源上限、空输出 / 非 JSON、重复点击及换预设/切书时返回旧结果，不应将未知冒充成功或在其他模型自动补发。无完整结果不得写正文、推进已确认经历或生成递送成功回执。保持未完成用户要求与既有稿件可恢复；现行 send 先清输入、reroll 先删除旧段落（[`NovelWriter` L264–L299](https://github.com/Aryuan026/AetherOS/blob/3a65d5eac60e5242110fb2c46507e91e811dbca2/components/novel/NovelWriter.tsx#L264-L299)），这两条是 LAN 失败/重试的重点复验，若实证有损失，仅窄修原入口，再签 P0。不要将重试/取消等同于上游确定停机。
3. 记录浏览器/运行器版本、服务器资源峰值、实际返回、端到端延迟（秒）及是否触发云端请求；不上线、不接真实私稿，缺真实手机则不代签。若已有入口全绿，P0 不需要产品代码。

## 3. 第二阶段：只压手稿实际请求，而非删历史

优先复用已有数据：书名/作者选定人物和作品设定、Narrative run/scene/confirmed receipts、已有章摘要、原文段落、世界书和创作方案。参考 [Chat 接续便签合同](https://github.com/Aryuan026/AetherOS/blob/3a65d5eac60e5242110fb2c46507e91e811dbca2/docs/CONVERSATION_CONTINUITY_CONTRACT.md)：便签可重建、有准确来源范围、修改后失效，不能把普通 Chat 的便签或其关系记忆直接塞进手稿。

以当前 `runGeneration -> buildPlainNovelPrompt` 的上文组装为唯一切口，先记录真实每项字符数/token（估算必须标识版本，provider 的 usage 字段若有则优先），再做同一小模型受预算的投影。保留原文与旧版本；短书/短章低于预算时保持现有行为。推荐优先级：

| 输入层 | 如何减负 |
| --- | --- |
| 本轮要求、已确认现场 / 约束、书内必要人物/设定 | 始终保留本轮必须知道的事实与叙事边界。超预算则报告项/建议缩小本轮，不把必需资料无声截掉，不令模型自行改确认事实。 |
| 当前章/当前幕最新正文 | 完整段落留尾部，预算按完整段落切分；较旧部分只用有效且可回查的回顾。不得把别的分支或其他角色知情范围混入。 |
| 更早章的摘要与悬而未决的线索 | 首先重用现有已确认章摘要，选少量相关旧章/连续性材料，保持时间/实体/因果必要事实。不要把全部摘要每轮加回；对明确引用旧事件，可按同一书/路线身份查回原段落。遗漏或覆盖不全明确显示为上下文缺口；不回填伪造事实。 |
| 世界书 / Tavern / 创作方案 | 保留已有 source/知识范围/显式启用/相关性/预算/版本约束。先测这一层是否仍占主导；若确需更短创作方案，由玩家明确选择适用短方案，不擅自删掉创作规则或替换角色设定。 |

总输入预算由模型实际运行配置决定（上下文容量减输出保留再减安全余量），先以有效 8K/16K 档测试，档位仅示例、不默认强制使用。限制当前固定 8000 输出预留；输出允许自然收束，不为省 token 改为提纲/摘要。不能因服务声称 32K 就假设真实推理容量足够。章末摘要本身也必须在相同有效预算下处理；长章节需按原文完整边界分段合并，记录覆盖范围，玩家确认后再形成现有 summary segment。不能以「前200000字符」当完整覆盖。摘要失败/陈旧时保留正文和原有效材料、保留草稿，不能继续使用已经失效的摘要假装连续。

同一有效回顾使用源段落身份/正文版本（或现有内容指纹）识别，重复请求不重新整理；只在真正跨预算或章末才请求更新。编辑、删除、重随、恢复导致覆盖变更时先失效再明确重建；若现有章摘要无足够来源证明，视为历史参考，不能作为新高权威事实。关联现有 bookId、进度套组、面具、角色及可验证 route/branch/scene ID；没有角色的普通书使用本书自己的范围，不从其他生活关系补取。无证据的 legacy 未标注段落不猜测路线；试验只选单一路线或能被现有 owner 证明的范围，必要时 HOLD 多路线单独复核。所有衍生摘要只用于递送，剧情真相及新世界书条目仍沿既有玩家确认、世界书候选与明确写入。无新的通用上下文服务、向量库、共享聊天存储或每轮审稿 agent。

### P1/P2 验收设计

- 固定同一合成原创样本（短章、长章、十几章累积、改稿、撤回/换线、远处伏笔复用、相似名字/错误 scope），同一模型/量化/采样/输入与输出额度，冻结原请求和候选请求。P1 用单章/单线固定可读材料；P2 独立验跨章、失效重建以及章末归档。短章基线无变化；长输入按真实 token 降至上下文约束内，故意超出必需输入则正确拒绝/提示，而非静默截断。
- 各样本基线与减负候选至少三轮匹配生成，记录实际输入/输出 token、每轮额外摘要请求、完整耗时、TTFT（若实测流式）、decode token/s、峰值统一内存与是否发生换页/模型崩溃；不要仅报告一次最快值。基线若本身超窗口，则记录无法生成，不能拿坏输出宣称减负质量更高；实测用可对照的较大窗口或相邻边界样本另列。
- 以两三句情节/行为方向扩写双主角完整小说场景为核心样本，盲审人物语气与动机、视角、篇幅、场景/时间顺序、已有伏笔/规则、主线 IF 隔离、可直接接稿的具体叙事及过度概括。针对应保留的关键事实设逐项检查；不能用语言流畅掩盖凭空补写/提前知道秘密。原文与已确认经历／世界书不变，摘要的失败、来源修改、隔夜重开、换线与重复提交有实际读回。未达减负且不退质量的增益，不启用该档。
- 后续实现复用 `verify:api-presets`、`verify:ai-runtime-routing`、`verify:plain-novel-runtime`、`verify:worldbook-runtime`、`verify:tavern-import`、`verify:creative-scheme`、`verify:narrative-scene-lifecycle`、`verify:persona-scope`、`verify:conversation-continuity` 和 `verify:health`。用 Mock 先做真实浏览器请求及 IndexedDB 读回；局域网真实模型另计，不用测试替身代签。新增回归只落现有对应入口，避免跨模块再造同义规则。

## 4. 工单顺序与停手

P0 首选配置试验（预计半天到1天，实际看当前运行器和手机权限）；若已有接口足用，停在零生产改动。P1 手稿上下文预算／可回查原文（约1–2人日），P2 章末和跨章接续另约1–2人日，均为初步范围估算、不代替实测。仅在长篇减负有可见收益且同模型盲审不退化后，再考虑更广的 Tavern 合用方案；若本地小模型文笔不合适，可更换已有模型或手工选 API 预设，不先重写所有小说/Chat/主持模块。Home、日常关系记忆、TTS 和自主行为不在本片。

本 Draft 仅固定现行源码事实与分阶段验收，不包含真实模型请求、安装/下载、局域网设置、测试结果、模型文本、生产变更或部署。
