/**
 * VEX — server entry point.
 * REST + WebSocket API for the PROJECT ULTIMATE social discovery prototype.
 */
import express from 'express';
import { createServer } from 'node:http';
import { WebSocketServer } from 'ws';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

import {
  createDb,
  hashPassword,
  verifyPassword,
  CATEGORIES,
  seed,
} from './lib/db.js';
import {
  uid,
  now,
  parseJSON,
  clamp,
  daysAgoISO,
  moderation,
  publicUser,
  friendshipStatus,
  compatibility,
  canMessage,
  matchEligibility,
  pickPeer,
  profileFor,
  friendCount,
  matchStats,
  dailyChallenges,
  achievementsFor,
  awardAchievements,
  createNotification,
  setDb,
} from './lib/util.js';
import {
  cleanInterests,
  cleanLanguages,
  compatibility as aiCompatibility,
  icebreakers as aiIcebreakers,
  conversationSuggestions as aiConversationSuggestions,
  moderate as aiModerate,
  spamScore as aiSpamScore,
  translate as aiTranslate,
} from './lib/ai.js';
import {
  createGameSession,
  getEngine,
  GAME_META,
} from './lib/games.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(ROOT, 'public');
const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(ROOT, 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const db = createDb(process.env.DB_PATH || path.join(ROOT, 'data', 'demo.sqlite'));
setDb(db);

if (process.env.SEED_DEMO !== '0') seed(db);

const app = express();
app.set('trust proxy', 1);

const rateBuckets = new Map();
function rateLimit({ windowMs, max, prefix }) {
  return (req, res, next) => {
    const key = `${prefix}:${req.ip || 'unknown'}`;
    const now = Date.now();
    let bucket = rateBuckets.get(key);
    if (!bucket || now >= bucket.reset) {
      bucket = { count: 1, reset: now + windowMs };
      rateBuckets.set(key, bucket);
      return next();
    }
    if (bucket.count >= max) {
      res.set('Retry-After', String(Math.ceil((bucket.reset - now) / 1000)));
      return res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many requests. Try again shortly.' } });
    }
    bucket.count += 1;
    next();
  };
}
app.use('/api', rateLimit({ windowMs: 60000, max: 300, prefix: 'api' }));
app.use('/uploads', rateLimit({ windowMs: 60000, max: 300, prefix: 'uploads' }));

const server = createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

app.use(express.json({ limit: '2mb' }));
app.use('/uploads', express.static(UPLOAD_DIR));
app.use(express.static(PUBLIC_DIR));
app.get('/marketplace', (req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'marketplace.html'));
});

/* ------------------------------------------------------------------ */
/* helpers                                                             */
/* ------------------------------------------------------------------ */

const SESSION_TTL_DAYS = 7;

function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const key = part.slice(0, idx).trim();
    if (!key) continue;
    out[key] = part.slice(idx + 1).trim();
  }
  return out;
}

function tokenFrom(req) {
  const auth = req.headers.authorization || '';
  if (auth.startsWith('Bearer ')) return auth.slice(7).trim();
  return parseCookies(req.headers.cookie).sonder_session || '';
}

function authenticate(req) {
  const token = tokenFrom(req);
  if (!token) return null;
  const row = db
    .prepare('SELECT s.*, u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ? AND s.expires_at > ?')
    .get(token, now());
  return row || null;
}

function requireUser(req, res, next) {
  const user = authenticate(req);
  if (!user) return res.status(401).json({ error: { code: 'UNAUTHENTICATED', message: 'Please sign in.' } });
  req.user = user;
  next();
}

const ah = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

function send(res, status, payload) {
  return res.status(status).json(payload);
}

function bad(res, status, message, code = 'BAD_REQUEST') {
  return send(res, status, { error: { code, message } });
}

function cleanString(value, max = 500) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function cleanEmail(value) {
  return cleanString(value, 254).toLowerCase();
}

function validUsername(value) {
  return typeof value === 'string' && /^[a-zA-Z0-9_.-]{3,24}$/.test(value);
}

function notify(userId, payload) {
  if (!userId) return;
  createNotification(db, userId, payload?.title || '', payload?.body || '', payload?.link || null);
}

function publishToUsers(ids, payload) {
  for (const id of [].concat(ids)) {
    const set = sockets.get(id);
    if (!set) continue;
    for (const ws of set) wsSend(ws, payload);
  }
}

function publishToRoom(roomId, payload) {
  const members = db.prepare('SELECT user_id FROM room_members WHERE room_id = ?').all(roomId);
  publishToUsers(members.map((m) => m.user_id), payload);
}

function publishToConversation(conversationId, payload) {
  const members = db.prepare('SELECT user_id FROM conversation_members WHERE conversation_id = ?').all(conversationId);
  publishToUsers(members.map((m) => m.user_id), payload);
}

function setOnline(user, online) {
  db.prepare('UPDATE users SET is_online = ?, online_at = ?, last_seen = ? WHERE id = ?')
    .run(online ? 1 : 0, online ? now() : null, now(), user.id);
}

function presence(user) {
  return { type: 'presence', userId: user.id, isOnline: true, at: now() };
}

function presenceOff(user) {
  return { type: 'presence', userId: user.id, isOnline: false, at: now() };
}

function profileOrNull(id, viewerId) {
  const row = db.prepare('SELECT * FROM users WHERE id = ? AND banned = 0').get(id);
  return row ? profileFor(row, viewerId) : null;
}

function profileWithComputed(row, viewerId) {
  if (!row) return null;
  const profile = publicUser(row, viewerId);
  const me = viewerId ? db.prepare('SELECT * FROM users WHERE id = ?').get(viewerId) : null;
  profile.friendStatus = friendshipStatus(db, viewerId, row.id);
  profile.isFollowing = !!db.prepare('SELECT 1 FROM follows WHERE follower_id = ? AND followee_id = ?').get(viewerId, row.id);
  profile.stats.friends = friendCount(db, row.id);
  profile.stats.matches = matchStats(db, row.id);
  profile.isMinor = Number(row.age) < 18;
  profile.canMessage = viewerId === row.id || canMessage(db, viewerId, row.id);
  profile.secretMatch = secretMatchStatus(viewerId, row.id);
  if (me && viewerId !== row.id) {
    const mine = publicUser(me, viewerId);
    profile.compatibility = compatibility(me, row);
    profile.sharedInterests = sharedItems(mine.interests, publicUser(row, viewerId).interests);
    profile.sharedLanguages = sharedItems(mine.languages, publicUser(row, viewerId).languages);
  }
  return profile;
}

function sharedItems(a = [], b = []) {
  const setB = new Set(b);
  return a.filter((x) => setB.has(x));
}

function secretMatchStatus(viewerId, targetId) {
  if (!viewerId || viewerId === targetId) return false;
  const viewerPriv = parseJSON(db.prepare('SELECT private_interests FROM users WHERE id=?').get(viewerId)?.private_interests, []);
  const targetPriv = parseJSON(db.prepare('SELECT private_interests FROM users WHERE id=?').get(targetId)?.private_interests, []);
  if (!viewerPriv.length || !targetPriv.length) return false;
  return sharedItems(viewerPriv, targetPriv).length >= 2;
}

function roomPayload(row, viewerId) {
  if (!row) return null;
  const host = db.prepare('SELECT * FROM users WHERE id = ?').get(row.host_id);
  const members = db.prepare('SELECT * FROM room_members WHERE room_id = ? ORDER BY joined_at').all(row.id);
  return {
    ...row,
    host: host ? publicUser(host, viewerId) : null,
    members: members.map((m) => {
      const u = db.prepare('SELECT * FROM users WHERE id = ?').get(m.user_id);
      return { ...m, user: u ? publicUser(u, viewerId) : null };
    }),
    memberCount: members.length,
  };
}

function roomLiveState(roomId, viewerId) {
  const row = db.prepare('SELECT * FROM rooms WHERE id = ?').get(roomId);
  if (!row) return null;
  const details = roomPayload(row, viewerId);
  const messages = db.prepare('SELECT * FROM room_messages WHERE room_id = ? ORDER BY id DESC LIMIT 30').all(roomId).reverse();
  const polls = db.prepare('SELECT * FROM room_polls WHERE room_id = ? ORDER BY id DESC').all(roomId);
  const watch = db.prepare('SELECT * FROM watch_sessions WHERE room_id = ? ORDER BY created_at DESC LIMIT 1').get(roomId);
  const call = roomCalls.get(roomId) || null;
  const callView = call
    ? {
        id: call.id,
        hostId: call.hostId,
        startedAt: call.startedAt,
        participants: [...call.participants].map((uid) => publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(uid), viewerId)).filter(Boolean),
        hands: callHands(call),
        media: callMedia(call),
        invites: [...call.invites.keys()],
      }
    : null;
  const messagesWithUsers = messages.map((m) => {
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(m.user_id);
    return { ...m, user: u ? publicUser(u, viewerId) : null };
  });
  return {
    ...details,
    messages: messagesWithUsers,
    polls: polls.map((p) => ({ ...p, options: parseJSON(p.options, []) })),
    watch: watch
      ? { ...watch, media_url: watch.media_url, media_title: watch.media_title, media_kind: watch.media_kind, rights: watch.rights }
      : null,
    call: callView,
    isMember: !!db.prepare('SELECT 1 FROM room_members WHERE room_id = ? AND user_id = ?').get(roomId, viewerId),
  };
}

function messageView(row, viewerId) {
  if (!row) return null;
  const sender = db.prepare('SELECT * FROM users WHERE id = ?').get(row.sender_id);
  const reactions = db
    .prepare('SELECT emoji, user_id FROM message_reactions WHERE message_id = ? ORDER BY created_at')
    .all(row.id)
    .reduce((acc, r) => {
      acc[r.emoji] = acc[r.emoji] || [];
      acc[r.emoji].push(r.user_id);
      return acc;
    }, {});
  return {
    ...row,
    mine: row.sender_id === viewerId,
    user: sender ? publicUser(sender, viewerId) : null,
    reactions,
    moderated: !!row.moderated,
  };
}

function conversationView(convId, viewerId) {
  const conv = db.prepare('SELECT * FROM conversations WHERE id = ?').get(convId);
  if (!conv) return null;
  const members = db.prepare('SELECT user_id FROM conversation_members WHERE conversation_id = ?').all(convId);
  const peerId = members.find((m) => m.user_id !== viewerId)?.user_id;
  const peer = peerId ? db.prepare('SELECT * FROM users WHERE id = ?').get(peerId) : null;
  const messages = db
    .prepare('SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 100')
    .all(convId)
    .reverse()
    .map((m) => messageView(m, viewerId));
  const unread = db
    .prepare(
      `SELECT COUNT(*) AS n FROM messages m
       WHERE m.conversation_id = ? AND m.sender_id != ?
         AND NOT EXISTS (SELECT 1 FROM message_reads r WHERE r.message_id = m.id AND r.user_id = ?)`
    )
    .get(convId, viewerId, viewerId).n;
  return {
    ...conv,
    peer: peer ? publicUser(peer, viewerId) : null,
    peerId,
    messages,
    unread,
    requestStatus: conv.request_status || 'accepted',
  };
}

function conversationList(viewerId) {
  const rows = db
    .prepare(
      `SELECT c.* FROM conversations c
       JOIN conversation_members m ON m.conversation_id = c.id AND m.user_id = ?
       ORDER BY c.last_message_at DESC`
    )
    .all(viewerId);
  return rows.map((conv) => {
    const view = conversationView(conv.id, viewerId);
    if (!view) return null;
    return view;
  }).filter(Boolean);
}

function createOrGetConversation(peerId, me) {
  if (peerId === me.id) return null;
  if (db.prepare('SELECT 1 FROM blocked_users WHERE blocker_id=? AND blocked_id=?').get(me.id, peerId) ||
      db.prepare('SELECT 1 FROM blocked_users WHERE blocker_id=? AND blocked_id=?').get(peerId, me.id)) {
    return { error: 'BLOCKED' };
  }
  const existing = db
    .prepare(
      `SELECT c.* FROM conversations c
       JOIN conversation_members m1 ON m1.conversation_id = c.id AND m1.user_id = ?
       JOIN conversation_members m2 ON m2.conversation_id = c.id AND m2.user_id = ?
       WHERE c.type = 'direct' AND c.direct_peer = ?
       LIMIT 1`
    )
    .get(me.id, peerId, peerId);
  if (existing) return { conversation: existing };
  const id = uid();
  const requestStatus = canMessage(db, me.id, peerId) ? 'accepted' : 'pending';
  db.prepare(
    `INSERT INTO conversations (id, type, title, participant_ids, created_by, created_at, last_message_at, direct_peer, request_status)
     VALUES (?, 'direct', NULL, ?, ?, ?, ?, ?, ?)`
  ).run(id, JSON.stringify([me.id, peerId]), me.id, now(), now(), peerId, requestStatus);
  db.prepare('INSERT INTO conversation_members (conversation_id, user_id, joined_at) VALUES (?, ?, ?)').run(id, me.id, now());
  db.prepare('INSERT INTO conversation_members (conversation_id, user_id, joined_at) VALUES (?, ?, ?)').run(id, peerId, now());
  return { conversation: db.prepare('SELECT * FROM conversations WHERE id = ?').get(id) };
}

function insertMessage({ conversationId, senderId, body = '', type = 'text', fileUrl = null, replyTo = null, moderationOverride = null, clientId = null }) {
  const conv = db.prepare('SELECT * FROM conversations WHERE id = ?').get(conversationId);
  if (!conv) throw new Error('CONVERSATION_NOT_FOUND');
  const members = db.prepare('SELECT 1 FROM conversation_members WHERE conversation_id = ? AND user_id = ?').get(conversationId, senderId);
  if (!members) throw new Error('NOT_A_MEMBER');
  const text = cleanString(body, 4000);
  const mod = moderationOverride || moderation(text, type);
  const recentRows = db.prepare('SELECT body, created_at FROM messages WHERE conversation_id=? ORDER BY created_at DESC LIMIT 5').all(conversationId);
  const spam = aiSpamScore({ text, urlCount: (text.match(/https?:\/\//g) || []).length, previousMessages: recentRows, now: now() });
  if (spam.flagged) throw Object.assign(new Error('Spam detected'), { code: 'SPAM', status: 400 });
  const id = uid();
  db.prepare(
    `INSERT INTO messages (id, conversation_id, sender_id, body, type, reply_to, file_url, file_name, mime, duration, created_at, moderated)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    conversationId,
    senderId,
    type === 'text' ? text : '',
    type,
    replyTo,
    fileUrl,
    type === 'file' ? cleanString(body, 200) : null,
    type === 'text' ? 'text/plain' : null,
    type === 'voice' ? Number(body) || null : null,
    now(),
    mod.action === 'hide' ? 1 : 0
  );
  db.prepare('UPDATE conversations SET last_message_at = ? WHERE id = ?').run(now(), conversationId);
  const row = db.prepare('SELECT * FROM messages WHERE id = ?').get(id);
  return { message: messageView(row, senderId), moderation: mod, spam };
}

function publishMessage(conversationId, message, extra = {}) {
  const payload = { type: 'message:new', conversationId, message, ...extra };
  publishToConversation(conversationId, payload);
  return payload;
}

/* ------------------------------------------------------------------ */
/* REST: auth                                                          */
/* ------------------------------------------------------------------ */

app.post('/api/auth/register', ah((req, res) => {
  const username = cleanString(req.body?.username, 24);
  const email = cleanEmail(req.body?.email);
  const password = String(req.body?.password || '');
  const displayName = cleanString(req.body?.displayName || req.body?.display_name, 40) || username;
  const age = Number(req.body?.age);
  const country = cleanString(req.body?.country || 'US', 2).toUpperCase();
  const gender = cleanString(req.body?.gender || 'any', 20) || 'any';

  if (!validUsername(username)) return bad(res, 400, 'Username must be 3–24 characters: letters, numbers, dots, dashes or underscores.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return bad(res, 400, 'Enter a valid email address.');
  if (password.length < 8) return bad(res, 400, 'Password must be at least 8 characters.');
  if (!Number.isFinite(age) || age < 13 || age > 120) return bad(res, 400, 'Enter your age (13–120).');
  if (db.prepare('SELECT 1 FROM users WHERE username = ? OR email = ?').get(username, email)) {
    return bad(res, 409, 'That username or email is already taken.', 'TAKEN');
  }

  const languages = cleanLanguages(req.body?.languages);
  const interests = cleanInterests(req.body?.interests);
  const id = uid();
  const nowIso = now();
  db.prepare(
    `INSERT INTO users (id, username, email, password_hash, display_name, bio, age, country, gender, languages, interests, avatar_color, avatar_emoji, theme, privacy, prefs, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    username,
    email,
    hashPassword(password).hash,
    displayName,
    cleanString(req.body?.bio, 500),
    age,
    country,
    gender,
    JSON.stringify(languages),
    JSON.stringify(interests),
    cleanString(req.body?.avatarColor, 20) || '#8b5cf6',
    cleanString(req.body?.avatarEmoji, 8) || '✨',
    cleanString(req.body?.theme, 40) || 'nebula',
    JSON.stringify({
      age: req.body?.privacy?.age !== false,
      country: req.body?.privacy?.country !== false,
      languages: req.body?.privacy?.languages !== false,
      interests: req.body?.privacy?.interests !== false,
      bio: req.body?.privacy?.bio !== false,
      online: true,
      contacts: req.body?.privacy?.contacts || 'friends',
    }),
    JSON.stringify({
      gender,
      countries: [],
      languages: [],
      interests: [],
      ageMin: 18,
      ageMax: 99,
      voiceOnly: !!req.body?.voiceOnly,
      reconnect: !!req.body?.reconnect,
    }),
    nowIso
  );
  const privateInterests = Array.isArray(req.body?.privateInterests)
    ? req.body.privateInterests.map((i) => cleanString(i, 40)).filter(Boolean).slice(0, 10)
    : [];
  for (const interest of privateInterests) {
    if (interest) db.prepare('INSERT INTO private_interests (user_id, interest, created_at) VALUES (?, ?, ?)').run(id, interest, nowIso);
  }
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)').run(
    token,
    id,
    now(),
    new Date(Date.now() + SESSION_TTL_DAYS * 86400000).toISOString()
  );
  const fresh = db.prepare('SELECT * FROM users WHERE id=?').get(id);
  res.setHeader('Set-Cookie', `sonder_session=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${SESSION_TTL_DAYS * 86400000}`);
  return res.status(201).json({ user: publicUser(fresh, fresh.id), token });
}));

app.post('/api/auth/login', ah((req, res) => {
  const login = cleanString(req.body?.username || req.body?.email, 254).toLowerCase();
  const password = String(req.body?.password || '');
  const row = db.prepare('SELECT * FROM users WHERE (username = ? OR email = ?) AND banned = 0').get(login, login);
  if (!row || !verifyPassword(password, row.password_hash)) return bad(res, 401, 'Incorrect username/email or password.', 'INVALID_CREDENTIALS');
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)').run(
    token,
    row.id,
    now(),
    new Date(Date.now() + SESSION_TTL_DAYS * 86400000).toISOString()
  );
  res.cookie?.('sonder_session', token, { httpOnly: true, sameSite: 'lax', maxAge: SESSION_TTL_DAYS * 86400000 });
  res.setHeader('Set-Cookie', `sonder_session=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${SESSION_TTL_DAYS * 86400000}`);
  setOnline(row, true);
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(row.id);
  return res.json({ user: publicUser(u, row.id), token });
}));

app.post('/api/auth/logout', (req, res) => {
  const token = tokenFrom(req);
  if (token) db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
  res.setHeader('Set-Cookie', 'sonder_session=; HttpOnly; Path=/; Max-Age=0');
  res.json({ ok: true });
});

app.get('/api/auth/me', requireUser, (req, res) => {
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  const u = publicUser(row, row.id);
  u.isMinor = Number(row.age) < 18;
  u.compatibility = null;
  res.json({ user: u });
});

