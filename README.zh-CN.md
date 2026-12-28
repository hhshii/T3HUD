<p align="center">
  <img src="assets/icon.png" width="112" height="112" alt="T3HUD 图标">
</p>

<h1 align="center">T3HUD</h1>

<p align="center">T3 Code 桌面端会话 Token 速度、统计与外观增强。</p>

<p align="center">
  <a href="README.md" lang="en">English</a> · <strong>简体中文</strong>
</p>

<p align="center">
  支持 T3 Code 桌面端（macOS） · Vite+ · TypeScript · Preact
</p>

## 会话 Token 速度与统计

打开 **设置 → T3HUD → Token 速度与统计**。默认在输入框和会话详情中显示，支持单独选择位置、开关每轮回复统计，以及切换完整数字、K/M 和万/亿。外观预设和外观总开关独立生效。

- **输入框** 显示当前解码速度（tok/s）和会话累计 Token。空闲时显示上一轮速度。点击速度可打开会话汇总。
- **会话详情** 显示输入、输出、思考、缓存读写、命中率、上下文占用和距自动压缩的余量。主聊与侧聊各自计算。
- **回复时间旁** 显示本轮速度、首字耗时（TTFT）、输入和输出 Token、缓存命中率与耗时。点击可查看模型、精确计数、生成耗时和工具等待时间。

解码速度按有效生成时间计算，扣除首字等待、工具执行时间和工具返回后等待下一步首字的时间。流式阶段根据 T3 的计数和文本增量更新，结束后优先使用服务商上报的精确值。估算值标有 `~`。长会话按需向当前 T3 环境补读轮次计数，数据缺失时标记「部分」。统计随打开的聊天在内存中维护。

## 外观设置

打开 **设置 → T3HUD** 或按 `Option+T`（`Alt+T`）。用顶部开关在 T3 原生外观和当前配置之间切换。选择「轻盈」「阅读」或「紧凑」会应用整套外观，也可以搜索单个选项，按组恢复默认。

- **输入框**。流光沿边框移动，高光和拖尾随 T3 当前主题色变化。主聊、侧聊分别根据各自的运行控件显示流光。可以调整速度、强度、线宽、外层光晕、聚焦描边和圆角。系统开启减少动态效果时显示静态轮廓。
- **消息**。调整用户气泡的主题色强度、圆角和最大宽度，为助手答复添加侧边强调线。
- **阅读**。调整内容宽度、字体、字号、行高和字重。显示 `T3` 的滑块沿用原生设置。
- **代码**。调整代码字号、代码块圆角、长行换行和横向滚动，按需开启行内代码着色和高亮代码块的行号。
- **侧栏**。选择当前会话的强调线或底纹，调整行圆角，为带有运行状态图标的会话添加扫光或内外脉冲。

界面语言默认跟随 T3，支持 13 种语言。页面底部可以导入和导出外观 JSON。旧版配置会按字段迁移，旧的本地数据由用户保留。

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

## 工作方式

T3HUD 在本机已安装的 T3 前端上加载一份样式表和一份脚本。插件通过页面上已有的按钮与状态图标决定是否显示流光。外观和语言偏好保存在本机 `localStorage`，所有样式调整即时生效。

## 本地开发

```sh
npm run dev
npm run check
npm run typecheck
npm test
npm run bench
```

## 反馈与交流

如有问题或新功能建议，欢迎前往 [GitHub Issues](https://github.com/hhshii/T3HUD/issues) 提出。
