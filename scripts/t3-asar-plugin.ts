import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { build, type Plugin } from "vite-plus";

type AsarFiles = Record<string, AsarNode>;
type AsarNode = { files?: AsarFiles; size?: number; offset?: string; unpacked?: boolean };
export type T3AsarPluginOptions = { projectRoot: string; distDir: string; forceClean?: boolean };
const CORE = [
  ["src/core/plugin-host.ts", "plugin-host.js", "__T3PluginHostBundle"],
  ["src/core/tps-engine.ts", "tps-engine.js", "__T3TpsEngineBundle"],
] as const;
const readAt = (fd: number, len: number, pos: number) => {
  const buf = Buffer.alloc(len);
  if (len > 0) fs.readSync(fd, buf, 0, len, pos);
  return buf;
};
function findT3Asar(): string {
  const rel = "Contents/Resources/app.asar";
  const list = [
    process.env.T3_CODE_ASAR,
    process.env.T3_CODE_APP && path.join(process.env.T3_CODE_APP, rel),
    ...["/Applications", path.join(os.homedir(), "Applications")].flatMap((r) =>
      ["T3 Code (Beta).app", "T3 Code.app"].map((a) => path.join(r, a, rel)),
    ),
  ].filter((c): c is string => Boolean(c));
  const found = list.find(fs.existsSync);
  if (found) return found;
  const checked = list.map((c) => `  - ${c}`).join("\n");
  throw new Error(
    `Could not locate T3 Code app.asar. Checked:\n${checked}\nSet T3_CODE_APP or T3_CODE_ASAR to specify the installed T3 Code path.`,
  );
}
function extractAsarDir(fd: number, dataOffset: number, node: AsarNode, dest: string): number {
  fs.mkdirSync(dest, { recursive: true });
  let count = 0;
  for (const [name, e] of Object.entries(node.files ?? {})) {
    const target = path.join(dest, name);
    if (e.files) count += extractAsarDir(fd, dataOffset, e, target);
    else if (!e.unpacked) {
      fs.writeFileSync(target, readAt(fd, Number(e.size ?? 0), dataOffset + Number(e.offset ?? 0)));
      count += 1;
    }
  }
  return count;
}
function ensureBaseFrontendExtracted(distDir: string, forceClean: boolean): void {
  const metaPath = path.join(distDir, ".t3-base-meta.json");
  const htmlPath = path.join(distDir, ".index.base.html");
  const asarPath = findT3Asar();
  const { mtimeMs, size } = fs.statSync(asarPath);
  const meta = { asarPath, asarMtimeMs: mtimeMs, asarSize: size };
  if (!forceClean && fs.existsSync(metaPath) && fs.existsSync(htmlPath)) {
    try {
      const p = JSON.parse(fs.readFileSync(metaPath, "utf8")) as typeof meta;
      if (p.asarPath === asarPath && p.asarMtimeMs === mtimeMs && p.asarSize === size) return;
    } catch {}
  }
  if (forceClean) fs.rmSync(distDir, { recursive: true, force: true });
  fs.mkdirSync(distDir, { recursive: true });
  const fd = fs.openSync(asarPath, "r");
  try {
    const pre = readAt(fd, 16, 0);
    let node: AsarNode | undefined = JSON.parse(readAt(fd, pre.readUInt32LE(12), 16).toString());
    for (const seg of ["apps", "server", "dist", "client"]) node = node?.files?.[seg];
    if (!node?.files) throw new Error(`apps/server/dist/client not found inside ${asarPath}`);
    const count = extractAsarDir(fd, 8 + pre.readUInt32LE(4), node, distDir);
    fs.copyFileSync(path.join(distDir, "index.html"), htmlPath);
    fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2), "utf8");
    console.log(`[T3HUD] Extracted ${count} bundled frontend files from:\n  ${asarPath}`);
  } finally {
    fs.closeSync(fd);
  }
}
// Follow the active entry. A cached dist can contain several versions of the app.
export function nativeModules(distDir: string, html: string) {
  const entry = html.match(/src="\/?(assets\/index-[\w-]+\.js)"/)?.[1];
  const read = (file: string) => fs.readFileSync(path.join(distDir, file), "utf8");
  const main = entry && read(entry).match(/assets\/main-[\w-]+\.js/)?.[0];
  if (!main) return;
  const files = new Set(read(main).match(/assets\/[\w.-]+\.js/g) ?? []);
  let owner,
    threads,
    code = "";
  for (const file of files) {
    if (!fs.existsSync(path.join(distDir, file))) continue;
    const source = read(file);
    if (source.includes("presentationsWithProvidersAtom:") && source.includes("usageSummary:")) {
      owner = file;
      code = source;
    }
    if (source.includes("threadTranscript:") && source.includes("threadSearch:")) threads = file;
    if (owner && threads) break;
  }
  if (!owner || !threads) return;
  // T3's chunk names and export aliases vary with each build. Match the command
  // and the adjacent async atom reader, then resolve their public export names.
  const exports = code
    .slice(code.lastIndexOf("export{") + 7)
    .split("}")[0]
    .split(",");
  const symbol = (pattern: RegExp) => {
    const local = code.match(pattern)?.[1];
    return exports
      .find((entry) => entry.split(" as ")[0] === local)
      ?.split(" as ")
      .at(-1);
  };
  const run = symbol(
    /function ([\w$]+)\(\w+,\w+,\w+,\w+=\{\},\w+=console\)\{return [\w$]+\([\w$]+\(\(\)=>\w+\.run\(\w+,\w+\)\)/,
  );
  const query = symbol(
    /suspendOnWaiting:!0\}\)\}\)\);function ([\w$]+)\(\w+,\w+,\w+=\{\},\w+=console\)/,
  );
  return { owner, threads, run, query };
}

