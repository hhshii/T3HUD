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

## Thread navigator

Click the list icon next to the chat title or press `Option+J` (`Alt+J`). Use the arrow keys to select an item, Return to jump to its turn, and `Cmd/Ctrl+Return` to copy the selected answer, code or command. Escape closes the navigator. You can disable it and its shortcuts under **Settings → T3HUD → Sidebar and navigation**.

- **Revisit a turn.** Search questions and replies or right-click a message to review or copy the Q&A. Name a bookmark to find the turn from another chat. Only the environment, thread and message IDs, the turn number and your label are stored locally.
- **Check another chat.** Press `Option+Shift+J` to list conversations needing attention first. Click a title to read it in place, or choose **Open thread** to switch chats. Type a query and choose **Search T3 index** to search messages in the selected environment. Right-click a sidebar thread to copy its last complete answer.
- **Find code, commands and edits.** Browse code blocks from final answers, filter for failed commands and inspect file references and patches reported by T3. Right-click a local file link and choose **Open with** for editors and file managers available in the thread’s environment.
- **Hand off work.** Choose a turn, open **Handoff note**, and set the first and last turns. Review the requests, most recent final answer, affected files and commands whose last reported outcome was a failure. Copy or download the Markdown for sharing manually.

## Settings and tools

Open **Settings → T3HUD**, press `Option+T` (`Alt+T`), or search for `T3HUD` in T3 Code settings.

- **Preferences.** Search groups, names and option labels, reset a group or transfer settings as JSON. Customize the layout, font weight, message tint, chart accent and token units (K/M, exact or 万/亿). Check connection status, open T3 settings and manage model speed history.
- **Usage & limits.** Choose an environment and view today, this week (starting Monday), the last 7 days or the last 30 days. Compare token and cost shares, cache reads and writes by model or provider. Pick from 16 currencies and enter a rate or refresh it on demand. CSV exports retain USD prices and include the currency, rate and converted amounts when available. Estimates, partial pricing and missing prices are marked. If T3 requests usage file access, open T3 Usage and refresh after granting it.
- **Agents.** Filter running, pending, queued or disconnected threads across environments. Inspect subagents, background tasks, context, compactions and up to 20 recent turns for the active provider, including tool calls and wait times. In Thread Details, expand Task overview for the current step, active tools, animated status and subagents. Progress uses the checklist reported by T3.
- **Sessions.** Filter by project, title, model or ID. Enter 2–200 characters and press Return to query the T3 index for up to 50 matches. Scan selected conversations for user messages, replies, code or commands and step through highlighted matches by line. Select recent and archived threads together to download Markdown or JSON. Batch jobs support cancellation and report skipped threads. Previews show up to 12,000 characters. Exports include available user and assistant text.
- **Devices.** Combine connected environments or import T3HUD summaries from other devices. Select multiple files or import a shared folder containing `t3hud-xxxxxxxx.json` reports. Overlapping days from the same source count once, with complete data taking priority, then newer reads. Time zones are grouped separately. When environments share the same usage files, select just one.
- **Documents.** Choose or drop a local CSV, TSV, XLSX, DOCX, HTML or text file. Search and page through results, switch worksheets or jump to headings. HTML previews extract static text. Office previews show text and cell values. Files are limited to 8 MiB, with a 16 MiB combined limit on decompressed Office XML used for previews.

### Composer and sidebar

**Composer glow while the session runs** is on by default in every HUD mode. Each main and side chat glows independently through tool calls and waits, then fades out. The glow follows T3’s light, dark or custom theme. Adjust speed from 0.25× to 2× and intensity from 20% to 100%. Reduced motion keeps the highlight stationary.

In Preferences, enable the header overview, active thread group, sidebar highlights, creation dates or background completion count in the window title. The sidebar search field can query T3’s message index on demand. Enable **Show workspace and branch above input** to copy paths and branch names, search local branches and see other worktree checkouts. When the current thread’s branch picker is visible in Thread Details, the branch list can open T3’s native switcher.

### Usage and quota coverage

- **Local HUD history.** Load turns from recently updated chats, filter by project, model, provider, date or status, and export turn CSVs. Explore the activity calendar, model health, TTFT and cache drops. Loading is cancellable and coverage depends on T3’s history window. Provider costs and local turns have separate totals.
- **Limits.** Inspect provider-reported windows, reset countdowns, even pacing, local consumption curves and account tags. Time-to-depletion estimates require enough recent samples from the same cycle. Composer options include short and weekly quota rings, a weekly pacing marker and a quota outline.

## Highlights

- **Standard Decode TPS + exact post-turn usage.** Uses the Ollama / llama.cpp definition: output tokens divided by active decode time, excluding TTFT, tool execution, and the next-step TTFT after a tool. Live values estimate from streamed text or live `tokenUsage` deltas, and completed turns lock onto provider-reported `turnTokenUsage.outputTokens`. An idle panel displays the most recent speed recorded for that thread.
- **Immediate, non-retroactive live chart.** Samples the trailing 1-second token rate every 250 ms over a fixed 60-second window (including streamed reasoning text and live `tokenUsage` output deltas). Tool execution intervals break the generation curve and render as shaded amber bands instead of pulling the line to zero; text points are never backfilled or smoothed with future samples. Tool arguments arrive in one piece, so they are spread back over the time spent writing them.
- **Per-turn reply stats.** Appends a compact inline summary (`tok/s`, TTFT, input/output tokens, cache hit rate, duration) beside the native timestamp on each turn's final assistant reply, with a click-to-open breakdown popover (reasoning tokens, cache reads/writes, tool wait & calls, model, partial/subagent indicators). Toggleable independently in Settings alongside either display mode.
- **Whole-session details.** Aggregates exact per-turn `turnTokenUsage` across the thread for total input/output tokens, cache reads/writes and hit rate, reasoning tokens, provider-ledger “other” usage, tool calls, duration, and cost. Current context occupancy comes from T3's `providerThreads[].contextUsage`, with post-compaction `afterTokenCount` taking precedence when newer.
- **One-click Copy Session ID.** Injects **Copy Session ID** into the sidebar and chat-header thread context menus (backed by a read-only local cache of provider `nativeThreadRef` IDs), and adds a native-styled right-click menu in the chat canvas (main & side chat) and Thread Details panel to copy either the provider Session ID or T3 Thread ID without interfering with text selection, composer inputs, or native link/file menus.
- **Multi-instance thread isolation.** Tracks main chat and side chat threads independently via T3 Code's DOM focus keys and side-chat pane bindings.
- **Native theme & language sync.** T3HUD follows T3 Code’s theme and language. Choose from 13 locales in Preferences (`en`, `zh`, `zh-TW`, `ja`, `ko`, `fr`, `de`, `es`, `pt`, `ru`, `tr`, `vi`, `th`).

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

Queries and refreshes use T3’s existing client and environment permissions. Visible chats, agent inspection and bulk usage loading read thread snapshots. Message searches, scans, previews and exports run on demand. Text exports mask common credential patterns. Review the contents before sharing. Document previews run locally. Refreshing an exchange rate sends the currency codes to Frankfurter.

Preferences, model speed history, session IDs, exchange rates, quota samples and imported summaries use browser `localStorage`. Device files contain a random source ID, time zone, dates, read times, coverage flags and request and token counts by model. Custom model names are hashed. The in-memory fallback cache keeps up to 1,000 titles and 12 chats, capped at 512 messages and 384 Ki UTF-16 code units per chat. Exports from the cache are marked partial.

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