app.patch('/api/auth/me', requireUser, (req, res) => {
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  const displayName = cleanString(req.body?.displayName, 40) || row.display_name;
  const bio = cleanString(req.body?.bio, 500);
  const age = req.body?.age == null ? row.age : Number(req.body?.age);
  const country = cleanString(req.body?.country, 2).toUpperCase() || row.country;
  const gender = cleanString(req.body?.gender, 20) || row.gender;
  if (!Number.isFinite(age) || age < 13 || age > 120) return bad(res, 400, 'Enter a valid age.');
  const languages = cleanLanguages(req.body?.languages ?? parseJSON(row.languages, []));
  const interests = cleanInterests(req.body?.interests ?? parseJSON(row.interests, []));
  const privacy = {
    age: req.body?.privacy?.age !== false,
    country: req.body?.privacy?.country !== false,
    languages: req.body?.privacy?.languages !== false,
    interests: req.body?.privacy?.interests !== false,
    bio: req.body?.privacy?.bio !== false,
    online: req.body?.privacy?.online !== false,
    contacts: req.body?.privacy?.contacts || 'friends',
  };
  const prefs = {
    gender: cleanString(req.body?.prefs?.gender || row.gender, 20),
    countries: Array.isArray(req.body?.prefs?.countries) ? req.body.prefs.countries.map((c) => cleanString(c, 2).toUpperCase()).filter(Boolean).slice(0, 10) : parseJSON(row.prefs, {}).countries || [],
    languages: Array.isArray(req.body?.prefs?.languages) ? req.body.prefs.languages.map((l) => cleanString(l, 40)).filter(Boolean).slice(0, 10) : parseJSON(row.prefs, {}).languages || [],
    interests: Array.isArray(req.body?.prefs?.interests) ? req.body.prefs.interests.map((i) => cleanString(i, 40)).filter(Boolean).slice(0, 10) : parseJSON(row.prefs, {}).interests || [],
    ageMin: req.body?.prefs?.ageMin == null ? 18 : Number(req.body.prefs.ageMin),
    ageMax: req.body?.prefs?.ageMax == null ? 99 : Number(req.body.prefs.ageMax),
    voiceOnly: !!req.body?.prefs?.voiceOnly,
    reconnect: req.body?.prefs?.reconnect !== false,
  };
  if (prefs.ageMin < 13 || prefs.ageMax > 120 || prefs.ageMin > prefs.ageMax) return bad(res, 400, 'Invalid age range.');
  const privateInterests = Array.isArray(req.body?.privateInterests) ? req.body.privateInterests.map((i) => cleanString(i, 40)).filter(Boolean).slice(0, 10) : parseJSON(row.private_interests, []);
  db.prepare(
    `UPDATE users SET display_name=?, bio=?, age=?, country=?, gender=?, languages=?, interests=?, avatar_color=?, avatar_emoji=?, theme=?, privacy=?, prefs=? WHERE id=?`
  ).run(
    displayName,
    bio,
    age,
    country,
    gender,
    JSON.stringify(languages),
    JSON.stringify(interests),
    cleanString(req.body?.avatarColor, 20) || row.avatar_color,
    cleanString(req.body?.avatarEmoji, 8) || row.avatar_emoji,
    cleanString(req.body?.theme, 40) || row.theme,
    JSON.stringify(privacy),
    JSON.stringify(prefs),
    row.id
  );
  for (const interest of privateInterests) {
    db.prepare('INSERT OR IGNORE INTO private_interests (user_id, interest, created_at) VALUES (?, ?, ?)').run(row.id, interest, now());
  }
  const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(row.id);
  const u = publicUser(updated, updated.id);
  u.isMinor = Number(updated.age) < 18;
  res.json({ user: u });
});

/* ------------------------------------------------------------------ */
/* REST: discovery / profiles / social                                 */
/* ------------------------------------------------------------------ */

app.get('/api/discovery', requireUser, (req, res) => {
  const me = req.user;
  const mode = cleanString(req.query.mode, 20) || 'online';
  const limit = clamp(Number(req.query.limit) || 18, 1, 50);
  const offset = clamp(Number(req.query.offset) || 0, 0, 1000);
  const q = cleanString(req.query.q, 80);
  const country = cleanString(req.query.country, 2).toUpperCase();
  const language = cleanString(req.query.language, 40);
  const interest = cleanString(req.query.interest, 40);
  const onlineOnly = req.query.online !== '0';
  const minAge = req.query.minAge == null ? null : Number(req.query.minAge);
  const maxAge = req.query.maxAge == null ? null : Number(req.query.maxAge);
  const gender = cleanString(req.query.gender, 20);

  let rows = db
    .prepare('SELECT * FROM users WHERE banned = 0 AND id != ?')
    .all(me.id);
  rows = rows.filter((u) => {
    if (onlineOnly && !u.is_online) return false;
    if (country && u.country !== country) return false;
    if (language && !parseJSON(u.languages, []).some((l) => l.toLowerCase() === language.toLowerCase())) return false;
    if (interest && !parseJSON(u.interests, []).some((i) => i.toLowerCase() === interest.toLowerCase())) return false;
    if (minAge != null && Number(u.age) < minAge) return false;
    if (maxAge != null && Number(u.age) > maxAge) return false;
    if (gender && u.gender !== 'any' && u.gender !== gender) return false;
    if (q) {
      const hay = `${u.username} ${u.display_name} ${u.bio} ${parseJSON(u.interests, []).join(' ')}`.toLowerCase();
      if (!hay.includes(q.toLowerCase())) return false;
    }
    if (db.prepare('SELECT 1 FROM blocked_users WHERE (blocker_id=? AND blocked_id=?) OR (blocker_id=? AND blocked_id=?)').get(me.id, u.id, u.id, me.id)) return false;
    return true;
  });

  if (mode === 'online') rows = rows.filter((u) => u.is_online);
  else if (mode === 'recent') rows = rows.filter((u) => u.last_seen && Date.now() - Date.parse(u.last_seen) < 3 * 86400000);
  else if (mode === 'similar') {
    const mine = parseJSON(me.interests, []);
    rows = rows.filter((u) => sharedItems(mine, parseJSON(u.interests, [])).length > 0);
  } else if (mode === 'new') rows.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  else if (mode === 'trending') {
    rows = rows.map((u) => ({ u, score: friendCount(db, u.id) + matchStats(db, u.id) + db.prepare('SELECT COUNT(*) n FROM messages WHERE sender_id=?').get(u.id).n + db.prepare('SELECT COUNT(*) n FROM rooms WHERE host_id=?').get(u.id).n }));
    rows.sort((a, b) => b.score - a.score);
    rows = rows.map((r) => r.u);
  } else if (mode === 'recommended') {
    rows = rows
      .map((u) => ({ u, score: compatibility(me, u).score }))
      .filter((r) => r.score >= 45)
      .sort((a, b) => b.score - a.score)
      .map((r) => r.u);
  } else if (mode === 'countries') rows = rows.sort((a, b) => a.country.localeCompare(b.country));

  const start = offset;
  const page = rows.slice(start, start + limit);
  const users = page.map((u) => profileWithComputed(u, me.id));
  return res.json({ users, mode, hasMore: start + limit < rows.length, total: rows.length });
});

app.get('/api/users/:id', requireUser, (req, res) => {
  const row = db.prepare('SELECT * FROM users WHERE id = ? AND banned = 0').get(req.params.id);
  if (!row) return bad(res, 404, 'User not found.', 'NOT_FOUND');
  const profile = profileWithComputed(row, req.user.id);
  const privateCount = db.prepare('SELECT COUNT(*) n FROM private_interests WHERE user_id = ?').get(row.id).n;
  profile.privateInterestsHidden = privateCount > 0;
  res.json({ user: profile });
});

app.post('/api/users/:id/follow', requireUser, (req, res) => {
  const target = db.prepare('SELECT * FROM users WHERE id = ? AND banned = 0').get(req.params.id);
  if (!target) return bad(res, 404, 'User not found.');
  if (target.id === req.user.id) return bad(res, 400, 'You cannot follow yourself.');
  if (db.prepare('SELECT 1 FROM blocked_users WHERE (blocker_id=? AND blocked_id=?) OR (blocker_id=? AND blocked_id=?)').get(req.user.id, target.id, target.id, req.user.id)) {
    return bad(res, 403, 'You cannot follow this user.');
  }
  const info = db.prepare('INSERT OR IGNORE INTO follows (follower_id, followee_id, created_at) VALUES (?, ?, ?)').run(req.user.id, target.id, now());
  if (info.changes) notify(target.id, { type: 'follow', title: 'New follower', body: `${req.user.username} started following you.`, refType: 'user', refId: target.id, link: `/profile/${target.id}` });
  return res.json({ following: true });
});

app.delete('/api/users/:id/follow', requireUser, (req, res) => {
  db.prepare('DELETE FROM follows WHERE follower_id = ? AND followee_id = ?').run(req.user.id, req.params.id);
  res.json({ following: false });
});

app.post('/api/friends/request', requireUser, (req, res) => {
  const target = db.prepare('SELECT * FROM users WHERE id = ? AND banned = 0').get(req.body?.userId);
  if (!target) return bad(res, 404, 'User not found.');
  if (target.id === req.user.id) return bad(res, 400, 'You cannot friend yourself.');
  if (db.prepare('SELECT 1 FROM blocked_users WHERE (blocker_id=? AND blocked_id=?) OR (blocker_id=? AND blocked_id=?)').get(req.user.id, target.id, target.id, req.user.id)) {
    return bad(res, 403, 'You cannot friend this user.');
  }
  const existing = db.prepare('SELECT * FROM friendships WHERE (user_id=? AND friend_id=?) OR (user_id=? AND friend_id=?)').get(req.user.id, target.id, target.id, req.user.id);
  if (existing?.status === 'accepted') return bad(res, 409, 'You are already friends.', 'ALREADY_FRIENDS');
  if (existing?.status === 'pending') {
    if (existing.user_id === target.id) return bad(res, 409, 'That user has already sent you a request. Accept it from your requests.', 'REQUEST_EXISTS');
    return bad(res, 409, 'You already sent them a request.', 'REQUEST_EXISTS');
  }
  db.prepare('INSERT INTO friendships (id, user_id, friend_id, status, created_at) VALUES (?, ?, ?, ?, ?)').run(
    uid(), req.user.id, target.id, 'pending', now()
  );
  notify(target.id, { type: 'friend_request', title: 'Friend request', body: `${req.user.username} wants to connect with you.`, refType: 'user', refId: target.id, link: `/friends` });
  return res.json({ status: 'pending' });
});

app.post('/api/friends/:id/accept', requireUser, (req, res) => {
  const requester = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  if (!requester) return bad(res, 404, 'User not found.');
  const row = db.prepare('SELECT * FROM friendships WHERE user_id = ? AND friend_id = ? AND status = ?').get(requester.id, req.user.id, 'pending');
  if (!row) return bad(res, 404, 'No pending request from that user.');
  db.prepare("UPDATE friendships SET status='accepted', responded_at=? WHERE id=?").run(now(), row.id);
  notify(requester.id, { type: 'friend_accept', title: 'You are friends', body: `${req.user.display_name} accepted your friend request.`, refType: 'user', refId: req.user.id, link: `/profile/${req.user.id}` });
  awardAchievements(db, req.user.id);
  return res.json({ status: 'accepted' });
});

app.post('/api/friends/:id/decline', requireUser, (req, res) => {
  const row = db.prepare("SELECT * FROM friendships WHERE user_id=? AND friend_id=? AND status='pending'").get(req.params.id, req.user.id);
  if (!row) return bad(res, 404, 'No pending request from that user.');
  db.prepare("UPDATE friendships SET status='declined', responded_at=? WHERE id=?").run(now(), row.id);
  res.json({ status: 'declined' });
});

app.delete('/api/friends/:id', requireUser, (req, res) => {
  db.prepare('DELETE FROM friendships WHERE (user_id=? AND friend_id=?) OR (user_id=? AND friend_id=?)').run(
    req.user.id, req.params.id, req.params.id, req.user.id
  );
  res.json({ ok: true });
});

app.get('/api/friends', requireUser, (req, res) => {
  const rows = db.prepare('SELECT * FROM friendships WHERE status=? AND (user_id=? OR friend_id=?)').all('accepted', req.user.id, req.user.id);
  const friends = rows.map((r) => {
    const id = r.user_id === req.user.id ? r.friend_id : r.user_id;
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
    return u ? publicUser(u, req.user.id) : null;
  }).filter(Boolean);
  res.json({ friends });
});

app.get('/api/friends/requests', requireUser, (req, res) => {
  const incoming = db.prepare("SELECT * FROM friendships WHERE status='pending' AND friend_id=? ORDER BY created_at DESC").all(req.user.id)
    .map((r) => { const u = db.prepare('SELECT * FROM users WHERE id=?').get(r.user_id); return u ? publicUser(u, req.user.id) : null; }).filter(Boolean);
  const outgoing = db.prepare("SELECT * FROM friendships WHERE status='pending' AND user_id=? ORDER BY created_at DESC").all(req.user.id)
    .map((r) => { const u = db.prepare('SELECT * FROM users WHERE id=?').get(r.friend_id); return u ? publicUser(u, req.user.id) : null; }).filter(Boolean);
  res.json({ incoming, outgoing });
});

app.post('/api/blocks', requireUser, (req, res) => {
  const target = db.prepare('SELECT * FROM users WHERE id = ? AND banned = 0').get(req.body?.userId);
  if (!target) return bad(res, 404, 'User not found.');
  if (target.id === req.user.id) return bad(res, 400, 'You cannot block yourself.');
  db.prepare('INSERT OR IGNORE INTO blocked_users (blocker_id, blocked_id, created_at) VALUES (?, ?, ?)').run(req.user.id, target.id, now());
  db.prepare('DELETE FROM friendships WHERE (user_id=? AND friend_id=?) OR (user_id=? AND friend_id=?)').run(req.user.id, target.id, target.id, req.user.id);
  db.prepare("UPDATE conversations SET request_status='blocked' WHERE type='direct' AND (direct_peer=? OR direct_peer=?)").run(req.user.id, target.id);
  notify(target.id, { type: 'blocked', title: 'You were blocked', body: 'Someone blocked your account.', refType: 'user', refId: target.id, link: '/settings' });
  res.json({ blocked: true });
});

app.delete('/api/blocks/:id', requireUser, (req, res) => {
  db.prepare('DELETE FROM blocked_users WHERE blocker_id=? AND blocked_id=?').run(req.user.id, req.params.id);
  res.json({ blocked: false });
});

app.get('/api/blocks', requireUser, (req, res) => {
  const rows = db.prepare('SELECT blocked_id FROM blocked_users WHERE blocker_id=?').all(req.user.id);
  res.json({ blockedIds: rows.map((r) => r.blocked_id) });
});

/* ------------------------------------------------------------------ */
/* REST: conversations / messages                                      */
/* ------------------------------------------------------------------ */

app.post('/api/conversations', requireUser, (req, res) => {
  const peerId = cleanString(req.body?.peerId, 40);
  const peer = db.prepare('SELECT * FROM users WHERE id = ? AND banned = 0').get(peerId);
  if (!peer) return bad(res, 404, 'User not found.');
  const result = createOrGetConversation(peer.id, req.user);
  if (result.error) return bad(res, 403, 'You cannot message this user.', 'BLOCKED');
  const view = conversationView(result.conversation.id, req.user.id);
  return res.status(201).json({ conversation: view });
});

app.get('/api/conversations', requireUser, (req, res) => {
  res.json({ conversations: conversationList(req.user.id) });
});

app.get('/api/conversations/:id', requireUser, (req, res) => {
  const conv = db.prepare('SELECT * FROM conversations WHERE id = ?').get(req.params.id);
  if (!conv || !db.prepare('SELECT 1 FROM conversation_members WHERE conversation_id=? AND user_id=?').get(conv.id, req.user.id)) {
    return bad(res, 404, 'Conversation not found.', 'NOT_FOUND');
  }
  res.json({ conversation: conversationView(conv.id, req.user.id) });
});

app.post('/api/conversations/:id/messages', requireUser, (req, res) => {
  const conv = db.prepare('SELECT * FROM conversations WHERE id = ?').get(req.params.id);
  if (!conv || !db.prepare('SELECT 1 FROM conversation_members WHERE conversation_id=? AND user_id=?').get(conv.id, req.user.id)) {
    return bad(res, 404, 'Conversation not found.', 'NOT_FOUND');
  }
  if (conv.request_status === 'blocked') return bad(res, 403, 'This conversation is blocked.');
  try {
    const { message, moderation: mod, spam } = insertMessage({
      conversationId: conv.id,
      senderId: req.user.id,
      body: req.body?.body,
      type: cleanString(req.body?.type, 20) || 'text',
      fileUrl: cleanString(req.body?.fileUrl, 500) || null,
      replyTo: cleanString(req.body?.replyTo, 40) || null,
      moderationOverride: null,
    });
    if (mod?.action === 'hide') return bad(res, 400, 'That message was blocked by moderation.', 'MODERATED');
    notify(
      conv.direct_peer && conv.direct_peer !== req.user.id ? conv.direct_peer : db.prepare('SELECT user_id FROM conversation_members WHERE conversation_id=? AND user_id!=? LIMIT 1').get(conv.id, req.user.id)?.user_id,
      { type: 'message', title: 'New message', body: moderation?.action === 'flag' ? 'A message was flagged for review.' : 'You have a new message.', refType: 'conversation', refId: conv.id, link: `/messages/${conv.id}` }
    );
    publishMessage(conv.id, message, { clientId: req.body?.clientId || null });
    if (spam.flagged) awardAchievements(db, req.user.id);
    return res.status(201).json({ message });
  } catch (err) {
    if (err.code === 'SPAM') return bad(res, 400, 'Message blocked by spam check.', 'SPAM');
    if (err.code === 'NOT_A_MEMBER') return bad(res, 403, 'You are not in this conversation.');
    throw err;
  }
});

app.patch('/api/messages/:id', requireUser, (req, res) => {
  const msg = db.prepare('SELECT * FROM messages WHERE id = ?').get(req.params.id);
  if (!msg || msg.sender_id !== req.user.id) return bad(res, 403, 'You can only edit your own messages.');
  if (msg.deleted_at) return bad(res, 400, 'Message was deleted.');
  if (msg.edited_at && Date.now() - Date.parse(msg.edited_at) > 15 * 60000) return bad(res, 400, 'Edit window expired (15 minutes).');
  const body = cleanString(req.body?.body, 4000);
  if (!body) return bad(res, 400, 'Message cannot be empty.');
  const mod = moderation(body, 'text');
  if (mod.action === 'hide') return bad(res, 400, 'That message was blocked by moderation.', 'MODERATED');
  db.prepare("UPDATE messages SET body=?, edited_at=?, moderated=? WHERE id=?").run(body, now(), mod.action === 'hide' ? 1 : 0, msg.id);
  const view = messageView(db.prepare('SELECT * FROM messages WHERE id=?').get(msg.id), req.user.id);
  publishToConversation(msg.conversation_id, { type: 'message:updated', message: view });
  res.json({ message: view });
});

app.delete('/api/messages/:id', requireUser, (req, res) => {
  const msg = db.prepare('SELECT * FROM messages WHERE id = ?').get(req.params.id);
  if (!msg || msg.sender_id !== req.user.id) return bad(res, 403, 'You can only delete your own messages.');
  if (msg.deleted_at) return bad(res, 400, 'Already deleted.');
  if (Date.now() - Date.parse(msg.created_at) > 24 * 3600000) return bad(res, 400, 'Delete window expired (24 hours).');
  db.prepare("UPDATE messages SET body='[deleted]', deleted_at=?, moderated=0 WHERE id=?").run(now(), msg.id);
  const view = messageView(db.prepare('SELECT * FROM messages WHERE id=?').get(msg.id), req.user.id);
  publishToConversation(msg.conversation_id, { type: 'message:deleted', message: view });
  res.json({ message: view });
});

