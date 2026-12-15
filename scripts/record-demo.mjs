import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { chromium } from "playwright-core";

const ROOT = process.cwd();
const DEMO_DIR = path.join(ROOT, "docs", "demo");
const OUT_DIR = path.join(ROOT, "release", "demo-capture");
const FINAL_WEBM = path.join(ROOT, "release", "onicord-demo.webm");
const FINAL_MP4 = path.join(ROOT, "release", "onicord-demo.mp4");
const FINAL_GIF = path.join(ROOT, "release", "onicord-demo.gif");

const VIDEO_WIDTH = 1920;
const VIDEO_HEIGHT = 1080;

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".json": "application/json; charset=utf-8",
  ".wasm": "application/wasm",
};

function startStaticServer(dir) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const reqPath = (req.url || "/").split("?")[0];
      const safePath = path.normalize(reqPath).replace(/^(\.\.[/\\])+/, "");
      let filePath = path.join(dir, safePath === "/" ? "index.html" : safePath);
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(dir, "index.html");
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { "Content-Type": MIME_TYPES[ext] || "application/octet-stream" });
      fs.createReadStream(filePath).pipe(res);
    });
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}/?lang=en&full=1` });
    });
  });
}

async function smoothPause(ms) {
  await new Promise((r) => setTimeout(r, ms));
}

async function moveAndClickCoords(page, x, y, pauseAfterMs = 1500, label = "") {
  console.log(`[record-demo] click coords "${label}" (${x}, ${y})`);
  await page.mouse.move(x, y, { steps: 18 });
  await smoothPause(220);
  await page.mouse.click(x, y);
  await smoothPause(pauseAfterMs);
}

async function moveAndClick(page, locator, pauseAfterMs = 1500, label = "") {
  const count = await locator.count();
  console.log(`[record-demo] step "${label}": matched ${count}`);
  if (count === 0) return false;
  const target = locator.first();
  await target.scrollIntoViewIfNeeded().catch(() => {});
  const box = await target.boundingBox();
  if (box) {
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 18 });
    await smoothPause(220);
  }
  await target.click({ force: true });
  await smoothPause(pauseAfterMs);
  return true;
}

function findFfmpeg() {
  const candidates = ["ffmpeg"];
  if (process.env.APPDATA) {
    candidates.push(path.join(process.env.APPDATA, "onicord", "bin", "ffmpeg.exe"));
  }
  if (process.env.LOCALAPPDATA) {
    const pwDir = path.join(process.env.LOCALAPPDATA, "ms-playwright");
    if (fs.existsSync(pwDir)) {
      for (const entry of fs.readdirSync(pwDir)) {
        if (entry.startsWith("ffmpeg-")) {
          candidates.push(path.join(pwDir, entry, "ffmpeg-win64.exe"));
        }
      }
    }
  }
  for (const cmd of candidates) {
    const res = spawnSync(cmd, ["-version"], { stdio: "ignore" });
    if (res.status === 0) return cmd;
  }
  return null;
}

async function main() {
  if (!fs.existsSync(path.join(DEMO_DIR, "index.html"))) {
    throw new Error("docs/demo/index.html not found. Run `npm run build:demo` first.");
  }

  fs.rmSync(OUT_DIR, { recursive: true, force: true });
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.mkdirSync(path.dirname(FINAL_WEBM), { recursive: true });

  const { server, url } = await startStaticServer(DEMO_DIR);
  console.log(`[record-demo] Recording ${VIDEO_WIDTH}x${VIDEO_HEIGHT} from ${url}`);

  let browser;
  let videoPath = null;

  try {
    browser = await chromium.launch({
      channel: "msedge",
      headless: true,
    });

    const context = await browser.newContext({
      viewport: { width: VIDEO_WIDTH, height: VIDEO_HEIGHT },
      deviceScaleFactor: 1,
      recordVideo: {
        dir: OUT_DIR,
        size: { width: VIDEO_WIDTH, height: VIDEO_HEIGHT },
      },
    });

    const page = await context.newPage();

    // 0. Capture initial LoadingScreen
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await smoothPause(1900);

    // 1. Open Home / Bento Dashboard (✦ button at x=26, y=66)
    await moveAndClickCoords(page, 26, 66, 2300, "bento-dashboard");
    await page.mouse.move(640, 380, { steps: 18 });
    await smoothPause(600);
    await page.mouse.move(1240, 480, { steps: 18 });
    await smoothPause(800);

    // 2. Enter Onicord HQ server (OH button at x=26, y=126)
    await moveAndClickCoords(page, 26, 126, 1700, "onicord-hq");

    // 3. Switch to #development channel (code block & E2EE2)
    await moveAndClick(
      page,
      page.locator("span, div, button").filter({ hasText: /^development$/ }).first(),
      1700,
      "development",
    );

    // 4. Switch back to #general
    await moveAndClick(
      page,
      page.locator("span, div, button").filter({ hasText: /^general$/ }).first(),
      700,
      "general",
    );

    // 5. Type and send a live chat message
    const input = page.locator("textarea, input[type='text'], [contenteditable='true']").last();
    if ((await input.count()) > 0) {
      await moveAndClick(page, input, 250, "chat-input");
      await page.keyboard.type("Zero servers, E2EE, and 60 FPS streaming!", { delay: 28 });
      await smoothPause(350);
      await page.keyboard.press("Enter");
      await smoothPause(1500);
    }

    // 6. Open Emoji Picker panel from chat toolbar (0=attach, 1=timer, 2=emoji, 3=sticker)
    const toolbarBtns = page.locator(".onicord-chat-toolbar-btn");
    const toolbarCount = await toolbarBtns.count();
    console.log(`[record-demo] chat toolbar buttons: ${toolbarCount}`);
    if (toolbarCount >= 3) {
      await moveAndClick(page, toolbarBtns.nth(2), 1800, "emoji-picker");
      await page.keyboard.press("Escape");
      await smoothPause(400);
    }

    // 7. React to a message by clicking an existing reaction pill (🚀 / 🔥)
    const reactionPill = page.locator("button").filter({ hasText: /🚀|🔥|💜/ }).first();
    await moveAndClick(page, reactionPill, 1400, "react-message");

    // 8. Open Luna's User Profile Popout card from the right member sidebar
    const openedProfile = await moveAndClick(
      page,
      page.getByText("Luna", { exact: true }).last(),
      2100,
      "luna-profile-card",
    );
    if (openedProfile) {
      await page.keyboard.press("Escape");
      await smoothPause(400);
    }

    // 9. Return cleanly to Bento Dashboard
    await moveAndClickCoords(page, 26, 66, 1600, "bento-dashboard-end");

    const video = page.video();
    await context.close();
    if (video) {
      videoPath = await video.path();
    }
  } finally {
    if (browser) await browser.close();
    server.close();
  }

  if (videoPath && fs.existsSync(videoPath)) {
    fs.copyFileSync(videoPath, FINAL_WEBM);
    console.log(`[record-demo] Saved WebM: ${FINAL_WEBM}`);

    const ffmpeg = findFfmpeg();
    if (ffmpeg) {
      console.log(`[record-demo] Converting to 1080p MP4 & 720p GIF with ${ffmpeg}...`);
      spawnSync(
        ffmpeg,
        [
          "-y",
          "-i",
          FINAL_WEBM,
          "-c:v",
          "libx264",
          "-pix_fmt",
          "yuv420p",
          "-preset",
          "slow",
          "-crf",
          "18",
          "-movflags",
          "+faststart",
          FINAL_MP4,
        ],
        { stdio: "inherit" },
      );
      spawnSync(
        ffmpeg,
        [
          "-y",
          "-i",
          FINAL_WEBM,
          "-vf",
          "fps=15,scale=1280:-1:flags=lanczos,split[s0][s1];[s0]palettegen=max_colors=128[p];[s1][p]paletteuse=dither=bayer",
          FINAL_GIF,
        ],
        { stdio: "inherit" },
      );
      console.log(`[record-demo] Saved MP4 (1920x1080): ${FINAL_MP4}`);
      console.log(`[record-demo] Saved GIF (1280x720): ${FINAL_GIF}`);
    }
  }
}

main().catch((err) => {
  console.error("[record-demo] Failed:", err);
  process.exit(1);
});
