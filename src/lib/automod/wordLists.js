/**
 * Predefined profanity / bad-word lists by language for AutoMod.
 * All entries are normalized (lowercase, no accents).
 */
export const PRESET_WORD_LISTS = {
  es: [
    "mierda",
    "puta",
    "puto",
    "pendejo",
    "pendeja",
    "cabron",
    "gilipollas",
    "imbecil",
    "idiota",
    "estupido",
    "estupida",
    "malparido",
    "hijueputa",
    "pelotudo",
    "boludo",
    "concha",
    "verga",
    "carajo",
    "joder",
    "coño",
    "maricon",
    "zorra",
    "bastardo",
    "culero",
    "chingar",
  ],
  en: [
    "fuck",
    "fucking",
    "shit",
    "bitch",
    "asshole",
    "bastard",
    "dick",
    "cunt",
    "whore",
    "slut",
    "motherfucker",
    "bullshit",
    "dumbass",
    "jackass",
    "retard",
    "faggot",
    "nigger",
    "crap",
    "damn",
    "piss",
  ],
};

export function getActiveWordList(automodSettings = {}) {
  const words = new Set();
  const presets = automodSettings?.presets || {};

  if (presets.es) {
    for (const w of PRESET_WORD_LISTS.es) words.add(w);
  }
  if (presets.en) {
    for (const w of PRESET_WORD_LISTS.en) words.add(w);
  }
  if (Array.isArray(automodSettings?.customWords)) {
    for (const raw of automodSettings.customWords) {
      if (typeof raw === "string" && raw.trim()) {
        words.add(raw.trim().toLowerCase());
      }
    }
  }
  return Array.from(words);
}