app.post('/api/messages/:id/reactions', requireUser, (req, res) => {
  const msg = db.prepare('SELECT * FROM messages WHERE id = ?').get(req.params.id);
  if (!msg) return bad(res, 404, 'Message not found.');
  if (!db.prepare('SELECT 1 FROM conversation_members WHERE conversation_id=? AND user_id=?').get(msg.conversation_id, req.user.id)) {
    return bad(res, 403, 'You are not part of this conversation.');
  }
  const emoji = cleanString(req.body?.emoji, 16);
  if (!emoji) return bad(res, 400, 'Emoji required.');
  db.prepare('INSERT OR IGNORE INTO message_reactions (message_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)').run(msg.id, req.user.id, emoji, now());
  const view = messageView(db.prepare('SELECT * FROM messages WHERE id=?').get(msg.id), req.user.id);
  publishToConversation(msg.conversation_id, { type: 'message:reaction', message: view });
  res.json({ message: view });
});

app.post('/api/conversations/:id/read', requireUser, (req, res) => {
  const conv = db.prepare('SELECT * FROM conversations WHERE id = ?').get(req.params.id);
  if (!conv || !db.prepare('SELECT 1 FROM conversation_members WHERE conversation_id=? AND user_id=?').get(conv.id, req.user.id)) {
    return bad(res, 404, 'Conversation not found.', 'NOT_FOUND');
  }
  const msgs = db.prepare('SELECT id FROM messages WHERE conversation_id=? AND sender_id != ? ORDER BY created_at DESC').all(conv.id, req.user.id);
  const stamp = now();
  const mark = db.prepare('INSERT OR REPLACE INTO message_reads (message_id, user_id, read_at) VALUES (?, ?, ?)');
  for (const m of msgs) mark.run(m.id, req.user.id, stamp);
  publishToConversation(conv.id, { type: 'messages:read', userId: req.user.id, conversationId: conv.id, readAt: stamp });
  res.json({ ok: true, readAt: stamp });
});

app.get('/api/messages/search', requireUser, (req, res) => {
  const q = cleanString(req.query.q, 100);
  if (q.length < 2) return res.json({ results: [] });
  const rows = db
    .prepare(
      `SELECT m.* FROM messages m
       JOIN conversation_members cm ON cm.conversation_id = m.conversation_id AND cm.user_id = ?
       WHERE m.body LIKE ? AND m.deleted_at IS NULL
       ORDER BY m.created_at DESC LIMIT 50`
    )
    .all(req.user.id, `%${q}%`);
  const results = rows.map((m) => ({ ...messageView(m, req.user.id), conversationId: m.conversation_id }));
  res.json({ results });
});

app.post('/api/conversations/:id/accept', requireUser, (req, res) => {
  const conv = db.prepare('SELECT * FROM conversations WHERE id = ?').get(req.params.id);
  if (!conv || !db.prepare('SELECT 1 FROM conversation_members WHERE conversation_id=? AND user_id=?').get(conv.id, req.user.id)) {
    return bad(res, 404, 'Conversation not found.', 'NOT_FOUND');
  }
  if (conv.request_status !== 'pending') return bad(res, 409, 'This conversation is not a message request.');
  db.prepare("UPDATE conversations SET request_status='accepted' WHERE id=?").run(conv.id);
  notify(conv.direct_peer, { type: 'message_accepted', title: 'Message request accepted', body: 'You can now message each other.', refType: 'conversation', refId: conv.id, link: `/messages/${conv.id}` });
  res.json({ conversation: conversationView(conv.id, req.user.id) });
});

/* ------------------------------------------------------------------ */
/* REST: uploads                                                       */
/* ------------------------------------------------------------------ */

const ALLOWED_UPLOADS = new Set([
  'image/png', 'image/jpeg', 'image/webp', 'image/gif',
  'audio/webm', 'audio/ogg', 'audio/mp4',
  'video/mp4', 'video/webm',
]);

app.post('/api/upload', requireUser, (req, res) => {
  const dataUrl = cleanString(req.body?.dataUrl, 9_000_000);
  const match = /^data:([a-z]+[\w.+-]*\/[a-z0-9.+-]+);base64,(.+)$/i.exec(dataUrl);
  if (!match) return bad(res, 400, 'Invalid file data.', 'BAD_FILE');
  const mime = match[1].toLowerCase();
  if (!ALLOWED_UPLOADS.has(mime)) return bad(res, 415, 'That file type is not allowed.', 'BAD_FILE');
  const buffer = Buffer.from(match[2], 'base64');
  if (!buffer.length || buffer.length > 8 * 1024 * 1024) return bad(res, 413, 'File must be between 1 byte and 8 MB.', 'FILE_TOO_LARGE');
  const ext = mime === 'image/png' ? 'png' : mime === 'image/jpeg' ? 'jpg' : mime === 'image/webp' ? 'webp' : mime === 'image/gif' ? 'gif' : mime === 'audio/ogg' ? 'ogg' : mime === 'audio/mp4' ? 'm4a' : mime === 'video/mp4' ? 'mp4' : mime === 'audio/webm' || mime === 'video/webm' ? 'webm' : 'bin';
  const file = `${crypto.randomUUID()}.${ext}`;
  fs.writeFileSync(path.join(UPLOAD_DIR, file), buffer);
  res.status(201).json({ url: `/uploads/${file}`, mime, size: buffer.length, name: cleanString(req.body?.name, 200) || file });
});

const MARKET_CONDITIONS = ['new', 'like_new', 'good', 'fair', 'poor'];
const MARKET_CATEGORIES = [
  'Electronics', 'Fashion', 'Home & living', 'Photography', 'Sports & outdoors',
  'Art & collectibles', 'Other'
];

function marketplaceItemView(row, viewerId, withOrders = false) {
  if (!row) return null;
  const seller = publicUser(db.prepare('SELECT * FROM users WHERE id=?').get(row.seller_id), viewerId);
  const favoriteCount = db.prepare('SELECT COUNT(*) n FROM marketplace_favorites WHERE item_id=?').get(row.id).n;
  const isFavorite = !!db.prepare('SELECT 1 FROM marketplace_favorites WHERE item_id=? AND user_id=?').get(row.id, viewerId);
  let orders = [];
  if (withOrders && viewerId === row.seller_id) {
    orders = db.prepare('SELECT * FROM marketplace_orders WHERE item_id=? ORDER BY created_at DESC').all(row.id);
  }
  return {
    id: row.id,
    sellerId: row.seller_id,
    title: row.title,
    description: row.description,
    price: Number(row.price),
    currency: row.currency || 'USD',
    condition: row.condition,
    category: row.category,
    location: row.location || '',
    imageUrl: row.image_url || '',
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    seller,
    favoriteCount,
    isFavorite,
    isOwner: !!viewerId && viewerId === row.seller_id,
    orders: withOrders ? orders.map((o) => marketplaceOrderView(o, viewerId)) : [],
  };
}

function marketplaceOrderView(order, viewerId) {
  if (!order) return null;
  const item = marketplaceItemView(db.prepare('SELECT * FROM marketplace_items WHERE id=?').get(order.item_id), viewerId, false);
  const buyer = publicUser(db.prepare('SELECT * FROM users WHERE id=?').get(order.buyer_id), viewerId);
  const seller = publicUser(db.prepare('SELECT * FROM users WHERE id=?').get(order.seller_id), viewerId);
  const role = order.buyer_id === viewerId ? 'buyer' : 'seller';
  const canAccept = role === 'seller' && order.status === 'pending';
  const canDecline = role === 'seller' && order.status === 'pending';
  const canCancel = (role === 'buyer' && order.status === 'pending') || (role === 'seller' && ['pending', 'accepted'].includes(order.status));
  return {
    id: order.id,
    itemId: order.item_id,
    buyerId: order.buyer_id,
    sellerId: order.seller_id,
    note: order.note || '',
    amount: Number(order.amount),
    currency: order.currency || 'USD',
    status: order.status,
    role,
    canAccept,
    canDecline,
    canCancel,
    createdAt: order.created_at,
    updatedAt: order.updated_at,
    item,
    buyer,
    seller,
  };
}

app.get('/api/marketplace', requireUser, (req, res) => {
  const status = cleanString(req.query.status, 20) || 'available';
  const allowedStatuses = new Set(['available', 'sold', 'reserved', 'all']);
  if (!allowedStatuses.has(status)) return bad(res, 400, 'Invalid status.', 'BAD_STATUS');
  const mine = req.query.mine === '1' || req.query.mine === 'true';
  const category = cleanString(req.query.category, 40);
  const condition = cleanString(req.query.condition, 20);
  const q = cleanString(req.query.q, 100);
  const minPrice = Number(req.query.minPrice || req.query.min_price || 0);
  const maxPrice = Number(req.query.maxPrice || req.query.max_price || 0);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 30));
  const offset = Math.max(0, Number(req.query.offset) || 0);
  const where = [];
  const params = [];
  if (mine) {
    where.push('i.seller_id = ?');
    params.push(req.user.id);
  } else if (status !== 'all') {
    where.push('i.status = ?');
    params.push(status);
  }
  if (category) { where.push('i.category = ?'); params.push(category); }
  if (condition) { where.push('i.condition = ?'); params.push(condition); }
  if (q) {
    where.push('(i.title LIKE ? OR i.description LIKE ? OR i.location LIKE ?)');
    const like = `%${q}%`;
    params.push(like, like, like);
  }
  if (Number.isFinite(minPrice) && minPrice > 0) { where.push('i.price >= ?'); params.push(minPrice); }
  if (Number.isFinite(maxPrice) && maxPrice > 0) { where.push('i.price <= ?'); params.push(maxPrice); }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const rows = db.prepare(`
    SELECT i.* FROM marketplace_items i
    ${whereSql}
    ORDER BY i.created_at DESC
    LIMIT ? OFFSET ?
  `).all(...params, limit, offset);
  const items = rows.map((row) => marketplaceItemView(row, req.user.id));
  res.json({ items, count: items.length, limit, offset });
});

app.get('/api/marketplace/orders', requireUser, (req, res) => {
  const rows = db.prepare(`
    SELECT * FROM marketplace_orders
    WHERE buyer_id=? OR seller_id=?
    ORDER BY created_at DESC
    LIMIT 100
  `).all(req.user.id, req.user.id);
  res.json({ orders: rows.map((o) => marketplaceOrderView(o, req.user.id)), count: rows.length });
});

app.get('/api/marketplace/:id', requireUser, (req, res) => {
  const row = db.prepare('SELECT * FROM marketplace_items WHERE id=?').get(req.params.id);
  if (!row) return bad(res, 404, 'Listing not found.', 'NOT_FOUND');
  const item = marketplaceItemView(row, req.user.id, req.user.id === row.seller_id);
  res.json({ item });
});

app.post('/api/marketplace', requireUser, (req, res) => {
  const title = cleanString(req.body?.title, 120);
  if (title.length < 2) return bad(res, 400, 'Title must be at least 2 characters.', 'TITLE_REQUIRED');
  const description = cleanString(req.body?.description, 5000);
  const price = Number(req.body?.price ?? req.body?.amount);
  if (!Number.isFinite(price) || price <= 0 || price > 1000000) {
    return bad(res, 400, 'Enter a price greater than zero and up to 1,000,000.', 'PRICE_INVALID');
  }
  const condition = cleanString(req.body?.condition, 20).toLowerCase() || 'good';
  if (!MARKET_CONDITIONS.includes(condition)) return bad(res, 400, 'Invalid condition.', 'BAD_CONDITION');
  const category = cleanString(req.body?.category, 40) || 'Other';
  if (!MARKET_CATEGORIES.includes(category)) return bad(res, 400, 'Invalid category.', 'BAD_CATEGORY');
  const currency = cleanString(req.body?.currency, 3).toUpperCase() || 'USD';
  if (!/^[A-Z]{3}$/.test(currency)) return bad(res, 400, 'Currency must be a 3-letter code.', 'BAD_CURRENCY');
  const imageUrl = cleanString(req.body?.imageUrl || req.body?.image_url, 2000);
  if (imageUrl && !isValidMediaUrl(imageUrl)) {
    return bad(res, 400, 'Image URL must be http(s), /uploads/ or a data URI.', 'BAD_IMAGE_URL');
  }
  const id = uid();
  const ts = now();
  db.prepare(`
    INSERT INTO marketplace_items (id, seller_id, title, description, price, currency, condition, category, location, image_url, status, created_at, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?, 'available', ?, ?)
  `).run(
    id, req.user.id, title, description, price, currency, condition, category,
    cleanString(req.body?.location, 100), imageUrl || null, ts, ts
  );
  const row = db.prepare('SELECT * FROM marketplace_items WHERE id=?').get(id);
  res.status(201).json({ item: marketplaceItemView(row, req.user.id) });
});

app.post('/api/marketplace/:id/favorite', requireUser, (req, res) => {
  const row = db.prepare('SELECT * FROM marketplace_items WHERE id=?').get(req.params.id);
  if (!row) return bad(res, 404, 'Listing not found.', 'NOT_FOUND');
  const unlike = req.body?.favorite === false || req.body?.unlike === true;
  if (unlike) {
    db.prepare('DELETE FROM marketplace_favorites WHERE item_id=? AND user_id=?').run(row.id, req.user.id);
  } else {
    db.prepare('INSERT OR IGNORE INTO marketplace_favorites (item_id, user_id, created_at) VALUES (?,?,?)').run(row.id, req.user.id, now());
  }
  const count = db.prepare('SELECT COUNT(*) n FROM marketplace_favorites WHERE item_id=?').get(row.id).n;
  const isFavorite = !!db.prepare('SELECT 1 FROM marketplace_favorites WHERE item_id=? AND user_id=?').get(row.id, req.user.id);
  res.json({ favorite: isFavorite, favoriteCount: count });
});

app.post('/api/marketplace/:id/order', requireUser, (req, res) => {
  const item = db.prepare('SELECT * FROM marketplace_items WHERE id=?').get(req.params.id);
  if (!item) return bad(res, 404, 'Listing not found.', 'NOT_FOUND');
  if (item.seller_id === req.user.id) return bad(res, 400, 'You cannot order your own listing.', 'SELF_ORDER');
  if (item.status !== 'available') return bad(res, 409, 'This item is no longer available.', 'NOT_AVAILABLE');
  const existing = db.prepare("SELECT id FROM marketplace_orders WHERE item_id=? AND buyer_id=? AND status IN ('pending','accepted') LIMIT 1").get(item.id, req.user.id);
  if (existing) return bad(res, 409, 'You already have a pending order for this item.', 'DUPLICATE_ORDER');
  const note = cleanString(req.body?.note, 1000);
  const ts = now();
  const id = uid();
  db.prepare(`
    INSERT INTO marketplace_orders (id, item_id, buyer_id, seller_id, note, amount, currency, status, created_at, updated_at)
    VALUES (?,?,?,?,?,?,?, 'pending', ?, ?)
  `).run(id, item.id, req.user.id, item.seller_id, note, Number(item.price), item.currency || 'USD', ts, ts);
  db.prepare("UPDATE marketplace_items SET status='reserved', updated_at=? WHERE id=?").run(ts, item.id);
  const order = db.prepare('SELECT * FROM marketplace_orders WHERE id=?').get(id);
  notify(item.seller_id, {
    type: 'marketplace_order',
    title: 'New order request',
    body: `${req.user.displayName || 'Someone'} wants “${item.title}”.`,
    link: '/marketplace'
  });
  res.status(201).json({ order: marketplaceOrderView(order, req.user.id) });
});

app.post('/api/marketplace/orders/:id/accept', requireUser, (req, res) => {
  const order = db.prepare('SELECT * FROM marketplace_orders WHERE id=?').get(req.params.id);
  if (!order) return bad(res, 404, 'Order not found.', 'NOT_FOUND');
  if (order.seller_id !== req.user.id) return bad(res, 403, 'Only the seller can accept this order.', 'NOT_SELLER');
  if (order.status !== 'pending') return bad(res, 409, 'This order is no longer pending.', 'BAD_STATUS');
  const ts = now();
  db.prepare("UPDATE marketplace_orders SET status='accepted', updated_at=? WHERE id=?").run(ts, order.id);
  const item = db.prepare('SELECT * FROM marketplace_items WHERE id=?').get(order.item_id);
  if (item) db.prepare("UPDATE marketplace_items SET status='reserved', updated_at=? WHERE id=?").run(ts, item.id);
  const updated = db.prepare('SELECT * FROM marketplace_orders WHERE id=?').get(order.id);
  notify(order.buyer_id, {
    type: 'marketplace_order_accepted',
    title: 'Order accepted',
    body: 'Your seller accepted your order request.',
    link: '/marketplace'
  });
  res.json({ order: marketplaceOrderView(updated, req.user.id) });
});

app.post('/api/marketplace/orders/:id/decline', requireUser, (req, res) => {
  const order = db.prepare('SELECT * FROM marketplace_orders WHERE id=?').get(req.params.id);
  if (!order) return bad(res, 404, 'Order not found.', 'NOT_FOUND');
  if (order.seller_id !== req.user.id) return bad(res, 403, 'Only the seller can decline this order.', 'NOT_SELLER');
  if (order.status !== 'pending') return bad(res, 409, 'This order is no longer pending.', 'BAD_STATUS');
  const ts = now();
  db.prepare("UPDATE marketplace_orders SET status='declined', updated_at=? WHERE id=?").run(ts, order.id);
  const item = db.prepare('SELECT * FROM marketplace_items WHERE id=?').get(order.item_id);
  if (item) db.prepare("UPDATE marketplace_items SET status='available', updated_at=? WHERE id=?").run(ts, item.id);
  notify(order.buyer_id, {
    type: 'marketplace_order_declined',
    title: 'Order declined',
    body: 'The seller declined your order request.',
    link: '/marketplace'
  });
  res.json({ order: marketplaceOrderView(db.prepare('SELECT * FROM marketplace_orders WHERE id=?').get(order.id), req.user.id) });
});

app.post('/api/marketplace/orders/:id/cancel', requireUser, (req, res) => {
  const order = db.prepare('SELECT * FROM marketplace_orders WHERE id=?').get(req.params.id);
  if (!order) return bad(res, 404, 'Order not found.', 'NOT_FOUND');
  const role = order.buyer_id === req.user.id ? 'buyer' : (order.seller_id === req.user.id ? 'seller' : null);
  if (!role) return bad(res, 403, 'You are not part of this order.', 'NOT_PARTICIPANT');
  if (role === 'buyer' && order.status !== 'pending') return bad(res, 409, 'Buyers can only cancel pending orders.', 'BAD_STATUS');
  if (role === 'seller' && !['pending', 'accepted'].includes(order.status)) return bad(res, 409, 'This order cannot be cancelled.', 'BAD_STATUS');
  const ts = now();
  db.prepare("UPDATE marketplace_orders SET status='cancelled', updated_at=? WHERE id=?").run(ts, order.id);
  const item = db.prepare('SELECT * FROM marketplace_items WHERE id=?').get(order.item_id);
  if (item) db.prepare("UPDATE marketplace_items SET status='available', updated_at=? WHERE id=?").run(ts, item.id);
  notify(role === 'buyer' ? order.seller_id : order.buyer_id, {
    type: 'marketplace_order_cancelled',
    title: 'Order cancelled',
    body: 'An order was cancelled.',
    link: '/marketplace'
  });
  res.json({ order: marketplaceOrderView(db.prepare('SELECT * FROM marketplace_orders WHERE id=?').get(order.id), req.user.id) });
});

app.post('/api/marketplace/:id/sell', requireUser, (req, res) => {
  const item = db.prepare('SELECT * FROM marketplace_items WHERE id=?').get(req.params.id);
  if (!item) return bad(res, 404, 'Listing not found.', 'NOT_FOUND');
  if (item.seller_id !== req.user.id) return bad(res, 403, 'Only the seller can mark this item sold.', 'NOT_SELLER');
  const ts = now();
  db.prepare("UPDATE marketplace_items SET status='sold', updated_at=? WHERE id=?").run(ts, item.id);
  db.prepare("UPDATE marketplace_orders SET status='cancelled', updated_at=? WHERE item_id=? AND status='pending'").run(ts, item.id);
  const row = db.prepare('SELECT * FROM marketplace_items WHERE id=?').get(item.id);
  res.json({ item: marketplaceItemView(row, req.user.id) });
});

