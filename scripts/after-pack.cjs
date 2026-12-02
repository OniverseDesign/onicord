const fs = require("fs");
const path = require("path");
const { flipFuses, FuseVersion, FuseV1Options } = require("@electron/fuses");

const ARCH_MAP = {
  0: "ia32",
  1: "x64",
  2: "arm",
  3: "arm64",
  4: "universal",
};

const DEAD_EXTS = new Set([
  ".bare",
  ".lib",
  ".iobj",
  ".ipdb",
  ".pdb",
  ".obj",
  ".exp",
  ".tlog",
]);

function resolveArch(archValue) {
  if (typeof archValue === "string") {
    return archValue === "armv7l" ? "arm" : archValue;
  }
  return ARCH_MAP[archValue] || "x64";
}

function getDirSize(dirPath) {
  let total = 0;
  if (!fs.existsSync(dirPath)) return 0;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      total += getDirSize(full);
    } else {
      try {
        total += fs.statSync(full).size;
      } catch {}
    }
  }
  return total;
}

function removeDeadFiles(dirPath, stats) {
  if (!fs.existsSync(dirPath)) return;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      removeDeadFiles(full, stats);
    } else {
      const ext = path.extname(entry.name).toLowerCase();
      if (DEAD_EXTS.has(ext)) {
        try {
          const size = fs.statSync(full).size;
          fs.unlinkSync(full);
          stats.filesRemoved += 1;
          stats.bytesFreed += size;
        } catch {}
      }
    }
  }
}

function prunePrebuildsInPackage(pkgDir, allowedDirs, stats) {
  const prebuildsDir = path.join(pkgDir, "prebuilds");
  if (!fs.existsSync(prebuildsDir)) return;

  for (const entry of fs.readdirSync(prebuildsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    if (!allowedDirs.has(entry.name)) {
      const target = path.join(prebuildsDir, entry.name);
      stats.bytesFreed += getDirSize(target);
      fs.rmSync(target, { recursive: true, force: true });
      stats.dirsRemoved += 1;
    }
  }
}

function pruneUnpackedNodeModules(unpackedNodeModules, allowedDirs) {
  const stats = { dirsRemoved: 0, filesRemoved: 0, bytesFreed: 0 };
  if (!fs.existsSync(unpackedNodeModules)) return stats;

  for (const entry of fs.readdirSync(unpackedNodeModules, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const pkgPath = path.join(unpackedNodeModules, entry.name);
    if (entry.name.startsWith("@")) {
      for (const scoped of fs.readdirSync(pkgPath, { withFileTypes: true })) {
        if (scoped.isDirectory()) {
          prunePrebuildsInPackage(path.join(pkgPath, scoped.name), allowedDirs, stats);
        }
      }
    } else {
      prunePrebuildsInPackage(pkgPath, allowedDirs, stats);
    }
  }

  removeDeadFiles(unpackedNodeModules, stats);
  return stats;
}

/**
 * Hook afterPack de electron-builder:
 * 1. Elimina prebuilds de otras plataformas/arquitecturas y artefactos C++/Bare.
 * 2. Verifica que better_sqlite3.node esté presente.
 * 3. Aplica @electron/fuses al binario empaquetado.
 */
module.exports = async function afterPack(context) {
  const platform = context.electronPlatformName === "mas" ? "darwin" : context.electronPlatformName;
  const arch = resolveArch(context.arch);
  const productFilename = context.packager.appInfo.productFilename;

  const allowedDirs = new Set(
    platform === "darwin" && arch === "universal"
      ? ["darwin-x64", "darwin-arm64"]
      : [`${platform}-${arch}`]
  );

  const resourcesDir =
    platform === "darwin"
      ? path.join(context.appOutDir, `${productFilename}.app`, "Contents", "Resources")
      : path.join(context.appOutDir, "resources");

  const unpackedDir = path.join(resourcesDir, "app.asar.unpacked");
  const unpackedNodeModules = path.join(unpackedDir, "node_modules");

  const stats = pruneUnpackedNodeModules(unpackedNodeModules, allowedDirs);
  const freedMb = (stats.bytesFreed / (1024 * 1024)).toFixed(2);
  console.log(
    `[afterPack] Purged ${stats.dirsRemoved} foreign prebuild dirs & ${stats.filesRemoved} dead files (${freedMb} MB freed) for ${[...allowedDirs].join(", ")}`
  );

  const sqliteNodePath = path.join(
    unpackedNodeModules,
    "better-sqlite3",
    "build",
    "Release",
    "better_sqlite3.node"
  );
  if (!fs.existsSync(sqliteNodePath)) {
    const msg = `[afterPack] Missing native module: ${sqliteNodePath}`;
    if (process.env.CI === "true" || process.env.CI === "1") {
      throw new Error(msg);
    }
    console.warn(msg);
  }

  let electronBinaryPath;
  if (platform === "darwin") {
    electronBinaryPath = path.join(context.appOutDir, `${productFilename}.app`);
  } else if (platform === "win32") {
    electronBinaryPath = path.join(context.appOutDir, `${productFilename}.exe`);
  } else {
    electronBinaryPath = path.join(context.appOutDir, context.packager.executableName);
  }

  await flipFuses(electronBinaryPath, {
    version: FuseVersion.V1,
    [FuseV1Options.RunAsNode]: false,
    [FuseV1Options.EnableCookieEncryption]: false,
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
    [FuseV1Options.EnableNodeCliInspectArguments]: false,
    [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: false,
    [FuseV1Options.OnlyLoadAppFromAsar]: true,
  });
  console.log(`[afterPack] Electron fuses applied to ${path.basename(electronBinaryPath)}`);
};
