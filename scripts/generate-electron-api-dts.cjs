#!/usr/bin/env node
/**
 * Custom generator for `src/types/electronAPI.generated.d.ts` by parsing `electron/preload.cjs`.
 *
 * Emits `export interface GeneratedElectronAPI { ... }` WITHOUT declaring `Window.electronAPI`,
 * so manual overrides in `src/types/electronAPI.d.ts` can merge cleanly without TS2717 conflicts.
 *
 * Usage:
 *   node scripts/generate-electron-api-dts.cjs            # Default: --dry-run
 *   node scripts/generate-electron-api-dts.cjs --write    # Write src/types/electronAPI.generated.d.ts
 *   node scripts/generate-electron-api-dts.cjs --check    # Exit 1 if missing or out of sync
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const PRELOAD_PATH = path.join(ROOT, "electron", "preload.cjs");
const OUT_PATH = path.join(ROOT, "src", "types", "electronAPI.generated.d.ts");

const args = process.argv.slice(2);
const SHOULD_WRITE = args.includes("--write");
const SHOULD_CHECK = args.includes("--check");

const SPECIAL_MEMBERS = {
  platform: "string",
  on: "(channel: string, callback: (...args: unknown[]) => void) => () => void",
  getNativePath: "(file: File) => string",
  readClipboard: "() => string",
  writeClipboard: "(text: string) => boolean",
};

function splitTopLevelParams(paramStr) {
  const parts = [];
  let current = "";
  let depthParen = 0;
  let depthBrace = 0;
  let depthBracket = 0;
  let inString = null;

  for (let i = 0; i < paramStr.length; i++) {
    const ch = paramStr[i];
    const prev = paramStr[i - 1];
    if (inString) {
      current += ch;
      if (ch === inString && prev !== "\\") inString = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      inString = ch;
      current += ch;
      continue;
    }
    if (ch === "(") depthParen++;
    else if (ch === ")") depthParen--;
    else if (ch === "{") depthBrace++;
    else if (ch === "}") depthBrace--;
    else if (ch === "[") depthBracket++;
    else if (ch === "]") depthBracket--;

    if (ch === "," && depthParen === 0 && depthBrace === 0 && depthBracket === 0) {
      if (current.trim()) parts.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

function formatTsParams(snippet) {
  const trimmed = snippet.trim();
  // Match `(params) =>` or `async (params) =>`
  const parenMatch = trimmed.match(/^(?:async\s+)?\(([\s\S]*?)\)\s*=>/);
  if (parenMatch) {
    const rawParams = parenMatch[1].trim();
    if (!rawParams) return "";
    const parts = splitTopLevelParams(rawParams);
    let seenOptional = false;
    return parts
      .map((part, idx) => {
        const clean = part.trim();
        if (clean.startsWith("...")) {
          const restName = clean.slice(3).trim() || "args";
          return `...${restName}: unknown[]`;
        }
        const eqIdx = clean.indexOf("=");
        const hasDefault = eqIdx !== -1;
        const left = (hasDefault ? clean.slice(0, eqIdx) : clean).trim();
        if (hasDefault) seenOptional = true;

        // Handle destructured params safely
        if (left.startsWith("{") || left.startsWith("[")) {
          const opt = hasDefault || seenOptional ? "?" : "";
          return `arg${idx + 1}${opt}: unknown`;
        }
        const name = /^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(left) ? left : `arg${idx + 1}`;
        const opt = hasDefault || seenOptional ? "?" : "";
        return `${name}${opt}: unknown`;
      })
      .join(", ");
  }

  // Match single unparenthesized arrow param `foo =>`
  const singleMatch = trimmed.match(/^(?:async\s+)?([a-zA-Z_$][a-zA-Z0-9_$]*)\s*=>/);
  if (singleMatch) {
    return `${singleMatch[1]}: unknown`;
  }

  return "...args: unknown[]";
}

function parseExposedMembers(source) {
  const blockMatch = source.match(
    /contextBridge\.exposeInMainWorld\(\s*["']electronAPI["']\s*,\s*\{([\s\S]*)\}\s*\)\s*;?/
  );
  const body = blockMatch ? blockMatch[1] : source;
  const members = [];
  const seen = new Set();

  const propRegex = /^\s{2}([a-zA-Z_$][a-zA-Z0-9_$]*)\s*:/gm;
  const matches = [...body.matchAll(propRegex)];

  for (let i = 0; i < matches.length; i++) {
    const match = matches[i];
    const name = match[1];
    if (seen.has(name)) continue;
    seen.add(name);

    const start = match.index + match[0].length;
    const end = i + 1 < matches.length ? matches[i + 1].index : body.length;
    const snippet = body.slice(start, end);

    if (Object.prototype.hasOwnProperty.call(SPECIAL_MEMBERS, name)) {
      members.push({ name, type: SPECIAL_MEMBERS[name], special: true });
    } else if (snippet.includes("createIpcListener")) {
      members.push({
        name,
        type: "(callback: (...args: unknown[]) => void) => () => void",
      });
    } else if (snippet.includes("ipcRenderer.invoke")) {
      const params = formatTsParams(snippet);
      members.push({ name, type: `(${params}) => Promise<unknown>` });
    } else if (snippet.includes("ipcRenderer.send")) {
      const params = formatTsParams(snippet);
      members.push({ name, type: `(${params}) => void` });
    } else {
      const params = formatTsParams(snippet);
      members.push({ name, type: `(${params}) => unknown`, fallback: true });
    }
  }
  return members;
}

function generateDts(members) {
  const lines = [
    "// Auto-generated by scripts/generate-electron-api-dts.cjs — DO NOT EDIT MANUALLY.",
    "// To refine a signature, add it to ElectronAPIOverrides in src/types/electronAPI.d.ts.",
    "export interface GeneratedElectronAPI {",
  ];
  for (const m of members) {
    lines.push(`  ${m.name}: ${m.type};`);
  }
  lines.push("}", "");
  return lines.join("\n");
}

function main() {
  if (!fs.existsSync(PRELOAD_PATH)) {
    console.error(`[generate-electron-api-dts] Missing preload file: ${PRELOAD_PATH}`);
    process.exit(1);
  }

  const preloadSource = fs.readFileSync(PRELOAD_PATH, "utf8");
  const members = parseExposedMembers(preloadSource);
  const dts = generateDts(members);
  const specialMembers = members.filter((m) => m.special);
  const fallbackMembers = members.filter((m) => m.fallback);

  if (SHOULD_CHECK) {
    if (!fs.existsSync(OUT_PATH)) {
      console.error(
        `[generate-electron-api-dts] OUT OF SYNC: ${path.relative(ROOT, OUT_PATH)} does not exist. Run with --write.`
      );
      process.exit(1);
    }
    const existing = fs.readFileSync(OUT_PATH, "utf8").replace(/\r\n/g, "\n");
    if (existing !== dts) {
      console.error(
        `[generate-electron-api-dts] OUT OF SYNC: ${path.relative(ROOT, OUT_PATH)} differs from electron/preload.cjs. Run with --write.`
      );
      process.exit(1);
    }
    console.log(
      `[generate-electron-api-dts] OK — ${path.relative(ROOT, OUT_PATH)} is in sync (${members.length} members).`
    );
    return;
  }

  if (SHOULD_WRITE) {
    fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
    fs.writeFileSync(OUT_PATH, dts, "utf8");
    console.log(
      `[generate-electron-api-dts] Wrote ${members.length} members to ${path.relative(ROOT, OUT_PATH)}`
    );
    if (fallbackMembers.length > 0) {
      console.warn(
        `[generate-electron-api-dts] Note: ${fallbackMembers.length} member(s) used fallback typing: ${fallbackMembers
          .map((m) => m.name)
          .join(", ")}`
      );
    }
    return;
  }

  console.log(
    `[generate-electron-api-dts] DRY RUN — detected ${members.length} members in electron/preload.cjs`
  );
  console.log(`Special members (${specialMembers.length}):`);
  for (const m of specialMembers) {
    console.log(`  ${m.name}: ${m.type};`);
  }
  if (fallbackMembers.length > 0) {
    console.log(`Fallback members (${fallbackMembers.length}): ${fallbackMembers.map((m) => m.name).join(", ")}`);
  }
  console.log("\nPreview:");
  console.log(dts.split("\n").slice(0, 22).join("\n"));
  console.log(`... (${members.length} total members). Pass --write to emit ${path.relative(ROOT, OUT_PATH)}.`);
}

if (require.main === module) {
  main();
} else {
  module.exports = { parseExposedMembers, generateDts, OUT_PATH, PRELOAD_PATH };
}