app.patch('/api/marketplace/:id', requireUser, (req, res) => {
  const item = db.prepare('SELECT * FROM marketplace_items WHERE id=?').get(req.params.id);
  if (!item) return bad(res, 404, 'Listing not found.', 'NOT_FOUND');
  if (item.seller_id !== req.user.id) return bad(res, 403, 'Only the seller can edit this listing.', 'NOT_SELLER');
  const title = req.body?.title == null ? item.title : cleanString(req.body.title, 120);
  if (title.length < 2) return bad(res, 400, 'Title must be at least 2 characters.', 'TITLE_REQUIRED');
  const description = req.body?.description == null ? item.description : cleanString(req.body.description, 5000);
  const price = req.body?.price == null ? item.price : Number(req.body.price);
  if (!Number.isFinite(price) || price <= 0 || price > 1000000) return bad(res, 400, 'Enter a valid price.', 'PRICE_INVALID');
  const condition = req.body?.condition == null ? item.condition : cleanString(req.body.condition, 20).toLowerCase();
  if (!MARKET_CONDITIONS.includes(condition)) return bad(res, 400, 'Invalid condition.', 'BAD_CONDITION');
  const category = req.body?.category == null ? item.category : cleanString(req.body.category, 40);
  if (!MARKET_CATEGORIES.includes(category)) return bad(res, 400, 'Invalid category.', 'BAD_CATEGORY');
  const imageUrl = req.body?.imageUrl == null ? item.image_url : cleanString(req.body.imageUrl, 2000);
  if (imageUrl && !isValidMediaUrl(imageUrl)) return bad(res, 400, 'Invalid image URL.', 'BAD_IMAGE_URL');
  const status = req.body?.status == null ? item.status : cleanString(req.body.status, 20);
  if (!['available', 'reserved', 'sold'].includes(status)) return bad(res, 400, 'Invalid status.', 'BAD_STATUS');
  const ts = now();
  db.prepare(`
    UPDATE marketplace_items
    SET title=?, description=?, price=?, condition=?, category=?, image_url=?, status=?, updated_at=?
    WHERE id=?
  `).run(title, description, price, condition, category, imageUrl || null, status, ts, item.id);
  if (status === 'sold') {
    db.prepare("UPDATE marketplace_orders SET status='cancelled', updated_at=? WHERE item_id=? AND status='pending'").run(ts, item.id);
  }
  const row = db.prepare('SELECT * FROM marketplace_items WHERE id=?').get(item.id);
  res.json({ item: marketplaceItemView(row, req.user.id) });
});

app.delete('/api/marketplace/:id', requireUser, (req, res) => {
  const item = db.prepare('SELECT * FROM marketplace_items WHERE id=?').get(req.params.id);
  if (!item) return bad(res, 404, 'Listing not found.', 'NOT_FOUND');
  if (item.seller_id !== req.user.id) return bad(res, 403, 'Only the seller can delete this listing.', 'NOT_SELLER');
  const ts = now();
  db.prepare("UPDATE marketplace_orders SET status='cancelled', updated_at=? WHERE item_id=? AND status IN ('pending','accepted')").run(ts, item.id);
  db.prepare('DELETE FROM marketplace_favorites WHERE item_id=?').run(item.id);
  db.prepare('DELETE FROM marketplace_items WHERE id=?').run(item.id);
  res.json({ ok: true });
});

/* ------------------------------------------------------------------ */
/* REST: communities, posts, stories                                   */
/* ------------------------------------------------------------------ */

const POST_MEDIA_TYPES = new Set(['image', 'video', 'audio', 'text']);

function inferMediaType(url, hint) {
  const h = cleanString(hint, 20).toLowerCase();
  if (POST_MEDIA_TYPES.has(h)) return h;
  const lower = String(url || '').toLowerCase();
  if (/\.(mp4|webm|mov|m4v)$/.test(lower)) return 'video';
  if (/\.(mp3|ogg|wav|m4a|aac|webm)$/.test(lower)) return 'audio';
  if (/\.(png|jpe?g|gif|webp|avif|bmp|svg)$/.test(lower)) return 'image';
  return 'image';
}

function isValidMediaUrl(url) {
  if (!url) return false;
  if (url.startsWith('data:') || url.startsWith('blob:')) return true;
  return /^https?:\/\//i.test(url) || url.startsWith('/uploads/');
}

function communityView(row, viewerId) {
  if (!row) return null;
  const member = db.prepare('SELECT role, joined_at FROM community_members WHERE community_id=? AND user_id=?').get(row.id, viewerId);
  const memberCount = db.prepare('SELECT COUNT(*) n FROM community_members WHERE community_id=?').get(row.id).n;
  const postCount = db.prepare('SELECT COUNT(*) n FROM posts WHERE community_id=? AND archived=0').get(row.id).n;
  const host = publicUser(db.prepare('SELECT * FROM users WHERE id=?').get(row.created_by), viewerId);
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    topic: row.topic,
    category: row.category,
    visibility: row.visibility,
    avatar_color: row.avatar_color,
    avatar_emoji: row.avatar_emoji,
    member_limit: row.member_limit,
    created_by: row.created_by,
    created_at: row.created_at,
    memberCount,
    member_count: memberCount,
    postCount,
    post_count: postCount,
    isMember: !!member,
    is_member: !!member,
    role: member ? member.role : null,
    joinedAt: member ? member.joined_at : null,
    host,
    avatarColor: row.avatar_color,
    avatarEmoji: row.avatar_emoji,
  };
}

function postView(row, viewerId, includeComments = true) {
  if (!row) return null;
  const comments = includeComments
    ? db.prepare('SELECT c.id, c.body, c.created_at, c.user_id, u.username, u.display_name, u.avatar_color, u.avatar_emoji FROM comments c LEFT JOIN users u ON u.id=c.user_id WHERE c.post_id=? ORDER BY c.created_at ASC').all(row.id)
    : [];
  const commentsOut = comments.map((c) => ({
    id: c.id,
    userId: c.user_id,
    user_id: c.user_id,
    body: c.body,
    text: c.body,
    createdAt: c.created_at,
    created_at: c.created_at,
    user: publicUser({
      id: c.user_id,
      username: c.username,
      display_name: c.display_name,
      avatar_color: c.avatar_color,
      avatar_emoji: c.avatar_emoji,
    }, viewerId),
  }));
  const likeCount = db.prepare('SELECT COUNT(*) n FROM post_likes WHERE post_id=?').get(row.id).n;
  const liked = db.prepare('SELECT 1 FROM post_likes WHERE post_id=? AND user_id=?').get(row.id, viewerId) ? true : false;
  const commentCount = comments.length;
  return {
    id: row.id,
    userId: row.user_id,
    user_id: row.user_id,
    caption: row.caption,
    text: row.caption,
    location: row.location,
    communityId: row.community_id || null,
    community_id: row.community_id || null,
    mediaUrl: row.media_url,
    media_url: row.media_url,
    mediaType: row.media_type,
    media_type: row.media_type,
    mediaWidth: row.media_width || 0,
    mediaHeight: row.media_height || 0,
    createdAt: row.created_at,
    created_at: row.created_at,
    archived: !!row.archived,
    likeCount,
    likes: likeCount,
    liked,
    commentCount,
    comments: commentCount,
    commentsList: commentsOut,
    user: publicUser(db.prepare('SELECT * FROM users WHERE id=?').get(row.user_id), viewerId),
    community: row.community_id ? communityView(db.prepare('SELECT * FROM communities WHERE id=?').get(row.community_id), viewerId) : null,
    communityName: row.community_name || null,
  };
}

function visiblePostWhere(viewerId) {
  return "(p.community_id IS NULL OR c.visibility='public' OR EXISTS (SELECT 1 FROM community_members cm WHERE cm.community_id=p.community_id AND cm.user_id=?))";
}

function fetchPosts(viewerId, limit, offset, communityId = null) {
  const where0 = visiblePostWhere(viewerId);
  let where = where0;
  const params = [viewerId];
  if (communityId) {
    params.push(communityId);
    where += ` AND p.community_id = ?`;
  }
  return db.prepare(`
    SELECT p.*, c.name AS community_name, c.visibility AS community_visibility
    FROM posts p
    LEFT JOIN communities c ON c.id = p.community_id
    WHERE p.archived = 0 AND (${where})
    ORDER BY p.created_at DESC
    LIMIT ? OFFSET ?
  `).all(...params, limit, offset);
}

function getVisiblePost(postId, viewerId) {
  const row = db.prepare(`
    SELECT p.*, c.name AS community_name, c.visibility AS community_visibility
    FROM posts p
    LEFT JOIN communities c ON c.id = p.community_id
    WHERE p.id = ?
  `).get(postId);
  if (!row) return null;
  if (row.community_id && row.community_visibility !== 'public') {
    const member = db.prepare('SELECT 1 FROM community_members WHERE community_id=? AND user_id=?').get(row.community_id, viewerId);
    if (!member) return null;
  }
  return row;
}

app.get('/api/posts', requireUser, (req, res) => {
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 30));
  const offset = Math.max(0, Number(req.query.offset) || 0);
  const communityId = cleanString(req.query.communityId || req.query.community_id, 40) || null;
  const rows = fetchPosts(req.user.id, limit, offset, communityId);
  const posts = rows.map((r) => postView(r, req.user.id));
  res.json({ posts, items: posts, count: posts.length, limit, offset });
});

app.get('/api/feed', requireUser, (req, res) => {
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 30));
  const offset = Math.max(0, Number(req.query.offset) || 0);
  const rows = fetchPosts(req.user.id, limit, offset, null);
  const posts = rows.map((r) => postView(r, req.user.id));
  res.json({ posts, items: posts, count: posts.length });
});

app.get('/api/posts/:id', requireUser, (req, res) => {
  const row = getVisiblePost(req.params.id, req.user.id);
  if (!row) return bad(res, 404, 'Post not found.', 'NOT_FOUND');
  res.json({ post: postView(row, req.user.id) });
});

app.post('/api/posts', requireUser, (req, res) => {
  const communityId = cleanString(req.body?.communityId || req.body?.community_id, 40) || null;
  if (communityId) {
    const c = db.prepare('SELECT * FROM communities WHERE id=?').get(communityId);
    if (!c) return bad(res, 404, 'Community not found.', 'NOT_FOUND');
    if (c.visibility !== 'public' && !db.prepare('SELECT 1 FROM community_members WHERE community_id=? AND user_id=?').get(communityId, req.user.id)) {
      return bad(res, 403, 'You must join this community to post.', 'NOT_A_MEMBER');
    }
  }
  let mediaUrl = cleanString(req.body?.media_url || req.body?.mediaUrl || req.body?.media?.url, 2000);
  let mediaType = cleanString(req.body?.media_type || req.body?.mediaType || req.body?.media?.type, 20) || inferMediaType(mediaUrl);
  if (!mediaUrl) return bad(res, 400, 'A media URL is required.', 'MEDIA_REQUIRED');
  if (!isValidMediaUrl(mediaUrl)) return bad(res, 400, 'Media URL must be http(s), /uploads/ or a data URI.', 'BAD_URL');
  if (!POST_MEDIA_TYPES.has(mediaType)) return bad(res, 400, 'Unsupported media type.', 'BAD_MEDIA_TYPE');
  const width = Math.max(0, Math.min(10000, Number(req.body?.media_width || req.body?.width) || 0));
  const height = Math.max(0, Math.min(10000, Number(req.body?.media_height || req.body?.height) || 0));
  const id = uid();
  db.prepare('INSERT INTO posts (id, user_id, caption, location, community_id, media_url, media_type, media_width, media_height, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
    id, req.user.id, cleanString(req.body?.caption, 2000), cleanString(req.body?.location, 100), communityId, mediaUrl, mediaType, width, height, now()
  );
  const row = db.prepare('SELECT p.*, c.name AS community_name, c.visibility AS community_visibility FROM posts p LEFT JOIN communities c ON c.id=p.community_id WHERE p.id=?').get(id);
  notify(row.user_id, { type: 'post_created', title: 'New post', body: 'Your post was published.', refType: 'post', refId: id, link: `/posts/${id}` });
  res.status(201).json({ post: postView(row, req.user.id, false) });
});

app.post('/api/posts/:id/like', requireUser, (req, res) => {
  const row = getVisiblePost(req.params.id, req.user.id);
  if (!row) return bad(res, 404, 'Post not found.', 'NOT_FOUND');
  const unlike = req.body?.liked === false || req.body?.unlike === true;
  if (unlike) {
    db.prepare('DELETE FROM post_likes WHERE post_id=? AND user_id=?').run(row.id, req.user.id);
  } else {
    db.prepare('INSERT OR IGNORE INTO post_likes (post_id, user_id, created_at) VALUES (?, ?, ?)').run(row.id, req.user.id, now());
  }
  const likeCount = db.prepare('SELECT COUNT(*) n FROM post_likes WHERE post_id=?').get(row.id).n;
  const liked = !!db.prepare('SELECT 1 FROM post_likes WHERE post_id=? AND user_id=?').get(row.id, req.user.id);
  publishToConversation('post:' + row.id, { type: 'post:like', postId: row.id, userId: req.user.id, likeCount, liked });
  res.json({ liked, likeCount });
});

app.delete('/api/posts/:id/like', requireUser, (req, res) => {
  const row = getVisiblePost(req.params.id, req.user.id);
  if (!row) return bad(res, 404, 'Post not found.', 'NOT_FOUND');
  db.prepare('DELETE FROM post_likes WHERE post_id=? AND user_id=?').run(row.id, req.user.id);
  const likeCount = db.prepare('SELECT COUNT(*) n FROM post_likes WHERE post_id=?').get(row.id).n;
  res.json({ liked: false, likeCount });
});

app.post('/api/posts/:id/comments', requireUser, (req, res) => {
  const row = getVisiblePost(req.params.id, req.user.id);
  if (!row) return bad(res, 404, 'Post not found.', 'NOT_FOUND');
  const body = cleanString(req.body?.body || req.body?.text, 2000);
  if (!body) return bad(res, 400, 'Comment cannot be empty.', 'EMPTY');
  const mod = moderation(body, 'text');
  if (mod.action === 'hide') return bad(res, 400, 'Comment blocked by moderation.', 'MODERATED');
  const id = uid();
  db.prepare('INSERT INTO comments (id, post_id, user_id, body, created_at) VALUES (?, ?, ?, ?, ?)').run(id, row.id, req.user.id, body, now());
  const comment = db.prepare('SELECT c.*, u.username, u.display_name, u.avatar_color, u.avatar_emoji FROM comments c LEFT JOIN users u ON u.id=c.user_id WHERE c.id=?').get(id);
  const commentOut = {
    id: comment.id,
    userId: comment.user_id,
    user_id: comment.user_id,
    body: comment.body,
    text: comment.body,
    createdAt: comment.created_at,
    created_at: comment.created_at,
    user: publicUser({ id: comment.user_id, username: comment.username, display_name: comment.display_name, avatar_color: comment.avatar_color, avatar_emoji: comment.avatar_emoji }, req.user.id),
  };
  notify(row.user_id, { type: 'post_comment', title: 'New comment', body: `${comment.username || 'Someone'} commented on your post.`, refType: 'post', refId: row.id, link: `/posts/${row.id}` });
  publishToConversation('post:' + row.id, { type: 'post:comment', postId: row.id, comment: commentOut });
  res.status(201).json({ comment: commentOut, post: postView(row, req.user.id, false) });
});

app.get('/api/posts/:id/comments', requireUser, (req, res) => {
  const row = getVisiblePost(req.params.id, req.user.id);
  if (!row) return bad(res, 404, 'Post not found.', 'NOT_FOUND');
  const comments = db.prepare(`
    SELECT c.id, c.body, c.created_at, c.user_id, u.username, u.display_name, u.avatar_color, u.avatar_emoji
    FROM comments c LEFT JOIN users u ON u.id=c.user_id
    WHERE c.post_id=? ORDER BY c.created_at ASC
  `).all(row.id);
  const out = comments.map((c) => ({
    id: c.id,
    userId: c.user_id,
    user_id: c.user_id,
    body: c.body,
    text: c.body,
    createdAt: c.created_at,
    created_at: c.created_at,
    user: publicUser({ id: c.user_id, username: c.username, display_name: c.display_name, avatar_color: c.avatar_color, avatar_emoji: c.avatar_emoji }, req.user.id),
  }));
  res.json({ comments: out, count: out.length });
});

app.post('/api/communities', requireUser, (req, res) => {
  const name = cleanString(req.body?.name || req.body?.communityName, 80);
  if (!name) return bad(res, 400, 'Community name is required.', 'NAME_REQUIRED');
  const visibility = cleanString(req.body?.visibility, 20) || 'public';
  if (!['public', 'private'].includes(visibility)) return bad(res, 400, 'Visibility must be public or private.', 'BAD_VISIBILITY');
  const limitRaw = Number(req.body?.member_limit || req.body?.memberLimit || 0);
  const memberLimit = Number.isFinite(limitRaw) ? Math.max(0, Math.min(1000000, Math.floor(limitRaw))) : 0;
  const id = uid();
  db.prepare('INSERT INTO communities (id, name, description, topic, category, visibility, avatar_color, avatar_emoji, member_limit, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
    id, name,
    cleanString(req.body?.description, 1000),
    cleanString(req.body?.topic, 100),
    cleanString(req.body?.category, 40),
    visibility,
    cleanString(req.body?.avatar_color, 20) || '#7c3aed',
    cleanString(req.body?.avatar_emoji, 20) || '👥',
    memberLimit, req.user.id, now()
  );
  db.prepare('INSERT INTO community_members (community_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)').run(id, req.user.id, 'owner', now());
  const row = db.prepare('SELECT * FROM communities WHERE id=?').get(id);
  notify(req.user.id, { type: 'community_created', title: 'Community created', body: name, refType: 'community', refId: id, link: `/communities/${id}` });
  res.status(201).json({ community: communityView(row, req.user.id), communityId: id });
});

app.get('/api/communities', requireUser, (req, res) => {
  const q = cleanString(req.query.q, 80);
  const visibility = cleanString(req.query.visibility, 20);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
  const offset = Math.max(0, Number(req.query.offset) || 0);
  let rows = db.prepare('SELECT * FROM communities').all();
  if (q) rows = rows.filter((c) => c.name.toLowerCase().includes(q.toLowerCase()) || c.description.toLowerCase().includes(q.toLowerCase()));
  if (visibility) rows = rows.filter((c) => c.visibility === visibility);
  rows = rows
    .filter((c) => c.visibility === 'public' || db.prepare('SELECT 1 FROM community_members WHERE community_id=? AND user_id=?').get(c.id, req.user.id))
    .sort((a, b) => db.prepare('SELECT COUNT(*) n FROM community_members WHERE community_id=?').get(b.id).n - db.prepare('SELECT COUNT(*) n FROM community_members WHERE community_id=?').get(a.id).n || b.created_at.localeCompare(a.created_at));
  const page = rows.slice(offset, offset + limit).map((c) => communityView(c, req.user.id));
  res.json({ communities: page, items: page, count: page.length, total: rows.length });
});

app.get('/api/communities/:id', requireUser, (req, res) => {
  const c = db.prepare('SELECT * FROM communities WHERE id=?').get(req.params.id);
  if (!c) return bad(res, 404, 'Community not found.', 'NOT_FOUND');
  if (c.visibility !== 'public' && !db.prepare('SELECT 1 FROM community_members WHERE community_id=? AND user_id=?').get(c.id, req.user.id)) {
    return bad(res, 404, 'Community not found.', 'NOT_FOUND');
  }
  const community = communityView(c, req.user.id);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 30));
  const rows = fetchPosts(req.user.id, limit, 0, c.id);
  const posts = rows.map((r) => postView(r, req.user.id));
  res.json({ community: { ...community, posts }, posts, ...community });
});

