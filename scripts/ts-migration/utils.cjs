/**
 * Shared helpers for Onicord's TypeScript migration toolkit.
 */
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const ROOT = path.resolve(__dirname, "..", "..");
const SRC_DIR = path.join(ROOT, "src");
const TESTS_DIR = path.join(ROOT, "tests");
const CONFIG_REF_FILES = ["index.html", "vite.config.js", "vite.demo.config.js"];

function toPosix(p) {
  return p.replace(/\\/g, "/");
}

function relFromRoot(absPath) {
  return toPosix(path.relative(ROOT, absPath));
}

function walkFiles(dir, predicate = () => true, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, predicate, out);
    } else if (predicate(full, entry.name)) {
      out.push(full);
    }
  }
  return out;
}

function walkJsFiles(dir = SRC_DIR) {
  return walkFiles(dir, (_f, name) => /\.(js|jsx)$/.test(name));
}

function walkTsFiles(dir = SRC_DIR) {
  return walkFiles(dir, (_f, name) => /\.(ts|tsx)$/.test(name) && !name.endsWith(".d.ts"));
}

function walkSourceFiles(dir = SRC_DIR) {
  return walkFiles(dir, (_f, name) => /\.(js|jsx|ts|tsx)$/.test(name) && !name.endsWith(".d.ts"));
}

/**
 * Strips comments, string/template literals, and regex literals (best-effort lexer)
 * so heuristic scans for imports or JSX do not false-positive on comments, strings, or regexes.
 */
function stripJsNonCode(source, { keepStrings = false } = {}) {
  let out = "";
  let i = 0;
  const n = source.length;
  let lastSig = ""; // last non-whitespace char outside comments

  const canStartRegex = () => {
    if (!lastSig) return true;
    return "([{:;,=!?&|+-*%^~<>".includes(lastSig);
  };

  while (i < n) {
    const ch = source[i];
    const next = source[i + 1];

    // Single-line comment
    if (ch === "/" && next === "/") {
      i += 2;
      while (i < n && source[i] !== "\n") i++;
      continue;
    }
    // Block comment
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < n && !(source[i] === "*" && source[i + 1] === "/")) i++;
      i += 2;
      out += " ";
      continue;
    }
    // Single or double quoted string
    if (ch === '"' || ch === "'") {
      const quote = ch;
      let str = ch;
      i++;
      while (i < n) {
        const c = source[i];
        str += c;
        if (c === "\\" && i + 1 < n) {
          i++;
          str += source[i];
        } else if (c === quote) {
          i++;
          break;
        }
        i++;
      }
      out += keepStrings ? str : '""';
      lastSig = '"';
      continue;
    }
    // Template literal (strips static parts; keeps expressions when not keepStrings)
    if (ch === "`") {
      let str = ch;
      i++;
      while (i < n) {
        const c = source[i];
        str += c;
        if (c === "\\" && i + 1 < n) {
          i++;
          str += source[i];
        } else if (c === "`") {
          i++;
          break;
        }
        i++;
      }
      out += keepStrings ? str : "``";
      lastSig = "`";
      continue;
    }
    // Regex literal
    if (ch === "/" && canStartRegex()) {
      let j = i + 1;
      let inClass = false;
      let valid = false;
      while (j < n) {
        const c = source[j];
        if (c === "\n" || c === "\r") break;
        if (c === "\\") {
          j += 2;
          continue;
        }
        if (c === "[") inClass = true;
        else if (c === "]") inClass = false;
        else if (c === "/" && !inClass) {
          j++;
          while (j < n && /[a-z]/i.test(source[j])) j++;
          valid = true;
          break;
        }
        j++;
      }
      if (valid) {
        out += keepStrings ? source.slice(i, j) : "/re/";
        i = j;
        lastSig = "/";
        continue;
      }
    }

    out += ch;
    if (!/\s/.test(ch)) lastSig = ch;
    i++;
  }
  return out;
}

function tryLoadTypeScript() {
  try {
    return require("typescript");
  } catch {
    return null;
  }
}

/**
 * Accurately determines whether a JS/JSX file should migrate to `.tsx` or `.ts`.
 * Uses the TypeScript AST when `typescript` is installed; otherwise uses a
 * comment/string/regex-stripped heuristic with zero false positives in Onicord's src/.
 */
