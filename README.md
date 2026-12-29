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

Open **Settings → T3HUD → TPS** to choose Thread Details (default) or Composer. Toggle reply stats independently.

- **Thread Details** shows decode speed, a pulse icon, first-token latency, output and a 60-second chart. The summary below includes session token counts, cache reads and writes, remaining context and cache hit rates for the last five turns.
- **Composer** shows live decode speed and a context ring beside the model picker. Click the ring for the overview. Click the speed to open TPS settings.
- **Reply timestamps** show per-turn speed, time to first token (TTFT), input, output, cache hit rate and elapsed time. Click for the model, reasoning tokens, tool calls, wait times and subagent indicator.
- **Speed chart** samples the preceding second every 250 ms. The live line is green, amber bands mark tool waits, and the finished line uses the foreground color. A dashed reference marks the peak. Hover for readings. When only a turn summary is available, the plot uses the average rate with the recorded initial wait and tool intervals.

Decode speed excludes the initial wait, tool execution and the wait for the next token after a tool. Streaming figures use T3 counters and text increments, then prefer the provider’s final counts. A tilde marks final speeds with inferred tool-step waits. For a paginated timeline, the extension requests the current thread’s provider turn records from its T3 environment to complete the totals. Missing data is marked partial. Live samples stay in memory. Model history stores up to 200 measurements locally and computes average speed from total decoded tokens and total decode time. Clear it in settings.

## Appearance settings

Open **Settings → T3HUD** or press `Option+T` (`Alt+T`) to return to the last pane. The main switch toggles between T3’s default appearance and your saved style. Use T3’s settings search or press `⌘F` in T3HUD to search across panes. Select **Modified** to see settings that differ from their defaults.

- **Appearance** offers five presets (Vivid, Compact, Warm Paper, Mineral, Cyber Neon). Choose a T3HUD theme color using the swatches, color picker or a hex value. The composer glow, particle orb, sidebar and message bubbles can each use this color or a separate palette.
- **Save as preset** stores the current colors, motion and layout locally. Click a name to apply it or use **…** to update, rename or delete it. Switching presets preserves language, TPS and thread filter preferences.
- **Motion** lets you pick three colors for **Gradient** and reverse the glow direction. Preview generation, approval waits and context compaction. With a chat open, try the effect on the composer for four seconds. Press `Esc` to return early. The particle orb in Thread Details has six states for solving, searching, working, composing, compacting and connecting. Animations respect Reduce Motion and support a frame rate limit.
- **Sidebar** controls selection styling, active thread animations, density, text size, project colors and thread limits (1–10 or expand all). You can also show status filters, creation dates and an unread count in the window title.
- **Layout** controls spacing, typography, the chat header and composer. **Code** controls block height, corner radius, line numbers, inline code tinting and automatic expansion of thinking blocks.
- **TPS** controls speed placement and reply statistics. You can clear local model history here.

Enter a precise value beside any slider. Press Return to apply it or `Esc` to cancel. Reset one preference or a group. While settings are open, use `⌘Z` to undo and `⇧⌘Z` to redo. Each drag, preset change or import counts as one step. The **…** menu lets you choose from 13 languages and import or export appearance, language and TPS preferences as JSON.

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

T3HUD reads WebSocket events in your installed T3 frontend and restores open chat snapshots from the native cache. It uses the buttons and status icons already on screen to determine when to light the composer. Appearance and language preferences stay in local browser storage. Changes apply immediately.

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