app.post('/api/communities/:id/join', requireUser, (req, res) => {
  const c = db.prepare('SELECT * FROM communities WHERE id=?').get(req.params.id);
  if (!c) return bad(res, 404, 'Community not found.', 'NOT_FOUND');
  const member = db.prepare('SELECT 1 FROM community_members WHERE community_id=? AND user_id=?').get(c.id, req.user.id);
  if (member) return res.json({ community: communityView(c, req.user.id), member: communityView(c, req.user.id) });
  const count = db.prepare('SELECT COUNT(*) n FROM community_members WHERE community_id=?').get(c.id).n;
  if (c.member_limit > 0 && count >= c.member_limit) return bad(res, 400, 'This community is full.', 'COMMUNITY_FULL');
  db.prepare('INSERT INTO community_members (community_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)').run(c.id, req.user.id, 'member', now());
  if (c.created_by !== req.user.id) notify(c.created_by, { type: 'community_join', title: 'New community member', body: `${req.user.username} joined ${c.name}.`, refType: 'community', refId: c.id, link: `/communities/${c.id}` });
  res.json({ community: communityView(db.prepare('SELECT * FROM communities WHERE id=?').get(c.id), req.user.id), member: communityView(db.prepare('SELECT * FROM communities WHERE id=?').get(c.id), req.user.id) });
});

app.post('/api/communities/:id/leave', requireUser, (req, res) => {
  const c = db.prepare('SELECT * FROM communities WHERE id=?').get(req.params.id);
  if (!c) return bad(res, 404, 'Community not found.', 'NOT_FOUND');
  db.prepare('DELETE FROM community_members WHERE community_id=? AND user_id=?').run(c.id, req.user.id);
  res.json({ community: communityView(db.prepare('SELECT * FROM communities WHERE id=?').get(c.id), req.user.id), left: true });
});

app.get('/api/communities/:id/posts', requireUser, (req, res) => {
  const c = db.prepare('SELECT * FROM communities WHERE id=?').get(req.params.id);
  if (!c) return bad(res, 404, 'Community not found.', 'NOT_FOUND');
  if (c.visibility !== 'public' && !db.prepare('SELECT 1 FROM community_members WHERE community_id=? AND user_id=?').get(c.id, req.user.id)) {
    return bad(res, 404, 'Community not found.', 'NOT_FOUND');
  }
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
  const offset = Math.max(0, Number(req.query.offset) || 0);
  const rows = fetchPosts(req.user.id, limit, offset, c.id);
  const posts = rows.map((r) => postView(r, req.user.id));
  res.json({ posts, items: posts, count: posts.length });
});

app.post('/api/communities/:id/posts', requireUser, (req, res) => {
  const c = db.prepare('SELECT * FROM communities WHERE id=?').get(req.params.id);
  if (!c) return bad(res, 404, 'Community not found.', 'NOT_FOUND');
  if (c.visibility !== 'public' && !db.prepare('SELECT 1 FROM community_members WHERE community_id=? AND user_id=?').get(c.id, req.user.id)) {
    return bad(res, 403, 'You must join this community to post.', 'NOT_A_MEMBER');
  }
  req.body = { ...(req.body || {}), communityId: c.id };
  const mediaUrl = cleanString(req.body?.media_url || req.body?.mediaUrl || req.body?.media?.url, 2000);
  const mediaType = cleanString(req.body?.media_type || req.body?.mediaType || req.body?.media?.type, 20) || inferMediaType(mediaUrl);
  if (!mediaUrl) return bad(res, 400, 'A media URL is required.', 'MEDIA_REQUIRED');
  if (!isValidMediaUrl(mediaUrl)) return bad(res, 400, 'Media URL must be http(s), /uploads/ or a data URI.', 'BAD_URL');
  if (!POST_MEDIA_TYPES.has(mediaType)) return bad(res, 400, 'Unsupported media type.', 'BAD_MEDIA_TYPE');
  const id = uid();
  db.prepare('INSERT INTO posts (id, user_id, caption, location, community_id, media_url, media_type, media_width, media_height, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
    id, req.user.id, cleanString(req.body?.caption, 2000), cleanString(req.body?.location, 100), c.id, mediaUrl, mediaType,
    Math.max(0, Math.min(10000, Number(req.body?.media_width || req.body?.width) || 0)),
    Math.max(0, Math.min(10000, Number(req.body?.media_height || req.body?.height) || 0)), now()
  );
  const row = db.prepare('SELECT p.*, c.name AS community_name, c.visibility AS community_visibility FROM posts p LEFT JOIN communities c ON c.id=p.community_id WHERE p.id=?').get(id);
  res.status(201).json({ post: postView(row, req.user.id, false) });
});

app.delete('/api/communities/:id', requireUser, (req, res) => {
  const c = db.prepare('SELECT * FROM communities WHERE id=?').get(req.params.id);
  if (!c) return bad(res, 404, 'Community not found.', 'NOT_FOUND');
  if (c.created_by !== req.user.id) return bad(res, 403, 'Only the community host can delete it.', 'FORBIDDEN');
  db.prepare('DELETE FROM comments WHERE post_id IN (SELECT id FROM posts WHERE community_id=?)').run(c.id);
  db.prepare('DELETE FROM posts WHERE community_id=?').run(c.id);
  db.prepare('DELETE FROM community_members WHERE community_id=?').run(c.id);
  db.prepare('DELETE FROM communities WHERE id=?').run(c.id);
  res.json({ ok: true, deleted: c.id });
});

app.post('/api/stories', requireUser, (req, res) => {
  const mediaUrl = cleanString(req.body?.media_url || req.body?.mediaUrl, 2000);
  const mediaType = cleanString(req.body?.media_type || req.body?.mediaType, 20) || inferMediaType(mediaUrl);
  if (!mediaUrl) return bad(res, 400, 'A media URL is required.', 'MEDIA_REQUIRED');
  if (!isValidMediaUrl(mediaUrl)) return bad(res, 400, 'Media URL must be http(s), /uploads/ or a data URI.', 'BAD_URL');
  if (!POST_MEDIA_TYPES.has(mediaType)) return bad(res, 400, 'Unsupported media type.', 'BAD_MEDIA_TYPE');
  const id = uid();
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  db.prepare('INSERT INTO stories (id, user_id, media_url, media_type, caption, created_at, expires_at, archived) VALUES (?, ?, ?, ?, ?, ?, ?, 0)').run(
    id, req.user.id, mediaUrl, mediaType, cleanString(req.body?.caption, 1000), now(), expiresAt
  );
  res.status(201).json({ story: { id, user_id: req.user.id, media_url: mediaUrl, media_type: mediaType, caption: cleanString(req.body?.caption, 1000), created_at: now(), expires_at: expiresAt } });
});

app.get('/api/stories', requireUser, (req, res) => {
  const rows = db.prepare(`
    SELECT s.*, u.username, u.display_name, u.avatar_color, u.avatar_emoji
    FROM stories s LEFT JOIN users u ON u.id=s.user_id
    WHERE s.archived=0 AND s.expires_at > ?
    ORDER BY s.created_at DESC
  `).all(now()).map((s) => ({ ...s, user: publicUser({ id: s.user_id, username: s.username, display_name: s.display_name, avatar_color: s.avatar_color, avatar_emoji: s.avatar_emoji }, req.user.id) }));
  const groupsMap = new Map();
  for (const s of rows) {
    if (!groupsMap.has(s.user_id)) groupsMap.set(s.user_id, { userId: s.user_id, user_id: s.user_id, user: s.user, stories: [] });
    groupsMap.get(s.user_id).stories.push(s);
  }
  const groups = [...groupsMap.values()].map((g) => ({ ...g, seenByMe: g.stories.some((s) => !!db.prepare('SELECT 1 FROM story_views WHERE story_id=? AND user_id=?').get(s.id, req.user.id)) }));
  res.json({ stories: rows, groups, count: rows.length });
});

app.post('/api/stories/:id/view', requireUser, (req, res) => {
  const story = db.prepare('SELECT * FROM stories WHERE id=?').get(req.params.id);
  if (!story) return bad(res, 404, 'Story not found.', 'NOT_FOUND');
  db.prepare('INSERT OR REPLACE INTO story_views (story_id, user_id, viewed_at) VALUES (?, ?, ?)').run(story.id, req.user.id, now());
  res.json({ ok: true, viewed: true });
});

/* ------------------------------------------------------------------ */
/* REST: rooms                                                         */
/* ------------------------------------------------------------------ */

app.get('/api/rooms', requireUser, (req, res) => {
  const category = cleanString(req.query.category, 40);
  const visibility = cleanString(req.query.visibility, 20);
  const liveOnly = req.query.live === '1';
  const q = cleanString(req.query.q, 80);
  let rows = db.prepare('SELECT * FROM rooms ORDER BY is_live DESC, last_activity DESC').all();
  if (category) rows = rows.filter((r) => r.category === category);
  if (visibility) rows = rows.filter((r) => r.visibility === visibility);
  if (liveOnly) rows = rows.filter((r) => r.is_live);
  if (q) {
    const needle = q.toLowerCase();
    rows = rows.filter((r) => `${r.title} ${r.description}`.toLowerCase().includes(needle));
  }
  const rooms = rows.slice(0, 100).map((r) => roomPayload(r, req.user.id));
  return res.json({ rooms });
});

