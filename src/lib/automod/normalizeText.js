const LEET_MAP = {
  "0": "o",
  "1": "i",
  "3": "e",
  "4": "a",
  "5": "s",
  "7": "t",
  "@": "a",
  "$": "s",
  "!": "i",
};

/**
 * Normalizes a string for profanity/variant detection:
 * - Lowercases
 * - Strips diacritics (NFD)
 * - Maps common leetspeak characters
 * - Collapses 3+ repeated consecutive characters (e.g. "hooooola" -> "hola")
 *
 * Also returns an index map from normalized positions back to original string indices
 * so censorship can highlight/mask the exact original span.
 */
export function normalizeForAutomod(input = "") {
  if (!input || typeof input !== "string") {
    return { normalized: "", indexMap: [] };
  }

  const chars = [];
  const indexMap = [];

  for (let i = 0; i < input.length; i++) {
    const rawChar = input[i];
    const stripped = rawChar
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();

    for (let j = 0; j < stripped.length; j++) {
      const c = LEET_MAP[stripped[j]] ?? stripped[j];
      // Collapse runs of >2 identical letters
      const len = chars.length;
      if (len >= 2 && chars[len - 1] === c && chars[len - 2] === c && /[a-zñ]/.test(c)) {
        continue;
      }
      chars.push(c);
      indexMap.push(i);
    }
  }

  return {
    normalized: chars.join(""),
    indexMap,
  };
}

export function normalizeWord(word = "") {
  return normalizeForAutomod(word).normalized.trim();
}
