<p align="center">
  <img src="assets/icon.png" width="112" height="112" alt="T3HUD icon">
</p>

<h1 align="center">T3HUD</h1>

<p align="center">Minimalist HUD &amp; plugin kit for T3 Code Desktop.</p>

<p align="center">
  <strong>English</strong> · <a href="README.zh-CN.md" lang="zh-CN">简体中文</a>
</p>

<p align="center">
  T3 Code Desktop (macOS) · Vite+ · TypeScript · Preact
</p>

## About

T3HUD adds a clean, native-feeling HUD &amp; extensible plugin runtime to your installed T3 Code Desktop via **View → Use Custom Frontend…** (starting with real-time Decode TPS monitoring). It reads data through T3’s connected environments and observes native WebSocket events for live metrics.

## HUD placement

- **Thread Details (default).** Embeds a minimalist card inside T3 Code's scrollable Thread Details panel, showing Decode `tok/s` with an animated ECG indicator, TTFT and cumulative output tokens, a fixed 60-second live TPS chart with labeled Y-axis ticks, a dashed peak reference and hover tooltip, and a settings shortcut.
- **Composer.** Each main and side chat shows live `tok/s` and a context ring beside the model selector. Click the ring to see the speed chart, tokens left until auto-compaction (or until the window fills if no threshold is available), and cache hit rates for the last five completed turns, oldest first. A dash means the rate is unavailable. Click the speed badge or press `Option+T` (`Alt+T`) to open settings.
- **Both.** Show the HUD in both places. The overview includes shortcuts to usage, agents and sessions, plus remaining quota rings when the current provider reports limits.

## Settings and tools

Open **Settings → T3HUD**, press `Option+T` (`Alt+T`), or search for `T3HUD` in T3 Code settings.

- **Preferences.** Change placement, reply stats, speed chart, limits, language, compact layout and accent color. **Composer glow while the session runs** is on by default. Each chat input glows independently throughout a run, including tool calls and waits, in all three HUD modes. Changes apply immediately. View or clear model speed history here.
- **Usage & limits.** Select an environment and view today, this week (starting Monday), the last 7 days or the last 30 days. Explore daily charts, model and provider totals, cache reads and writes, costs and CSV exports. Estimates and partial pricing are marked. If T3 requests usage file access, open T3 Usage and refresh after granting it.
- **Local HUD history.** Group visited turns and recent history by project or model. Load recent turns from the selected environment, cancel while loading or export the results to CSV. Coverage depends on T3’s history window. Provider costs and local usage have separate totals.
- **Limits.** Switch between used and remaining quota, inspect reset times and refresh session, five-hour, weekly, monthly and model-specific windows where supported.
- **Agents.** Filter running, pending, queued or disconnected threads across environments. Select a thread to inspect subagents, pending requests, context, compaction and up to 20 recent turns for its active provider, including tool calls and wait times. Jump directly to the thread.
- **Sessions.** Filter recent and archived chats by project, title, model or ID. Enter 2–200 characters and press Return to search messages for up to 50 matches. Preview, copy or download Markdown from the selected thread. The preview shows up to 12,000 characters. Copy and download include all available user and assistant text returned by T3.

## Highlights

- **Standard Decode TPS + exact post-turn usage.** Uses the Ollama / llama.cpp definition: output tokens divided by active decode time, excluding TTFT, tool execution, and the next-step TTFT after a tool. Live values estimate from streamed text or live `tokenUsage` deltas, and completed turns lock onto provider-reported `turnTokenUsage.outputTokens`. An idle panel displays the most recent speed recorded for that thread.
- **Immediate, non-retroactive live chart.** Samples the trailing 1-second token rate every 250 ms over a fixed 60-second window (including streamed reasoning text and live `tokenUsage` output deltas). Tool execution intervals break the generation curve and render as shaded amber bands instead of pulling the line to zero; text points are never backfilled or smoothed with future samples. Tool arguments arrive in one piece, so they are spread back over the time spent writing them.
- **Per-turn reply stats.** Appends a compact inline summary (`tok/s`, TTFT, input/output tokens, cache hit rate, duration) beside the native timestamp on each turn's final assistant reply, with a click-to-open breakdown popover (reasoning tokens, cache reads/writes, tool wait & calls, model, partial/subagent indicators). Toggleable independently in Settings alongside either display mode.
- **Whole-session details.** Aggregates exact per-turn `turnTokenUsage` across the thread for total input/output tokens, cache reads/writes and hit rate, reasoning tokens, provider-ledger “other” usage, tool calls, duration, and cost. Current context occupancy comes from T3's `providerThreads[].contextUsage`, with post-compaction `afterTokenCount` taking precedence when newer.
- **One-click Copy Session ID.** Injects **Copy Session ID** into the sidebar and chat-header thread context menus (backed by a read-only local cache of provider `nativeThreadRef` IDs), and adds a native-styled right-click menu in the chat canvas (main & side chat) and Thread Details panel to copy either the provider Session ID or T3 Thread ID without interfering with text selection, composer inputs, or native link/file menus.
- **Multi-instance thread isolation.** Tracks main chat and side chat threads independently via T3 Code's DOM focus keys and side-chat pane bindings.
- **Native theme & language sync.** Reuses T3 Code's CSS variables for light, dark, and custom themes, and watches `<html lang>` to follow T3 Code's language automatically (`en`, `zh`, `zh-TW`, `ja`, `ko`).