app.post('/api/rooms', requireUser, (req, res) => {
  const title = cleanString(req.body?.title, 80);
  const description = cleanString(req.body?.description, 500);
  const category = cleanString(req.body?.category, 40) || 'General conversation';
  const visibility = ['public', 'private', 'invite'].includes(req.body?.visibility) ? req.body.visibility : 'public';
  const maxParticipants = clamp(Number(req.body?.maxParticipants) || 8, 2, 20);
  const password = cleanString(req.body?.password, 100);
  if (!title) return bad(res, 400, 'Room title is required.');
  if (!CATEGORIES.includes(category)) return bad(res, 400, 'Unknown category.', 'BAD_CATEGORY');
  if ((visibility === 'private' || visibility === 'invite') && !password) return bad(res, 400, 'Password-protected rooms need a password.');
  if (Number(req.user.age) < 18 && category === 'Dating for adults') return bad(res, 403, 'Minor accounts cannot create adult dating rooms.', 'MINOR_RESTRICTED');
  const id = uid();
  const nowIso = now();
  db.prepare(
    `INSERT INTO rooms (id, host_id, title, description, category, visibility, max_participants, password_hash, created_at, is_live, last_activity)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
  ).run(id, req.user.id, title, description, category, visibility, maxParticipants, password ? hashPassword(password).hash : null, nowIso, nowIso);
  db.prepare('INSERT INTO room_members (room_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)').run(id, req.user.id, 'host', nowIso);
  const row = db.prepare('SELECT * FROM rooms WHERE id = ?').get(id);
  return res.status(201).json({ room: roomPayload(row, req.user.id) });
});

app.get('/api/rooms/:id', requireUser, (req, res) => {
  const row = db.prepare('SELECT * FROM rooms WHERE id = ?').get(req.params.id);
  if (!row) return bad(res, 404, 'Room not found.', 'NOT_FOUND');
  const member = db.prepare('SELECT 1 FROM room_members WHERE room_id=? AND user_id=?').get(row.id, req.user.id);
  if (row.visibility === 'private' && !member) return bad(res, 403, 'Join the room first.');
  res.json({ room: roomLiveState(row.id, req.user.id) });
});

app.post('/api/rooms/:id/join', requireUser, (req, res) => {
  const row = db.prepare('SELECT * FROM rooms WHERE id = ?').get(req.params.id);
  if (!row) return bad(res, 404, 'Room not found.', 'NOT_FOUND');
  const already = db.prepare('SELECT 1 FROM room_members WHERE room_id=? AND user_id=?').get(row.id, req.user.id);
  if (already) return res.json({ room: roomLiveState(row.id, req.user.id) });
  if (row.password_hash) {
    if (!verifyPassword(cleanString(req.body?.password, 100), row.password_hash)) return bad(res, 403, 'Incorrect room password.', 'WRONG_PASSWORD');
  }
  const memberCount = db.prepare('SELECT COUNT(*) n FROM room_members WHERE room_id=?').get(row.id).n;
  if (memberCount >= row.max_participants) return bad(res, 409, 'Room is full.', 'ROOM_FULL');
  if (Number(req.user.age) < 18 && (row.category === 'Dating for adults' || row.visibility === 'private')) {
    return bad(res, 403, 'This room is restricted to adults.', 'MINOR_RESTRICTED');
  }
  const stamp = now();
  db.prepare('INSERT INTO room_members (room_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)').run(row.id, req.user.id, 'member', stamp);
  db.prepare("UPDATE rooms SET is_live=1, last_activity=? WHERE id=?").run(stamp, row.id);
  notify(row.host_id, { type: 'room_join', title: 'New room member', body: `${req.user.display_name} joined ${row.title}.`, refType: 'room', refId: row.id, link: `/rooms/${row.id}` });
  publishToRoom(row.id, { type: 'room:member-joined', roomId: row.id, user: publicUser(req.user, req.user.id) });
  return res.json({ room: roomLiveState(row.id, req.user.id) });
});

app.post('/api/rooms/:id/leave', requireUser, (req, res) => {
  const row = db.prepare('SELECT * FROM rooms WHERE id = ?').get(req.params.id);
  if (!row) return bad(res, 404, 'Room not found.', 'NOT_FOUND');
  const member = db.prepare('SELECT * FROM room_members WHERE room_id=? AND user_id=?').get(row.id, req.user.id);
  if (!member) return bad(res, 409, 'You are not in this room.');
  db.prepare('DELETE FROM room_members WHERE room_id=? AND user_id=?').run(row.id, req.user.id);
  if (member.role === 'host') {
    const next = db.prepare('SELECT * FROM room_members WHERE room_id=? ORDER BY joined_at LIMIT 1').get(row.id);
    if (next) db.prepare('UPDATE rooms SET host_id=? WHERE id=?').run(next.user_id, row.id);
  }
  const remaining = db.prepare('SELECT COUNT(*) n FROM room_members WHERE room_id=?').get(row.id).n;
  db.prepare('UPDATE rooms SET is_live=?, last_activity=? WHERE id=?').run(remaining ? 1 : 0, now(), row.id);
  publishToRoom(row.id, { type: 'room:member-left', roomId: row.id, userId: req.user.id });
  return res.json({ ok: true });
});

app.patch('/api/rooms/:id', requireUser, (req, res) => {
  const row = db.prepare('SELECT * FROM rooms WHERE id = ?').get(req.params.id);
  if (!row) return bad(res, 404, 'Room not found.', 'NOT_FOUND');
  const member = db.prepare('SELECT * FROM room_members WHERE room_id=? AND user_id=?').get(row.id, req.user.id);
  if (!member || (member.role !== 'host' && member.role !== 'moderator')) return bad(res, 403, 'Only moderators can edit this room.');
  const title = cleanString(req.body?.title, 80) || row.title;
  const description = cleanString(req.body?.description, 500);
  const category = cleanString(req.body?.category, 40) || row.category;
  const visibility = req.body?.visibility || row.visibility;
  const maxParticipants = clamp(Number(req.body?.maxParticipants) || row.max_participants, 2, 20);
  const password = req.body?.password === null ? null : cleanString(req.body?.password, 100);
  if (maxParticipants < db.prepare('SELECT COUNT(*) n FROM room_members WHERE room_id=?').get(row.id).n) {
    return bad(res, 400, 'Maximum participants cannot be below the current member count.');
  }
  db.prepare('UPDATE rooms SET title=?, description=?, category=?, visibility=?, max_participants=?, password_hash=COALESCE(?, password_hash), last_activity=? WHERE id=?')
    .run(title, description, category, visibility, maxParticipants, password ? hashPassword(password).hash : null, now(), row.id);
  return res.json({ room: roomLiveState(row.id, req.user.id) });
});

app.post('/api/rooms/:id/messages', requireUser, (req, res) => {
  const row = db.prepare('SELECT * FROM rooms WHERE id = ?').get(req.params.id);
  if (!row) return bad(res, 404, 'Room not found.', 'NOT_FOUND');
  if (!db.prepare('SELECT 1 FROM room_members WHERE room_id=? AND user_id=?').get(row.id, req.user.id)) {
    return bad(res, 403, 'Join the room before messaging.');
  }
  const body = cleanString(req.body?.body || req.body?.message, 2000);
  if (!body) return bad(res, 400, 'Message cannot be empty.');
  const mod = moderation(body, 'text');
  if (mod.action === 'hide') return bad(res, 400, 'That message was blocked by moderation.', 'MODERATED');
  const id = uid();
  db.prepare('INSERT INTO room_messages (id, room_id, user_id, body, created_at) VALUES (?, ?, ?, ?, ?)').run(id, row.id, req.user.id, body, now());
  db.prepare('UPDATE rooms SET last_activity=? WHERE id=?').run(now(), row.id);
  const user = publicUser(db.prepare('SELECT * FROM users WHERE id=?').get(req.user.id), req.user.id);
  const msg = { id, room_id: row.id, sender_id: req.user.id, body, created_at: now(), user };
  publishToRoom(row.id, { type: 'room:message', message: msg });
  return res.status(201).json({ message: msg });
});

app.post('/api/rooms/:id/polls', requireUser, (req, res) => {
  const row = db.prepare('SELECT * FROM rooms WHERE id = ?').get(req.params.id);
  if (!row) return bad(res, 404, 'Room not found.', 'NOT_FOUND');
  const member = db.prepare('SELECT * FROM room_members WHERE room_id=? AND user_id=?').get(row.id, req.user.id);
  if (!member || (member.role !== 'host' && member.role !== 'moderator')) return bad(res, 403, 'Only the host or a moderator can create polls.');
  const question = cleanString(req.body?.question, 200);
  const options = Array.isArray(req.body?.options) ? req.body.options.map((o) => cleanString(o, 100)).filter(Boolean).slice(0, 8) : [];
  if (!question || options.length < 2) return bad(res, 400, 'A question and at least two options are required.');
  const id = uid();
  db.prepare('INSERT INTO room_polls (id, room_id, question, options, status, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    id, row.id, question, JSON.stringify(options), 'open', req.user.id, now()
  );
  const poll = { ...db.prepare('SELECT * FROM room_polls WHERE id=?').get(id), options };
  publishToRoom(row.id, { type: 'room:poll', poll });
  res.status(201).json({ poll });
});

app.post('/api/rooms/:id/polls/:pollId/vote', requireUser, (req, res) => {
  const poll = db.prepare('SELECT * FROM room_polls WHERE id = ? AND room_id = ?').get(req.params.pollId, req.params.id);
  if (!poll) return bad(res, 404, 'Poll not found.', 'NOT_FOUND');
  const member = db.prepare('SELECT 1 FROM room_members WHERE room_id=? AND user_id=?').get(poll.room_id, req.user.id);
  if (!member) return bad(res, 403, 'Join the room before voting.');
  if (poll.status !== 'open') return bad(res, 409, 'This poll is closed.');
  const index = Number(req.body?.optionIndex);
  const options = parseJSON(poll.options, []);
  if (!Number.isInteger(index) || index < 0 || index >= options.length) return bad(res, 400, 'Invalid option.');
  db.prepare('INSERT OR REPLACE INTO room_poll_votes (poll_id, user_id, option_index, voted_at) VALUES (?, ?, ?, ?)').run(poll.id, req.user.id, index, now());
  const totals = options.map((_, i) => db.prepare('SELECT COUNT(*) n FROM room_poll_votes WHERE poll_id=? AND option_index=?').get(poll.id, i).n);
  const totalsRow = { poll_id: poll.id, totals, totalVotes: totals.reduce((a, b) => a + b, 0) };
  publishToRoom(poll.room_id, { type: 'room:vote', pollId: poll.id, totals: totalsRow });
  res.json({ totals: totalsRow });
});

app.post('/api/rooms/:id/polls/:pollId/close', requireUser, (req, res) => {
  const row = db.prepare('SELECT * FROM rooms WHERE id = ?').get(req.params.id);
  const poll = db.prepare('SELECT * FROM room_polls WHERE id = ? AND room_id = ?').get(req.params.pollId, req.params.id);
  if (!poll) return bad(res, 404, 'Poll not found.', 'NOT_FOUND');
  const member = db.prepare('SELECT * FROM room_members WHERE room_id=? AND user_id=?').get(row.id, req.user.id);
  if (!member || (member.role !== 'host' && member.role !== 'moderator')) return bad(res, 403, 'Only the host or a moderator can close polls.');
  db.prepare("UPDATE room_polls SET status='closed' WHERE id=?").run(poll.id);
  publishToRoom(row.id, { type: 'room:poll-closed', pollId: poll.id });
  res.json({ ok: true });
});

app.post('/api/rooms/:id/watch', requireUser, (req, res) => {
  const row = db.prepare('SELECT * FROM rooms WHERE id = ?').get(req.params.id);
  if (!row) return bad(res, 404, 'Room not found.', 'NOT_FOUND');
  const member = db.prepare('SELECT * FROM room_members WHERE room_id=? AND user_id=?').get(row.id, req.user.id);
  if (!member || (member.role !== 'host' && member.role !== 'moderator')) return bad(res, 403, 'Only the host or a moderator can start a watch party.');
  const rights = cleanString(req.body?.rights, 30);
  if (!['licensed', 'user-provided'].includes(rights)) return bad(res, 400, 'Watch parties require rights="licensed" or rights="user-provided".', 'RIGHTS_REQUIRED');
  const mediaUrl = cleanString(req.body?.mediaUrl, 1000);
  const mediaTitle = cleanString(req.body?.mediaTitle, 200);
  if (!mediaUrl || !mediaTitle) return bad(res, 400, 'Media URL and title are required.');
  if (!/^https?:\/\/[\w.-]+/.test(mediaUrl) && !mediaUrl.startsWith('/uploads/')) return bad(res, 400, 'Media URL must be http(s) or a local upload path.', 'BAD_URL');
  const id = uid();
  db.prepare('INSERT INTO watch_sessions (id, room_id, media_url, media_title, media_kind, rights, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
    id, row.id, mediaUrl, mediaTitle, cleanString(req.body?.mediaKind, 20) || 'video', rights, req.user.id, now()
  );
  const watch = db.prepare('SELECT * FROM watch_sessions WHERE id=?').get(id);
  publishToRoom(row.id, { type: 'room:watch', watch });
  res.status(201).json({ watch });
});

app.delete('/api/rooms/:id/watch', requireUser, (req, res) => {
  const row = db.prepare('SELECT * FROM rooms WHERE id = ?').get(req.params.id);
  if (!row) return bad(res, 404, 'Room not found.', 'NOT_FOUND');
  const member = db.prepare('SELECT * FROM room_members WHERE room_id=? AND user_id=?').get(row.id, req.user.id);
  if (!member || (member.role !== 'host' && member.role !== 'moderator')) return bad(res, 403, 'Only the host or a moderator can stop watch parties.');
  db.prepare('DELETE FROM watch_sessions WHERE id=?').run(req.body?.watchId || '');
  publishToRoom(row.id, { type: 'room:watch-ended' });
  res.json({ ok: true });
});

/* ------------------------------------------------------------------ */
/* REST: world map, challenges, achievements, reports, AI, reconnect   */
/* ------------------------------------------------------------------ */

app.get('/api/worldmap', requireUser, (req, res) => {
  const rows = db.prepare('SELECT country, is_online, last_seen FROM users WHERE banned=0').all();
  const byCountry = new Map();
  for (const u of rows) {
    const c = u.country || 'XX';
    if (!byCountry.has(c)) byCountry.set(c, { country: c, online: 0, total: 0, lastActive: null });
    const e = byCountry.get(c);
    e.total += 1;
    if (u.is_online) e.online += 1;
    if (u.last_seen && (!e.lastActive || Date.parse(u.last_seen) > Date.parse(e.lastActive))) e.lastActive = u.last_seen;
  }
  const countries = [...byCountry.values()].sort((a, b) => b.online - a.online || b.total - a.total);
  res.json({ countries, totalOnline: countries.reduce((n, c) => n + c.online, 0), privacy: 'Aggregated country counts only. No individual locations are shown.' });
});

app.get('/api/challenges', requireUser, (req, res) => {
  const challenges = dailyChallenges(db, req.user.id);
  const stats = {
    messages: db.prepare('SELECT COUNT(*) n FROM messages WHERE sender_id=?').get(req.user.id).n,
    friends: friendCount(db, req.user.id),
    games: db.prepare('SELECT COUNT(*) n FROM game_sessions WHERE host_id=? OR participants LIKE ?').get(req.user.id, `%${req.user.id}%`).n,
    matches: matchStats(db, req.user.id),
    rooms: db.prepare('SELECT COUNT(*) n FROM room_members WHERE user_id=?').get(req.user.id).n,
  };
  res.json({ challenges, stats });
});

app.get('/api/achievements', requireUser, (req, res) => {
  const defs = db.prepare('SELECT * FROM achievements ORDER BY sort_order').all();
  const stats = {
    first_message: db.prepare('SELECT COUNT(*) n FROM messages WHERE sender_id=?').get(req.user.id).n,
    messages: db.prepare('SELECT COUNT(*) n FROM messages WHERE sender_id=?').get(req.user.id).n,
    friends: friendCount(db, req.user.id),
    games: db.prepare('SELECT COUNT(*) n FROM game_sessions WHERE host_id=? OR participants LIKE ?').get(req.user.id, `%${req.user.id}%`).n,
    matches: matchStats(db, req.user.id),
    rooms: db.prepare('SELECT COUNT(*) n FROM room_members WHERE user_id=?').get(req.user.id).n,
    polls: db.prepare('SELECT COUNT(*) n FROM room_poll_votes WHERE user_id=?').get(req.user.id).n,
    interests: parseJSON(req.user.interests, []).length,
  };
  const earned = new Set(db.prepare('SELECT achievement_key FROM user_achievements WHERE user_id=?').all(req.user.id).map((r) => r.achievement_key));
  const items = defs.map((d) => {
    const [key, goal] = String(d.criteria).split(':');
    const target = Number(goal) || 1;
    const progress = Math.min(Number(stats[key]) || 0, target);
    return { ...d, progress, target, earned: earned.has(d.key) || progress >= target, progressPct: Math.round((progress / target) * 100) };
  });
  res.json({ achievements: items, stats });
});

app.post('/api/reports', requireUser, (req, res) => {
  const reportedId = cleanString(req.body?.reportedId, 40);
  const reported = db.prepare('SELECT id FROM users WHERE id=? AND banned=0').get(reportedId);
  if (!reported) return bad(res, 404, 'User not found.');
  const reason = cleanString(req.body?.reason, 100);
  if (!reason) return bad(res, 400, 'A reason is required.');
  const details = cleanString(req.body?.details, 1000);
  const contextType = cleanString(req.body?.contextType, 40) || 'profile';
  const contextId = cleanString(req.body?.contextId, 100) || null;
  db.prepare('INSERT INTO reports (id, reporter_id, reported_id, reason, details, context_type, context_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
    uid(), req.user.id, reportedId, reason, details, contextType, contextId, now()
  );
  res.status(201).json({ ok: true });
});

app.get('/api/reports/mine', requireUser, (req, res) => {
  const rows = db.prepare('SELECT * FROM reports WHERE reporter_id=? ORDER BY created_at DESC').all(req.user.id);
  res.json({ reports: rows });
});

app.get('/api/reconnect', requireUser, (req, res) => {
  const rows = db.prepare('SELECT * FROM match_history WHERE user_id=? OR peer_id=? ORDER BY started_at DESC LIMIT 200').all(req.user.id, req.user.id);
  const seen = new Set();
  const out = [];
  for (const m of rows) {
    const peerId = m.user_id === req.user.id ? m.peer_id : m.user_id;
    if (seen.has(peerId)) continue;
    seen.add(peerId);
    const peer = db.prepare('SELECT * FROM users WHERE id=? AND banned=0').get(peerId);
    if (!peer) continue;
    const prefsPeer = parseJSON(peer.prefs, {});
    const prefsMe = parseJSON(req.user.prefs, {});
    if (!prefsPeer.reconnect || !prefsMe.reconnect) continue;
    if (db.prepare('SELECT 1 FROM blocked_users WHERE (blocker_id=? AND blocked_id=?) OR (blocker_id=? AND blocked_id=?)').get(req.user.id, peerId, peerId, req.user.id)) continue;
    out.push({ peer: publicUser(peer, req.user.id), metAt: m.started_at, score: compatibility(req.user, peer).score });
  }
  res.json({ peers: out.slice(0, 50) });
});

app.post('/api/reconnect/:peerId', requireUser, (req, res) => {
  const peer = db.prepare('SELECT * FROM users WHERE id=? AND banned=0').get(req.params.peerId);
  if (!peer) return bad(res, 404, 'User not found.');
  const prefsMe = parseJSON(req.user.prefs, {});
  const prefsPeer = parseJSON(peer.prefs, {});
  if (!prefsMe.reconnect || !prefsPeer.reconnect) return bad(res, 403, 'Both people must opt in to reconnect.', 'RECONNECT_OPT_IN');
  const result = createOrGetConversation(peer.id, req.user);
  if (result.error) return bad(res, 403, 'You cannot message this user.', 'BLOCKED');
  res.json({ conversation: conversationView(result.conversation.id, req.user.id) });
});

app.post('/api/ai/icebreakers', requireUser, (req, res) => {
  const profile = publicUser(req.user, req.user.id);
  const peer = req.body?.peerId ? db.prepare('SELECT * FROM users WHERE id=?').get(req.body.peerId) : null;
  const peerInterests = peer ? parseJSON(peer.interests, []) : [];
  const ideas = icebreakersFor(Array.from(new Set([...parseJSON(profile.interests, []), ...peerInterests])), parseJSON(profile.languages, []));
  res.json({ icebreakers: ideas, source: 'deterministic-local' });
});

app.post('/api/ai/suggestions', requireUser, (req, res) => {
  const conv = db.prepare('SELECT * FROM conversations WHERE id = ?').get(req.body?.conversationId);
  if (!conv) return bad(res, 404, 'Conversation not found.');
  const members = db.prepare('SELECT user_id FROM conversation_members WHERE conversation_id=? AND user_id != ?').all(conv.id, req.user.id);
  const peer = members.map((m) => db.prepare('SELECT * FROM users WHERE id=?').get(m.user_id))[0];
  if (!peer) return bad(res, 400, 'Could not find a conversation partner.');
  const mine = publicUser(db.prepare('SELECT * FROM users WHERE id=?').get(req.user.id), req.user.id);
  const theirs = publicUser(peer, req.user.id);
  const suggestions = aiConversationSuggestions({ ...mine, interests: mine.interests }, { ...theirs, interests: theirs.interests });
  res.json({ suggestions, context: { sharedInterests: sharedItems(mine.interests, theirs.interests), sharedLanguages: sharedItems(mine.languages, theirs.languages) } });
});

app.post('/api/ai/moderate', requireUser, (req, res) => {
  const text = cleanString(req.body?.text, 4000);
  res.json({ result: aiModerate(text), spam: aiSpamScore({ text, urlCount: 0, previousMessages: [], now: now() }) });
});

app.post('/api/ai/translate', requireUser, (req, res) => {
  const text = cleanString(req.body?.text, 2000);
  const from = cleanString(req.body?.from, 10) || 'en';
  const to = cleanString(req.body?.to, 10) || 'es';
  const t = aiTranslate(text, from, to);
  res.json({ translated: t.translated, coverage: t.coverage, note: t.note, engine: 'local-phrasebook' });
});

app.post('/api/ai/spam', requireUser, (req, res) => {
  const text = cleanString(req.body?.text, 2000);
  res.json({ result: aiSpamScore({ text, urlCount: (text.match(/https?:\/\//g) || []).length, previousMessages: [], now: now() }) });
});

app.get('/api/notifications', requireUser, (req, res) => {
  const rows = db.prepare('SELECT * FROM notifications WHERE user_id=? ORDER BY created_at DESC LIMIT 100').all(req.user.id);
  res.json({ notifications: rows, unread: rows.filter((n) => !n.read).length });
});

app.post('/api/notifications/:id/read', requireUser, (req, res) => {
  db.prepare('UPDATE notifications SET read=1 WHERE id=? AND user_id=?').run(req.params.id, req.user.id);
  res.json({ ok: true });
});

app.post('/api/notifications/read-all', requireUser, (req, res) => {
  db.prepare('UPDATE notifications SET read=1 WHERE user_id=?').run(req.user.id);
  res.json({ ok: true });
});

app.get('/api/notifications/unread-count', requireUser, (req, res) => {
  res.json({ count: db.prepare('SELECT COUNT(*) n FROM notifications WHERE user_id=? AND read=0').get(req.user.id).n });
});

app.get('/api/games', requireUser, (req, res) => {
  res.json({ games: GAME_META });
});

app.post('/api/games', requireUser, (req, res) => {
  const gameId = cleanString(req.body?.gameId, 40);
  if (!GAME_META[gameId]) return bad(res, 400, 'Unknown game.', 'BAD_GAME');
  let participants = [];
  if (req.body?.roomId) {
    const room = db.prepare('SELECT * FROM rooms WHERE id=?').get(req.body.roomId);
    if (!room) return bad(res, 404, 'Room not found.');
    if (!db.prepare('SELECT 1 FROM room_members WHERE room_id=? AND user_id=?').get(room.id, req.user.id)) return bad(res, 403, 'Join the room first.');
    participants = db.prepare('SELECT user_id FROM room_members WHERE room_id=? ORDER BY joined_at').all(room.id).map((m) => m.user_id).slice(0, 10);
  } else if (req.body?.peerId) {
    const peer = db.prepare('SELECT id FROM users WHERE id=? AND banned=0').get(req.body.peerId);
    if (!peer) return bad(res, 404, 'User not found.');
    participants = [req.user.id, peer.id];
  } else {
    participants = [req.user.id];
  }
  if (participants.length < 2) return bad(res, 400, 'Add at least one other player.');
  const { engine, code } = createGameSession(db, {
    gameId,
    roomId: req.body?.roomId || null,
    conversationId: req.body?.conversationId || null,
    hostId: req.user.id,
    participants,
    playerNames: Object.fromEntries(participants.map((id) => [id, db.prepare('SELECT username FROM users WHERE id=?').get(id)?.username || 'Player'])),
  });
  const state = engine.publicFor(req.user.id);
  if (req.body?.roomId) publishToRoom(room.id, { type: 'game:state', code, gameId, state });
  else if (req.body?.conversationId) publishToConversation(req.body.conversationId, { type: 'game:state', code, gameId, state });
  res.status(201).json({ code, state });
});

function engineByCode(code) {
  const row = db.prepare('SELECT * FROM game_sessions WHERE code=?').get(code);
  if (!row) return null;
  // GameEngine is exported as a class via getEngine's module; reconstruct with the same constructor.
  const { GameEngine } = globalThis.__SONDER_GAMES__ || {};
  if (!GameEngine) return null;
  return new GameEngine(db, row, JSON.parse(row.participants || '[]'));
}

app.get('/api/games/:code', requireUser, (req, res) => {
  const row = db.prepare('SELECT * FROM game_sessions WHERE code=?').get(req.params.code);
  if (!row) return bad(res, 404, 'Game not found.');
  const engine = getEngine(db, row.id);
  res.json({ state: engine.publicFor(req.user.id) });
});

app.post('/api/games/:code/actions', requireUser, (req, res) => {
  const row = db.prepare('SELECT * FROM game_sessions WHERE code=?').get(req.params.code);
  if (!row) return bad(res, 404, 'Game not found.');
  const engine = getEngine(db, row.id);
  const result = engine.act(req.user.id, cleanString(req.body?.action, 40), req.body?.payload || {});
  if (!result.ok) {
    if (result.code === 'NOT_PLAYER') return bad(res, 403, result.error, 'NOT_PLAYER');
    return bad(res, 400, result.error || 'Action not allowed.');
  }
  const state = engine.publicFor(req.user.id);
  const payload = { type: 'game:state', code: row.code, gameId: row.game_id, state };
  if (row.room_id) publishToRoom(row.room_id, payload);
  else if (row.conversation_id) publishToConversation(row.conversation_id, payload);
  res.json({ state });
});

app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    service: 'vex',
    uptime: Math.round(process.uptime()),
    users: db.prepare('SELECT COUNT(*) n FROM users').get().n,
    rooms: db.prepare('SELECT COUNT(*) n FROM rooms').get().n,
    online: db.prepare('SELECT COUNT(*) n FROM users WHERE is_online=1').get().n,
  });
});

/* Phone onboarding: the URL a phone on this network should use. */
app.get('/api/connection', (req, res) => {
  const port = Number(process.env.PORT) || 3211;
  let url = null;
  for (const addrs of Object.values(os.networkInterfaces())) {
    for (const a of addrs || []) {
      if (a.family === 'IPv4' && !a.internal) {
        url = `http://${a.address}:${port}/`;
        break;
      }
    }
    if (url) break;
  }
  res.json({ url, host: req.headers.host, port });
});

/* ------------------------------------------------------------------ */
/* REST fallback                                                       */
/* ------------------------------------------------------------------ */

