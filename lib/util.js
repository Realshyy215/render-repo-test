import { randomUUID } from 'node:crypto';
import { INTERESTS, LANGUAGES, COUNTRIES, REACTIONS } from './db.js';

export const now = () => new Date().toISOString();
export const uid = () => randomUUID();

export function parseJSON(value, fallback) {
  try {
    return value == null ? fallback : JSON.parse(value);
  } catch {
    return fallback;
  }
}

export function clamp(n, min, max) {
  return Math.min(max, Math.max(min, n));
}

export function daysAgoISO(days) {
  return new Date(Date.now() - days * 86400000).toISOString();
}

export function publicUser(row, viewerId = null) {
  if (!row) return null;
  const u = {
    id: row.id,
    username: row.username,
    displayName: row.display_name || row.username,
    bio: row.bio,
    age: row.age,
    country: row.country,
    gender: row.gender,
    languages: parseJSON(row.languages, []),
    interests: parseJSON(row.interests, []),
    avatarColor: row.avatar_color,
    avatarEmoji: row.avatar_emoji,
    theme: row.theme,
    createdAt: row.created_at,
    isOnline: Boolean(row.is_online),
    onlineAt: row.online_at,
    lastSeen: row.last_seen
  };
  const privacy = parseJSON(row.privacy, {});
  const visible = (key) => privacy[key] !== false;
  if (!visible('bio')) u.bio = '';
  if (!visible('age')) u.age = null;
  if (!visible('country')) u.country = null;
  if (!visible('languages')) u.languages = [];
  if (!visible('interests')) u.interests = [];
  if (privacy.online === false) u.isOnline = false;

  u.friendship = 'none';
  u.blocked = false;
  u.canMessage = true;
  if (viewerId && viewerId !== u.id) {
    const f = viewerId < u.id
      ? dbGetFriend(viewerId, u.id)
      : dbGetFriend(u.id, viewerId);
    if (f) {
      if (f.status === 'accepted') u.friendship = 'friends';
      else if (f.status === 'pending') u.friendship = viewerId === f.user_id ? 'sent' : 'received';
      else if (f.status === 'declined') u.friendship = 'declined';
    }
    const blocked = viewerId < u.id
      ? dbGetBlock(viewerId, u.id)
      : dbGetBlock(u.id, viewerId);
    if (blocked) {
      u.blocked = true;
      u.friendship = 'blocked';
      u.canMessage = false;
    }
  }
  u.stats = {
    friends: countFriends(viewerId && viewerId !== u.id ? viewerId : null, u.id),
    matches: countMatches(u.id),
    followers: q('SELECT COUNT(*) AS n FROM follows WHERE followee_id=?', [u.id]).n,
    following: q('SELECT COUNT(*) AS n FROM follows WHERE follower_id=?', [u.id]).n,
    posts: q('SELECT COUNT(*) AS n FROM posts WHERE user_id=? AND archived=0', [u.id]).n
  };
  return u;
}

// Lazy singleton accessors keep publicUser free of constructor plumbing.
let dbRef = null;
export function setDb(db) { dbRef = db; }
function q(sql, params = []) { return dbRef.prepare(sql).get(...params); }
function all(sql, params = []) { return dbRef.prepare(sql).all(...params); }

function dbGetFriend(a, b) {
  return q('SELECT * FROM friendships WHERE (user_id=? AND friend_id=?) OR (user_id=? AND friend_id=?) LIMIT 1', [a, b, b, a]);
}
function dbGetBlock(a, b) {
  return q('SELECT 1 FROM blocks WHERE (blocker_id=? AND blocked_id=?) OR (blocker_id=? AND blocked_id=?) LIMIT 1', [a, b, b, a]);
}
function countFriends(viewerId, targetId) {
  if (!viewerId) return 0;
  return all(
    `SELECT COUNT(*) AS n FROM friendships f
     WHERE f.status='accepted' AND ((f.user_id=? AND f.friend_id=?) OR (f.user_id=? AND f.friend_id=?))`,
    [viewerId, targetId, targetId, viewerId]
  ).n;
}
function countMatches(userId) {
  return q('SELECT COUNT(*) AS n FROM match_history WHERE user_id=?', [userId]).n;
}

