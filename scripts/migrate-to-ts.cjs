#!/usr/bin/env node
/**
 * Onicord incremental TypeScript migration orchestrator.
 * Builds a bottom-up (leaf-first) dependency graph of `src/`.
 *
 * Usage:
 *   node scripts/migrate-to-ts.cjs --dry-run                 # Default: wave 1 summary
 *   node scripts/migrate-to-ts.cjs --list-waves [--verbose]  # Show all waves and special tags
 *   node scripts/migrate-to-ts.cjs --status                  # Show JS/JSX vs TS/TSX progress
 *   node scripts/migrate-to-ts.cjs --wave <N> [--limit <K>]  # Rename wave N (skips config/test refs)
 *   node scripts/migrate-to-ts.cjs --batch <path>            # Rename a directory or single file
 *   Flags: --dry-run, --include-special, --no-tsc, --json, --verbose
 */
const fs = require("fs");
const path = require("path");
const {
  ROOT,
  SRC_DIR,
  relFromRoot,
  walkJsFiles,
  walkTsFiles,
  detectNeedsTsx,
  parseInternalDeps,
  collectSpecialCases,
  getFileTags,
  runTsc,
} = require("./ts-migration/utils.cjs");

const args = process.argv.slice(2);
const hasFlag = (f) => args.includes(f);
const getArgValue = (f) => {
  const idx = args.indexOf(f);
  return idx !== -1 && idx + 1 < args.length ? args[idx + 1] : null;
};

const batchTarget = getArgValue("--batch");
const waveArg = getArgValue("--wave");
const limitArg = getArgValue("--limit");
const waveNumber = waveArg !== null ? parseInt(waveArg, 10) : null;
const limitCount = limitArg !== null ? parseInt(limitArg, 10) : null;

const isListWaves = hasFlag("--list-waves");
const isStatus = hasFlag("--status");
const isVerbose = hasFlag("--verbose");
const isJson = hasFlag("--json");
const includeSpecial = hasFlag("--include-special");
const skipTsc = hasFlag("--no-tsc");
const explicitDryRun = hasFlag("--dry-run");
const hasMutatingAction = batchTarget !== null || waveNumber !== null;
const isDryRun = explicitDryRun || !hasMutatingAction;

const PROTECTED_TAGS = new Set(["config-ref", "test-ref"]);

function computeLeafFirstBatches(files) {
  const allSet = new Set(files.map((f) => path.resolve(f)));
  const depsMap = new Map();
  for (const f of allSet) {
    depsMap.set(f, parseInternalDeps(f, allSet));
  }

  const remaining = new Set(allSet);
  const batches = [];
  let hasCycle = false;

  while (remaining.size > 0) {
    const layer = [];
    for (const f of remaining) {
      const unresolved = (depsMap.get(f) || []).filter((d) => remaining.has(d));
      if (unresolved.length === 0) layer.push(f);
    }
    if (layer.length === 0) {
      hasCycle = true;
      batches.push(Array.from(remaining).sort());
      break;
    }
    layer.sort();
    batches.push(layer);
    for (const f of layer) remaining.delete(f);
  }
  return { batches, hasCycle };
}

function planRename(filePath, special) {
  const content = fs.readFileSync(filePath, "utf8");
  const needsTsx = detectNeedsTsx(filePath, content);
  const nextExt = needsTsx ? ".tsx" : ".ts";
  const nextFile = filePath.replace(/\.(js|jsx)$/, nextExt);
  const tags = getFileTags(filePath, special);
  const isProtected = tags.some((t) => PROTECTED_TAGS.has(t));
  return {
    from: filePath,
    to: nextFile,
    fromRel: relFromRoot(filePath),
    toRel: relFromRoot(nextFile),
    nextExt,
    tags,
    isProtected,
  };
}

