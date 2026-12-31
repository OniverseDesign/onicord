#!/usr/bin/env node
/**
 * Dedicated migrator for Onicord special-case file groups.
 * Defaults to --dry-run. Pass --apply to execute renames + reference syncs.
 *
 * Usage:
 *   node scripts/ts-migration/migrate-special.cjs --kind all-report
 *   node scripts/ts-migration/migrate-special.cjs --kind configs [--apply]
 *   node scripts/ts-migration/migrate-special.cjs --kind tests [--apply]
 *   node scripts/ts-migration/migrate-special.cjs --kind stores [--apply]
 *   node scripts/ts-migration/migrate-special.cjs --kind contexts [--apply]
 *   node scripts/ts-migration/migrate-special.cjs --kind class-components [--apply]
 */
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const {
  ROOT,
  relFromRoot,
  detectNeedsTsx,
  collectSpecialCases,
  runTsc,
} = require("./utils.cjs");

const args = process.argv.slice(2);
const kindIdx = args.indexOf("--kind");
const kind = kindIdx !== -1 ? args[kindIdx + 1] : "all-report";
const shouldApply = args.includes("--apply");
const skipTsc = args.includes("--no-tsc");

const KIND_HINTS = {
  configs: "Syncs index.html, vite.config.js, and vite.demo.config.js after renaming.",
  tests:
    "Syncs tests/*.test.cjs and explicit relative .ts imports (e.g. automodEngine.ts -> ./wordLists.ts), then runs `npm test`.",
  stores:
    "Zustand stores: convert `create((set, get) => ...)` to `create<StoreState>()((set, get) => ...)`.",
  contexts:
    "React contexts: type `createContext<ContextValue | null>(null)` and guard consumer hooks.",
  "class-components":
    "Class components: type `extends Component<Props, State>` and `getDerivedStateFromError(_error: Error): Partial<State>`.",
};

function getGroupFiles(groupKind, special) {
  switch (groupKind) {
    case "configs":
      return [...special.configRefs].sort();
    case "tests":
      return [...special.testRefs].sort();
    case "stores":
      return [...special.stores].sort();
    case "contexts":
      return [...special.contexts].sort();
    case "class-components":
      return [...special.classComponents].sort();
    default:
      return null;
  }
}

function describePlan(files) {
  return files.map((f) => {
    const alreadyTs = /\.(ts|tsx)$/.test(f);
    if (alreadyTs) {
      return { from: f, to: f, fromRel: relFromRoot(f), toRel: relFromRoot(f), status: "migrated" };
    }
    const content = fs.readFileSync(f, "utf8");
    const nextExt = detectNeedsTsx(f, content) ? ".tsx" : ".ts";
    const to = f.replace(/\.(js|jsx)$/, nextExt);
    return { from: f, to, fromRel: relFromRoot(f), toRel: relFromRoot(to), status: "pending" };
  });
}

function printReport(special) {
  const groups = ["configs", "tests", "stores", "contexts", "class-components"];
  console.log("[migrate-special] Special-case inventory in src/:\n");
  for (const g of groups) {
    const files = getGroupFiles(g, special);
    const plan = describePlan(files);
    const pending = plan.filter((p) => p.status === "pending").length;
    console.log(`  ${g} (${plan.length} file(s), ${pending} pending):`);
    console.log(`    Note: ${KIND_HINTS[g]}`);
    for (const p of plan) {
      if (p.status === "migrated") {
        console.log(`    [DONE] ${p.fromRel}`);
      } else {
        console.log(`    [TODO] ${p.fromRel} -> ${path.extname(p.toRel)}`);
      }
    }
    console.log("");
  }

  const workerFiles = [...special.workerUrls].sort();
  console.log(`  worker-url (${workerFiles.length} file(s) — informational, keep import.meta.url typed):`);
  for (const f of workerFiles) {
    console.log(`    [INFO] ${relFromRoot(f)}`);
  }
}

function migrateGroup(groupKind, special) {
  const files = getGroupFiles(groupKind, special);
  if (!files) {
    console.error(
      `[migrate-special] Unknown --kind "${groupKind}". Valid: all-report, configs, tests, stores, contexts, class-components.`
    );
    process.exit(1);
  }
  const plan = describePlan(files);
  const pending = plan.filter((p) => p.status === "pending");

  console.log(
    `[migrate-special] ${shouldApply ? "APPLY" : "DRY RUN"} (${groupKind}) — ${pending.length} pending / ${plan.length} total.`
  );
  console.log(`  Hint: ${KIND_HINTS[groupKind]}`);

  for (const p of pending) {
    console.log(`  ${p.fromRel} -> ${p.toRel}`);
  }

  if (pending.length === 0) {
    console.log("  Nothing to rename in this group.");
    return;
  }

  if (!shouldApply) {
    console.log("\nNo files were modified. Pass --apply to execute.");
    return;
  }

  for (const p of pending) {
    fs.renameSync(p.from, p.to);
  }

  if (groupKind === "configs" || groupKind === "tests") {
    const syncScript = path.join(__dirname, "sync-refs.cjs");
    execFileSync(process.execPath, [syncScript, "--apply"], { cwd: ROOT, stdio: "inherit" });
  }

  if (groupKind === "tests") {
    console.log("\n[migrate-special] Running unit tests to verify Node TS execution...");
    execFileSync(process.execPath, ["--test", "tests/*.test.cjs"], {
      cwd: ROOT,
      stdio: "inherit",
    });
  }

  if (!skipTsc) {
    const res = runTsc();
    if (res.skipped) {
      console.log(`[migrate-special] tsc skipped: ${res.reason}`);
    }
  }
}

function main() {
  const special = collectSpecialCases();
  if (kind === "all-report") {
    printReport(special);
    return;
  }
  migrateGroup(kind, special);
}

main();