export function friendshipStatus(db, viewerId, otherId) {
  if (viewerId === otherId) return 'self';
  const f = db.prepare('SELECT * FROM friendships WHERE (user_id=? AND friend_id=?) OR (user_id=? AND friend_id=?) LIMIT 1')
    .get(viewerId, otherId, otherId, viewerId);
  if (!f) return 'none';
  if (f.status === 'accepted') return 'friends';
  if (f.status === 'pending') return viewerId === f.user_id ? 'sent' : 'received';
  if (f.status === 'declined') return 'declined';
  return 'none';
}

export function isBlocked(db, a, b) {
  return Boolean(db.prepare('SELECT 1 FROM blocks WHERE (blocker_id=? AND blocked_id=?) OR (blocker_id=? AND blocked_id=?) LIMIT 1')
    .get(a, b, b, a));
}

export function blockUser(db, blockerId, blockedId) {
  db.prepare('INSERT OR IGNORE INTO blocks (blocker_id, blocked_id, created_at) VALUES (?,?,?)').run(blockerId, blockedId, now());
  // Any pending request in either direction is voided.
  db.prepare("DELETE FROM friendships WHERE (user_id=? AND friend_id=?) OR (user_id=? AND friend_id=?)")
    .run(blockerId, blockedId, blockedId, blockerId);
  db.prepare('DELETE FROM messages WHERE sender_id=? AND sender_id IN (SELECT sender_id FROM messages WHERE conversation_id IN (SELECT conversation_id FROM conversation_members WHERE user_id=?))')
    .run(blockedId, blockerId);
}

export function canMessage(db, a, b) {
  if (a === b) return false;
  if (isBlocked(db, a, b)) return false;
  const u = db.prepare('SELECT privacy FROM users WHERE id=?').get(a);
  if (!u) return false;
  const contacts = parseJSON(u.privacy, {}).contacts || 'friends';
  if (contacts === 'nobody') return false;
  if (contacts === 'friends') {
    const status = friendshipStatus(db, a, b);
    return status === 'friends';
  }
  return true;
}

export function compatibility(a, b) {
  const aiList = Array.isArray(a.interests) ? a.interests : parseJSON(a.interests, []);
  const biList = Array.isArray(b.interests) ? b.interests : parseJSON(b.interests, []);
  const alist = Array.isArray(a.languages) ? a.languages : parseJSON(a.languages, []);
  const blist = Array.isArray(b.languages) ? b.languages : parseJSON(b.languages, []);
  const ai = new Set(aiList || []);
  const bi = new Set(biList || []);
  const sharedInterests = [...ai].filter((x) => bi.has(x));
  const al = new Set((alist || []).map((x) => String(x).toLowerCase()));
  const bl = new Set((blist || []).map((x) => String(x).toLowerCase()));
  const sharedLanguages = [...al].filter((x) => bl.has(x));
  let score = 12;
  score += Math.min(48, sharedInterests.length * 12);
  score += Math.min(30, sharedLanguages.length * 10);
  if (a.isOnline && b.isOnline) score += 10;
  score += 5; // both opted into a live social platform
  if (sharedInterests.length >= 3) score += 8;
  if (sharedLanguages.length >= 2) score += 5;
  return {
    score: clamp(score, 0, 100),
    sharedInterests,
    sharedLanguages,
    secretMatch: sharedInterests.length >= 3 || sharedLanguages.length >= 2
  };
}

function asArray(v) {
  if (Array.isArray(v)) return v;
  if (typeof v === 'string') {
    try { const p = JSON.parse(v); return Array.isArray(p) ? p : []; } catch { return v ? [v] : []; }
  }
  return [];
}

export function matchEligibility(user, peer, prefs) {
  if (!user || !peer) return false;
  if (user.id === peer.id) return false;
  if (user.banned || peer.banned) return false;
  if (isBlockedGlobal(user.id, peer.id)) return false;
  if (user.age == null || peer.age == null) return false;
  const ageMin = Math.max(18, Number(prefs.ageMin) || 18);
  const ageMax = Math.min(99, Number(prefs.ageMax) || 99);
  if (user.age < ageMin || user.age > ageMax) return false;
  if (peer.age < ageMin || peer.age > ageMax) return false;
  if (prefs.gender && prefs.gender !== 'any') {
    if (peer.gender !== prefs.gender) return false;
  }
  if (prefs.countries?.length && !prefs.countries.includes(peer.country)) return false;
  if (prefs.languages?.length) {
    const mine = new Set(asArray(user.languages).map((x) => String(x).toLowerCase()));
    const theirs = new Set(asArray(peer.languages).map((x) => String(x).toLowerCase()));
    let ok = false;
    for (const l of prefs.languages) {
      const ll = l.toLowerCase();
      if (mine.has(ll) || theirs.has(ll)) { ok = true; break; }
    }
    if (!ok) return false;
  }
  if (prefs.interests?.length) {
    const mine = new Set(asArray(user.interests).map((x) => String(x).toLowerCase()));
    const theirs = new Set(asArray(peer.interests).map((x) => String(x).toLowerCase()));
    if (![...prefs.interests].some((x) => mine.has(String(x).toLowerCase()) && theirs.has(String(x).toLowerCase()))) return false;
  }
  return true;
}

