#!/usr/bin/env node
/**
 * Updates stale `.js`/`.jsx` file references to `.ts`/`.tsx` after renaming files.
 * Scans:
 *   - index.html, vite.config.js, vite.demo.config.js
 *   - tests/*.test.cjs
 *   - Relative explicit `.js`/`.jsx` imports inside src/ (never touches bare npm packages like `hls.js`)
 *
 * Defaults to --dry-run. Pass --apply to write changes.
 */
const fs = require("fs");
const path = require("path");
const {
  ROOT,
  SRC_DIR,
  TESTS_DIR,
  CONFIG_REF_FILES,
  relFromRoot,
  walkSourceFiles,
} = require("./utils.cjs");

const shouldApply = process.argv.includes("--apply");

function findMovedSibling(absJsPath) {
  if (fs.existsSync(absJsPath)) return null;
  const ext = path.extname(absJsPath);
  if (ext !== ".js" && ext !== ".jsx") return null;
  const stem = absJsPath.slice(0, -ext.length);
  for (const nextExt of [".ts", ".tsx"]) {
    const candidate = stem + nextExt;
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return nextExt;
    }
  }
  return null;
}

function collectReplacementsForFile(absFile, mode) {
  const original = fs.readFileSync(absFile, "utf8");
  const changes = [];
  let updated = original;

  if (mode === "config") {
    updated = original.replace(
      /(["'])((?:\.\/|\/)?src\/[^"']+)(\.(?:js|jsx))\1/g,
      (full, quote, stem, ext) => {
        const cleaned = stem.replace(/^\.?\//, "");
        const absOld = path.resolve(ROOT, cleaned + ext);
        const nextExt = findMovedSibling(absOld);
        if (!nextExt) return full;
        changes.push({ from: `${stem}${ext}`, to: `${stem}${nextExt}` });
        return `${quote}${stem}${nextExt}${quote}`;
      }
    );
  } else if (mode === "test") {
    updated = original.replace(
      /(["'])([^"']*src\/[^"']+)(\.(?:js|jsx))\1/g,
      (full, quote, stem, ext) => {
        const spec = stem + ext;
        const absOld = spec.startsWith(".")
          ? path.resolve(path.dirname(absFile), spec)
          : path.resolve(ROOT, spec);
        const nextExt = findMovedSibling(absOld);
        if (!nextExt) return full;
        changes.push({ from: `${stem}${ext}`, to: `${stem}${nextExt}` });
        return `${quote}${stem}${nextExt}${quote}`;
      }
    );
  } else if (mode === "src") {
    // Only relative explicit imports (starts with ./ or ../), never bare npm specifiers like `hls.js`
    updated = original.replace(
      /((?:from\s+|import\s*\(\s*))(["'])(\.\.?\/[^"']+)(\.(?:js|jsx))\2/g,
      (full, prefix, quote, stem, ext) => {
        const absOld = path.resolve(path.dirname(absFile), stem + ext);
        const nextExt = findMovedSibling(absOld);
        if (!nextExt) return full;
        changes.push({ from: `${stem}${ext}`, to: `${stem}${nextExt}` });
        return `${prefix}${quote}${stem}${nextExt}${quote}`;
      }
    );
  }

  return { updated, changes };
}

function main() {
  const targets = [];

  for (const relCfg of CONFIG_REF_FILES) {
    const absCfg = path.join(ROOT, relCfg);
    if (fs.existsSync(absCfg)) targets.push({ file: absCfg, mode: "config" });
  }
  if (fs.existsSync(TESTS_DIR)) {
    for (const entry of fs.readdirSync(TESTS_DIR)) {
      if (entry.endsWith(".test.cjs")) {
        targets.push({ file: path.join(TESTS_DIR, entry), mode: "test" });
      }
    }
  }
  for (const srcFile of walkSourceFiles(SRC_DIR)) {
    targets.push({ file: srcFile, mode: "src" });
  }

  let totalFiles = 0;
  let totalChanges = 0;

  for (const t of targets) {
    const { updated, changes } = collectReplacementsForFile(t.file, t.mode);
    if (changes.length === 0) continue;
    totalFiles++;
    totalChanges += changes.length;
    console.log(`[sync-refs] ${relFromRoot(t.file)} (${changes.length} update(s)):`);
    for (const ch of changes) {
      console.log(`  ${ch.from} -> ${ch.to}`);
    }
    if (shouldApply) {
      fs.writeFileSync(t.file, updated, "utf8");
    }
  }

  if (totalChanges === 0) {
    console.log("[sync-refs] All references are already in sync.");
    return;
  }

  if (!shouldApply) {
    console.log(
      `\n[sync-refs] DRY RUN — ${totalChanges} reference update(s) across ${totalFiles} file(s). Pass --apply to write.`
    );
  } else {
    console.log(
      `\n[sync-refs] Applied ${totalChanges} reference update(s) across ${totalFiles} file(s).`
    );
  }
}

main();
