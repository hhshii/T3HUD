<p align="center">
  <img src="assets/icon.png" width="112" height="112" alt="T3HUD 图标">
</p>

<h1 align="center">T3HUD</h1>

<p align="center">跟随 T3 Code 主题的桌面端外观增强。</p>

<p align="center">
  <a href="README.md" lang="en">English</a> · <strong>简体中文</strong>
</p>

<p align="center">
  支持 T3 Code 桌面端（macOS） · Vite+ · TypeScript · Preact
</p>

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
