#!/usr/bin/env node
/**
 * Runs `tsc --noEmit` (cross-platform, never via `npx`) and summarizes diagnostics
 * by error code and offending file, alongside migration progress.
 *
 * Usage:
 *   node scripts/ts-migration/tsc-report.cjs
 *   node scripts/ts-migration/tsc-report.cjs --file ChatView
 *   node scripts/ts-migration/tsc-report.cjs --strict-file src/lib/colors.ts
 */
const fs = require("fs");
const path = require("path");
const {
  ROOT,
  SRC_DIR,
  relFromRoot,
  walkJsFiles,
  walkTsFiles,
  runTsc,
} = require("./utils.cjs");

const args = process.argv.slice(2);
const getArg = (flag) => {
  const i = args.indexOf(flag);
  return i !== -1 && i + 1 < args.length ? args[i + 1] : null;
};

const fileFilter = getArg("--file");
const strictFile = getArg("--strict-file");

function printProgress() {
  const jsCount = walkJsFiles(SRC_DIR).length;
  const tsCount = walkTsFiles(SRC_DIR).length;
  const total = jsCount + tsCount;
  const pct = total === 0 ? 0 : Math.round((tsCount / total) * 1000) / 10;
  console.log(`[tsc-report] Migration progress: ${tsCount}/${total} files (${pct}%)`);
}

function parseDiagnostics(output) {
  const diagnostics = [];
  const lineRe = /^(.+?)\((\d+),(\d+)\):\s+(error|warning)\s+(TS\d+):\s+(.*)$/;
  for (const line of output.split(/\r?\n/)) {
    const m = line.match(lineRe);
    if (!m) continue;
    diagnostics.push({
      file: m[1].replace(/\\/g, "/"),
      line: Number(m[2]),
      col: Number(m[3]),
      severity: m[4],
      code: m[5],
      message: m[6],
    });
  }
  return diagnostics;
}

function runStrictSingleFile(targetRel) {
  const abs = path.resolve(ROOT, targetRel);
  if (!fs.existsSync(abs)) {
    console.error(`[tsc-report] File not found: ${targetRel}`);
    process.exit(1);
  }
  const rel = relFromRoot(abs);
  console.log(`[tsc-report] Running strict check on ${rel}...`);
  const tmpCfg = path.join(ROOT, `.tsconfig.strict-check.${process.pid}.json`);
  const cfg = {
    extends: "./tsconfig.json",
    compilerOptions: {
      strict: true,
      noEmit: true,
    },
    include: [rel, "src/vite-env.d.ts", "src/types/**/*.d.ts"],
  };
  let res;
  try {
    fs.writeFileSync(tmpCfg, JSON.stringify(cfg, null, 2), "utf8");
    res = runTsc(["-p", tmpCfg, "--pretty", "false"], { capture: true });
  } finally {
    try {
      if (fs.existsSync(tmpCfg)) fs.unlinkSync(tmpCfg);
    } catch {}
  }
  if (res.skipped) {
    console.log(`[tsc-report] ${res.reason}`);
    process.exit(1);
  }
  const combined = `${res.stdout}\n${res.stderr}`.trim();
  const diags = parseDiagnostics(combined).filter((d) =>
    d.file.endsWith(rel)
  );
  if (diags.length === 0) {
    console.log(`[tsc-report] PASS — 0 strict errors in ${rel}.`);
    return;
  }
  console.log(`[tsc-report] ${diags.length} diagnostic(s) in ${rel}:`);
  for (const d of diags.slice(0, 40)) {
    console.log(`  ${d.file}:${d.line}:${d.col} ${d.code} ${d.message}`);
  }
  if (diags.length > 40) {
    console.log(`  ... (+${diags.length - 40} more)`);
  }
  process.exit(1);
}

function main() {
  printProgress();
  if (strictFile) {
    runStrictSingleFile(strictFile);
    return;
  }

  const res = runTsc(["--pretty", "false"], { capture: true });
  if (res.skipped) {
    console.log(`[tsc-report] ${res.reason}`);
    process.exit(1);
  }

  const combined = `${res.stdout}\n${res.stderr}`;
  let diags = parseDiagnostics(combined);
  if (fileFilter) {
    const needle = fileFilter.toLowerCase();
    diags = diags.filter((d) => d.file.toLowerCase().includes(needle));
  }

  if (diags.length === 0) {
    console.log(
      fileFilter
        ? `[tsc-report] 0 diagnostics matching "${fileFilter}".`
        : "[tsc-report] 0 TypeScript errors."
    );
    return;
  }

  const byCode = new Map();
  const byFile = new Map();
  for (const d of diags) {
    byCode.set(d.code, (byCode.get(d.code) || 0) + 1);
    byFile.set(d.file, (byFile.get(d.file) || 0) + 1);
  }

  console.log(`\nTotal diagnostics: ${diags.length}${fileFilter ? ` (filter: "${fileFilter}")` : ""}`);
  console.log("\nTop error codes:");
  for (const [code, count] of [...byCode.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10)) {
    console.log(`  ${code.padEnd(8)} ${count}`);
  }

  console.log("\nTop files:");
  for (const [file, count] of [...byFile.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15)) {
    console.log(`  ${String(count).padStart(4)}  ${file}`);
  }

  if (fileFilter) {
    console.log("\nMatching diagnostics:");
    for (const d of diags.slice(0, 30)) {
      console.log(`  ${d.file}:${d.line}:${d.col} ${d.code} ${d.message}`);
    }
  }
}

main();
