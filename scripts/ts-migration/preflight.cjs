#!/usr/bin/env node
/**
 * Preflight readiness check for migrating Onicord `src/` to TypeScript.
 *
 * Usage:
 *   node scripts/ts-migration/preflight.cjs           # Exit 1 only on FAIL
 *   node scripts/ts-migration/preflight.cjs --strict  # Exit 1 on FAIL or WARN
 */
const fs = require("fs");
const path = require("path");
const {
  ROOT,
  CONFIG_REF_FILES,
  TESTS_DIR,
  resolveExistingVariant,
  resolveTscBin,
} = require("./utils.cjs");
const {
  PRELOAD_PATH,
  OUT_PATH: ELECTRON_DTS_PATH,
  parseExposedMembers,
  generateDts,
} = require("../generate-electron-api-dts.cjs");

const strictMode = process.argv.includes("--strict");

const checks = [];
function addCheck(status, name, detail) {
  checks.push({ status, name, detail });
}

function checkNodeVersion() {
  const [major, minor] = process.versions.node.split(".").map(Number);
  if (major > 22 || (major === 22 && minor >= 6)) {
    addCheck(
      "PASS",
      "Node.js version",
      `v${process.versions.node} (supports native TS type stripping for node --test)`
    );
  } else {
    addCheck(
      "WARN",
      "Node.js version",
      `v${process.versions.node} (< 22.6). Upgrade Node or add a TS loader before migrating test-referenced src/ files.`
    );
  }
}

function checkPackages() {
  const required = ["typescript", "@types/react", "@types/react-dom"];
  for (const pkg of required) {
    try {
      require.resolve(`${pkg}/package.json`, { paths: [ROOT] });
      addCheck("PASS", `Dependency: ${pkg}`, "installed");
    } catch {
      addCheck(
        "FAIL",
        `Dependency: ${pkg}`,
        "missing — install with `npm install -D typescript @types/react @types/react-dom`"
      );
    }
  }
  if (!resolveTscBin()) {
    addCheck("WARN", "tsc binary", "not resolvable yet via require.resolve('typescript/bin/tsc')");
  }
}

function checkTsconfig() {
  const tsconfigPath = path.join(ROOT, "tsconfig.json");
  if (!fs.existsSync(tsconfigPath)) {
    addCheck(
      "FAIL",
      "tsconfig.json",
      "missing — run `npm run ts:bootstrap -- --apply` to copy tsconfig.template.json"
    );
    return;
  }
  try {
    const raw = fs.readFileSync(tsconfigPath, "utf8");
    const stripped = raw.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
    const cfg = JSON.parse(stripped);
    const co = cfg.compilerOptions || {};
    const issues = [];
    if (co.allowJs !== true) issues.push("allowJs should be true");
    if (co.noEmit !== true) issues.push("noEmit should be true");
    if (co.jsx !== "react-jsx") issues.push('jsx should be "react-jsx"');
    if (!co.paths || !co.paths["@/*"]) issues.push('paths["@/*"] missing');
    if (co.allowImportingTsExtensions !== true) {
      issues.push("allowImportingTsExtensions should be true for test-referenced .ts imports");
    }
    if (issues.length === 0) {
      addCheck("PASS", "tsconfig.json", "present and configured for incremental migration");
    } else {
      addCheck("WARN", "tsconfig.json", issues.join("; "));
    }
  } catch (err) {
    addCheck("FAIL", "tsconfig.json", `invalid JSON: ${err.message}`);
  }
}

function checkTailwind() {
  const twPath = path.join(ROOT, "tailwind.config.js");
  if (!fs.existsSync(twPath)) {
    addCheck("WARN", "tailwind.config.js", "not found");
    return;
  }
  const content = fs.readFileSync(twPath, "utf8");
  if (/src\/\*\*\/\*\.?\{[^}]*\bts\b[^}]*\btsx\b/.test(content)) {
    addCheck("PASS", "tailwind.config.js", "content globs include .ts and .tsx");
  } else {
    addCheck("FAIL", "tailwind.config.js", "content globs do not include ts,tsx");
  }
}

function checkEslint() {
  const eslintPath = path.join(ROOT, "eslint.config.js");
  if (!fs.existsSync(eslintPath)) {
    addCheck("WARN", "eslint.config.js", "not found");
    return;
  }
  const content = fs.readFileSync(eslintPath, "utf8");
  if (/\bts\b/.test(content) && /\btsx\b/.test(content)) {
    addCheck("PASS", "eslint.config.js", "covers .ts/.tsx files");
  } else {
    addCheck(
      "WARN",
      "eslint.config.js",
      "only targets JS/JSX — add typescript-eslint when migrating files so lint checks .ts/.tsx too"
    );
  }
}