export function t3CustomFrontendPlugin(opts: T3AsarPluginOptions): Plugin {
  const { projectRoot, distDir, forceClean = false } = opts;
  let t0 = 0;
  let isWatch = false;
  return {
    name: "t3-code-custom-frontend",
    apply: "build",
    configResolved: (c) => void (isWatch = Boolean(c.build.watch)),
    buildStart() {
      t0 = Date.now();
      ensureBaseFrontendExtracted(distDir, forceClean || process.env.T3_CLEAN === "1");
      if (isWatch)
        for (const p of [...CORE.map(([s]) => s), "src/core/rpc.ts", "src/core/types.ts"])
          this.addWatchFile(path.join(projectRoot, p));
    },
    async closeBundle() {
      const [coreDir, uiDir] = ["core", "ui"].map((d) => path.join(distDir, "t3-plugin", d));
      fs.mkdirSync(coreDir, { recursive: true });
      const base = { emptyOutDir: false, outDir: coreDir, minify: !isWatch, target: "es2022" };
      for (const [src, out, name] of CORE) {
        const entry = path.join(projectRoot, src);
        const lib = { entry, formats: ["iife" as const], name, fileName: () => out };
        await build({ configFile: false, logLevel: "silent", build: { ...base, lib } });
      }
      const [uiJs, uiCss] = ["js", "css"].map((ext) => path.join(uiDir, `t3-plugin-ui.${ext}`));
      const html = fs.readFileSync(path.join(distDir, ".index.base.html"), "utf8");
      const native = nativeModules(distDir, html);
      if (!native?.run || !native.query)
        console.warn("[T3HUD] Native queries unavailable on this T3 build. Using observed RPCs.");
      const bindings = native ? ` data-t3p-native='${JSON.stringify(native)}'` : "";
      const hash = crypto.createHash("sha1");
      hash.update(bindings);
      for (const f of [...CORE.map(([, out]) => path.join(coreDir, out)), uiJs, uiCss])
        if (fs.existsSync(f)) hash.update(fs.readFileSync(f));
      const v = `?v=${hash.digest("hex").slice(0, 10)}`;
      const css = fs.existsSync(uiCss)
        ? `    <link rel="stylesheet" href="/t3-plugin/ui/t3-plugin-ui.css${v}" />\n`
        : "";
      const block = [
        "    <!-- T3HUD Host & Preact UI (built with Vite+ & TypeScript) -->",
        ...CORE.map(([, out]) => `    <script src="/t3-plugin/core/${out}${v}"></script>`),
        `${css}    <script defer${bindings} src="/t3-plugin/ui/t3-plugin-ui.js${v}"></script>`,
      ].join("\n");
      const modRe = /([ \t]*<script\s+type="module"(?=[\s>]))/;
      const patched = modRe.test(html)
        ? html.replace(modRe, `${block}\n$1`)
        : html.replace("</head>", `${block}\n  </head>`);
      if (patched === html)
        throw new Error('Could not find <script type="module"> or </head> in base index.html');
      fs.writeFileSync(path.join(distDir, "index.html"), patched, "utf8");
      const label = "[T3HUD] Built custom frontend (Vite+ · Preact · TypeScript)";
      console.log(`${label} in ${Date.now() - t0}ms -> ${distDir}`);
    },
  };
}
