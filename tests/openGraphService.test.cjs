const test = require("node:test");
const assert = require("node:assert/strict");
const openGraphService = require("../electron/services/openGraphService.cjs");

test("openGraphService: extractYouTubeId handles standard, short, shorts, embed, live, invalid", () => {
  assert.equal(openGraphService.extractYouTubeId("https://www.youtube.com/watch?v=dQw4w9WgXcQ"), "dQw4w9WgXcQ");
  assert.equal(openGraphService.extractYouTubeId("https://youtu.be/dQw4w9WgXcQ?t=10"), "dQw4w9WgXcQ");
  assert.equal(openGraphService.extractYouTubeId("https://www.youtube.com/shorts/abc123XYZ"), "abc123XYZ");
  assert.equal(openGraphService.extractYouTubeId("https://www.youtube.com/embed/emb999"), "emb999");
  assert.equal(openGraphService.extractYouTubeId("https://www.youtube.com/live/live777"), "live777");
  assert.equal(openGraphService.extractYouTubeId("https://example.com/watch?v=abc"), null);
  assert.equal(openGraphService.extractYouTubeId("not-a-url"), null);
});

test("openGraphService: extractTikTokId and extractInstagramId", () => {
  assert.equal(openGraphService.extractTikTokId("https://www.tiktok.com/@user/video/1234567890"), "1234567890");
  assert.equal(openGraphService.extractTikTokId("https://example.com/video/123"), null);

  assert.deepEqual(openGraphService.extractInstagramId("https://www.instagram.com/reel/Cx123Ab/"), { type: "reel", id: "Cx123Ab" });
  assert.deepEqual(openGraphService.extractInstagramId("https://www.instagram.com/p/PostId9/"), { type: "p", id: "PostId9" });
  assert.equal(openGraphService.extractInstagramId("https://example.com/reel/abc"), null);
});

test("openGraphService: isPrivateOrBlockedHost blocks local/private hosts and allows public", () => {
  assert.equal(openGraphService.isPrivateOrBlockedHost("localhost"), true);
  assert.equal(openGraphService.isPrivateOrBlockedHost("127.0.0.1"), true);
  assert.equal(openGraphService.isPrivateOrBlockedHost("10.0.0.5"), true);
  assert.equal(openGraphService.isPrivateOrBlockedHost("192.168.1.1"), true);
  assert.equal(openGraphService.isPrivateOrBlockedHost("169.254.169.254"), true);
  assert.equal(openGraphService.isPrivateOrBlockedHost("::1"), true);
  assert.equal(openGraphService.isPrivateOrBlockedHost("::ffff:127.0.0.1"), true);
  assert.equal(openGraphService.isPrivateOrBlockedHost("example.com"), false);
  assert.equal(openGraphService.isPrivateOrBlockedHost("github.com"), false);
});

test("openGraphService: decodeHtmlEntities and parseOpenGraphMeta", () => {
  assert.equal(openGraphService.decodeHtmlEntities("A &amp; B &lt;3 &#39;ok&#39;"), "A & B <3 'ok'");

  const html = `
    <html><head>
      <meta property="og:title" content="Hello &amp; World" />
      <meta property="og:description" content="Sample desc" />
      <meta property="og:image" content="/assets/pic.png" />
    </head></html>
  `;
  const parsed = openGraphService.parseOpenGraphMeta(html, new URL("https://example.com/page"));
  assert.equal(parsed.title, "Hello & World");
  assert.equal(parsed.description, "Sample desc");
  assert.equal(parsed.image, "/assets/pic.png");
});

test("openGraphService: fetchOpenGraph blocks invalid, non-http, and private URLs without network", async () => {
  assert.equal(await openGraphService.fetchOpenGraph(""), null);
  assert.equal((await openGraphService.fetchOpenGraph("not a url")).success, false);
  assert.equal((await openGraphService.fetchOpenGraph("file:///etc/passwd")).success, false);
  assert.equal((await openGraphService.fetchOpenGraph("http://127.0.0.1:8080/secret")).success, false);
  assert.equal((await openGraphService.fetchOpenGraph("http://localhost:3000")).success, false);
});

test("openGraphService: fetchOpenGraph short-circuits direct media URLs", async () => {
  const vid = await openGraphService.fetchOpenGraph("https://example.com/demo.mp4");
  assert.equal(vid.mediaType, "video");
  assert.equal(vid.video, "https://example.com/demo.mp4");

  const img = await openGraphService.fetchOpenGraph("https://example.com/pic.png");
  assert.equal(img.mediaType, "image");
  assert.equal(img.image, "https://example.com/pic.png");

  const gif = await openGraphService.fetchOpenGraph("https://example.com/anim.gif");
  assert.equal(gif.mediaType, "gif");

  const aud = await openGraphService.fetchOpenGraph("https://example.com/song.mp3");
  assert.equal(aud.mediaType, "audio");
});
