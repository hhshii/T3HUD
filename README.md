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

T3HUD adds a clean, native-feeling HUD &amp; extensible plugin runtime to your installed T3 Code Desktop via **View → Use Custom Frontend…** (starting with real-time Decode TPS monitoring). It taps T3 Code's native WebSocket RPC stream in read-only mode, leaving the backend, database, and app bundle untouched.

## Two Focused Modes

- **Thread Details (default).** Embeds a minimalist card inside T3 Code's scrollable Thread Details panel, showing Decode `tok/s` with an animated ECG indicator, TTFT and cumulative output tokens, a fixed 60-second live TPS chart with labeled Y-axis ticks, a dashed peak reference and hover tooltip, and a settings shortcut.
- **Composer.** Each main and side chat shows live `tok/s` and a context ring beside the model selector. Click the ring to see the speed chart, tokens left until auto-compaction (or until the window fills if no threshold is available), and cache hit rates for the last five completed turns, oldest first. A dash means the rate is unavailable. Click the speed badge or press `Option+T` (`Alt+T`) to open settings.

## Settings and tools

Open **Settings → T3HUD** or search for `T3HUD` in T3 Code settings. The HUD settings button, composer speed badge and `Option+T` open the same page.

- **Preferences.** Display mode, reply stats, language, compact layout, generation glow and accent color apply immediately. View or clear model speed history here.
- **Usage & limits.** Group today's or this week's turns and tokens by project or model. Weeks begin Monday. Totals cover loaded threads and recent HUD history. Reported session or five-hour and weekly limits include reset countdowns. Opening T3 Usage supplies a separate snapshot of model costs with estimates and partial pricing marked.
- **Agents.** Inspect activity in loaded threads, latest-turn tool calls and waits, subagent status, available context and the latest before/after compaction counts. Ended subscriptions appear as snapshots.
- **Sessions.** Search by title, session ID or thread ID and export a selected chat as Markdown. Exports include loaded user and assistant text and may omit earlier messages.

## Highlights

- **Standard Decode TPS + exact post-turn usage.** Uses the Ollama / llama.cpp definition: output tokens divided by active decode time, excluding TTFT, tool execution, and the next-step TTFT after a tool. Live values estimate from streamed text or live `tokenUsage` deltas, and completed turns lock onto provider-reported `turnTokenUsage.outputTokens`. When idle with no active call, the panel displays persisted historical speed data instead of an empty state.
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

T3HUD runs locally inside T3 Code Desktop and observes existing RPC traffic. It stores model speed history, session IDs and display preferences in browser `localStorage`. Search and export keep up to 1,000 titles and 12 chats in memory, capped at 512 messages and 384 Ki UTF-16 code units per chat. Choosing Export saves the selected text to a Markdown file.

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
