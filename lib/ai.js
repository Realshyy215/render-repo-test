// Local, deterministic "AI" services for VEX.
// No external model keys are required. These modules deliberately avoid
// protected/sensitive traits (gender, age, ethnicity, religion, health,
// sexual orientation, etc.) when scoring compatibility.
import { INTERESTS, LANGUAGES } from './db.js';

const INTEREST_LOOKUP = new Map(INTERESTS.map((i) => [i.toLowerCase(), i]));
const LANGUAGE_LOOKUP = new Map(LANGUAGES.map((l) => [l.toLowerCase(), l]));

export function cleanInterests(list = []) {
  const seen = new Set();
  const out = [];
  for (const raw of list) {
    const key = String(raw || '').trim().toLowerCase();
    const matched = INTEREST_LOOKUP.get(key) || String(raw || '').trim();
    if (!matched || seen.has(matched.toLowerCase())) continue;
    if (matched.length > 60) continue;
    seen.add(matched.toLowerCase());
    out.push(matched);
  }
  return out.slice(0, 24);
}

export function cleanLanguages(list = []) {
  const seen = new Set();
  const out = [];
  for (const raw of list) {
    const key = String(raw || '').trim().toLowerCase();
    const matched = LANGUAGE_LOOKUP.get(key) || String(raw || '').trim();
    if (!matched || seen.has(matched.toLowerCase())) continue;
    seen.add(matched.toLowerCase());
    out.push(matched);
  }
  return out.slice(0, 12);
}

function overlap(a = [], b = []) {
  const set = new Set(a.map((x) => x.toLowerCase()));
  return b.filter((x) => set.has(x.toLowerCase()));
}

/**
 * Compatibility score based only on interests and languages (plus a light
 * "conversation style" preference). Never uses gender, age, country, or any
 * other protected/sensitive attribute.
 */
export function compatibility(userA = {}, userB = {}) {
  const interestsA = cleanInterests(userA.interests);
  const interestsB = cleanInterests(userB.interests);
  const langsA = cleanLanguages(userA.languages);
  const langsB = cleanLanguages(userB.languages);

  const sharedInterests = overlap(interestsA, interestsB);
  const sharedLanguages = overlap(langsA, langsB);
  const common = new Set([...sharedInterests.map((x) => x.toLowerCase()), ...sharedLanguages.map((x) => x.toLowerCase())]);

  let score = 35;
  score += Math.min(sharedInterests.length, 5) * 9;
  score += Math.min(sharedLanguages.length, 2) * 7;
  // One additional point for every further shared interest/language, capped.
  score += Math.max(0, sharedInterests.length - 5) * 2 + Math.max(0, sharedLanguages.length - 2) * 3;
  score = Math.max(0, Math.min(100, score));

  const reasons = [];
  if (sharedInterests.length) reasons.push(`${sharedInterests.length} shared interest${sharedInterests.length === 1 ? '' : 's'}`);
  if (sharedLanguages.length) reasons.push(`${sharedLanguages.length} shared language${sharedLanguages.length === 1 ? '' : 's'}`);
  if (!reasons.length) reasons.push('both open to new topics');

  return {
    score,
    sharedInterests,
    sharedLanguages,
    reasons,
    note: 'Compatibility is based on interests and languages only. Age, gender, and country are not used to score compatibility.'
  };
}

const CATEGORY_TEXTS = {
  Music: 'What song has been stuck in your head all week?',
  Gaming: 'What is a game you still revisit years later?',
  'Tech & coding': 'What is something you built that you are quietly proud of?',
  'Art & design': 'What is a piece of art that changed how you see something?',
  Travel: 'Where would you go tomorrow if you could disappear for a week?',
  'Food & cooking': 'What is a meal that tastes like home to you?',
  'Movies & TV': 'What is a scene you would happily watch again?',
  'Language exchange': 'What do you find easiest and hardest about learning languages?',
  Fitness: 'What movement makes you feel best?',
  Nature: 'Where do you go to feel quieter?',
  Fashion: 'What is a style habit you would never give up?',
  Startups: 'What idea do you keep coming back to?',
  Chess: 'What is your favourite opening, and why?',
  Dance: 'What makes you want to move?',
  Anime: 'What story has stayed with you longest?',
  Reading: 'What book do you recommend to everyone?',
  Sports: 'What is a sport you would love to try?',
  Photography: 'What do you like to photograph when no one asks?'
};