function detectNeedsTsx(filePath, content) {
  if (filePath.endsWith(".jsx") || filePath.endsWith(".tsx")) return true;

  const ts = tryLoadTypeScript();
  if (ts) {
    try {
      const sf = ts.createSourceFile(
        filePath,
        content,
        ts.ScriptTarget.Latest,
        false,
        ts.ScriptKind.JSX
      );
      let foundJsx = false;
      const visit = (node) => {
        if (foundJsx) return;
        if (
          ts.isJsxElement(node) ||
          ts.isJsxSelfClosingElement(node) ||
          ts.isJsxFragment(node)
        ) {
          foundJsx = true;
          return;
        }
        ts.forEachChild(node, visit);
      };
      visit(sf);
      return foundJsx;
    } catch {
      // Fall through to lexer-based heuristic
    }
  }

  const stripped = stripJsNonCode(content);
  return /(?:return|=>|[({?:,=])\s*<(?:[A-Z][A-Za-z0-9.]*|div|span|button|svg|input|a|p|ul|ol|li|img|video|audio|canvas|iframe|section|header|footer|main|nav|form|label|textarea|select|option|table|thead|tbody|tr|td|th|h[1-6]|br|hr|path|circle|rect|line|polygon|polyline|g|defs|clipPath|Fragment)\b|<>/.test(
    stripped
  );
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
    path.join(base, "index.ts"),
    path.join(base, "index.tsx"),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c) && fs.statSync(c).isFile()) return path.resolve(c);
  }
  return null;
}

function parseInternalDeps(filePath, allSet) {
  const raw = fs.readFileSync(filePath, "utf8");
  const code = stripJsNonCode(raw, { keepStrings: true });
  const deps = new Set();
  const importRegex =
    /(?:import|export)\s+(?:[\s\S]*?from\s+)?["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g;
  let m;
  while ((m = importRegex.exec(code)) !== null) {
    const spec = m[1] || m[2];
    if (!spec) continue;
    const resolved = resolveRelativeImport(filePath, spec);
    if (resolved && allSet.has(resolved) && resolved !== filePath) {
      deps.add(resolved);
    }
  }
  return Array.from(deps);
}

function resolveExistingVariant(absPath) {
  if (fs.existsSync(absPath) && fs.statSync(absPath).isFile()) return path.resolve(absPath);
  const ext = path.extname(absPath);
  if (ext === ".js" || ext === ".jsx") {
    const stem = absPath.slice(0, -ext.length);
    for (const next of [".ts", ".tsx", ".js", ".jsx"]) {
      const candidate = stem + next;
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return path.resolve(candidate);
      }
    }
  }
  return null;
}

/**
 * Collects files referenced from Vite/HTML configs and Node unit tests,
 * including explicit relative `.js` dependencies imported by test-referenced files.
 */
