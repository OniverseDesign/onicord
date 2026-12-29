const { describe, it, beforeEach, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "onicord-binmgr-test-"));
process.env.ONICORD_BIN_DIR = path.join(tempRoot, "bin");

const binManager = require("../electron/services/binManagerService.cjs");
const {
  parseSha256Sums,
  atomicReplaceFile,
  assertSafeExtractPath,
  getEasytierAssetRegex,
  getRemotePlayAssetRegexes,
  matchReleaseAsset,
  MIN_YTDLP_BYTES,
} = binManager._internals;

describe("binManagerService", () => {
  beforeEach(() => {
    fs.rmSync(process.env.ONICORD_BIN_DIR, { recursive: true, force: true });
    fs.mkdirSync(process.env.ONICORD_BIN_DIR, { recursive: true });
    binManager._ytdlpPromise = null;
    binManager._ffmpegPromise = null;
  });

  after(() => {
    delete process.env.ONICORD_BIN_DIR;
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it("parses SHA2-256SUMS lines for exact asset name", () => {
    const validHash = "a".repeat(64);
    const otherHash = "b".repeat(64);
    const sums = [
      `${otherHash}  yt-dlp`,
      `${validHash.toUpperCase()}  yt-dlp.exe`,
      "invalid-line",
    ].join("\n");

    assert.equal(parseSha256Sums(sums, "yt-dlp.exe"), validHash);
    assert.equal(parseSha256Sums(sums, "yt-dlp"), otherHash);
    assert.equal(parseSha256Sums(sums, "missing.exe"), null);
    assert.equal(parseSha256Sums("", "yt-dlp.exe"), null);
  });

  it("atomically writes and overwrites target files via atomicReplaceFile", () => {
    const dest = path.join(process.env.ONICORD_BIN_DIR, "sample.bin");
    const tmp1 = `${dest}.tmp1`;
    const tmp2 = `${dest}.tmp2`;

    fs.writeFileSync(tmp1, "v1-payload");
    atomicReplaceFile(tmp1, dest);
    assert.equal(fs.readFileSync(dest, "utf8"), "v1-payload");
    assert.equal(fs.existsSync(tmp1), false);

    fs.writeFileSync(tmp2, "v2-payload");
    atomicReplaceFile(tmp2, dest);
    assert.equal(fs.readFileSync(dest, "utf8"), "v2-payload");
    assert.equal(fs.existsSync(tmp2), false);
  });

  it("reports binary readiness and triggers atomic yt-dlp update when tag changes", async () => {
    assert.equal(binManager.getYtdlpPath(), null);
    assert.equal(binManager.getStatus().ytdlp.ready, false);

    const targetPath = binManager.getYtdlpTargetPath();
    fs.writeFileSync(targetPath, Buffer.alloc(MIN_YTDLP_BYTES + 1024, 1));
    binManager._writeManifest({
      ytdlp: {
        tag: "2026.01.01",
        lastCheckedAt: 0,
      },
    });

    assert.equal(binManager.getYtdlpPath(), targetPath);
    assert.equal(binManager.getStatus().ytdlp.ready, true);

    let downloadCalls = 0;
    const origDownload = binManager._downloadYtdlp.bind(binManager);
    binManager._downloadYtdlp = async () => {
      downloadCalls += 1;
      binManager._writeManifest({
        ytdlp: {
          tag: "2026.02.01",
          lastCheckedAt: Date.now(),
        },
      });
      return targetPath;
    };

    try {
      const resolved = await binManager.checkYtdlpUpdate({
        resolveTag: async () => "2026.02.01",
      });
      assert.equal(downloadCalls, 1);
      assert.equal(resolved, targetPath);
      assert.equal(binManager._readManifest().ytdlp.tag, "2026.02.01");

      // Subsequent check within interval skips network and download
      const cached = await binManager.checkYtdlpUpdate({
        resolveTag: async () => {
          throw new Error("Should not check tag within interval");
        },
      });
      assert.equal(downloadCalls, 1);
      assert.equal(cached, targetPath);
    } finally {
      binManager._downloadYtdlp = origDownload;
    }
  });

  it("blocks unsafe Zip-Slip archive entry paths", () => {
    const dir = path.join(process.env.ONICORD_BIN_DIR, "safe-extract");
    assert.ok(assertSafeExtractPath(dir, "sub/file.exe"));
    assert.throws(() => assertSafeExtractPath(dir, "../escape.exe"), /Zip-Slip/i);
    assert.throws(() => assertSafeExtractPath(dir, "../../windows/system32/evil.dll"), /Zip-Slip/i);
  });

  it("resolves EasyTier and Remote Play asset regexes across Windows, Linux, and macOS", () => {

    const sampleAssets = [
      { name: "easytier-windows-x86_64-v2.7.2.zip", browser_download_url: "https://example.com/et-win.zip", size: 5000000 },
      { name: "easytier-linux-aarch64-v2.7.2.zip", browser_download_url: "https://example.com/et-lin-arm.zip", size: 4000000 },
      { name: "easytier-macos-aarch64-v2.7.2.zip", browser_download_url: "https://example.com/et-mac-arm.zip", size: 4100000 },
      { name: "Sunshine-Windows-AMD64-lite.zip", browser_download_url: "https://example.com/sun-win.zip", size: 12000000 },
      { name: "moonlight-web-x86_64-pc-windows-gnu.zip", browser_download_url: "https://example.com/mw-win.zip", size: 8000000 },
      { name: "moonlight-web-aarch64-apple-darwin.tar.gz", browser_download_url: "https://example.com/mw-mac.tar.gz", size: 7000000 },
      { name: "moonlight-web-x86_64-unknown-linux-gnu.tar.gz", browser_download_url: "https://example.com/mw-lin.tar.gz", size: 7500000 },
      { name: "MoonlightPortable-x64-6.2.0.zip", browser_download_url: "https://example.com/ml-win.zip", size: 15000000 },
    ];
    assert.equal(
      matchReleaseAsset(sampleAssets, getEasytierAssetRegex("win32", "x64"))?.name,
      "easytier-windows-x86_64-v2.7.2.zip"
    );
    assert.equal(
      matchReleaseAsset(sampleAssets, getEasytierAssetRegex("linux", "arm64"))?.name,
      "easytier-linux-aarch64-v2.7.2.zip"
    );
    assert.equal(
      matchReleaseAsset(sampleAssets, getEasytierAssetRegex("darwin", "arm64"))?.name,
      "easytier-macos-aarch64-v2.7.2.zip"
    );
    assert.equal(
      matchReleaseAsset(sampleAssets, getRemotePlayAssetRegexes("win32", "x64").sunshine)?.name,
      "Sunshine-Windows-AMD64-lite.zip"
    );
    assert.equal(
      matchReleaseAsset(sampleAssets, getRemotePlayAssetRegexes("win32", "x64").moonlightWeb)?.name,
      "moonlight-web-x86_64-pc-windows-gnu.zip"
    );
    assert.equal(
      matchReleaseAsset(sampleAssets, getRemotePlayAssetRegexes("win32", "x64").moonlight)?.name,
      "MoonlightPortable-x64-6.2.0.zip"
    );
    assert.equal(
      matchReleaseAsset(sampleAssets, getRemotePlayAssetRegexes("darwin", "arm64").moonlightWeb)?.name,
      "moonlight-web-aarch64-apple-darwin.tar.gz"
    );
    assert.equal(
      matchReleaseAsset(sampleAssets, getRemotePlayAssetRegexes("linux", "x64").moonlightWeb)?.name,
      "moonlight-web-x86_64-unknown-linux-gnu.tar.gz"
    );
  });
});