export function icebreaker(interests = [], languages = [], mood = 'casual') {
  const pool = INTERESTS.filter((i) => (interests || []).some((x) => x.toLowerCase() === i.toLowerCase()));
  const pick = pool[Math.floor(Math.random() * pool.length)];
  const base = CATEGORY_TEXTS[pick] || 'What is something most people do not know about you?';
  const lang = languages?.[0] || 'English';
  const questions = {
    casual: base,
    playful: `Quick one: ${base.toLowerCase()}`,
    deep: `Something a little more honest: ${base.toLowerCase()}`
  };
  return {
    text: questions[mood] || questions.casual,
    language: lang,
    category: pick || 'General conversation'
  };
}

export function conversationSuggestions(user = {}, peer = {}, count = 3) {
  const shared = overlap(cleanInterests(user.interests), cleanInterests(peer.interests));
  const sharedLangs = overlap(cleanLanguages(user.languages), cleanLanguages(peer.languages));
  const pool = [];
  for (const interest of shared.slice(0, 3)) pool.push(CATEGORY_TEXTS[interest] || `Tell me about your interest in ${interest}.`);
  if (sharedLangs.length) pool.push(`We both speak ${sharedLangs[0]} — what should we practise first?`);
  if (!pool.length) pool.push('What is something you could talk about for an hour?');
  pool.push('What is a small win from your day?');
  pool.push('If you could master one thing this year, what would it be?');
  const seen = new Set();
  return [...new Set(pool)].slice(0, count).map((text) => ({ text, kind: 'suggestion' }));
}

const TRANSLATE_DICTIONARY = {
  en: {
    hello: 'hello', goodbye: 'goodbye', thanks: 'thanks', please: 'please', yes: 'yes', no: 'no',
    friend: 'friend', music: 'music', water: 'water', love: 'love', travel: 'travel',
    good: 'good', bad: 'bad', today: 'today', tomorrow: 'tomorrow', friend: 'friend'
  },
  es: { hello: 'hola', goodbye: 'adiós', thanks: 'gracias', please: 'por favor', yes: 'sí', no: 'no', friend: 'amigo', music: 'música', water: 'agua', love: 'amor', travel: 'viaje', good: 'bueno', bad: 'malo', today: 'hoy', tomorrow: 'mañana' },
  fr: { hello: 'bonjour', goodbye: 'au revoir', thanks: 'merci', please: 's’il vous plaît', yes: 'oui', no: 'non', friend: 'ami', music: 'musique', water: 'eau', love: 'amour', travel: 'voyage', good: 'bon', bad: 'mauvais', today: 'aujourd’hui', tomorrow: 'demain' },
  de: { hello: 'hallo', goodbye: 'auf wiedersehen', thanks: 'danke', please: 'bitte', yes: 'ja', no: 'nein', friend: 'Freund', music: 'Musik', water: 'Wasser', love: 'Liebe', travel: 'Reise', good: 'gut', bad: 'schlecht', today: 'heute', tomorrow: 'morgen' },
  pt: { hello: 'olá', goodbye: 'tchau', thanks: 'obrigado', please: 'por favor', yes: 'sim', no: 'não', friend: 'amigo', music: 'música', water: 'água', love: 'amor', travel: 'viagem', good: 'bom', bad: 'mau', today: 'hoje', tomorrow: 'amanhã' }
};

/**
 * Tiny rule-based translation helper for a small set of common words/phrases.
 * Full sentence translation requires a licensed translation provider; the UI
 * labels this result as a quick gloss when coverage is incomplete.
 */