let globalBlocks = new Set();
export function setGlobalBlocks(set) { globalBlocks = set; }
export function isBlockedGlobal(a, b) {
  return globalBlocks.has(`${a}:${b}`) || globalBlocks.has(`${b}:${a}`);
}

export function scorePreference(a, b, prefs) {
  const c = compatibility(a, b);
  let s = c.score;
  if (prefs.countries?.length && prefs.countries.includes(a.country)) s += 4;
  if (prefs.languages?.length) s += 2;
  return s;
}

export function pickPeer(candidates, viewer, prefs) {
  const eligible = candidates.filter((p) => matchEligibility(viewer, p, prefs));
  if (!eligible.length) return null;
  // Prefer shared interests, then language, then online/newest.
  const scored = eligible.map((p) => {
    const c = compatibility(viewer, p);
    return { p, c, s: c.score + (p.isOnline ? 6 : 0) };
  }).sort((a, b) => b.s - a.s);
  return scored[0].p;
}

export function interestStats(user) {
  return { interests: (user.interests || []).length, languages: (user.languages || []).length };
}

export function moderation(text) {
  const t = String(text || '');
  const lower = t.toLowerCase();
  const rules = [
    { label: 'slur', pattern: /\b(n[i1]gg[a4]r|n[a4]g[i1]l[e3]|f[a4]g[g0]t?\b|ret[a4]rded)\b/ },
    { label: 'harassment', pattern: /(you deserve to (die|rot)|kill yourself|kys|go commit suicide)/ },
    { label: 'sexual_content_minors', pattern: /(?:underage|child (?:model|porn)|cp\b)/ },
    { label: 'spam_link', pattern: /(https?:\/\/|www\.)/g }
  ];
  const hits = [];
  for (const r of rules) if (r.pattern.test(lower)) hits.push(r.label);
  const linkCount = (t.match(/https?:\/\//g) || []).length;
  if (linkCount > 2) hits.push('too_many_links');
  if (t.length > 2000) hits.push('too_long');
  const repeated = (t.match(/(.)\1{15,}/)?.[1] || '').length > 0;
  if (repeated) hits.push('spam_repetition');
  const severity = hits.includes('slur') || hits.includes('harassment') || hits.includes('sexual_content_minors') ? 1
    : hits.length ? 0.5 : 0;
  return { score: severity, hits, labels: [...new Set(hits)], allowed: severity === 0 };
}

export function icebreaker(interests = [], language = 'English') {
  const banks = {
    default: [
      'What’s the craziest thing you’ve ever done?',
      'If you could travel anywhere tomorrow, where would you go?',
      'What’s a small thing that reliably makes your day better?',
      'What music have you had on repeat lately?',
      'What’s something most people don’t know about you?',
      'What’s your ideal way to spend a free afternoon?'
    ],
    Music: ['What song instantly puts you in a good mood?', 'What genre do you escape to when you need energy?', 'If you could soundtrack your life with one album, what would it be?'],
    Gaming: ['What’s a game that hooked you immediately?', 'What makes a good co-op partner?', 'What’s the last thing you built or leveled up?'],
    'Tech & coding': ['What’s a tool or idea that changed your workflow?', 'What are you building lately?', 'What tech do you find unreasonably satisfying?'],
    Travel: ['What’s the best place you’ve ever wandered?', 'What’s a trip you’d do again tomorrow?', 'What’s one place on your list that feels urgent?'],
    'Food & cooking': ['What’s your go-to comfort dish?', 'What’s a food trend you refuse to participate in?', 'What would you cook for a stranger who just had a bad day?'],
    'Art & design': ['What’s a piece of art that stuck with you?', 'What do you notice first when you meet someone?', 'What would you design if you had a free studio?'],
    'Movies & TV': ['What’s a film you can rewatch forever?', 'What show made you check the runtime twice?', 'What’s a scene that still gives you goosebumps?'],
    Fitness: ['What’s a workout that actually feels good?', 'How do you recovery after a hard day?', 'What’s a small habit that changed your energy?'],
    Reading: ['What book felt like a friend?', 'What’s a genre you read purely for fun?', 'What’s a sentence you still think about?'],
    'Language exchange': ['What’s a phrase in your language that doesn’t translate well?', 'What made you want to learn another language?', 'What’s a word you love the sound of?'],
    Nature: ['Where do you go to feel reset?', 'What’s a small patch of nature you’d protect?', 'Do you prefer mountains, coast, or forest?']
  };
  const bank = banks[interests?.[0]] || banks.default;
  return bank[Math.floor(Math.random() * bank.length)];
}

const PHRASES = [
  ['Hello', 'Hola'], ['Good morning', 'Buenos días'], ['How are you?', '¿Cómo estás?'],
  ['Nice to meet you', 'Encantado de conocerte'], ['What do you do?', '¿A qué te dedicas?'],
  ['I love music', 'Me encanta la música'], ['Where are you from?', '¿De dónde eres?'],
  ['Let’s keep talking', 'Sigamos hablando'], ['That’s amazing', 'Eso es increíble'],
  ['Good morning', 'Bonjour'], ['How are you?', 'Comment allez-vous ?'], ['Thank you', 'Merci'],
  ['Nice to meet you', 'Enchanté'], ['I love music', "J'adore la musique"], ['Where are you from?', "D'où venez-vous ?"],
  ['Hello', 'Hallo'], ['How are you?', 'Wie geht es dir?'], ['Thank you', 'Danke'],
  ['Nice to meet you', 'Schön, dich kennenzulernen'], ['I love music', 'Ich liebe Musik'],
  ['Hello', 'Olá'], ['How are you?', 'Como vai?'], ['Thank you', 'Obrigado'],
  ['Nice to meet you', 'Prazer em conhecer você'], ['I love music', 'Eu amo música']
];

export function detectLanguage(text) {
  const t = String(text || '').toLowerCase();
  const markers = [
    ['hola', 'Spanish'], ['buenos', 'Spanish'], ['cómo', 'Spanish'], ['como estás', 'Spanish'], ['gracias', 'Spanish'],
    ['bonjour', 'French'], ['merci', 'French'], ['comment allez', 'French'], [' enchanté', 'French'],
    ['hallo', 'German'], ['danke', 'German'], ['wie geht', 'German'], ['schön', 'German'],
    ['olá', 'Portuguese'], ['obrigado', 'Portuguese'], ['como vai', 'Portuguese'], ['prazer', 'Portuguese'],
    ['konnichiwa', 'Japanese'], ['arigatou', 'Japanese'], ['merci', 'French'],
    [' namaste', 'Hindi'], ['dhanyavaad', 'Hindi']
  ];
  for (const [k, lang] of markers) if (t.includes(k)) return lang;
  return /[a-z]/.test(t) ? 'English' : 'Unknown';
}

export function translate(text, from, to) {
  const src = detectLanguage(text);
  const actualFrom = from && from !== 'Auto' ? from : src;
  if (actualFrom === to) return { text, from: actualFrom, to, note: 'Already in the target language.' };
  const trimmed = text.trim();
  const found = PHRASES.find(([en, other]) => {
    if (actualFrom === 'Spanish') return en === trimmed || other === trimmed;
    if (actualFrom === 'French') return en === trimmed || other === trimmed;
    if (actualFrom === 'German') return en === trimmed || other === trimmed;
    if (actualFrom === 'Portuguese') return en === trimmed || other === trimmed;
    return en === trimmed;
  });
  if (found) {
    const out = actualFrom === 'English' ? found[1] : found[0];
    return { text: out, from: actualFrom, to, note: 'Phrasebook match.' };
  }
  return {
    text: '',
    from: actualFrom,
    to,
    note: 'No phrasebook match. For production, connect a hosted translation provider.'
  };
}

export function achievementsFor(user, db) {
  const messages = db.prepare('SELECT COUNT(*) AS n FROM messages WHERE sender_id=?').get(user.id).n;
  const friends = db.prepare(`SELECT COUNT(*) AS n FROM friendships WHERE status='accepted' AND (user_id=? OR friend_id=?)`)
    .get(user.id, user.id).n;
  const games = db.prepare('SELECT COUNT(*) AS n FROM game_sessions WHERE participants LIKE ?').get(`%${user.id}%`).n;
  const matches = db.prepare('SELECT COUNT(*) AS n FROM match_history WHERE user_id=?').get(user.id).n;
  const rooms = db.prepare('SELECT COUNT(*) AS n FROM rooms WHERE host_id=?').get(user.id).n;
  const polls = db.prepare('SELECT COUNT(*) AS n FROM room_polls WHERE created_by=?').get(user.id).n;
  const interests = (user.interests || []).length;
  return { messages, friends, games, matches, rooms, polls, interests };
}

export function awardAchievements(db, userId, extra = {}) {
  const user = db.prepare('SELECT * FROM users WHERE id=?').get(userId);
  if (!user) return [];
  const base = achievementsFor(user, db);
  const stats = {
    ...base,
    trivia_points: extra.trivia_points || 0,
    cross_lang_matches: extra.cross_lang_matches || 0,
    night_activity: extra.night_activity || 0,
    challenge_complete: extra.challenge_complete || 0
  };
  const defs = db.prepare('SELECT * FROM achievements').all();
  const earned = [];
  for (const def of defs) {
    const [key, target] = def.criteria.split(':');
    const goal = Number(target);
    if (stats[key] != null && stats[key] >= goal) {
      const exists = db.prepare('SELECT 1 FROM user_achievements WHERE user_id=? AND achievement_key=?').get(userId, def.key);
      if (!exists) {
        db.prepare('INSERT OR IGNORE INTO user_achievements (user_id, achievement_key, earned_at) VALUES (?,?,?)').run(userId, def.key, now());
        earned.push(def.key);
      }
    }
  }
  return earned;
}

export function dailyChallenges(db, userId) {
  const today = new Date().toISOString().slice(0, 10);
  const defs = db.prepare('SELECT * FROM daily_challenges WHERE date=? ORDER BY rowid').all(today);
  const startsToday = (table, col = 'created_at') => db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${col} >= ?`).get(today).n;
  const messageCount = db.prepare("SELECT COUNT(*) AS n FROM messages WHERE sender_id=? AND created_at >= ?").get(userId, today).n;
  const gameCount = db.prepare('SELECT COUNT(*) AS n FROM game_sessions WHERE created_at >= ? AND participants LIKE ?').get(today, `%${userId}%`).n;
  const roomCount = db.prepare('SELECT COUNT(*) AS n FROM room_members WHERE user_id=? AND joined_at >= ?').get(userId, today).n;
  const matchCount = db.prepare('SELECT COUNT(*) AS n FROM match_history WHERE user_id=? AND started_at >= ?').get(userId, today).n;
  const values = { meet3: matchCount, play2: gameCount, message10: messageCount, joinroom: roomCount };
  return defs.map((d) => {
    const progress = Math.min(d.goal, values[d.key] || 0);
    return { ...d, progress, completed: progress >= d.goal };
  });
}

export function createNotification(db, userId, title, body, link = null) {
  db.prepare('INSERT INTO notifications (id, user_id, title, body, link, created_at) VALUES (?,?,?,?,?,?)')
    .run(uid(), userId, title, body, link, now());
}

export function reputationLine(score) {
  if (score >= 90) return 'Strong spark';
  if (score >= 75) return 'Great fit';
  if (score >= 60) return 'Good chemistry';
  if (score >= 40) return 'Worth a chat';
  return 'Open mind';
}

export function reactionEmoji(name) {
  const map = {
    fire: '🔥', laugh: '😂', heart: '❤️', shock: '😮', applause: '👏', confused: '😕'
  };
  return map[name] || '✨';
}

export function countryName(code) {
  return COUNTRIES.find(([c]) => c === code)?.[1] || code || 'Unknown';
}

export function countryOptions() {
  return COUNTRIES.map(([code, name]) => ({ code, name }));
}

export function friendCount(db, userId) {
  return db.prepare("SELECT COUNT(*) AS n FROM friendships WHERE status='accepted' AND (user_id=? OR friend_id=?)")
    .get(userId, userId).n;
}

export function matchStats(db, userId) {
  return db.prepare('SELECT COUNT(*) AS n FROM match_history WHERE user_id=?').get(userId).n;
}

export function profileFor(row, viewerId = null) {
  return publicUser(row, viewerId);
}