app.use((req, res) => {
  if (req.path.startsWith('/api/')) return bad(res, 404, 'Not found.', 'NOT_FOUND');
  return res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

app.use((err, req, res, next) => {
  console.error(err);
  if (res.headersSent) return next(err);
  return bad(res, 500, 'Server error.', 'SERVER_ERROR');
});

/* ------------------------------------------------------------------ */
/* WebSocket: auth, presence, video, rooms, games, chat                 */
/* ------------------------------------------------------------------ */

const sockets = new Map(); // userId -> Set<ws>
const calls = new Map(); // callId -> {a,b,startedAt}
const activeCalls = new Set();
const waiting = new Map(); // userId -> prefs
const roomSockets = new Map(); // roomId -> Set<ws>
const roomCalls = new Map(); // roomId -> { id, hostId, startedAt, participants:Set<userId> }
const randomQueues = new Map(); // userId -> ws
const randomChats = new Map(); // chatId -> { id, userIds, messages, createdAt, lastActivityAt }

function addSocket(userId, ws) {
  if (!sockets.has(userId)) sockets.set(userId, new Set());
  sockets.get(userId).add(ws);
}

function removeSocket(userId, ws) {
  const set = sockets.get(userId);
  if (!set) return;
  set.delete(ws);
  if (!set.size) sockets.delete(userId);
}

function wsSend(ws, payload) {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(payload));
}

function emitToUser(userId, payload) {
  const set = sockets.get(userId);
  if (!set) return;
  for (const ws of set) wsSend(ws, payload);
}

function emitToRoom(roomId, payload) {
  const set = roomSockets.get(roomId);
  if (!set) return;
  for (const ws of set) wsSend(ws, payload);
}

function prefsFrom(input) {
  const src = input || {};
  return {
    gender: cleanString(src.gender, 20) || 'any',
    countries: Array.isArray(src.countries) ? src.countries.map((c) => cleanString(c, 2).toUpperCase()).filter(Boolean).slice(0, 10) : [],
    languages: Array.isArray(src.languages) ? src.languages.map((l) => cleanString(l, 40)).filter(Boolean).slice(0, 10) : [],
    interests: Array.isArray(src.interests) ? src.interests.map((i) => cleanString(i, 40)).filter(Boolean).slice(0, 10) : [],
    ageMin: Number(src.ageMin) || 18,
    ageMax: Number(src.ageMax) || 99,
    voiceOnly: !!src.voiceOnly,
    reconnect: !!src.reconnect,
  };
}

function peerProfile(userId, viewerId) {
  const row = db.prepare('SELECT * FROM users WHERE id=? AND banned=0').get(userId);
  return row ? profileWithComputed(row, viewerId) : null;
}

function findPeer(me, prefs) {
  const peers = db
    .prepare('SELECT * FROM users WHERE is_online=1 AND banned=0 AND id != ? ORDER BY is_online DESC, last_seen DESC')
    .all(me.id);
  const eligible = peers.filter((p) => matchEligibility(me, p, prefs));
  const scored = eligible
    .map((p) => {
      const compat = compatibility(me, p);
      const sharedLang = sharedItems(parseJSON(me.languages, []), parseJSON(p.languages, [])).length;
      const sharedInt = sharedItems(parseJSON(me.interests, []), parseJSON(p.interests, [])).length;
      return { p, score: compat.score + sharedLang * 6 + sharedInt * 3 };
    })
    .filter((r) => !activeCalls.has(r.p.id))
    .sort((a, b) => b.score - a.score || Date.parse(b.p.online_at || 0) - Date.parse(a.p.online_at || 0));
  return scored[0]?.p || null;
}

function icebreakersFor(interests = [], languages = []) {
  return ['casual', 'playful', 'deep'].map((mood) => aiIcebreakers(interests, languages, mood));
}

function startCall(a, b, initiatorId = null) {
  const callId = crypto.randomUUID();
  calls.set(callId, { a: a.id, b: b.id, startedAt: now() });
  activeCalls.add(a.id);
  activeCalls.add(b.id);
  waiting.delete(a.id);
  waiting.delete(b.id);
  const prefsMe = parseJSON(a.prefs, {});
  const prefsPeer = parseJSON(b.prefs, {});
  const secretForA = secretMatchStatus(a.id, b.id);
  const secretForB = secretMatchStatus(b.id, a.id);
  const sharedInt = sharedItems(parseJSON(a.interests, []), parseJSON(b.interests, []));
  const sharedLang = sharedItems(parseJSON(a.languages, []), parseJSON(b.languages, []));
  const ice = icebreakersFor(parseJSON(a.interests, []), parseJSON(a.languages, []));
  for (const [me, mate, secret] of [[a, b, secretForA], [b, a, secretForB]]) {
    const payload = {
      type: 'call:start',
      callId,
      mate: profileWithComputed(mate, me.id),
      compatibility: compatibility(me, mate),
      sharedInterests: sharedInt,
      sharedLanguages: sharedLang,
      secretMatch: secret,
      icebreakers: ice,
      voiceOnly: !!parseJSON(mate.prefs, {}).voiceOnly,
      initiator: initiatorId || a.id,
      startedAt: now(),
    };
    for (const ws of sockets.get(me.id) || []) wsSend(ws, payload);
  }
  const dur = db.prepare('SELECT * FROM match_history WHERE user_id=? AND peer_id=? ORDER BY started_at DESC LIMIT 1').get(a.id, b.id);
  if (!dur) {
    db.prepare('INSERT INTO match_history (id, user_id, peer_id, score, started_at, ended_at, duration_sec, outcome) VALUES (?, ?, ?, ?, ?, NULL, 0, NULL)').run(
      uid(), a.id, b.id, compatibility(a, b).score, now()
    );
    db.prepare('INSERT INTO match_history (id, user_id, peer_id, score, started_at, ended_at, duration_sec, outcome) VALUES (?, ?, ?, ?, ?, NULL, 0, NULL)').run(
      uid(), b.id, a.id, compatibility(b, a).score, now()
    );
  }
}

function endCall(callId, byId, reason = 'ended') {
  const call = calls.get(callId);
  if (!call) return;
  const peerId = call.a === byId ? call.b : call.a;
  calls.delete(callId);
  activeCalls.delete(call.a);
  activeCalls.delete(call.b);
  const payload = { type: 'call:ended', callId, by: byId, reason };
  for (const id of [call.a, call.b]) {
    for (const ws of sockets.get(id) || []) wsSend(ws, payload);
  }
  db.prepare('UPDATE match_history SET ended_at=?, duration_sec=MAX(0, CAST((julianday(?) - julianday(started_at)) * 86400 AS INTEGER)), outcome=? WHERE user_id=? AND peer_id=? AND ended_at IS NULL')
    .run(now(), now(), reason, byId, peerId);
  db.prepare('UPDATE match_history SET ended_at=?, duration_sec=MAX(0, CAST((julianday(?) - julianday(started_at)) * 86400 AS INTEGER)), outcome=? WHERE user_id=? AND peer_id=? AND ended_at IS NULL')
    .run(now(), now(), reason, peerId, byId);
}

function joinRoomSocket(ws, roomId) {
  if (!roomSockets.has(roomId)) roomSockets.set(roomId, new Set());
  roomSockets.get(roomId).add(ws);
}

function leaveRoomSocket(ws, roomId) {
  const set = roomSockets.get(roomId);
  if (!set) return;
  set.delete(ws);
  if (!set.size) roomSockets.delete(roomId);
}

function handleRoomJoin(ws, user, msg) {
  const roomId = cleanString(msg.roomId, 40);
  const row = db.prepare('SELECT * FROM rooms WHERE id=?').get(roomId);
  if (!row) return wsSend(ws, { type: 'error', code: 'ROOM_NOT_FOUND', message: 'Room not found.' });
  if (!db.prepare('SELECT 1 FROM room_members WHERE room_id=? AND user_id=?').get(row.id, user.id)) {
    if (row.password_hash && !verifyPassword(cleanString(msg.password, 100), row.password_hash)) {
      return wsSend(ws, { type: 'error', code: 'WRONG_PASSWORD', message: 'Incorrect room password.' });
    }
    const count = db.prepare('SELECT COUNT(*) n FROM room_members WHERE room_id=?').get(row.id).n;
    if (count >= row.max_participants) return wsSend(ws, { type: 'error', code: 'ROOM_FULL', message: 'Room is full.' });
    if (Number(user.age) < 18 && (row.category === 'Dating for adults' || row.visibility === 'private')) {
      return wsSend(ws, { type: 'error', code: 'MINOR_RESTRICTED', message: 'This room is restricted to adults.' });
    }
    const stamp = now();
    db.prepare('INSERT INTO room_members (room_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)').run(row.id, user.id, 'member', stamp);
    db.prepare('UPDATE rooms SET is_live=1, last_activity=? WHERE id=?').run(stamp, row.id);
    notify(row.host_id, { type: 'room_join', title: 'New room member', body: `${user.display_name} joined ${row.title}.`, refType: 'room', refId: row.id, link: `/rooms/${row.id}` });
  }
  joinRoomSocket(ws, row.id);
  const state = roomLiveState(row.id, user.id);
  wsSend(ws, { type: 'room:joined', room: state });
  publishToRoom(row.id, { type: 'room:participants', roomId: row.id, users: state.members.map((m) => m.user) });
}

function handleRoomMessage(ws, user, msg) {
  const row = db.prepare('SELECT * FROM rooms WHERE id=?').get(cleanString(msg.roomId, 40));
  if (!row || !db.prepare('SELECT 1 FROM room_members WHERE room_id=? AND user_id=?').get(row.id, user.id)) {
    return wsSend(ws, { type: 'error', code: 'NOT_IN_ROOM', message: 'Join this room first.' });
  }
  const body = cleanString(msg.body || msg.message, 2000);
  if (!body) return wsSend(ws, { type: 'error', code: 'EMPTY', message: 'Message cannot be empty.' });
  const mod = moderation(body, 'text');
  if (mod.action === 'hide') return wsSend(ws, { type: 'error', code: 'MODERATED', message: 'That message was blocked by moderation.' });
  const id = uid();
  db.prepare('INSERT INTO room_messages (id, room_id, user_id, body, created_at) VALUES (?, ?, ?, ?, ?)').run(id, row.id, user.id, body, now());
  db.prepare('UPDATE rooms SET last_activity=? WHERE id=?').run(now(), row.id);
  const u = publicUser(db.prepare('SELECT * FROM users WHERE id=?').get(user.id), user.id);
  const message = { id, room_id: row.id, sender_id: user.id, body, created_at: now(), user: u };
  publishToRoom(row.id, { type: 'room:message', message });
  wsSend(ws, { type: 'room:message:ack', message });
}

function roomCallUsers(call, viewerId) {
  return [...call.participants]
    .map((uid) => publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(uid), viewerId))
    .filter(Boolean);
}

function callMedia(call) {
  const out = {};
  for (const [uid, media] of (call.media || new Map())) out[uid] = media;
  return out;
}

function callHands(call) {
  const out = {};
  for (const [uid, hand] of (call.hands || new Map())) out[uid] = !!hand;
  return out;
}

function callInvites(call) {
  const out = {};
  for (const [uid, expiresAt] of (call.invites || new Map())) out[uid] = expiresAt;
  return out;
}

function roomCallState(roomId, call, viewerId, extra = {}) {
  return {
    roomId,
    callId: call.id,
    hostId: call.hostId,
    startedAt: call.startedAt,
    participants: [...call.participants],
    participantUsers: roomCallUsers(call, viewerId),
    hands: callHands(call),
    media: callMedia(call),
    invites: callInvites(call),
    ...extra,
  };
}

function handleRoomCallStart(ws, user, msg) {
  const roomId = cleanString(msg.roomId, 40);
  const row = db.prepare('SELECT * FROM rooms WHERE id=?').get(roomId);
  if (!row) return wsSend(ws, { type: 'error', code: 'ROOM_NOT_FOUND', message: 'Room not found.' });
  if (!db.prepare('SELECT 1 FROM room_members WHERE room_id=? AND user_id=?').get(row.id, user.id)) {
    return wsSend(ws, { type: 'error', code: 'NOT_IN_ROOM', message: 'Join the room before starting a call.' });
  }
  let call = roomCalls.get(row.id);
  if (!call) {
    const id = uid();
    call = {
      id,
      hostId: user.id,
      startedAt: now(),
      participants: new Set([user.id]),
      hands: new Map(),
      media: new Map(),
      invites: new Map(),
    };
    call.media.set(user.id, { audio: true, video: true });
    roomCalls.set(row.id, call);
  } else if (!call.participants.has(user.id)) {
    call.participants.add(user.id);
    call.media.set(user.id, { audio: true, video: true });
  }
  const payload = { type: 'room:call:started', ...roomCallState(row.id, call, user.id, { reason: 'started' }) };
  publishToRoom(row.id, payload);
  wsSend(ws, { type: 'room:call:start-ok', ...roomCallState(row.id, call, user.id, { reason: 'started' }) });
}

function handleRoomCallJoin(ws, user, msg) {
  const roomId = cleanString(msg.roomId, 40);
  const call = roomCalls.get(roomId);
  if (!call) return wsSend(ws, { type: 'error', code: 'CALL_NOT_STARTED', message: 'No group call is running in this room.' });
  if (!db.prepare('SELECT 1 FROM room_members WHERE room_id=? AND user_id=?').get(roomId, user.id)) {
    return wsSend(ws, { type: 'error', code: 'NOT_IN_ROOM', message: 'Join the room before joining the call.' });
  }
  if (!call.participants.has(user.id)) {
    call.participants.add(user.id);
    call.media.set(user.id, { audio: true, video: true });
  }
  const payload = { type: 'room:call:joined', ...roomCallState(roomId, call, user.id, { userId: user.id, reason: 'joined' }) };
  publishToRoom(roomId, payload);
  wsSend(ws, { type: 'room:call:join-ok', ...roomCallState(roomId, call, user.id, { userId: user.id, reason: 'joined' }) });
}

function handleRoomCallLeave(ws, user, msg) {
  const roomId = cleanString(msg.roomId, 40);
  const call = roomCalls.get(roomId);
  if (!call) return wsSend(ws, { type: 'error', code: 'CALL_NOT_STARTED', message: 'No group call is running in this room.' });
  if (!call.participants.has(user.id)) return wsSend(ws, { type: 'error', code: 'NOT_IN_CALL', message: 'You are not in this call.' });
  call.participants.delete(user.id);
  call.hands?.delete(user.id);
  call.media?.delete(user.id);
  call.invites?.delete(user.id);
  const ended = call.participants.size === 0;
  if (ended) roomCalls.delete(roomId);
  else if (call.hostId === user.id) call.hostId = [...call.participants][0];
  const payload = {
    type: ended ? 'room:call:ended' : 'room:call:left',
    roomId,
    callId: call.id,
    userId: user.id,
    reason: ended ? 'empty' : 'left',
    participants: [...call.participants],
    participantUsers: roomCallUsers(call, user.id),
    hands: callHands(call),
    media: callMedia(call),
    invites: callInvites(call),
  };
  publishToRoom(roomId, payload);
  wsSend(ws, { type: 'room:call:leave-ok', roomId, callId: call.id, participants: payload.participants, participantUsers: payload.participantUsers || [], hands: payload.hands, media: payload.media, invites: payload.invites });
}

function handleRoomCallEnd(ws, user, msg) {
  const roomId = cleanString(msg.roomId, 40);
  const call = roomCalls.get(roomId);
  if (!call) return wsSend(ws, { type: 'error', code: 'CALL_NOT_STARTED', message: 'No group call is running in this room.' });
  if (!call.participants.has(user.id)) return wsSend(ws, { type: 'error', code: 'NOT_IN_CALL', message: 'You are not in this call.' });
  const id = call.id;
  roomCalls.delete(roomId);
  const payload = { type: 'room:call:ended', roomId, callId: id, userId: user.id, reason: cleanString(msg.reason, 40) || 'ended', participants: [] };
  publishToRoom(roomId, payload);
  wsSend(ws, { type: 'room:call:end-ok', roomId, callId: id, participants: [], participantUsers: [] });
}

function handleRoomCallSignal(ws, user, msg) {
  const roomId = cleanString(msg.roomId, 40);
  const call = roomCalls.get(roomId);
  if (!call) return wsSend(ws, { type: 'error', code: 'CALL_NOT_STARTED', message: 'No group call is running in this room.' });
  if (!call.participants.has(user.id)) return wsSend(ws, { type: 'error', code: 'NOT_IN_CALL', message: 'You are not in this call.' });
  const to = cleanString(msg.to, 40);
  if (!call.participants.has(to)) return wsSend(ws, { type: 'error', code: 'NOT_IN_CALL', message: 'Recipient is not in this call.' });
  publishToRoom(roomId, {
    type: 'room:call:signal',
    roomId,
    callId: call.id,
    from: user.id,
    to,
    data: msg.data || {},
  });
}

function handleRoomCallHand(ws, user, msg) {
  const roomId = cleanString(msg.roomId, 40);
  const call = roomCalls.get(roomId);
  if (!call) return wsSend(ws, { type: 'error', code: 'CALL_NOT_STARTED', message: 'No group call is running in this room.' });
  if (!call.participants.has(user.id)) return wsSend(ws, { type: 'error', code: 'NOT_IN_CALL', message: 'You are not in this call.' });
  if (!call.hands) call.hands = new Map();
  const hand = !!msg.hand;
  call.hands.set(user.id, hand);
  const payload = { type: 'room:call:hand', roomId, callId: call.id, userId: user.id, hand, hands: callHands(call) };
  publishToRoom(roomId, payload);
  wsSend(ws, payload);
}

function handleRoomCallMedia(ws, user, msg) {
  const roomId = cleanString(msg.roomId, 40);
  const call = roomCalls.get(roomId);
  if (!call) return wsSend(ws, { type: 'error', code: 'CALL_NOT_STARTED', message: 'No group call is running in this room.' });
  if (!call.participants.has(user.id)) return wsSend(ws, { type: 'error', code: 'NOT_IN_CALL', message: 'You are not in this call.' });
  if (!call.media) call.media = new Map();
  const media = { audio: msg.audio !== false, video: msg.video !== false };
  call.media.set(user.id, media);
  const payload = { type: 'room:call:media', roomId, callId: call.id, userId: user.id, media, mediaUsers: callMedia(call), media: callMedia(call) };
  publishToRoom(roomId, payload);
  wsSend(ws, payload);
}

function handleRoomCallInvite(ws, user, msg) {
  const roomId = cleanString(msg.roomId, 40);
  const call = roomCalls.get(roomId);
  if (!call) return wsSend(ws, { type: 'error', code: 'CALL_NOT_STARTED', message: 'No group call is running in this room.' });
  if (!call.participants.has(user.id)) return wsSend(ws, { type: 'error', code: 'NOT_IN_CALL', message: 'You are not in this call.' });
  const targetId = cleanString(msg.userId, 40);
  if (!targetId) return wsSend(ws, { type: 'error', code: 'BAD_REQUEST', message: 'Choose a room member to invite.' });
  if (targetId === user.id) return wsSend(ws, { type: 'error', code: 'BAD_REQUEST', message: 'You are already in this call.' });
  if (call.participants.has(targetId)) return wsSend(ws, { type: 'error', code: 'ALREADY_IN_CALL', message: 'That person is already in the call.' });
  const target = db.prepare('SELECT * FROM users WHERE id=? AND banned=0').get(targetId);
  if (!target) return wsSend(ws, { type: 'error', code: 'USER_NOT_FOUND', message: 'User not found.' });
  if (!db.prepare('SELECT 1 FROM room_members WHERE room_id=? AND user_id=?').get(roomId, targetId)) {
    return wsSend(ws, { type: 'error', code: 'NOT_IN_ROOM', message: 'Invite them to the room first.' });
  }
  const expiresAt = Date.now() + 60 * 1000;
  if (!call.invites) call.invites = new Map();
  call.invites.set(targetId, expiresAt);
  const invite = {
    type: 'room:call:invite',
    roomId,
    callId: call.id,
    inviterId: user.id,
    inviter: publicUser(db.prepare('SELECT * FROM users WHERE id=?').get(user.id), target.id),
    targetId,
    roomTitle: cleanString(rowTitle(roomId), 120),
    expiresAt,
  };
  publishToUsers([targetId], invite);
  wsSend(ws, { type: 'room:call:invite-ok', roomId, callId: call.id, targetId, participantUsers: roomCallUsers(call, user.id) });
}

function rowTitle(roomId) {
  const row = db.prepare('SELECT title FROM rooms WHERE id=?').get(roomId);
  return row ? row.title : '';
}

function handleGameCreate(ws, user, msg) {
  const gameId = cleanString(msg.gameId, 40);
  if (!GAME_META[gameId]) return wsSend(ws, { type: 'error', code: 'BAD_GAME', message: 'Unknown game.' });
  let participants = [];
  let broadcast = null;
  if (msg.roomId) {
    const room = db.prepare('SELECT * FROM rooms WHERE id=?').get(msg.roomId);
    if (!room || !db.prepare('SELECT 1 FROM room_members WHERE room_id=? AND user_id=?').get(room.id, user.id)) {
      return wsSend(ws, { type: 'error', code: 'NOT_IN_ROOM', message: 'Join the room first.' });
    }
    participants = db.prepare('SELECT user_id FROM room_members WHERE room_id=? ORDER BY joined_at').all(room.id).map((m) => m.user_id).slice(0, 10);
    broadcast = { roomId: room.id };
  } else if (msg.conversationId) {
    const conv = db.prepare('SELECT * FROM conversations WHERE id=?').get(msg.conversationId);
    if (!conv || !db.prepare('SELECT 1 FROM conversation_members WHERE conversation_id=? AND user_id=?').get(conv.id, user.id)) {
      return wsSend(ws, { type: 'error', code: 'NOT_IN_CONVERSATION', message: 'Join that conversation first.' });
    }
    participants = db.prepare('SELECT user_id FROM conversation_members WHERE conversation_id=?').all(conv.id).map((m) => m.user_id);
    broadcast = { conversationId: conv.id };
  } else {
    return wsSend(ws, { type: 'error', code: 'NEED_ROOM_OR_CONVERSATION', message: 'Create the game in a room or conversation.' });
  }
  if (participants.length < 2) return wsSend(ws, { type: 'error', code: 'NEED_PLAYERS', message: 'Add at least one other player.' });
  const { engine, code } = createGameSession(db, {
    gameId,
    roomId: broadcast.roomId || null,
    conversationId: broadcast.conversationId || null,
    hostId: user.id,
    participants,
    playerNames: Object.fromEntries(participants.map((id) => [id, db.prepare('SELECT username FROM users WHERE id=?').get(id)?.username || 'Player'])),
  });
  const state = engine.publicFor(user.id);
  const payload = { type: 'game:state', code, gameId, state };
  if (broadcast.roomId) publishToRoom(broadcast.roomId, payload);
  else publishToConversation(broadcast.conversationId, payload);
  wsSend(ws, { type: 'game:created', code, gameId, state });
}

function handleGameAction(ws, user, msg) {
  const code = cleanString(msg.code, 20);
  const row = db.prepare('SELECT * FROM game_sessions WHERE code=?').get(code);
  if (!row) return wsSend(ws, { type: 'error', code: 'GAME_NOT_FOUND', message: 'Game not found.' });
  const engine = getEngine(db, row.id);
  const result = engine.act(user.id, cleanString(msg.action, 40), msg.payload || {});
  if (!result.ok) return wsSend(ws, { type: 'error', code: 'ACTION_FAILED', message: result.error || 'Action failed.' });
  const state = engine.publicFor(user.id);
  const payload = { type: 'game:state', code, gameId: row.game_id, state };
  if (row.room_id) publishToRoom(row.room_id, payload);
  else if (row.conversation_id) publishToConversation(row.conversation_id, payload);
  wsSend(ws, { type: 'game:action-ok', code, state });
}