export function translate(text = '', from = 'en', to = 'es') {
  const source = String(text || '').trim();
  if (!source) return { translated: '', coverage: 0, note: 'Nothing to translate.' };
  if (from === to) return { translated: source, coverage: 1, note: 'Same language.' };
  const dict = TRANSLATE_DICTIONARY[from] || TRANSLATE_DICTIONARY.en;
  const target = TRANSLATE_DICTIONARY[to] || TRANSLATE_DICTIONARY.en;
  const words = source.split(/(\s+)/);
  let out = '';
  let hits = 0;
  let total = 0;
  for (const token of words) {
    if (!token.trim()) { out += token; continue; }
    const key = token.toLowerCase().replace(/[^\p{L}\p{N}’'-]/gu, '');
    if (!key) { out += token; continue; }
    total += 1;
    const fromVal = dict[key];
    if (fromVal && target[fromVal]) {
      const suffix = token.slice(-1).match(/[.!?]/)?.[0] || '';
      const upper = token[0] === token[0].toUpperCase() && token[0] !== token[0].toLowerCase();
      const word = target[fromVal];
      out += (upper ? word[0].toUpperCase() + word.slice(1) : word) + suffix;
      hits += 1;
    } else {
      out += token;
    }
  }
  const coverage = total ? hits / total : 0;
  return {
    translated: out.trim(),
    coverage: Number(coverage.toFixed(2)),
    note: coverage >= 0.6 ? 'Quick gloss.' : 'Partial gloss — full translation needs a licensed provider.'
  };
}

const SLUR_PATTERNS = [
  /\b(?:fuck|shit|bitch|asshole|dick)\b/gi,
  /\b(?:nigger|spic|chink|kike)\b/gi,
  /\b(?:kill|stab|shoot|explode|bomb)\s+(?:you|him|her|them)\b/gi,
  /\b(?:hate|destroy)\s+(?:you|them|all)\b/gi
];

const PII_PATTERNS = [
  /\b[\w.+-]+@[\w-]+\.[\w.]+\b/g,
  /\b(?:\+?\d[\d\-\s().]{7,}\d)\b/g
];

export function moderate(text = '') {
  const value = String(text || '');
  let score = 0;
  const reasons = [];
  for (const pattern of SLUR_PATTERNS) {
    if (pattern.test(value)) { score += 45; reasons.push('harsh language'); pattern.lastIndex = 0; }
  }
  for (const pattern of PII_PATTERNS) {
    if (pattern.test(value)) { score += 25; reasons.push('possible personal contact details'); pattern.lastIndex = 0; }
  }
  if (/\b(?:sex|explicit|porn)\b/i.test(value) && value.length < 200) { score += 30; reasons.push('explicit content'); }
  if (score >= 60) return { allowed: false, score, reasons, action: 'hide' };
  if (score >= 30) return { allowed: false, score, reasons, action: 'flag' };
  return { allowed: true, score, reasons, action: 'allow' };
}

export function spamScore({ text = '', urlCount = 0, previousMessages = [], now = Date.now() } = {}) {
  const value = String(text || '');
  let score = 0;
  const reasons = [];
  const links = (value.match(/https?:\/\//gi) || []).length;
  if (links >= 2) { score += 35; reasons.push('multiple links'); }
  if (urlCount > 1) { score += 15; reasons.push('repeated links'); }
  if (value.length > 240) { score += 10; reasons.push('very long message'); }
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(value)) { score += 40; reasons.push('control characters'); }
  const letters = (value.match(/\p{L}/gu) || []).length;
  const upper = (value.match(/\p{Lu}/gu) || []).length;
  if (letters > 20 && upper / letters > 0.75) { score += 20; reasons.push('all caps'); }
  if (/^(.)\1{9,}$/m.test(value)) { score += 25; reasons.push('repeated characters'); }
  const recent = Array.isArray(previousMessages)
    ? previousMessages.filter((m) => now - new Date(m.created_at).getTime() < 10_000).length
    : 0;
  if (recent >= 4) { score += 25; reasons.push('message burst'); }
  return { score, reasons, flagged: score >= 50 };
}

export async function aiReplySuggestion({ userText = '', peerInterests = [], ownInterests = [] } = {}) {
  // Deterministic, non-model reply starter used when a conversation stalls.
  const prompts = conversationSuggestions({ interests: ownInterests }, { interests: peerInterests }, 2);
  return prompts[0]?.text || 'What is something you are excited about right now?';
}

export { INTEREST_LOOKUP, LANGUAGE_LOOKUP };
export { icebreaker as icebreakers };
