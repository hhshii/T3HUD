<p align="center">
  <img src="assets/icon.png" width="112" height="112" alt="T3HUD 图标">
</p>

<h1 align="center">T3HUD</h1>

<p align="center">适用于 T3 Code 桌面端的极简 HUD 与通用前端插件套件。</p>

<p align="center">
  <a href="README.md" lang="en">English</a> · <strong>简体中文</strong>
</p>

<p align="center">
  支持 T3 Code 桌面端（macOS） · Vite+ · TypeScript · Preact
</p>

## 关于 T3HUD

T3HUD 通过 T3 Code 官方的 **View → Use Custom Frontend…** 入口，在本机已安装的官方前端之上叠加极简、原生的 HUD 与可扩展插件底座（首个内置模块为实时 Decode TPS 监控）。它通过 T3 已连接的环境查询会话和用量，并监听原生 WebSocket 事件更新实时统计。

## HUD 展示位置

- **会话详情（默认）**。原生嵌入 T3 Code 右侧「会话详情」滚动区域内部，顶部展示 Decode `tok/s`、心电图动态状态图标、首字耗时与累计输出 Token 及设置入口；下方为固定 60 秒实时 TPS 图表（带 Y 轴刻度、虚线峰值参考线与悬浮十字准星读数）。
- **输入框**。模型选择器左侧显示实时 `tok/s` 和上下文占用圆环，主聊与侧聊独立展示。点击圆环打开会话速览，查看速度曲线、距自动压缩还剩多少 Token（无阈值时显示窗口剩余量），以及最近 5 个已完成轮次的缓存命中率（从左到右由旧到新，`—` 表示缺少数据）。点击速度或按 `Option+T`（`Alt+T`）打开设置。
- **同时显示**。可同时启用详情和输入框。两处的会话速览都提供用量、Agent 和会话工具快捷入口。额度可用时显示当前服务商的剩余额度圆环。

## 设置与工具

打开 **设置 → T3HUD**，或按 `Option+T`（`Alt+T`）。也可以在 T3 的设置搜索框里输入 `T3HUD`。

- **偏好设置**。展示位置、回复统计、曲线、额度、界面语言、紧凑布局和强调色即时生效。「会话运行时显示输入框流光」默认开启，调用工具和等待工具返回时也会持续显示。主聊与侧聊独立启停，三种展示模式均可用。模型速度历史支持查看和清空。
- **用量与额度**。按环境查看今天、本周（周一起）、近 7 天或近 30 天的用量和费用，切换每日图表、模型和服务商明细，导出 CSV。费用会标明估算、部分计价或未定价。若 T3 提示需要用量访问权限，点击「打开 T3 用量页」处理后返回刷新。
- **HUD 本地历史**。按项目或模型查看已访问会话和本机近期历史。点击「载入会话用量」可补充所选环境近期更新会话的轮次，支持中途取消和导出轮次 CSV。统计受 T3 返回的历史窗口限制。服务商费用与本地轮次各自汇总。
- **额度**。按账号显示会话、5 小时、每周、每月或模型专属窗口，支持切换已用和剩余、查看重置时间和手动刷新。额度取决于服务商是否提供相应数据。
- **Agent 监控**。跨环境筛选运行中、待处理、已排队和断线会话。选中会话查看子代理、待处理请求、上下文余量、压缩记录和当前服务商最近 20 轮的用量、工具调用与等待时间。可直接打开会话。
- **会话工具**。按项目、标题、模型或 ID 筛选近期与归档会话。输入 2 至 200 个字符，按回车搜索消息正文，T3 每次最多返回 50 条匹配。选中会话即可预览、复制或下载 Markdown。预览最多显示 12,000 个字符，下载和复制使用 T3 返回的全部可用用户与助手文本。

## 核心特点

- **标准 Decode TPS + 结束精确值**。采用 Ollama / llama.cpp 口径：输出 Token 除以有效解码时间，扣除首字等待（TTFT）、工具执行耗时，以及工具结束后进入下一模型步骤的首字等待。流式阶段结合文本估算与服务端实时 `tokenUsage` 增量，轮次结束后自动切换为服务端精确上报的 `turnTokenUsage.outputTokens`；空闲时显示该会话最近有速度记录的轮次。
- **即时、不回溯的实时图表**。每 250 ms 采样一次最近 1 秒的 Token 速率（覆盖流式思考文本与服务端实时 `tokenUsage` 输出增量），固定展示 60 秒时间窗。工具执行区间自动断线并以浅橙色区带标注，不把解码曲线强行拉到 0；文本历史点不会被回填或被未来样本平滑；工具参数是一次性到达的，因此会摊回到实际生成它的时间段，Y 轴使用稳定整数刻度。
- **每轮回复统计**。仅在每轮最终回复的原生时间戳旁同行追加精简统计（Decode `tok/s`、TTFT、输入/输出 Token、缓存命中率、耗时），点击可展开完整明细（推理 Token、缓存读写、工具耗时与次数、模型、部分用量与子 Agent 标记）。可在设置中独立开关，与「会话详情」和「输入框」模式并行共存。
- **整个 Session 详情**。汇总线程内各轮精确 `turnTokenUsage`，展示输入/输出/总 Token、缓存读写与命中率、推理 Token、服务商账本中的其他用量、工具调用次数、耗时与费用。当前上下文占用来自 T3 的 `providerThreads[].contextUsage`；若压缩记录的 `afterTokenCount` 更新，则以压缩后的上下文大小为准。
- **右键快捷复制 Session ID**。在侧边栏会话与聊天顶栏标题右键菜单中原生注入「复制 Session ID」（基于只读监听并持久化缓存的底层 Provider `nativeThreadRef`），同时支持在聊天界面（主聊与侧聊）及「会话详情」面板内右键一键复制 Session ID 或 Thread ID（自动避让文本选区、输入框与链接/文件等原生右键菜单）。
- **主聊 / 侧聊独立隔离**。基于 T3 Code 原生 DOM 线程焦点键与侧聊容器绑定，不同会话互不串数据。
- **主题与多语言自动同步**。复用 T3 Code CSS 变量实时适配浅色、深色与自定义主题；监听 `<html lang>` 自动跟随 T3 界面语言（支持简体中文、繁體中文、English、日本語、한국어）。