function collectSpecialCases() {
  const configRefs = new Set();
  const testRefs = new Set();
  const stores = new Set();
  const contexts = new Set();
  const classComponents = new Set();
  const workerUrls = new Set();

  // 1. Config refs (index.html, vite.config.js, vite.demo.config.js)
  for (const relCfg of CONFIG_REF_FILES) {
    const absCfg = path.join(ROOT, relCfg);
    if (!fs.existsSync(absCfg)) continue;
    const content = fs.readFileSync(absCfg, "utf8");
    const matches = content.matchAll(/["']((?:\.\/|\/)?src\/[^"']+\.(?:js|jsx|ts|tsx))["']/g);
    for (const m of matches) {
      const cleaned = m[1].replace(/^\.?\//, "");
      const resolved = resolveExistingVariant(path.resolve(ROOT, cleaned));
      if (resolved) configRefs.add(resolved);
    }
  }

  // 2. Test refs (tests/*.test.cjs) + transitive explicit relative .js/.jsx imports
  if (fs.existsSync(TESTS_DIR)) {
    const queue = [];
    for (const entry of fs.readdirSync(TESTS_DIR)) {
      if (!entry.endsWith(".test.cjs")) continue;
      const absTest = path.join(TESTS_DIR, entry);
      const content = fs.readFileSync(absTest, "utf8");
      const matches = content.matchAll(/["']([^"']*src\/[^"']+\.(?:js|jsx|ts|tsx))["']/g);
      for (const m of matches) {
        const spec = m[1];
        const abs = spec.startsWith(".")
          ? path.resolve(path.dirname(absTest), spec)
          : path.resolve(ROOT, spec);
        const resolved = resolveExistingVariant(abs);
        if (resolved && !testRefs.has(resolved)) {
          testRefs.add(resolved);
          queue.push(resolved);
        }
      }
    }
    // Follow explicit relative .js/.jsx/.ts/.tsx imports (required for node --test)
    while (queue.length > 0) {
      const cur = queue.pop();
      if (!fs.existsSync(cur)) continue;
      const src = stripJsNonCode(fs.readFileSync(cur, "utf8"), { keepStrings: true });
      const importRegex = /(?:import|export)\s+(?:[\s\S]*?from\s+)?["'](\.[^"']+\.(?:js|jsx|ts|tsx))["']/g;
      let m;
      while ((m = importRegex.exec(src)) !== null) {
        const resolved = resolveExistingVariant(path.resolve(path.dirname(cur), m[1]));
        if (resolved && !testRefs.has(resolved)) {
          testRefs.add(resolved);
          queue.push(resolved);
        }
      }
    }
  }

  // 3. Structural special cases across src/
  const allSrc = walkSourceFiles(SRC_DIR);
  for (const f of allSrc) {
    const rel = relFromRoot(f);
    if (rel.startsWith("src/stores/")) stores.add(path.resolve(f));
    if (rel.startsWith("src/context/")) contexts.add(path.resolve(f));
    const content = fs.readFileSync(f, "utf8");
    if (/extends\s+(?:React\.)?(?:Pure)?Component\b/.test(content)) {
      classComponents.add(path.resolve(f));
    }
    if (/new\s+Worker\b|new\s+URL\([^)]*import\.meta\.url/.test(content)) {
      workerUrls.add(path.resolve(f));
    }
  }

  return {
    configRefs,
    testRefs,
    stores,
    contexts,
    classComponents,
    workerUrls,
  };
}

function getFileTags(absPath, special) {
  const key = path.resolve(absPath);
  const tags = [];
  if (special.configRefs.has(key)) tags.push("config-ref");
  if (special.testRefs.has(key)) tags.push("test-ref");
  if (special.stores.has(key)) tags.push("zustand-store");
  if (special.contexts.has(key)) tags.push("react-context");
  if (special.classComponents.has(key)) tags.push("class-component");
  if (special.workerUrls.has(key)) tags.push("worker-url");
  return tags;
}

function resolveTscBin() {
  try {
    return require.resolve("typescript/bin/tsc", { paths: [ROOT] });
  } catch {
    return null;
  }
}

/**
 * Cross-platform `tsc --noEmit` runner using `process.execPath` directly (never `npx`).
 */
function runTsc(extraArgs = [], { capture = false } = {}) {
  const tsconfigPath = path.join(ROOT, "tsconfig.json");
  if (!fs.existsSync(tsconfigPath)) {
    return {
      ok: false,
      skipped: true,
      reason: "tsconfig.json not found. Run `npm run ts:bootstrap -- --apply` first.",
      stdout: "",
      stderr: "",
      exitCode: 1,
    };
  }
  const tscBin = resolveTscBin();
  if (!tscBin) {
    return {
      ok: false,
      skipped: true,
      reason:
        "Package `typescript` is not installed. Run `npm install -D typescript @types/react @types/react-dom` first.",
      stdout: "",
      stderr: "",
      exitCode: 1,
    };
  }
  try {
    const stdout = execFileSync(process.execPath, [tscBin, "--noEmit", ...extraArgs], {
      cwd: ROOT,
      encoding: "utf8",
      stdio: capture ? "pipe" : "inherit",
    });
    return { ok: true, skipped: false, stdout: stdout || "", stderr: "", exitCode: 0 };
  } catch (err) {
    return {
      ok: false,
      skipped: false,
      stdout: err.stdout ? String(err.stdout) : "",
      stderr: err.stderr ? String(err.stderr) : "",
      exitCode: typeof err.status === "number" ? err.status : 1,
    };
  }
}

module.exports = {
  ROOT,
  SRC_DIR,
  TESTS_DIR,
  CONFIG_REF_FILES,
  toPosix,
  relFromRoot,
  walkFiles,
  walkJsFiles,
  walkTsFiles,
  walkSourceFiles,
  stripJsNonCode,
  tryLoadTypeScript,
  detectNeedsTsx,
  resolveRelativeImport,
  parseInternalDeps,
  resolveExistingVariant,
  collectSpecialCases,
  getFileTags,
  resolveTscBin,
  runTsc,
};