function randomPartner(chat, userId) {
  return chat.userIds[0] === userId ? chat.userIds[1] : chat.userIds[0];
}

function randomChatView(chat, userId) {
  const partner = db.prepare('SELECT * FROM users WHERE id=? AND banned=0').get(randomPartner(chat, userId));
  const messages = chat.messages.map((m) => ({
    id: m.id,
    senderId: m.senderId,
    mine: m.senderId === userId,
    body: m.body,
    createdAt: m.createdAt,
  }));
  return {
    chatId: chat.id,
    partner: partner ? publicUser(partner, userId) : null,
    messages,
    createdAt: chat.createdAt,
    lastActivityAt: chat.lastActivityAt,
    video: chat.userIds.every((id) => Number(db.prepare('SELECT age FROM users WHERE id=?').get(id)?.age || 0) >= 18),
    initiator: chat.initiatorId || chat.userIds[0],
  };
}

function endRandomChat(chatId, reason = 'ended') {
  const chat = randomChats.get(chatId);
  if (!chat) return;
  for (const [id, call] of calls) {
    if (chat.userIds.includes(call.a) && chat.userIds.includes(call.b)) endCall(id, chat.userIds[0], 'random-' + reason);
  }
  randomChats.delete(chatId);
  for (const userId of chat.userIds) emitToUser(userId, { type: 'random:ended', chatId, reason });
}

function pairRandomChats(a, b) {
  const chat = {
    id: uid(),
    userIds: [a.id, b.id],
    initiatorId: a.id,
    messages: [],
    createdAt: now(),
    lastActivityAt: now(),
  };
  randomChats.set(chat.id, chat);
  if (Number(a.age) >= 18 && Number(b.age) >= 18) startCall(a, b, a.id);
  for (const user of [a, b]) {
    emitToUser(user.id, { type: 'random:matched', chat: randomChatView(chat, user.id) });
  }
}

function handleRandomJoin(ws, user) {
  if (randomQueues.get(user.id) === ws) {
    wsSend(ws, { type: 'random:waiting', position: randomQueues.size, message: 'Waiting for a stranger…' });
    return;
  }
  // If this socket already has a chat, close it and re-queue.
  for (const [chatId, chat] of [...randomChats]) {
    if (chat.userIds.includes(user.id)) endRandomChat(chatId, 'new_request');
  }
  randomQueues.delete(user.id);
  randomQueues.set(user.id, ws);
  wsSend(ws, { type: 'random:waiting', position: randomQueues.size, message: 'Waiting for a stranger…' });

  for (const [otherId, otherWs] of randomQueues) {
    if (otherId === user.id) continue;
    if (otherWs.readyState !== 1) { randomQueues.delete(otherId); continue; }
    const other = db.prepare('SELECT * FROM users WHERE id=? AND banned=0').get(otherId);
    if (!other) { randomQueues.delete(otherId); continue; }
    if (db.prepare('SELECT 1 FROM blocks WHERE (blocker_id=? AND blocked_id=?) OR (blocker_id=? AND blocked_id=?) LIMIT 1').get(user.id, other.id, other.id, user.id)) continue;
    randomQueues.delete(user.id);
    randomQueues.delete(otherId);
    pairRandomChats(user, other);
    return;
  }
}

function handleRandomLeave(ws, user) {
  for (const [id, chat] of [...randomChats]) {
    if (chat.userIds.includes(user.id)) endRandomChat(id, 'left');
  }
  if (randomQueues.get(user.id) === ws) randomQueues.delete(user.id);
  wsSend(ws, { type: 'random:left' });
}

function handleRandomMessage(ws, user, msg) {
  const chatId = cleanString(msg.chatId, 40);
  const chat = randomChats.get(chatId);
  if (!chat || !chat.userIds.includes(user.id)) return wsSend(ws, { type: 'error', code: 'NOT_IN_RANDOM_CHAT', message: 'Join a random chat first.' });
  const body = cleanString(msg.body || msg.text, 2000);
  if (!body) return wsSend(ws, { type: 'error', code: 'EMPTY', message: 'Message cannot be empty.' });
  const mod = moderation(body, 'text');
  if (mod.action === 'hide') return wsSend(ws, { type: 'error', code: 'MODERATED', message: 'That message was blocked by moderation.' });
  const id = uid();
  const createdAt = now();
  chat.messages.push({ id, senderId: user.id, body, createdAt });
  chat.lastActivityAt = createdAt;
  const message = { id, senderId: user.id, body, createdAt };
  for (const userId of chat.userIds) emitToUser(userId, { type: 'random:message', chatId, message });
  wsSend(ws, { type: 'random:message:ack', chatId, message });
}

function handleWsMessage(ws, user, msg) {
  switch (msg.type) {
    case 'ping':
      return wsSend(ws, { type: 'pong', at: now() });
    case 'video:join': {
      if (Number(user.age) < 18) return wsSend(ws, { type: 'error', code: 'MINOR_RESTRICTED', message: 'Video is limited to adults.' });
      if (activeCalls.has(user.id)) return wsSend(ws, { type: 'error', code: 'ALREADY_IN_CALL', message: 'End your current call first.' });
      const prefs = prefsFrom(msg.prefs || user.prefs);
      const peer = findPeer(user, prefs);
      if (peer && waiting.has(peer.id)) return startCall(user, peer, user.id);
      waiting.set(user.id, prefs);
      const position = waiting.size;
      wsSend(ws, { type: 'video:waiting', position, message: 'Waiting for a match…' });
      // Try to pair with an existing waiter.
      for (const [id, prefs2] of waiting) {
        if (id === user.id) continue;
        const other = db.prepare('SELECT * FROM users WHERE id=?').get(id);
        if (!other) { waiting.delete(id); continue; }
        if (matchEligibility(user, other, prefs) && matchEligibility(other, user, prefs2)) {
          waiting.delete(user.id);
          waiting.delete(id);
          return startCall(other, user, user.id);
        }
      }
      return;
    }
    case 'random:join':
      return handleRandomJoin(ws, user);
    case 'random:leave':
      return handleRandomLeave(ws, user);
    case 'random:message':
      return handleRandomMessage(ws, user, msg);
    case 'random:next': {
      for (const [id, chat] of [...randomChats]) if (chat.userIds.includes(user.id)) endRandomChat(id, 'next');
      if (randomQueues.get(user.id) === ws) randomQueues.delete(user.id);
      return handleRandomJoin(ws, user);
    }
    case 'video:next':
      if (activeCalls.has(user.id)) {
        for (const [id, call] of calls) if (call.a === user.id || call.b === user.id) endCall(id, user.id, 'next');
      }
      return handleWsMessage(ws, user, { type: 'video:join', prefs: msg.prefs || user.prefs });
    case 'call:end': {
      for (const [id, call] of calls) if (call.a === user.id || call.b === user.id) endCall(id, user.id, msg.reason || 'ended');
      return;
    }
    case 'signal':
      for (const [id, call] of calls) {
        if ((call.a === user.id || call.b === user.id) && call.a === msg.to || call.b === msg.to) {
          const mate = call.a === user.id ? call.b : call.a;
          emitToUser(mate, { type: 'signal', from: user.id, callId: msg.callId, data: msg.data });
          return;
        }
      }
      return;
    case 'room:join':
      return handleRoomJoin(ws, user, msg);
    case 'room:leave': {
      const roomId = cleanString(msg.roomId, 40);
      const row = db.prepare('SELECT * FROM rooms WHERE id=?').get(roomId);
      if (row) {
        db.prepare('DELETE FROM room_members WHERE room_id=? AND user_id=?').run(row.id, user.id);
        const remaining = db.prepare('SELECT COUNT(*) n FROM room_members WHERE room_id=?').get(row.id).n;
        db.prepare('UPDATE rooms SET is_live=?, last_activity=? WHERE id=?').run(remaining ? 1 : 0, now(), row.id);
      }
      leaveRoomSocket(ws, roomId);
      return wsSend(ws, { type: 'room:left', roomId });
    }
    case 'room:message':
      return handleRoomMessage(ws, user, msg);
    case 'room:poll': {
      const row = db.prepare('SELECT * FROM rooms WHERE id=?').get(cleanString(msg.roomId, 40));
      if (!row) return;
      const member = db.prepare('SELECT * FROM room_members WHERE room_id=? AND user_id=?').get(row.id, user.id);
      if (!member || (member.role !== 'host' && member.role !== 'moderator')) return wsSend(ws, { type: 'error', code: 'FORBIDDEN', message: 'Only host/moderator can poll.' });
      const question = cleanString(msg.question, 200);
      const options = Array.isArray(msg.options) ? msg.options.map((o) => cleanString(o, 100)).filter(Boolean).slice(0, 8) : [];
      if (!question || options.length < 2) return wsSend(ws, { type: 'error', code: 'BAD_POLL', message: 'Question and two options required.' });
      const id = uid();
      db.prepare('INSERT INTO room_polls (id, room_id, question, options, status, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, row.id, question, JSON.stringify(options), 'open', user.id, now());
      const poll = { ...db.prepare('SELECT * FROM room_polls WHERE id=?').get(id), options };
      publishToRoom(row.id, { type: 'room:poll', poll });
      return;
    }
    case 'room:vote': {
      const poll = db.prepare('SELECT * FROM room_polls WHERE id=? AND room_id=?').get(cleanString(msg.pollId, 40), cleanString(msg.roomId, 40));
      const member = poll ? db.prepare('SELECT * FROM room_members WHERE room_id=? AND user_id=?').get(poll.room_id, user.id) : null;
      if (!member) return wsSend(ws, { type: 'error', code: 'NOT_IN_ROOM', message: 'Join the room first.' });
      if (!poll || poll.status !== 'open') return wsSend(ws, { type: 'error', code: 'BAD_POLL', message: 'Poll is not open.' });
      const index = Number(msg.optionIndex);
      if (!Number.isInteger(index) || index < 0 || index >= parseJSON(poll.options, []).length) return wsSend(ws, { type: 'error', code: 'BAD_OPTION', message: 'Invalid option.' });
      db.prepare('INSERT OR REPLACE INTO room_poll_votes (poll_id, user_id, option_index, voted_at) VALUES (?, ?, ?, ?)').run(poll.id, user.id, index, now());
      const totals = parseJSON(poll.options, []).map((_, i) => db.prepare('SELECT COUNT(*) n FROM room_poll_votes WHERE poll_id=? AND option_index=?').get(poll.id, i).n);
      publishToRoom(poll.room_id, { type: 'room:vote', pollId: poll.id, totals: { poll_id: poll.id, totals, totalVotes: totals.reduce((a, b) => a + b, 0) } });
      return;
    }
    case 'room:watch': {
      const row = db.prepare('SELECT * FROM rooms WHERE id=?').get(cleanString(msg.roomId, 40));
      if (!row) return;
      const member = db.prepare('SELECT * FROM room_members WHERE room_id=? AND user_id=?').get(row.id, user.id);
      if (!member || (member.role !== 'host' && member.role !== 'moderator')) return wsSend(ws, { type: 'error', code: 'FORBIDDEN', message: 'Only host/moderator can start a watch party.' });
      const rights = cleanString(msg.rights, 30);
      if (!['licensed', 'user-provided'].includes(rights)) return wsSend(ws, { type: 'error', code: 'RIGHTS_REQUIRED', message: 'Rights must be licensed or user-provided.' });
      const id = uid();
      db.prepare('INSERT INTO watch_sessions (id, room_id, media_url, media_title, media_kind, rights, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
        id, row.id, cleanString(msg.mediaUrl, 1000), cleanString(msg.mediaTitle, 200), cleanString(msg.mediaKind, 20) || 'video', rights, user.id, now()
      );
      const watch = db.prepare('SELECT * FROM watch_sessions WHERE id=?').get(id);
      publishToRoom(row.id, { type: 'room:watch', watch });
      return;
    }
    case 'room:speaking':
    case 'room:mute': {
      const roomId = cleanString(msg.roomId, 40);
      if (!db.prepare('SELECT 1 FROM room_members WHERE room_id=? AND user_id=?').get(roomId, user.id)) return;
      publishToRoom(roomId, { type: 'room:presence', roomId, userId: user.id, speaking: msg.type === 'room:speaking' ? !!msg.speaking : null, muted: msg.type === 'room:mute' ? !!msg.muted : null });
      return;
    }
    case 'room:reaction': {
      const roomId = cleanString(msg.roomId, 40);
      if (!db.prepare('SELECT 1 FROM room_members WHERE room_id=? AND user_id=?').get(roomId, user.id)) return;
      publishToRoom(roomId, { type: 'room:reaction', roomId, userId: user.id, emoji: cleanString(msg.emoji, 16) });
      return;
    }
    case 'room:call:start': {
      return handleRoomCallStart(ws, user, msg);
    }
    case 'room:call:join': {
      return handleRoomCallJoin(ws, user, msg);
    }
    case 'room:call:leave': {
      return handleRoomCallLeave(ws, user, msg);
    }
    case 'room:call:end': {
      return handleRoomCallEnd(ws, user, msg);
    }
    case 'room:call:signal': {
      return handleRoomCallSignal(ws, user, msg);
    }
    case 'room:call:hand': {
      return handleRoomCallHand(ws, user, msg);
    }
    case 'room:call:media': {
      return handleRoomCallMedia(ws, user, msg);
    }
    case 'room:call:invite': {
      return handleRoomCallInvite(ws, user, msg);
    }
    case 'typing': {
      const conv = db.prepare('SELECT * FROM conversations WHERE id=?').get(cleanString(msg.conversationId, 40));
      if (!conv || !db.prepare('SELECT 1 FROM conversation_members WHERE conversation_id=? AND user_id=?').get(conv.id, user.id)) return;
      publishToConversation(conv.id, { type: 'typing', conversationId: conv.id, userId: user.id, isTyping: !!msg.isTyping });
      return;
    }
    case 'message': {
      const conv = db.prepare('SELECT * FROM conversations WHERE id=?').get(cleanString(msg.conversationId, 40));
      if (!conv || !db.prepare('SELECT 1 FROM conversation_members WHERE conversation_id=? AND user_id=?').get(conv.id, user.id)) return wsSend(ws, { type: 'error', code: 'NOT_IN_CONVERSATION', message: 'Not in conversation.' });
      if (conv.request_status === 'blocked') return wsSend(ws, { type: 'error', code: 'BLOCKED', message: 'Conversation blocked.' });
      try {
        const { message } = insertMessage({
          conversationId: conv.id,
          senderId: user.id,
          body: msg.body,
          type: cleanString(msg.type, 20) || 'text',
          fileUrl: cleanString(msg.fileUrl, 500) || null,
          replyTo: cleanString(msg.replyTo, 40) || null,
        });
        const peerId = conv.direct_peer;
        notify(peerId, { type: 'message', title: 'New message', body: 'You have a new message.', refType: 'conversation', refId: conv.id, link: `/messages/${conv.id}` });
        publishMessage(conv.id, message, { clientId: msg.clientId || null });
        return wsSend(ws, { type: 'message:ack', message });
      } catch (err) {
        if (err.code === 'SPAM') return wsSend(ws, { type: 'error', code: 'SPAM', message: 'Message blocked by spam check.' });
        if (err.code === 'NOT_A_MEMBER') return wsSend(ws, { type: 'error', code: 'NOT_IN_CONVERSATION', message: 'Not in conversation.' });
        throw err;
      }
    }
    case 'read': {
      const conv = db.prepare('SELECT * FROM conversations WHERE id=?').get(cleanString(msg.conversationId, 40));
      if (!conv || !db.prepare('SELECT 1 FROM conversation_members WHERE conversation_id=? AND user_id=?').get(conv.id, user.id)) return;
      const msgs = db.prepare('SELECT id FROM messages WHERE conversation_id=? AND sender_id != ? ORDER BY created_at DESC').all(conv.id, user.id);
      const stamp = now();
      const mark = db.prepare('INSERT OR REPLACE INTO message_reads (message_id, user_id, read_at) VALUES (?, ?, ?)');
      for (const m of msgs) mark.run(m.id, user.id, stamp);
      publishToConversation(conv.id, { type: 'messages:read', userId: user.id, conversationId: conv.id, readAt: stamp });
      return;
    }
    case 'game:create':
      return handleGameCreate(ws, user, msg);
    case 'game:action':
      return handleGameAction(ws, user, msg);
    default:
      return wsSend(ws, { type: 'error', code: 'UNKNOWN_TYPE', message: `Unknown message type: ${msg.type}` });
  }
}

const wsConnections = new Map();

wss.on('connection', (ws, req) => {
  const ip = req.socket.remoteAddress || 'unknown';
  const ts = Date.now();
  let bucket = wsConnections.get(ip);
  if (!bucket || ts >= bucket.reset) {
    bucket = { count: 0, reset: ts + 60000 };
    wsConnections.set(ip, bucket);
  }
  if (bucket.count >= 500) {
    ws.close(1013, 'Too many connections. Try again later.');
    return;
  }
  bucket.count += 1;
  ws.on('close', () => {
    bucket.count = Math.max(0, bucket.count - 1);
  });

  let user = null;
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return wsSend(ws, { type: 'error', code: 'BAD_JSON', message: 'Invalid JSON.' }); }
    if (!msg || typeof msg.type !== 'string') return wsSend(ws, { type: 'error', code: 'BAD_MESSAGE', message: 'Missing type.' });
    if (msg.type === 'auth') {
      const token = String(msg.token || '');
      const row = db.prepare('SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires_at>?').get(token, now());
      if (!row) return wsSend(ws, { type: 'error', code: 'UNAUTHENTICATED', message: 'Please sign in again.' });
      user = row;
      addSocket(user.id, ws);
      setOnline(user, true);
      wsSend(ws, { type: 'auth:ok', user: publicUser(user, user.id), at: now() });
      emitToUser(user.id, presence(user));
      return;
    }
    if (!user) return wsSend(ws, { type: 'error', code: 'UNAUTHENTICATED', message: 'Sign in first.' });
    if (msg.type === 'ping') return wsSend(ws, { type: 'pong', at: now() });
    try {
      handleWsMessage(ws, user, msg);
    } catch (err) {
      console.error('WS error', err);
      wsSend(ws, { type: 'error', code: 'SERVER_ERROR', message: 'Server error.' });
    }
  });
  ws.on('close', () => {
    if (user) {
      removeSocket(user.id, ws);
      if (randomQueues.get(user.id) === ws) randomQueues.delete(user.id);
      for (const [id, chat] of [...randomChats]) if (chat.userIds.includes(user.id)) endRandomChat(id, 'disconnected');
      for (const [roomId, set] of roomSockets) { if (set.has(ws)) leaveRoomSocket(ws, roomId); }
      for (const [roomId, call] of [...roomCalls]) {
        if (call.participants.has(user.id)) {
          call.participants.delete(user.id);
          if (!call.participants.size) roomCalls.delete(roomId);
          else if (call.hostId === user.id) call.hostId = [...call.participants][0];
          publishToRoom(roomId, {
            type: 'room:call:left',
            roomId,
            callId: call.id,
            userId: user.id,
            participants: [...call.participants],
            participantUsers: [...call.participants].map((uid) => publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(uid), user.id)).filter(Boolean),
          });
        }
      }
      waiting.delete(user.id);
      for (const [id, call] of calls) if (call.a === user.id || call.b === user.id) endCall(id, user.id, 'disconnected');
      const remaining = sockets.get(user.id);
      if (!remaining) {
        setOnline(user, false);
        emitToUser(user.id, presenceOff(user));
      }
    }
  });
});

const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) { ws.terminate(); continue; }
    ws.isAlive = false;
    ws.ping();
  }
}, 30000);
wss.on('close', () => clearInterval(heartbeat));

const PORT = Number(process.env.PORT) || 3211;
server.listen(PORT, process.env.HOST || undefined, () => {
  console.log(`VEX running at http://localhost:${PORT}`);
  console.log(`Health: http://localhost:${PORT}/api/health`);
});