## 统计口径

- **Decode TPS** = 输出 Token ÷ 有效解码时间。排除 TTFT 与工具执行时间，也排除工具完成后到下一模型步骤首个输出 Token 之间的等待时间。
- **隐藏思考**：服务商上报了思考 Token 但从未展示时，这部分 Token 与对应时间都不计入，速度只反映可见输出。
- **仅调用工具的步骤**：只生成工具参数的步骤无法得知首个 Token 的时间，其等待时间按同一轮内实测等待的中位数推算；这类步骤占比较大时，速度会带 `~` 标记。
- **TTFT** = 轮次开始到首个输出 Token。
- **实时曲线** = 最近 1 秒 Token 速率，每 250 ms 采样一次；固定 60 秒时间窗、线性连线、整数 Y 轴刻度。
- **Session 累计** = 线程内各轮精确 `turnTokenUsage` 求和；缓存与推理 Token 属于子集，不重复相加；`otherUsage` 单独展示。
- **含首字等待的速度** = 输出 Token ÷（轮次总时长 − 工具执行时间），在每轮统计的明细中展示。
- **与其他工具对比**：Decode TPS 采用本地推理引擎的通行口径，对应 Ollama `eval_count / eval_duration`、llama.cpp `predicted_per_second`，以及 vLLM TPOT 的倒数。OpenRouter 与 Artificial Analysis 公布的速度包含首字等待，应与「含首字等待」一项比较。T3HUD 在客户端测量，包含网络耗时，因此结果接近但不等同于引擎侧数值。

## 快速上手

1. 克隆仓库、安装依赖并将自定义前端构建到 `dist/` 目录：

```sh
git clone https://github.com/hhshii/T3HUD.git
cd T3HUD
npm install
npm run build
```

2. 打开 **T3 Code 桌面端**，在菜单栏选择 **View → Use Custom Frontend…**。
3. 填入生成的 `dist` 目录绝对路径（例如 `/path/to/T3HUD/dist`），或点击 **Browse…** 选择目录。
4. 点击 **Trust and Use** 即可生效。

随时可通过 **View → Restore Bundled Frontend** 一键恢复官方界面。升级 T3 Code 桌面端后，执行 `npm run build:clean` 即可重新提取最新版官方前端。

## 隐私与安全

查询和刷新复用 T3 当前已连接环境的权限与客户端接口。会话列表仅取元数据，查看 Agent 详情或载入轮次时会读取对应会话快照，正文搜索、预览、复制和下载由用户触发。模型速度历史、Session ID 和偏好保存在本机 `localStorage`。本地回退缓存只在内存中保留最多 1,000 个标题和 12 个会话，每个会话最多 512 条消息、384 Ki 个 UTF-16 码元。缓存导出标为部分记录。

原生查询已在 T3 Code 0.1.17 上验证。升级后若构建提示原生接口不可用，HUD 仍会使用收到的 RPC 事件和本地缓存。

## 本地开发

```sh
# 格式化与代码检查（Vite+ Oxfmt + Oxlint）
npm run check

# TypeScript 类型检查
npm run typecheck

# 运行单元测试（Vite+ Vitest）
npm test

# 运行性能基准测试
npm run bench

# 监听 src/ 变动并自动重建 dist/
npm run dev

# 从本机 T3 Code app.asar 重新提取官方前端
npm run build:clean
```

### 目录结构

- `src/core/plugin-host.ts` — 公共 WebSocket RPC 监听、线程追踪、语言同步与展示模式持久化。
- `src/core/rpc.ts` — 宿主与引擎共用的 RPC 帧解析与紧凑 ID 解码。
- `src/core/tps-engine.ts` — Decode TPS、TTFT、工具耗时与工具后 TTFT 排除、250 ms 实时采样、60 秒滚动曲线与模型排行。
- `src/ui/` — 使用 TypeScript 编写的 Preact 组件和原生弹出层（`App`、`ThreadDetailsCard`、`SessionDetails`、`SessionContextMenu`、`TurnStatsBar`、`TpsCurveChart`、`SettingsPopover`、`EcgIcon`、`i18n`）。
- `scripts/t3-asar-plugin.ts` & `vite.config.ts` — Vite+ 构建配置、ASAR 解包与带缓存指纹的 HTML 注入插件。
- `test/` — 插件宿主与 TPS 引擎单元测试。

## 反馈与交流

如有问题或新功能建议，欢迎前往 [GitHub Issues](https://github.com/hhshii/T3HUD/issues) 提出。
