/**
 * Parses an HTTP `Range` header for a known `fileSize`.
 * Returns `null` when no range header is present or fileSize <= 0,
 * `{ ok: false, status: 416, contentRange }` when malformed or unsatisfiable,
 * or `{ ok: true, status: 206, start, end, chunkLength, contentRange }`.
 */
function parseByteRange(rangeHeader, fileSize) {
  if (!rangeHeader || typeof rangeHeader !== "string" || !Number.isFinite(fileSize) || fileSize <= 0) {
    return null;
  }

  const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
  if (!match || (match[1] === "" && match[2] === "")) {
    return {
      ok: false,
      status: 416,
      contentRange: `bytes */${fileSize}`,
    };
  }

  let start;
  let end;
  if (match[1] === "" && match[2] !== "") {
    const suffixLength = parseInt(match[2], 10);
    if (!Number.isFinite(suffixLength) || suffixLength <= 0) {
      return {
        ok: false,
        status: 416,
        contentRange: `bytes */${fileSize}`,
      };
    }
    start = Math.max(0, fileSize - suffixLength);
    end = fileSize - 1;
  } else {
    start = parseInt(match[1], 10);
    end = match[2] !== "" ? parseInt(match[2], 10) : fileSize - 1;
  }

  end = Math.min(end, fileSize - 1);

  if (
    Number.isNaN(start) ||
    Number.isNaN(end) ||
    start < 0 ||
    start >= fileSize ||
    start > end
  ) {
    return {
      ok: false,
      status: 416,
      contentRange: `bytes */${fileSize}`,
    };
  }

  return {
    ok: true,
    status: 206,
    start,
    end,
    chunkLength: end - start + 1,
    contentRange: `bytes ${start}-${end}/${fileSize}`,
  };
}

module.exports = { parseByteRange };
