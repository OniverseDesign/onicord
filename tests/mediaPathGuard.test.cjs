const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { isAllowedMediaPath, resolveVirtualMediaPath } = require("../electron/services/mediaPathGuard.cjs");

describe("mediaPathGuard", () => {
  it("allows normal user paths across drives on Windows without duplication", () => {
    const opts = {
      platform: "win32",
      homeDir: "C:\\Users\\Alice",
      userDataDir: "C:\\Users\\Alice\\AppData\\Roaming\\onicord",
      env: { SystemDrive: "C:", APPDATA: "C:\\Users\\Alice\\AppData\\Roaming", LOCALAPPDATA: "C:\\Users\\Alice\\AppData\\Local" },
      skipRealpath: true,
    };

    assert.equal(isAllowedMediaPath("C:\\Users\\Alice\\Desktop\\photo.png", opts).allowed, true);
    assert.equal(isAllowedMediaPath("D:\\Videos\\clip.mp4", opts).allowed, true);
    assert.equal(isAllowedMediaPath("C:\\Users\\Alice\\AppData\\Roaming\\onicord\\cas\\abc.png", opts).allowed, true);
    assert.equal(isAllowedMediaPath("C:\\Users\\Alice\\AppData\\Roaming\\onicord\\downloads\\file.pdf", opts).allowed, true);
  });

  it("blocks OS, cache, credential, and internal Onicord directories on Windows", () => {
    const opts = {
      platform: "win32",
      homeDir: "C:\\Users\\Alice",
      userDataDir: "C:\\Users\\Alice\\AppData\\Roaming\\onicord",
      env: { SystemDrive: "C:", APPDATA: "C:\\Users\\Alice\\AppData\\Roaming", LOCALAPPDATA: "C:\\Users\\Alice\\AppData\\Local" },
      skipRealpath: true,
    };

    assert.equal(isAllowedMediaPath("C:\\Windows\\System32\\config\\SAM", opts).allowed, false);
    assert.equal(isAllowedMediaPath("C:\\Program Files\\App\\secret.txt", opts).allowed, false);
    assert.equal(isAllowedMediaPath("C:\\Users\\Alice\\.ssh\\id_ed25519", opts).allowed, false);
    assert.equal(isAllowedMediaPath("C:\\Users\\Alice\\AppData\\Roaming\\OtherApp\\tokens.json", opts).allowed, false);
    assert.equal(isAllowedMediaPath("C:\\Users\\Alice\\AppData\\Roaming\\onicord\\db\\app_config.db", opts).allowed, false);
    assert.equal(isAllowedMediaPath("C:\\Users\\Alice\\AppData\\Roaming\\onicord\\logs\\main.log", opts).allowed, false);
    assert.equal(isAllowedMediaPath("D:\\Projects\\client_secret_123.json", opts).allowed, false);
  });

  it("blocks sensitive OS/user directories on Linux while allowing safe Onicord subdirs", () => {
    const opts = {
      platform: "linux",
      homeDir: "/home/alice",
      userDataDir: "/home/alice/.config/onicord",
      skipRealpath: true,
    };

    assert.equal(isAllowedMediaPath("/home/alice/Pictures/cat.webp", opts).allowed, true);
    assert.equal(isAllowedMediaPath("/home/alice/.config/onicord/cas/hash.webp", opts).allowed, true);
    assert.equal(isAllowedMediaPath("/etc/passwd", opts).allowed, false);
    assert.equal(isAllowedMediaPath("/proc/self/environ", opts).allowed, false);
    assert.equal(isAllowedMediaPath("/home/alice/.ssh/config", opts).allowed, false);
    assert.equal(isAllowedMediaPath("/home/alice/.cache/browser/data.json", opts).allowed, false);
    assert.equal(isAllowedMediaPath("/home/alice/.config/OtherApp/secret.json", opts).allowed, false);
    assert.equal(isAllowedMediaPath("/home/alice/.config/onicord/db/app_config.db", opts).allowed, false);
  });

  it("blocks sensitive OS/user directories on macOS while allowing safe Onicord subdirs", () => {
    const opts = {
      platform: "darwin",
      homeDir: "/Users/alice",
      userDataDir: "/Users/alice/Library/Application Support/onicord",
      skipRealpath: true,
    };

    assert.equal(isAllowedMediaPath("/Users/alice/Downloads/song.mp3", opts).allowed, true);
    assert.equal(isAllowedMediaPath("/Users/alice/Library/Application Support/onicord/stickers/a.png", opts).allowed, true);
    assert.equal(isAllowedMediaPath("/System/Library/CoreServices/SystemVersion.plist", opts).allowed, false);
    assert.equal(isAllowedMediaPath("/private/etc/hosts", opts).allowed, false);
    assert.equal(isAllowedMediaPath("/Users/alice/Library/Keychains/login.keychain-db", opts).allowed, false);
    assert.equal(isAllowedMediaPath("/Users/alice/Library/Application Support/OtherApp/cookies.json", opts).allowed, false);
  });

  it("blocks symlinks pointing to sensitive files", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "onicord-guard-"));
    try {
      const secretFile = path.join(tmpDir, ".env");
      fs.writeFileSync(secretFile, "SECRET=1");
      const linkPath = path.join(tmpDir, "innocent.txt");
      try {
        fs.symlinkSync(secretFile, linkPath);
      } catch {
        // Skip symlink assertion on Windows environments without symlink privilege
        return;
      }
      const res = isAllowedMediaPath(linkPath, { homeDir: path.join(tmpDir, "other-home") });
      assert.equal(res.allowed, false);
      assert.equal(res.reason, "SENSITIVE_FILE");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe("resolveVirtualMediaPath", () => {
  it("resolves valid music/ and plugins/ virtual routes on Windows", () => {
    const opts = {
      platform: "win32",
      userDataDir: "C:\\Users\\Alice\\AppData\\Roaming\\onicord",
      skipRealpath: true,
    };

    const musicRes = resolveVirtualMediaPath("music/f0FcGpgxlsE_1797278594350.webm", opts);
    assert.equal(musicRes.matched, true);
    assert.equal(musicRes.allowed, true);
    assert.equal(musicRes.reason, "VIRTUAL_MUSIC_ROUTE");
    assert.equal(
      musicRes.canonicalPath,
      "C:\\Users\\Alice\\AppData\\Roaming\\onicord\\music_cache\\f0FcGpgxlsE_1797278594350.webm",
    );

    const pluginRes = resolveVirtualMediaPath("plugins/onicord-arcade/assets/pes6_cover.jpg", opts);
    assert.equal(pluginRes.matched, true);
    assert.equal(pluginRes.allowed, true);
    assert.equal(pluginRes.reason, "VIRTUAL_PLUGINS_ROUTE");
    assert.equal(
      pluginRes.canonicalPath,
      "C:\\Users\\Alice\\AppData\\Roaming\\onicord\\plugins\\onicord-arcade\\assets\\pes6_cover.jpg",
    );

    const encodedRes = resolveVirtualMediaPath("music/mi%20canci%C3%B3n.webm", opts);
    assert.equal(encodedRes.matched, true);
    assert.equal(encodedRes.allowed, true);
    assert.equal(
      encodedRes.canonicalPath,
      "C:\\Users\\Alice\\AppData\\Roaming\\onicord\\music_cache\\mi canción.webm",
    );
  });

  it("resolves valid music/ and plugins/ virtual routes on POSIX", () => {
    const opts = {
      platform: "linux",
      userDataDir: "/home/alice/.config/onicord",
      skipRealpath: true,
    };

    const musicRes = resolveVirtualMediaPath("music/track.webm", opts);
    assert.equal(musicRes.matched, true);
    assert.equal(musicRes.allowed, true);
    assert.equal(musicRes.canonicalPath, "/home/alice/.config/onicord/music_cache/track.webm");

    const pluginRes = resolveVirtualMediaPath("plugins/demo/assets/icon.png", opts);
    assert.equal(pluginRes.matched, true);
    assert.equal(pluginRes.allowed, true);
    assert.equal(pluginRes.canonicalPath, "/home/alice/.config/onicord/plugins/demo/assets/icon.png");
  });

  it("blocks traversal, absolute paths, and sensitive files inside virtual roots", () => {
    const winOpts = {
      platform: "win32",
      userDataDir: "C:\\Users\\Alice\\AppData\\Roaming\\onicord",
      skipRealpath: true,
    };

    assert.equal(resolveVirtualMediaPath("music/../app_config.db", winOpts).allowed, false);
    assert.equal(resolveVirtualMediaPath("plugins/../../db/app_config.db", winOpts).allowed, false);
    assert.equal(resolveVirtualMediaPath("music/%2e%2e/app_config.db", winOpts).allowed, false);
    assert.equal(resolveVirtualMediaPath("music/C:/Windows/win.ini", winOpts).allowed, false);
    assert.equal(resolveVirtualMediaPath("plugins/foo/.env", winOpts).reason, "SENSITIVE_FILE");
    assert.equal(resolveVirtualMediaPath("plugins/foo/drive-tokens.enc", winOpts).reason, "SENSITIVE_FILE");

    const posixOpts = {
      platform: "linux",
      userDataDir: "/home/alice/.config/onicord",
      skipRealpath: true,
    };
    assert.equal(resolveVirtualMediaPath("plugins//etc/passwd", posixOpts).allowed, false);
    assert.equal(resolveVirtualMediaPath("music/", posixOpts).allowed, false);
  });

  it("returns matched: false for non-virtual routes and keeps win-disk locked down", () => {
    const opts = {
      platform: "win32",
      homeDir: "C:\\Users\\Alice",
      userDataDir: "C:\\Users\\Alice\\AppData\\Roaming\\onicord",
      env: { SystemDrive: "C:", APPDATA: "C:\\Users\\Alice\\AppData\\Roaming", LOCALAPPDATA: "C:\\Users\\Alice\\AppData\\Local" },
      skipRealpath: true,
    };

    assert.equal(resolveVirtualMediaPath("cas/abc123.png", opts).matched, false);
    assert.equal(resolveVirtualMediaPath("win-disk/D:/Videos/clip.mp4", opts).matched, false);

    assert.equal(
      isAllowedMediaPath("C:\\Users\\Alice\\AppData\\Roaming\\onicord\\music_cache\\track.webm", opts).allowed,
      false,
    );
    assert.equal(
      isAllowedMediaPath("C:\\Users\\Alice\\AppData\\Roaming\\onicord\\plugins\\onicord-arcade\\assets\\pes6_cover.jpg", opts).allowed,
      false,
    );
  });

  it("blocks symlinks inside virtual roots pointing outside", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "onicord-vroute-"));
    try {
      const musicDir = path.join(tmpDir, "music_cache");
      fs.mkdirSync(musicDir, { recursive: true });
      const outsideFile = path.join(tmpDir, "outside.webm");
      fs.writeFileSync(outsideFile, "data");
      const linkPath = path.join(musicDir, "escape.webm");
      try {
        fs.symlinkSync(outsideFile, linkPath);
      } catch {
        // Skip symlink assertion on Windows environments without symlink privilege
        return;
      }
      const res = resolveVirtualMediaPath("music/escape.webm", { userDataDir: tmpDir });
      assert.equal(res.matched, true);
      assert.equal(res.allowed, false);
      assert.equal(res.reason, "VIRTUAL_ROUTE_ESCAPE");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