function checkViteEnvAndElectronDts() {
  const viteEnvPath = path.join(ROOT, "src", "vite-env.d.ts");
  if (!fs.existsSync(viteEnvPath)) {
    addCheck("FAIL", "src/vite-env.d.ts", "missing");
  } else {
    const content = fs.readFileSync(viteEnvPath, "utf8");
    const hasViteClient = content.includes('types="vite/client"');
    const hasSvgrClient = content.includes('types="vite-plugin-svgr/client"');
    const hasLegacyElectronApi = /interface\s+ElectronAPI\b/.test(content);
    const hasCustomGlobals = content.includes("__ONICORD_DEMO__");

    if (hasViteClient && hasSvgrClient && !hasLegacyElectronApi && hasCustomGlobals) {
      addCheck("PASS", "src/vite-env.d.ts", "configured with vite/svgr refs and custom Window globals");
    } else {
      const notes = [];
      if (!hasViteClient) notes.push('missing /// <reference types="vite/client" />');
      if (!hasSvgrClient) notes.push('missing /// <reference types="vite-plugin-svgr/client" />');
      if (hasLegacyElectronApi) notes.push("contains legacy ElectronAPI interface (split via ts:bootstrap)");
      if (!hasCustomGlobals) notes.push("missing custom window globals");
      addCheck("WARN", "src/vite-env.d.ts", notes.join("; "));
    }
  }

  if (!fs.existsSync(ELECTRON_DTS_PATH)) {
    addCheck(
      "WARN",
      "src/types/electronAPI.generated.d.ts",
      "missing — run `npm run ts:bootstrap -- --apply` or `npm run ts:electron-dts -- --write`"
    );
  } else {
    const expected = generateDts(parseExposedMembers(fs.readFileSync(PRELOAD_PATH, "utf8")));
    const actual = fs.readFileSync(ELECTRON_DTS_PATH, "utf8").replace(/\r\n/g, "\n");
    if (actual === expected) {
      addCheck("PASS", "src/types/electronAPI.generated.d.ts", "in sync with electron/preload.cjs");
    } else {
      addCheck(
        "WARN",
        "src/types/electronAPI.generated.d.ts",
        "out of sync with electron/preload.cjs — run `npm run ts:electron-dts -- --write`"
      );
    }
  }
}

function checkExternalRefs() {
  const broken = [];
  let checked = 0;

  for (const relCfg of CONFIG_REF_FILES) {
    const absCfg = path.join(ROOT, relCfg);
    if (!fs.existsSync(absCfg)) continue;
    const content = fs.readFileSync(absCfg, "utf8");
    for (const m of content.matchAll(/["']((?:\.\/|\/)?src\/[^"']+\.(?:js|jsx|ts|tsx))["']/g)) {
      checked++;
      const cleaned = m[1].replace(/^\.?\//, "");
      const exact = path.resolve(ROOT, cleaned);
      if (!fs.existsSync(exact)) {
        const variant = resolveExistingVariant(exact);
        broken.push(`${relCfg} -> ${m[1]}${variant ? ` (found ${path.basename(variant)})` : " (missing)"}`);
      }
    }
  }

  if (fs.existsSync(TESTS_DIR)) {
    for (const entry of fs.readdirSync(TESTS_DIR)) {
      if (!entry.endsWith(".test.cjs")) continue;
      const absTest = path.join(TESTS_DIR, entry);
      const content = fs.readFileSync(absTest, "utf8");
      for (const m of content.matchAll(/["']([^"']*src\/[^"']+\.(?:js|jsx|ts|tsx))["']/g)) {
        checked++;
        const spec = m[1];
        const exact = spec.startsWith(".")
          ? path.resolve(path.dirname(absTest), spec)
          : path.resolve(ROOT, spec);
        if (!fs.existsSync(exact)) {
          const variant = resolveExistingVariant(exact);
          broken.push(
            `tests/${entry} -> ${spec}${variant ? ` (found ${path.basename(variant)})` : " (missing)"}`
          );
        }
      }
    }
  }

  if (broken.length === 0) {
    addCheck("PASS", "External src/ refs", `${checked} reference(s) in configs & tests resolve on disk`);
  } else {
    addCheck(
      "FAIL",
      "External src/ refs",
      `${broken.length} broken ref(s): ${broken.join(" | ")} — run \`npm run ts:sync-refs -- --apply\``
    );
  }
}

function main() {
  checkNodeVersion();
  checkPackages();
  checkTsconfig();
  checkTailwind();
  checkEslint();
  checkViteEnvAndElectronDts();
  checkExternalRefs();

  let failCount = 0;
  let warnCount = 0;
  console.log("[ts-preflight] Onicord TypeScript Migration Readiness Check\n");
  for (const c of checks) {
    if (c.status === "FAIL") failCount++;
    if (c.status === "WARN") warnCount++;
    const tag = c.status === "PASS" ? "[PASS]" : c.status === "WARN" ? "[WARN]" : "[FAIL]";
    console.log(`  ${tag} ${c.name}: ${c.detail}`);
  }
  console.log(`\nSummary: ${checks.length - failCount - warnCount} pass, ${warnCount} warn, ${failCount} fail.`);
  if (failCount > 0 || (strictMode && warnCount > 0)) {
    process.exit(1);
  }
}

main();