function printStatus() {
  const jsFiles = walkJsFiles(SRC_DIR);
  const tsFiles = walkTsFiles(SRC_DIR);
  const total = jsFiles.length + tsFiles.length;
  const pct = total === 0 ? 0 : Math.round((tsFiles.length / total) * 1000) / 10;

  const byDir = new Map();
  for (const f of jsFiles) {
    const rel = relFromRoot(f);
    const seg = rel.split("/")[1] || "(root)";
    const entry = byDir.get(seg) || { js: 0, ts: 0 };
    entry.js++;
    byDir.set(seg, entry);
  }
  for (const f of tsFiles) {
    const rel = relFromRoot(f);
    const seg = rel.split("/")[1] || "(root)";
    const entry = byDir.get(seg) || { js: 0, ts: 0 };
    entry.ts++;
    byDir.set(seg, entry);
  }

  const dirs = [...byDir.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([dir, counts]) => {
      const t = counts.js + counts.ts;
      return { dir, ...counts, total: t, percent: t ? Math.round((counts.ts / t) * 1000) / 10 : 0 };
    });

  if (isJson) {
    console.log(
      JSON.stringify(
        { migrated: tsFiles.length, remaining: jsFiles.length, total, percent: pct, dirs },
        null,
        2
      )
    );
    return;
  }

  console.log(`[migrate-to-ts] Progress: ${tsFiles.length}/${total} migrated (${pct}%)`);
  console.log("Directory            TS/TSX   JS/JSX   %");
  console.log("--------------------------------------------");
  for (const d of dirs) {
    console.log(
      `${d.dir.padEnd(20)} ${String(d.ts).padStart(6)}   ${String(d.js).padStart(6)}   ${String(
        d.percent
      ).padStart(5)}%`
    );
  }
}

function printWaves() {
  const files = walkJsFiles(SRC_DIR);
  const special = collectSpecialCases();
  const { batches, hasCycle } = computeLeafFirstBatches(files);

  const summary = batches.map((layer, idx) => {
    const plans = layer.map((f) => planRename(f, special));
    const protectedCount = plans.filter((p) => p.isProtected).length;
    const jsToTsx = plans.filter((p) => p.from.endsWith(".js") && p.nextExt === ".tsx");
    return {
      wave: idx + 1,
      count: layer.length,
      protectedCount,
      jsToTsxCount: jsToTsx.length,
      files: plans.map((p) => ({
        from: p.fromRel,
        to: p.toRel,
        tags: p.tags,
        protected: p.isProtected,
      })),
      isCycle: hasCycle && idx === batches.length - 1,
    };
  });

  if (isJson) {
    console.log(JSON.stringify({ totalFiles: files.length, hasCycle, waves: summary }, null, 2));
    return;
  }

  console.log(
    `[migrate-to-ts] ${files.length} JS/JSX files in src/ grouped into ${summary.length} bottom-up wave(s)${
      hasCycle ? " (cycle detected in final wave)" : ""
    }.`
  );
  for (const w of summary) {
    const flags = [];
    if (w.isCycle) flags.push("CYCLE");
    if (w.protectedCount > 0) flags.push(`${w.protectedCount} special/protected`);
    if (w.jsToTsxCount > 0) flags.push(`${w.jsToTsxCount} .js->.tsx`);
    console.log(
      `Wave ${String(w.wave).padStart(2)}: ${String(w.count).padStart(3)} file(s)${
        flags.length ? `  [${flags.join(", ")}]` : ""
      }`
    );
    if (isVerbose) {
      for (const f of w.files) {
        const tagStr = f.tags.length ? ` [${f.tags.join(", ")}]` : "";
        console.log(`    ${f.from} -> ${f.to}${tagStr}`);
      }
    }
  }
}

