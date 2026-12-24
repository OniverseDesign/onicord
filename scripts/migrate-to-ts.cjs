#!/usr/bin/env node
/**
 * Custom Onicord incremental TypeScript migration helper.
 * Builds a bottom-up (leaf-first) dependency graph of `src/`.
 *
 * Usage:
 *   node scripts/migrate-to-ts.cjs --dry-run          # Default: report order only
 *   node scripts/migrate-to-ts.cjs --batch <path>     # Rename a batch (future use)
 */
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const ROOT = path.resolve(__dirname, "..");
const SRC_DIR = path.join(ROOT, "src");
const args = process.argv.slice(2);
const batchIdx = args.indexOf("--batch");
const batchTarget = batchIdx !== -1 ? args[batchIdx + 1] : null;
const isDryRun = !batchTarget || args.includes("--dry-run");

function walkJsFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkJsFiles(full, out);
    } else if (/\.(js|jsx)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

function resolveRelativeImport(fromFile, spec) {
  let base;
  if (spec.startsWith("@/")) {
    base = path.join(SRC_DIR, spec.slice(2));
  } else if (spec.startsWith(".")) {
    base = path.resolve(path.dirname(fromFile), spec);
  } else {
    return null;
  }
  const candidates = [
    base,
    `${base}.js`,
    `${base}.jsx`,
    `${base}.ts`,
    `${base}.tsx`,
    path.join(base, "index.js"),
    path.join(base, "index.jsx"),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c) && fs.statSync(c).isFile()) return path.resolve(c);
  }
  return null;
}

function parseInternalDeps(filePath, allSet) {
  const src = fs.readFileSync(filePath, "utf8");
  const deps = new Set();
  const importRegex = /(?:import|export)\s+(?:[\s\S]*?from\s+)?["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g;
  let m;
  while ((m = importRegex.exec(src)) !== null) {
    const spec = m[1] || m[2];
    if (!spec) continue;
    const resolved = resolveRelativeImport(filePath, spec);
    if (resolved && allSet.has(resolved) && resolved !== filePath) {
      deps.add(resolved);
    }
  }
  return Array.from(deps);
}

function computeLeafFirstBatches(files) {
  const allSet = new Set(files);
  const depsMap = new Map();
  for (const f of files) {
    depsMap.set(f, parseInternalDeps(f, allSet));
  }

  const remaining = new Set(files);
  const batches = [];
  while (remaining.size > 0) {
    const layer = [];
    for (const f of remaining) {
      const unresolved = (depsMap.get(f) || []).filter((d) => remaining.has(d));
      if (unresolved.length === 0) layer.push(f);
    }
    if (layer.length === 0) {
      // Remaining files form cycles; emit together at the end
      batches.push(Array.from(remaining).sort());
      break;
    }
    layer.sort();
    batches.push(layer);
    for (const f of layer) remaining.delete(f);
  }
  return batches;
}

function renameBatch(targetRel) {
  const absTarget = path.resolve(ROOT, targetRel);
  if (!fs.existsSync(absTarget)) {
    console.error(`[migrate-to-ts] Target not found: ${targetRel}`);
    process.exit(1);
  }
  const files = fs.statSync(absTarget).isDirectory()
    ? walkJsFiles(absTarget)
    : [absTarget].filter((f) => /\.(js|jsx)$/.test(f));

  const renamed = [];
  for (const file of files) {
    const content = fs.readFileSync(file, "utf8");
    const looksJsx = file.endsWith(".jsx") || /<[A-Za-z][A-Za-z0-9]*[\s/>]/.test(content);
    const nextExt = looksJsx ? ".tsx" : ".ts";
    const nextFile = file.replace(/\.(js|jsx)$/, nextExt);
    fs.renameSync(file, nextFile);
    renamed.push([path.relative(ROOT, file), path.relative(ROOT, nextFile)]);
  }
  console.log(`[migrate-to-ts] Renamed ${renamed.length} files.`);
  for (const [from, to] of renamed) {
    console.log(`  ${from} -> ${to}`);
  }
  if (fs.existsSync(path.join(ROOT, "tsconfig.json"))) {
    try {
      execFileSync("npx", ["tsc", "--noEmit"], { cwd: ROOT, stdio: "inherit", shell: true });
    } catch {
      console.log("[migrate-to-ts] TypeScript reported errors above to refine manually (no `any` injected).");
    }
  } else {
    console.log("[migrate-to-ts] Copy tsconfig.template.json to tsconfig.json before running tsc --noEmit.");
  }
}

if (isDryRun) {
  const files = walkJsFiles(SRC_DIR);
  const batches = computeLeafFirstBatches(files);
  console.log(`[migrate-to-ts] DRY RUN — ${files.length} JS/JSX files in src/ grouped into ${batches.length} bottom-up batches.`);
  console.log("Wave 1 (leaf modules with 0 internal JS deps):");
  for (const f of batches[0].slice(0, 20)) {
    console.log(`  - ${path.relative(ROOT, f)}`);
  }
  if (batches[0].length > 20) {
    console.log(`  ... (+${batches[0].length - 20} more in wave 1)`);
  }
  console.log("No files were modified.");
} else {
  renameBatch(batchTarget);
}
