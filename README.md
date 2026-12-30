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

Open **Settings → T3HUD → Token speed and statistics** to choose Thread Details (default) or Composer. Toggle reply stats independently.

- **Thread Details** shows decode speed, a pulse icon, first-token latency, output and a 60-second chart. The summary below includes session token counts, cache reads and writes, remaining context and cache hit rates for the last five turns.
- **Composer** shows live decode speed and a context ring beside the model picker or on the row above it in narrow chats. Click the ring for the overview. Click the speed to open TPS settings.
- **Reply timestamps** show per-turn speed, time to first token (TTFT), input, output, cache hit rate and elapsed time. Click for the model, reasoning tokens, tool calls, wait times and subagent indicator.
- **Speed chart** samples the preceding second every 250 ms. The live line is green, amber bands mark tool waits, and the finished line uses the foreground color. A dashed reference marks the peak. Hover for readings. When only a turn summary is available, the plot uses the average rate with the recorded initial wait and tool intervals.

Decode speed excludes the initial wait, tool execution and the wait for the next token after a tool. Streaming figures use T3 counters and text increments, then prefer the provider’s final counts. A tilde marks final speeds with inferred tool-step waits. For a paginated timeline, the extension requests the current thread’s provider turn records from its T3 environment to complete the totals. Missing data is marked partial. Live samples stay in memory. Model history stores up to 200 measurements locally and computes average speed from total decoded tokens and total decode time. Clear it in settings.

## Appearance settings

Open **Settings → T3HUD** or press `Option+T` (`Alt+T`). Choose one of five presets, set a T3HUD accent color and switch each enhancement on or off. **Save as preset** stores your colors, motion and layout locally. Switching presets preserves module switches, thread filters and TPS preferences.

- **Model picker**. Click the model name to browse providers and models. Click the effort level to adjust it directly and press `←` to return to the list. Use the target button to find the current model. On desktop, highlighted models show their ID, effort levels, fast mode and context options when available in T3’s catalog.
- **Composer & glow**. The glow follows the composer edge during replies and tool calls. Choose a separate palette, a three-color gradient or reverse motion. Preview generation, approval waits and context compaction.
- **Thread sidebar**. Filter by running, pinned or unread threads. With T3’s project folders enabled, show 1–10 threads per folder or expand all. Current and active threads stay visible beyond the limit.
- **Messages & code**. Click a line count to fold or expand a code block. Temporarily lift a code height limit with the expand button. Wide tables pin a short first column. Click the pin to release it. Find in Thread temporarily expands code and unpins tables.
- **Workspace**. On desktop, use **Focus on conversation** in the header to hide the sidebar, details, panels and terminal temporarily. Exit to restore the layout. The orb in Thread Details follows the current activity and shows task progress when a plan is available.

Open a module marked with a chevron for its options. **Fine-tune** contains controls for text, spacing and corners. Use the eye button to try built-in or saved presets in your workspace. Click **Apply** to keep a look or press `Esc` to discard the preview. Search from T3 settings or use `⌘F` in T3HUD. **Modified** shows your changes. Type exact values beside sliders and use `⌘Z` to undo or `⇧⌘Z` to redo. The **…** menu contains language, frame rate and JSON import/export controls.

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

T3HUD reads WebSocket events in your installed T3 frontend and restores open chat snapshots from the native cache. The composer and sidebar read T3’s thread status. The model picker uses the current environment’s model catalog. Appearance and language preferences stay in local browser storage. Changes apply immediately.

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
