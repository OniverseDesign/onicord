const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { isAllowedMediaPath } = require("../electron/services/mediaPathGuard.cjs");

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
