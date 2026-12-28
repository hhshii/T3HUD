export type SessionText = { role: "user" | "assistant" | "command"; text: string };
export type SearchScope = "all" | "user" | "assistant" | "code" | "command";
export interface SessionMatch {
  before: string;
  hit: string;
  after: string;
  kind?: "code" | "command";
  role?: SessionText["role"];
  item?: number;
  line?: number;
}

// Only public message text and an explicit command string are eligible. Suppress common
// credential-bearing lines as an extra precaution, without inspecting arbitrary tool data.
const sensitive =
  /(?:authorization\s*[:=]|\bbearer\s+\S+|(?:pass(?:word|wd)|secret|token|api[_-]?key|cookie)["']?\s*[:=]|--(?:pass(?:word|wd)|token|secret|api-key)\s|\b(?:sk-|gh[pousr]_|github_pat_)[\w-]{12,}|:\/\/[^/\s:@]+:[^/\s@]+@|\bcurl\b[^\r\n]{0,512}\s-u\s)/i;
export function publicText(text: string) {
  const clean = text.replace(
    /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
    "[•••]",
  );
  if (!sensitive.test(clean)) return clean;
  return clean.replace(/[^\r\n]+/g, (line) => (sensitive.test(line) ? "[•••]" : line));
}

function literal(query: string, exactCase: boolean) {
  const term = query.trim();
  if (!term || term.length > 200) return null;
  return new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), exactCase ? "gu" : "giu");
}

function excerpt(text: string, offset: number, hit: string): SessionMatch {
  const start = Math.max(0, offset - 80);
  const end = offset + hit.length;
  // A sliced V8 string can otherwise keep a whole transcript alive after a scan.
  return structuredClone({
    before: (start ? "…" : "") + text.slice(start, offset),
    hit,
    after: text.slice(end, end + 120) + (end + 120 < text.length ? "…" : ""),
  });
}

// The native index may return a stemmed match or an excerpt with no literal hit.
export function indexedMatch(snippet: string, query: string): SessionMatch {
  const text = publicText(snippet);
  const found = literal(query, false)?.exec(text);
  return found ? excerpt(text, found.index, found[0]) : excerpt(text, 0, "");
}

const shell = /^(?:sh|bash|shell|shellscript|zsh|fish|console|cmd|powershell|pwsh|terminal)$/i;
const prompt =
  /^\s*(?:\$ |PS> |% |(?:npm|npx|pnpm|yarn|bun|git|cargo|go|curl|docker|python3?|node|make|sudo|cd|ls|rg)\s)/;

export function findSessionMatches(
  texts: SessionText[],
  query: string,
  scope: SearchScope,
  exactCase: boolean,
  limit: number,
) {
  const pattern = literal(query, exactCase);
  const matches: SessionMatch[] = [];
  let count = 0;
  if (!pattern) return { matches, count };
  for (const [index, { role, text }] of texts.entries()) {
    if ((scope === "user" || scope === "assistant") && scope !== role) continue;
    let fence = "";
    let commandBlock = false;
    let lineNumber = 0;
    for (const part of text.matchAll(/[^\r\n]*(?:\r\n?|\n|$)/g)) {
      const line = part[0];
      if (!line) continue;
      lineNumber++;
      const marker = /^ {0,3}(`{3,}|~{3,})\s*(\S*)/.exec(line);
      if (marker && !fence) {
        fence = marker[1];
        commandBlock = shell.test(marker[2]);
      } else if (marker && marker[1].startsWith(fence) && !marker[2]) {
        fence = "";
        commandBlock = false;
      }
      const command = role === "command" || commandBlock || (!fence && prompt.test(line));
      if (scope === "command" && !command && !line.includes("`")) continue;
      const inline = fence || command ? null : line.matchAll(/`([^`\n]+)`/g);
      let span = inline?.next().value;
      let inlineCommand = !!span && prompt.test(span[1]);
      for (const found of line.matchAll(pattern)) {
        const start = found.index;
        while (span && span.index + span[0].length <= start) {
          span = inline?.next().value;
          inlineCommand = !!span && prompt.test(span[1]);
        }
        const code =
          span && span.index < start && start + found[0].length < span.index + span[0].length
            ? span[1]
            : "";
        const isCommand = command || (!!code && inlineCommand);
        if (scope === "command" && !isCommand) continue;
        if (scope === "code" && !(code || fence || isCommand)) continue;
        count++;
        if (matches.length >= limit) continue;
        matches.push({
          ...excerpt(text, part.index + start, found[0]),
          role,
          item: index + 1,
          line: lineNumber,
          kind: isCommand ? "command" : code || fence ? "code" : undefined,
        });
      }
    }
  }
  return { matches, count };
}

// Use the order of the filtered list, including matches beyond the current page.
export function sessionNavigator<T extends { matches?: SessionMatch[]; matchCount?: number }>(
  rows: T[],
) {
  const entries = rows.flatMap(
    (row, rowIndex) => row.matches?.map((match, index) => ({ row, rowIndex, match, index })) ?? [],
  );
  const total = rows.reduce((n, row) => n + (row.matchCount ?? row.matches?.length ?? 0), 0);
  return {
    total,
    shown: entries.length,
    indexOf: (target: T, offset: number) =>
      entries.findIndex((m) => m.row === target && m.index === offset),
    at: (index: number) =>
      entries.length ? entries[(index + entries.length) % entries.length] : undefined,
  };
}
