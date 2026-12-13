const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { parseByteRange } = require("../electron/services/mediaRangeParser.cjs");

describe("parseByteRange", () => {
  it("returns null when rangeHeader is absent or fileSize <= 0", () => {
    assert.equal(parseByteRange(null, 1024), null);
    assert.equal(parseByteRange("", 1024), null);
    assert.equal(parseByteRange("bytes=0-10", 0), null);
    assert.equal(parseByteRange("bytes=0-10", -5), null);
  });

  it("parses closed byte ranges", () => {
    assert.deepEqual(parseByteRange("bytes=0-99", 1000), {
      ok: true,
      status: 206,
      start: 0,
      end: 99,
      chunkLength: 100,
      contentRange: "bytes 0-99/1000",
    });
  });

  it("parses open-ended byte ranges and clamps end to fileSize - 1", () => {
    assert.deepEqual(parseByteRange("bytes=500-", 1000), {
      ok: true,
      status: 206,
      start: 500,
      end: 999,
      chunkLength: 500,
      contentRange: "bytes 500-999/1000",
    });

    assert.deepEqual(parseByteRange("bytes=900-5000", 1000), {
      ok: true,
      status: 206,
      start: 900,
      end: 999,
      chunkLength: 100,
      contentRange: "bytes 900-999/1000",
    });
  });

  it("parses suffix byte ranges", () => {
    assert.deepEqual(parseByteRange("bytes=-250", 1000), {
      ok: true,
      status: 206,
      start: 750,
      end: 999,
      chunkLength: 250,
      contentRange: "bytes 750-999/1000",
    });

    assert.deepEqual(parseByteRange("bytes=-5000", 1000), {
      ok: true,
      status: 206,
      start: 0,
      end: 999,
      chunkLength: 1000,
      contentRange: "bytes 0-999/1000",
    });
  });

  it("returns 416 for malformed or out-of-bounds ranges", () => {
    assert.deepEqual(parseByteRange("items=0-10", 1000), {
      ok: false,
      status: 416,
      contentRange: "bytes */1000",
    });

    assert.deepEqual(parseByteRange("bytes=-", 1000), {
      ok: false,
      status: 416,
      contentRange: "bytes */1000",
    });

    assert.deepEqual(parseByteRange("bytes=-0", 1000), {
      ok: false,
      status: 416,
      contentRange: "bytes */1000",
    });

    assert.deepEqual(parseByteRange("bytes=1000-1050", 1000), {
      ok: false,
      status: 416,
      contentRange: "bytes */1000",
    });

    assert.deepEqual(parseByteRange("bytes=500-100", 1000), {
      ok: false,
      status: 416,
      contentRange: "bytes */1000",
    });
  });
});
