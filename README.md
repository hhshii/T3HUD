<p align="center">
  <img src="assets/icon.png" width="112" height="112" alt="T3HUD icon">
</p>

<h1 align="center">T3HUD</h1>

<p align="center">Live token speed, session statistics and theme-aware styling for T3 Code Desktop.</p>

<p align="center">
  <strong>English</strong> · <a href="README.zh-CN.md" lang="zh-CN">简体中文</a>
</p>

<p align="center">
  T3 Code Desktop (macOS) · Vite+ · TypeScript · Preact
</p>

## Token speed and statistics

Open **Settings → T3HUD → Token speed and statistics**. Choose the composer, Thread Details, both (default) or neither. Toggle reply stats independently and choose exact counts, K/M or 万/亿. These settings are independent of appearance presets and the appearance switch.

- **Composer** shows decode speed in tok/s and a context ring beside the model picker. Click the speed to open settings or the ring for the session overview. Choose a standard, grayscale or icon-only ring, or hide it.
- **Thread Details** and the overview show current or last speed, first-token latency, output, session token breakdown, cache reads and writes, and space left before compaction. The last five turns show cache hit bars from oldest to newest. Hover for the model, speed and first-token latency. A dash means missing data. Main and side chats have independent counters.
- **Reply timestamps** show per-turn speed, time to first token (TTFT), input, output, cache hit rate and elapsed time. Click for the model, exact counts, decode time, tool calls, wait times and subagent indicator.
- **Speed chart** appears by default in Thread Details and the composer overview. Click the chart button beside the speed to toggle the curve. It samples the preceding second every 250 ms and shows the last 60 seconds. The live line defaults to green, amber bands mark tool waits, and the finished line uses the foreground color. Hover for readings. Recent traces survive chat switches. When only a turn summary is available, the plot uses the average rate with the recorded initial wait and tool intervals. Customize the chart accent in settings.

Decode speed excludes the initial wait, tool execution and the wait for the next token after a tool. Streaming figures use T3 counters and text increments, then prefer the provider’s final counts. A tilde marks estimates. For a paginated timeline, the extension requests the current thread’s provider turn records from its T3 environment to complete the totals. Missing data is marked partial. Live samples stay in memory. Model history stores up to 200 measurements locally and computes average speed from total decoded tokens and total decode time. Clear it in settings.

## Appearance settings

Open **Settings → T3HUD** or press `Option+T` (`Alt+T`). The main switch toggles between T3’s native appearance and your saved style. Apply the Soft, Reading or Compact preset, search for a specific control or reset a single group.

- **Composer**. A single beam follows the edge of each active composer. Highlights and trails follow T3’s theme. Main and side chats respond independently to their run controls. Adjust speed, intensity, line width, halo, focus outline and corners. Reduced motion uses a stationary outline.
- **Messages**. Adjust the tint, corners and maximum width of user bubbles, and add an accent line to replies.
- **Reading**. Choose a chat width, typeface, size, line height and weight. A slider marked `T3` uses the native value.
- **Code**. Adjust the code size and corners, choose wrapping or horizontal scrolling, tint inline code and show line numbers for highlighted blocks.
- **Sidebar**. Mark the selected thread with an accent line or tinted background, adjust row corners and apply a sweep or pulse to rows with active status icons.

The interface follows T3’s language by default and supports 13 languages. Import and export appearance settings as JSON at the bottom of the page. Earlier files are read for supported appearance fields.

## Quick Start

1. Clone this repository, install dependencies, and build into `dist/`:

```sh
git clone https://github.com/hhshii/T3HUD.git
cd T3HUD
npm install
npm run build
```

2. Open **T3 Code Desktop** and choose **View → Use Custom Frontend…**.
3. Enter the absolute path to the generated `dist` folder (for example, `/path/to/T3HUD/dist`) or click **Browse…**.
4. Click **Trust and Use**.

To return to the stock UI at any time, choose **View → Restore Bundled Frontend**. After upgrading T3 Code Desktop, run `npm run build:clean` to re-extract the latest bundled client.

## How it works

T3HUD loads a stylesheet and a script alongside your installed T3 frontend. It uses the buttons and status icons already on screen to determine when to light the composer. Appearance and language preferences stay in local browser storage. Changes apply immediately.

## Development

```sh
npm run dev
npm run check
npm run typecheck
npm test
npm run bench
```

## Feedback

For bug reports or ideas, open an issue on [GitHub Issues](https://github.com/hhshii/T3HUD/issues).