function executeRename(targetFiles, label) {
  const special = collectSpecialCases();
  const plans = targetFiles.map((f) => planRename(f, special));

  const toRename = includeSpecial ? plans : plans.filter((p) => !p.isProtected);
  const skipped = includeSpecial ? [] : plans.filter((p) => p.isProtected);
  const finalPlans =
    limitCount && Number.isFinite(limitCount) && limitCount > 0
      ? toRename.slice(0, limitCount)
      : toRename;

  if (isDryRun) {
    console.log(
      `[migrate-to-ts] DRY RUN (${label}) — would rename ${finalPlans.length} file(s), skip ${skipped.length} protected file(s).`
    );
    for (const p of finalPlans) {
      const tagStr = p.tags.length ? ` [${p.tags.join(", ")}]` : "";
      console.log(`  ${p.fromRel} -> ${p.toRel}${tagStr}`);
    }
    if (skipped.length > 0) {
      console.log("Skipped protected files (use scripts/ts-migration/migrate-special.cjs or --include-special):");
      for (const p of skipped) {
        console.log(`  [SKIP] ${p.fromRel} [${p.tags.join(", ")}]`);
      }
    }
    return;
  }

  for (const p of finalPlans) {
    fs.renameSync(p.from, p.to);
  }
  console.log(`[migrate-to-ts] Renamed ${finalPlans.length} file(s) (${label}).`);
  for (const p of finalPlans) {
    console.log(`  ${p.fromRel} -> ${p.toRel}`);
  }
  if (skipped.length > 0) {
    console.log(
      `[migrate-to-ts] Skipped ${skipped.length} protected file(s). Migrate them via scripts/ts-migration/migrate-special.cjs:`
    );
    for (const p of skipped) {
      console.log(`  [SKIP] ${p.fromRel} [${p.tags.join(", ")}]`);
    }
  }

  if (!skipTsc && finalPlans.length > 0) {
    const res = runTsc();
    if (res.skipped) {
      console.log(`[migrate-to-ts] tsc skipped: ${res.reason}`);
    } else if (!res.ok) {
      console.log(
        "[migrate-to-ts] TypeScript reported errors above to refine manually (no `any` injected)."
      );
    }
  }
}

function main() {
  if (isStatus) {
    printStatus();
    return;
  }
  if (isListWaves) {
    printWaves();
    return;
  }

  if (batchTarget !== null) {
    const absTarget = path.resolve(ROOT, batchTarget);
    if (!fs.existsSync(absTarget)) {
      console.error(`[migrate-to-ts] Target not found: ${batchTarget}`);
      process.exit(1);
    }
    const files = fs.statSync(absTarget).isDirectory()
      ? walkJsFiles(absTarget)
      : [absTarget].filter((f) => /\.(js|jsx)$/.test(f));
    executeRename(files, `batch: ${batchTarget}`);
    return;
  }

  const allFiles = walkJsFiles(SRC_DIR);
  const special = collectSpecialCases();
  const { batches, hasCycle } = computeLeafFirstBatches(allFiles);

  if (waveNumber !== null) {
    if (!Number.isInteger(waveNumber) || waveNumber < 1 || waveNumber > batches.length) {
      console.error(
        `[migrate-to-ts] Invalid --wave ${waveArg}. Valid range: 1..${batches.length}.`
      );
      process.exit(1);
    }
    executeRename(batches[waveNumber - 1], `wave ${waveNumber}`);
    return;
  }

  // Default --dry-run summary
  const wave1 = batches[0] || [];
  const wave1Plans = wave1.map((f) => planRename(f, special));
  const jsToTsxAll = allFiles.filter((f) => f.endsWith(".js") && detectNeedsTsx(f, fs.readFileSync(f, "utf8")));

  if (isJson) {
    console.log(
      JSON.stringify(
        {
          totalFiles: allFiles.length,
          waves: batches.length,
          hasCycle,
          jsDetectedAsTsx: jsToTsxAll.map(relFromRoot),
          wave1Count: wave1.length,
          wave1Preview: wave1Plans.slice(0, 20).map((p) => ({
            from: p.fromRel,
            to: p.toRel,
            tags: p.tags,
            protected: p.isProtected,
          })),
        },
        null,
        2
      )
    );
    return;
  }

  console.log(
    `[migrate-to-ts] DRY RUN — ${allFiles.length} JS/JSX files in src/ grouped into ${batches.length} bottom-up waves${
      hasCycle ? " (cycle detected)" : ""
    }.`
  );
  console.log(`.js files detected as needing .tsx: ${jsToTsxAll.length}`);
  if (jsToTsxAll.length > 0) {
    for (const f of jsToTsxAll) console.log(`  [JSX] ${relFromRoot(f)}`);
  }
  console.log(`Wave 1 (${wave1.length} leaf modules with 0 internal JS deps):`);
  for (const p of wave1Plans.slice(0, 20)) {
    const tagStr = p.tags.length ? ` [${p.tags.join(", ")}]` : "";
    console.log(`  - ${p.fromRel} -> ${path.extname(p.toRel)}${tagStr}`);
  }
  if (wave1Plans.length > 20) {
    console.log(`  ... (+${wave1Plans.length - 20} more in wave 1)`);
  }
  console.log("No files were modified.");
}

main();