## TPS Definition

- **Decode TPS** = output tokens ÷ active decode time. TTFT and tool execution are excluded; time waiting for the first token of a model step after a tool is also excluded.
- **Hidden reasoning.** When the provider reports reasoning tokens but never shows them, both those tokens and their time are left out, so the speed describes visible output only.
- **Tool-only steps.** A step that only writes tool arguments never reveals its first token. Its wait is inferred from the median wait observed in the same turn, and the speed is marked with `~` when such steps are a material share.
- **TTFT** = turn start to first output token.
- **Live curve** = trailing 1-second token rate sampled every 250 ms, plotted on a fixed 60-second time window with linear interpolation and nice-number Y-axis ticks.
- **Session totals** = sum of exact `turnTokenUsage` values across the thread. Cache and reasoning tokens are subsets and are never double-counted; `otherUsage` is reported separately.
- **Speed including TTFT** = output tokens ÷ (turn duration − tool execution). Shown in the per-turn breakdown.
- **Comparing with other tools.** Decode TPS follows the local-inference convention: Ollama `eval_count / eval_duration`, llama.cpp `predicted_per_second`, and the inverse of vLLM's TPOT. OpenRouter and Artificial Analysis include the first-token wait in their speeds, so compare those with the “Incl. TTFT” figure instead. T3HUD measures from the client, so network time is included and results are close to, not identical to, engine-side numbers.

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

## Privacy

Queries and refreshes use T3’s existing client and environment permissions. The thread list uses metadata. Agent inspection and bulk usage loading read thread snapshots. Message searches, previews, copies and downloads run on demand. Model speed history, session IDs and preferences use browser `localStorage`. The in-memory fallback cache keeps up to 1,000 titles and 12 chats, capped at 512 messages and 384 Ki UTF-16 code units per chat. Exports from the cache are marked partial.

Native queries were tested with T3 Code 0.1.17. If a subsequent build reports missing native bindings, the HUD falls back to observed RPC events and cached data.

## Development

```sh
# Format & lint (Vite+ Oxfmt + Oxlint)
npm run check

# TypeScript type check
npm run typecheck

# Run unit tests (Vitest via Vite+)
npm test

# Benchmark RPC ingestion, session summaries and tool history
npm run bench

# Watch src/ and rebuild dist/ automatically
npm run dev

# Re-extract bundled frontend from installed T3 Code app.asar
npm run build:clean
```

### Project Structure

- `src/core/plugin-host.ts` — Shared WebSocket RPC tap, thread tracking, T3-synced i18n, and display mode persistence.
- `src/core/rpc.ts` — RPC frame parsing and compact-ID decoding shared by the host and the engine.
- `src/core/tps-engine.ts` — Decode TPS, TTFT, tool-wait and post-tool TTFT exclusion, 250 ms live sampling, 60-second rolling series, and model leaderboard.
- `src/ui/` — Preact components with TypeScript and native popovers (`App`, `ThreadDetailsCard`, `SessionDetails`, `SessionContextMenu`, `TurnStatsBar`, `TpsCurveChart`, `SettingsPopover`, `EcgIcon`, `i18n`).
- `scripts/t3-asar-plugin.ts` & `vite.config.ts` — Vite+ build configuration, ASAR extractor, cache-busted HTML injector.
- `test/` — Vitest unit tests for the plugin host and TPS engine.

## Feedback

For bug reports or ideas, open an issue on [GitHub Issues](https://github.com/hhshii/T3HUD/issues).
