import { DatabaseSync } from 'node:sqlite';
import { randomUUID, scryptSync, randomBytes } from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';

export const DB_PATH = process.env.DB_PATH || path.join(process.cwd(), 'sonder.db');

export const INTERESTS = [
  'Music', 'Gaming', 'Art & design', 'Film & TV', 'Travel', 'Food & cooking',
  'Tech & coding', 'Photography', 'Sports', 'Fitness', 'Reading', 'Pets',
  'Language exchange', 'Dance', 'Nature', 'Fashion', 'Sci-fi', 'Volleyball',
  'Chess', 'Cooking', 'Mental health', 'Startups', 'Music production', 'Running'
];

export const COUNTRIES = [
  ['US', 'United States'], ['CA', 'Canada'], ['GB', 'United Kingdom'], ['IE', 'Ireland'],
  ['DE', 'Germany'], ['FR', 'France'], ['ES', 'Spain'], ['NL', 'Netherlands'],
  ['IN', 'India'], ['JP', 'Japan'], ['BR', 'Brazil'], ['NG', 'Nigeria'],
  ['PH', 'Philippines'], ['AU', 'Australia'], ['MX', 'Mexico'], ['KE', 'Kenya']
];

export const LANGUAGES = [
  'English', 'Spanish', 'Hindi', 'Japanese', 'Portuguese', 'French', 'German',
  'Arabic', 'Mandarin', 'Korean', 'Russian', 'Italian'
];

export const CATEGORIES = [
  'General conversation', 'Music', 'Gaming', 'Comedy', 'Sports', 'Movies',
  'Technology', 'Language exchange', 'Late-night conversations', 'Dating for adults'
];

export const REACTIONS = ['fire', 'laugh', 'heart', 'shock', 'applause', 'confused'];

export const GAME_DEFS = [
  { id: 'truth-or-dare', title: 'Truth or Dare', emoji: '🔥', group: 'Party' },
  { id: 'wyr', title: 'Would You Rather', emoji: '🌀', group: 'Party' },
  { id: 'twenty-questions', title: '20 Questions', emoji: '🔍', group: 'Party' },
  { id: 'two-truths', title: 'Two Truths and a Lie', emoji: '🎭', group: 'Party' },
  { id: 'trivia', title: 'Trivia Battles', emoji: '🧠', group: 'Quiz' },
  { id: 'guess-song', title: 'Guess the Song', emoji: '🎵', group: 'Quiz' },
  { id: 'word-association', title: 'Word Association', emoji: '🔗', group: 'Party' },
  { id: 'drawing', title: 'Drawing & Guessing', emoji: '✏️', group: 'Creative' },
  { id: 'personality', title: 'Personality Quiz', emoji: '💫', group: 'Quiz' },
  { id: 'rps', title: 'Rock Paper Scissors', emoji: '✊', group: 'Quick' },
  { id: 'guess-country', title: 'Guess the Country', emoji: '🌍', group: 'Quiz' },
  { id: 'speed-questions', title: 'Speed Questions', emoji: '⏱️', group: 'Quick' }
];

export function hashPassword(password, salt = randomBytes(16).toString('hex')) {
  const hash = scryptSync(password, salt, 64).toString('hex');
  return { salt, hash: `scrypt$${salt}$${hash}` };
}

export function verifyPassword(password, stored) {
  try {
    const [, salt, expected] = stored.split('$');
    if (!salt || !expected) return false;
    const actual = scryptSync(password, salt, 64).toString('hex');
    return actual === expected;
  } catch {
    return false;
  }
}

export function createDb(file = DB_PATH) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA foreign_keys = ON');
  // Lightweight migrations for databases created before later columns existed.
  const messageColumns = db.prepare('PRAGMA table_info(messages)').all().map((c) => c.name);
  const hasMessagesTable = Boolean(db.prepare("SELECT 1 AS ok FROM sqlite_master WHERE type='table' AND name='messages'").get());
  if (hasMessagesTable && !messageColumns.includes('moderated')) db.exec('ALTER TABLE messages ADD COLUMN moderated INTEGER DEFAULT 0');
  db.exec(`
    CREATE TABLE IF NOT EXISTS message_reactions (
      message_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      emoji TEXT NOT NULL,
      created_at TEXT,
      PRIMARY KEY(message_id, user_id, emoji)
    );
    CREATE TABLE IF NOT EXISTS message_reads (
      message_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      read_at TEXT,
      PRIMARY KEY(message_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS follows (
      follower_id TEXT NOT NULL,
      followee_id TEXT NOT NULL,
      created_at TEXT,
      PRIMARY KEY(follower_id, followee_id)
    );
    CREATE TABLE IF NOT EXISTS private_interests (
      user_id TEXT NOT NULL,
      interest TEXT NOT NULL,
      created_at TEXT,
      PRIMARY KEY(user_id, interest)
    );
    CREATE TABLE IF NOT EXISTS activity (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      ref_id TEXT,
      created_at TEXT
    );
    CREATE TABLE IF NOT EXISTS watch_sessions (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL,
      media_url TEXT NOT NULL,
      media_title TEXT NOT NULL,
      media_kind TEXT DEFAULT 'video',
      rights TEXT NOT NULL,
      created_by TEXT NOT NULL,
      created_at TEXT
    );
    CREATE TABLE IF NOT EXISTS marketplace_items (
      id TEXT PRIMARY KEY,
      seller_id TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT DEFAULT '',
      price REAL NOT NULL,
      currency TEXT DEFAULT 'USD',
      condition TEXT DEFAULT 'good',
      category TEXT DEFAULT 'Other',
      location TEXT DEFAULT '',
      image_url TEXT,
      status TEXT DEFAULT 'available',
      created_at TEXT,
      updated_at TEXT
    );
    CREATE TABLE IF NOT EXISTS marketplace_favorites (
      item_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      created_at TEXT,
      PRIMARY KEY(item_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS marketplace_orders (
      id TEXT PRIMARY KEY,
      item_id TEXT NOT NULL,
      buyer_id TEXT NOT NULL,
      seller_id TEXT NOT NULL,
      note TEXT DEFAULT '',
      amount REAL NOT NULL,
      currency TEXT DEFAULT 'USD',
      status TEXT DEFAULT 'pending',
      created_at TEXT,
      updated_at TEXT
    );
    CREATE INDEX IF NOT EXISTS marketplace_items_status_idx ON marketplace_items(status, created_at DESC);
    CREATE INDEX IF NOT EXISTS marketplace_orders_buyer_idx ON marketplace_orders(buyer_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS marketplace_orders_seller_idx ON marketplace_orders(seller_id, created_at DESC);
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT UNIQUE NOT NULL,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      display_name TEXT,
      bio TEXT DEFAULT '',
      age INTEGER,
      country TEXT DEFAULT 'US',
      gender TEXT DEFAULT 'any',
      languages TEXT DEFAULT '["English"]',
      interests TEXT DEFAULT '[]',
      avatar_color TEXT DEFAULT '#8b5cf6',
      avatar_emoji TEXT DEFAULT '✨',
      theme TEXT DEFAULT 'nebula',
      privacy TEXT DEFAULT '{"age":true,"country":true,"languages":true,"interests":true,"bio":true,"online":true,"contacts":"friends"}',
      prefs TEXT DEFAULT '{"gender":"any","countries":[],"languages":[],"interests":[],"ageMin":18,"ageMax":99,"voiceOnly":false}',
      is_online INTEGER DEFAULT 0,
      online_at TEXT,
      last_seen TEXT,
      banned INTEGER DEFAULT 0,
      created_at TEXT
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      created_at TEXT,
      expires_at TEXT
    );
    CREATE TABLE IF NOT EXISTS friendships (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      friend_id TEXT NOT NULL,
      status TEXT DEFAULT 'pending',
      created_at TEXT,
      responded_at TEXT,
      UNIQUE(user_id, friend_id)
    );
    CREATE TABLE IF NOT EXISTS blocks (
      blocker_id TEXT NOT NULL,
      blocked_id TEXT NOT NULL,
      created_at TEXT,
      PRIMARY KEY(blocker_id, blocked_id)
    );
    CREATE TABLE IF NOT EXISTS blocked_users (
      blocker_id TEXT NOT NULL,
      blocked_id TEXT NOT NULL,
      created_at TEXT,
      PRIMARY KEY(blocker_id, blocked_id)
    );
    CREATE TABLE IF NOT EXISTS random_chats (
      id TEXT PRIMARY KEY,
      user_a TEXT NOT NULL,
      user_b TEXT NOT NULL,
      started_at TEXT,
      ended_at TEXT,
      last_message_at TEXT
    );
    CREATE TABLE IF NOT EXISTS random_chat_messages (
      id TEXT PRIMARY KEY,
      chat_id TEXT NOT NULL,
      sender_id TEXT NOT NULL,
      body TEXT NOT NULL,
      created_at TEXT
    );
    CREATE TABLE IF NOT EXISTS posts (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      caption TEXT DEFAULT '',
      location TEXT DEFAULT '',
      community_id TEXT,
      media_url TEXT NOT NULL,
      media_type TEXT NOT NULL,
      media_width INTEGER DEFAULT 0,
      media_height INTEGER DEFAULT 0,
      created_at TEXT,
      archived INTEGER DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS communities (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT DEFAULT '',
      topic TEXT DEFAULT '',
      category TEXT DEFAULT '',
      visibility TEXT DEFAULT 'public',
      avatar_color TEXT DEFAULT '#7c3aed',
      avatar_emoji TEXT DEFAULT '👥',
      member_limit INTEGER DEFAULT 0,
      created_by TEXT NOT NULL,
      created_at TEXT
    );
    CREATE TABLE IF NOT EXISTS community_members (
      community_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      role TEXT DEFAULT 'member',
      joined_at TEXT,
      PRIMARY KEY(community_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS stories (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      media_url TEXT NOT NULL,
      media_type TEXT NOT NULL,
      caption TEXT DEFAULT '',
      created_at TEXT,
      expires_at TEXT,
      archived INTEGER DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS story_views (
      story_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      viewed_at TEXT,
      PRIMARY KEY(story_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS post_likes (
      post_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      created_at TEXT,
      PRIMARY KEY(post_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS comments (
      id TEXT PRIMARY KEY,
      post_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      body TEXT NOT NULL,
      created_at TEXT
    );
    CREATE TABLE IF NOT EXISTS room_poll_votes (
      poll_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      option_index INTEGER NOT NULL,
      voted_at TEXT,
      PRIMARY KEY(poll_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS conversations (
      id TEXT PRIMARY KEY,
      type TEXT DEFAULT 'direct',
      title TEXT,
      created_by TEXT,
      created_at TEXT,
      last_message_at TEXT,
      request_status TEXT DEFAULT 'accepted',
      direct_peer TEXT
    );
    CREATE TABLE IF NOT EXISTS conversation_members (
      conversation_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      role TEXT DEFAULT 'member',
      joined_at TEXT,
      last_read_at TEXT,
      muted INTEGER DEFAULT 0,
      PRIMARY KEY(conversation_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL,
      sender_id TEXT NOT NULL,
      body TEXT DEFAULT '',
      type TEXT DEFAULT 'text',
      reply_to TEXT,
      file_url TEXT,
      file_name TEXT,
      mime TEXT,
      duration INTEGER,
      created_at TEXT,
      edited_at TEXT,
      deleted_at TEXT,
      moderated INTEGER DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS message_reactions (
      message_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      emoji TEXT NOT NULL,
      created_at TEXT,
      PRIMARY KEY(message_id, user_id, emoji)
    );
    CREATE TABLE IF NOT EXISTS rooms (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      description TEXT DEFAULT '',
      category TEXT DEFAULT 'General conversation',
      visibility TEXT DEFAULT 'public',
      password_hash TEXT,
      max_participants INTEGER DEFAULT 6,
      host_id TEXT NOT NULL,
      created_at TEXT,
      last_activity TEXT,
      is_live INTEGER DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS room_members (
      room_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      role TEXT DEFAULT 'participant',
      joined_at TEXT,
      muted INTEGER DEFAULT 0,
      PRIMARY KEY(room_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS room_messages (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      body TEXT NOT NULL,
      created_at TEXT
    );
    CREATE TABLE IF NOT EXISTS room_polls (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL,
      question TEXT NOT NULL,
      options TEXT NOT NULL,
      created_by TEXT NOT NULL,
      created_at TEXT,
      status TEXT DEFAULT 'open',
      closed INTEGER DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS poll_votes (
      poll_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      option_index INTEGER NOT NULL,
      PRIMARY KEY(poll_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS room_watch (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL,
      title TEXT NOT NULL,
      url TEXT NOT NULL,
      created_by TEXT NOT NULL,
      created_at TEXT
    );
    CREATE TABLE IF NOT EXISTS game_sessions (
      id TEXT PRIMARY KEY,
      code TEXT UNIQUE NOT NULL,
      game_id TEXT NOT NULL,
      room_id TEXT,
      conversation_id TEXT,
      host_id TEXT NOT NULL,
      status TEXT DEFAULT 'waiting',
      state TEXT DEFAULT '{}',
      scores TEXT DEFAULT '{}',
      participants TEXT DEFAULT '[]',
      created_at TEXT,
      started_at TEXT,
      finished_at TEXT
    );
    CREATE TABLE IF NOT EXISTS match_history (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      peer_id TEXT NOT NULL,
      score INTEGER DEFAULT 0,
      started_at TEXT,
      ended_at TEXT,
      duration_sec INTEGER DEFAULT 0,
      outcome TEXT
    );
    CREATE TABLE IF NOT EXISTS reports (
      id TEXT PRIMARY KEY,
      reporter_id TEXT NOT NULL,
      reported_id TEXT NOT NULL,
      context_type TEXT,
      context_id TEXT,
      reason TEXT,
      details TEXT,
      status TEXT DEFAULT 'open',
      created_at TEXT
    );
    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      link TEXT,
      read INTEGER DEFAULT 0,
      created_at TEXT
    );
    CREATE TABLE IF NOT EXISTS achievements (
      key TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL,
      icon TEXT NOT NULL,
      criteria TEXT NOT NULL,
      sort_order INTEGER DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS user_achievements (
      user_id TEXT NOT NULL,
      achievement_key TEXT NOT NULL,
      earned_at TEXT,
      PRIMARY KEY(user_id, achievement_key)
    );
    CREATE TABLE IF NOT EXISTS daily_challenges (
      date TEXT PRIMARY KEY,
      key TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      goal INTEGER NOT NULL,
      reward TEXT
    );
  `);

  // Lightweight migrations for databases created before later schema additions.
  const cols = (t) => db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);
  if (!cols('conversations').includes('participant_ids')) {
    db.exec('ALTER TABLE conversations ADD COLUMN participant_ids TEXT');
  }
  if (!cols('private_interests').includes('created_at')) {
    db.exec('ALTER TABLE private_interests ADD COLUMN created_at TEXT');
  }
  if (!cols('users').includes('private_interests')) {
    db.exec("ALTER TABLE users ADD COLUMN private_interests TEXT DEFAULT '[]'");
  }
  if (!cols('room_polls').includes('status')) {
    db.exec("ALTER TABLE room_polls ADD COLUMN status TEXT DEFAULT 'open'");
  }
  if (!cols('achievements').includes('sort_order')) {
    db.exec('ALTER TABLE achievements ADD COLUMN sort_order INTEGER DEFAULT 0');
  }
  if (!cols('posts').includes('community_id')) {
    db.exec('ALTER TABLE posts ADD COLUMN community_id TEXT');
  }
  

  seedAchievements(db);
  seedDailyChallenges(db);
  return db;
}

function seedAchievements(db) {
  const rows = [
    ['first_message', 'First Word', 'Send your first message in VEX.', '💬', 'messages:1'],
    ['chat_buddy', 'Chat Buddy', 'Grow your circle to 5 friends.', '🤝', 'friends:5'],
    ['conversation_starter', 'Conversation Starter', 'Send 25 messages.', '✨', 'messages:25'],
    ['game_on', 'Game On', 'Play 3 games with someone.', '🎮', 'games:3'],
    ['trivia_champ', 'Trivia Champ', 'Score 100+ points in trivia.', '🏆', 'trivia_points:100'],
    ['social_butterfly', 'Social Butterfly', 'Match with 10 people.', '🦋', 'matches:10'],
    ['bridge_builder', 'Bridge Builder', 'Match with 3 people who speak another language.', '🌉', 'cross_lang_matches:3'],
    ['night_owl', 'Night Owl', 'Be active after 10:00 PM.', '🦉', 'night_activity:1'],
    ['challenger', 'Daily Challenger', 'Complete a daily challenge.', '🚀', 'challenge_complete:1'],
    ['room_host', 'Room Host', 'Create a video room.', '🎙️', 'rooms:1'],
    ['poll_master', 'Poll Master', 'Create a live poll.', '📊', 'polls:1'],
    ['culture_keeper', 'Culture Keeper', 'Add 6 interests to your profile.', '🌏', 'interests:6']
  ];
  const ins = db.prepare('INSERT OR IGNORE INTO achievements (key, name, description, icon, criteria) VALUES (?,?,?,?,?)');
  for (const r of rows) ins.run(...r);
  // Refresh only this built-in achievement on existing installations.
  db.prepare("UPDATE achievements SET description=? WHERE key=? AND description=?").run(rows[0][2], 'first_message', 'Send your first message in Sonder.');
}

function seedDailyChallenges(db) {
  const today = new Date().toISOString().slice(0, 10);
  const rows = [
    [today, 'meet3', 'Meet 3 new people', 'Connect with three strangers in random chat or discovery.', 3, '🔥 3 × Fire streak'],
    [today, 'play2', 'Play 2 games', 'Run two games with a friend or a stranger.', 2, '🎮 Game pass'],
    [today, 'message10', 'Send 10 messages', 'Keep a conversation alive for 10 messages.', 10, '💬 Bubble bonus'],
    [today, 'joinroom', 'Join a new room', 'Step into a live room you have not visited yet.', 1, '🏛️ Room key']
  ];
  const ins = db.prepare('INSERT OR IGNORE INTO daily_challenges (date, key, title, description, goal, reward) VALUES (?,?,?,?,?,?)');
  for (const r of rows) ins.run(...r);
}

const SEED_USERS = [
  { username: 'maya', display: 'Maya', age: 24, country: 'GB', gender: 'female', languages: ['English', 'Spanish'], interests: ['Music', 'Art & design', 'Travel', 'Photography'], bio: 'Synth-pop addict looking for late-night conversations and good recommendations.', emoji: '🌙', color: '#8b5cf6', theme: 'nebula', online: 1 },
  { username: 'leo', display: 'Leo', age: 27, country: 'DE', gender: 'male', languages: ['German', 'English'], interests: ['Gaming', 'Tech & coding', 'Chess', 'Fitness'], bio: 'Indie game dev. Will beat you at chess, probably.', emoji: '⚡', color: '#0ea5e9', theme: 'ocean', online: 1 },
  { username: 'priya', display: 'Priya', age: 22, country: 'IN', gender: 'female', languages: ['Hindi', 'English'], interests: ['Movies & TV', 'Dance', 'Food & cooking', 'Fashion'], bio: 'Bollywood meeshaes and weekend food trails.', emoji: '🎬', color: '#f59e0b', theme: 'sunset', online: 1 },
  { username: 'kenji', display: 'Kenji', age: 25, country: 'JP', gender: 'male', languages: ['Japanese', 'English'], interests: ['Anime', 'Tech & coding', 'Music production', 'Nature'], bio: 'Building little robots and listening to lo-fi.', emoji: '🗾', color: '#ec4899', theme: 'nebula', online: 0 },
  { username: 'camila', display: 'Camila', age: 23, country: 'BR', gender: 'female', languages: ['Portuguese', 'English', 'Spanish'], interests: ['Travel', 'Dance', 'Fitness', 'Food & cooking'], bio: 'Samba in the morning, coffee in the afternoon.', emoji: '🌻', color: '#10b981', theme: 'forest', online: 1 },
  { username: 'sam', display: 'Sam', age: 29, country: 'US', gender: 'male', languages: ['English'], interests: ['Sports', 'Reading', 'Fitness', 'Volleyball'], bio: 'Rainy day runner and a very serious library person.', emoji: '📚', color: '#6366f1', theme: 'sunset', online: 0 },
  { username: 'amina', display: 'Amina', age: 21, country: 'NG', gender: 'female', languages: ['English', 'Arabic'], interests: ['Music', 'Art & design', 'Startups', 'Fashion'], bio: 'Design nerd. Afrobeats all day.', emoji: '🎨', color: '#f43f5e', theme: 'sunset', online: 1 },
  { username: 'noah', display: 'Noah', age: 26, country: 'CA', gender: 'male', languages: ['English', 'French'], interests: ['Movies & TV', 'Tech & coding', 'Gaming', 'Photography'], bio: 'Cinephile who will argue about a scene for an hour.', emoji: '🎥', color: '#06b6d4', theme: 'ocean', online: 1 },
  { username: 'lucia', display: 'Lucía', age: 24, country: 'ES', gender: 'female', languages: ['Spanish', 'English'], interests: ['Food & cooking', 'Travel', 'Language exchange', 'Dance'], bio: 'Tapas, trains, and long conversations.', emoji: '🍋', color: '#f97316', theme: 'sunset', online: 0 },
  { username: 'haruto', display: 'Haruto', age: 23, country: 'JP', gender: 'male', languages: ['Japanese', 'English'], interests: ['Anime', 'Gaming', 'Music', 'Nature'], bio: 'VR tinkerer and marathon listener.', emoji: '🚀', color: '#a855f7', theme: 'nebula', online: 1 },
  { username: 'zuri', display: 'Zuri', age: 20, country: 'KE', gender: 'female', languages: ['English', 'Swahili'], interests: ['Music', 'Dance', 'Art & design', 'Fitness'], bio: 'Gospel mornings, afrobeats afternoons.', emoji: '🦁', color: '#eab308', theme: 'forest', online: 0 },
  { username: 'ethan', display: 'Ethan', age: 28, country: 'US', gender: 'male', languages: ['English'], interests: ['Tech & coding', 'Startups', 'Chess', 'Reading'], bio: 'Building things, reading too much, coffee always on.', emoji: '🧩', color: '#3b82f6', theme: 'ocean', online: 1 },
  { username: 'sofia', display: 'Sofia', age: 25, country: 'MX', gender: 'female', languages: ['Spanish', 'English'], interests: ['Food & cooking', 'Travel', 'Movies & TV', 'Fitness'], bio: 'Tacocat enthusiast and amateur photographer.', emoji: '🌮', color: '#ef4444', theme: 'sunset', online: 0 },
  { username: 'liam', display: 'Liam', age: 26, country: 'IE', gender: 'male', languages: ['English', 'Irish'], interests: ['Music', 'Sports', 'Reading', 'Nature'], bio: 'Pub quiz regular and hill wanderer.', emoji: '☘️', color: '#22c55e', theme: 'forest', online: 1 },
  { username: 'nadia', display: 'Nadia', age: 22, country: 'FR', gender: 'female', languages: ['French', 'English'], interests: ['Art & design', 'Film & TV', 'Fashion', 'Language exchange'], bio: 'Sketchbook always open.', emoji: '💄', color: '#d946ef', theme: 'nebula', online: 0 },
  { username: 'andrew', display: 'Andrew', age: 30, country: 'US', gender: 'male', languages: ['English'], interests: ['Fitness', 'Sports', 'Tech & coding', 'Startups'], bio: 'Powerlifting and side projects.', emoji: '🏋️', color: '#0d9488', theme: 'ocean', online: 1 }
];

const DEMO_PASSWORD = 'demo123';

export function seed(db) {
  const existing = db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
  if (existing === 0) {
    const insertUser = db.prepare(`
      INSERT INTO users (id, username, email, password_hash, display_name, bio, age, country, gender,
        languages, interests, avatar_color, avatar_emoji, theme, privacy, prefs, is_online, online_at,
        last_seen, created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    `);

    const now = new Date().toISOString();
    for (const u of SEED_USERS) {
      const { hash } = hashPassword(DEMO_PASSWORD);
      insertUser.run(
        randomUUID(), u.username, `${u.username}@sonder.app`, hash, u.display, u.bio, u.age, u.country,
        u.gender, JSON.stringify(u.languages), JSON.stringify(u.interests), u.color, u.emoji, u.theme,
        JSON.stringify({ age: true, country: true, languages: true, interests: true, bio: true, online: true, contacts: 'friends' }),
        JSON.stringify({ gender: 'any', countries: [], languages: [], interests: [], ageMin: 18, ageMax: 99, voiceOnly: false }),
        u.online ? 1 : 0,
        u.online ? now : null,
        u.online ? now : new Date(Date.now() - 1000 * 60 * 60 * 5).toISOString(),
        now
      );
    }
  }
  seedDemoContent(db);
  seedMarketplace(db);
  return existing === 0 ? SEED_USERS.length : 0;
}

function seedDemoContent(db) {
  const users = db.prepare('SELECT id, username FROM users').all();
  if (!users.length) return;
  const byName = new Map(users.map((u) => [u.username, u]));
  if (db.prepare('SELECT COUNT(*) AS n FROM posts').get().n > 0) return;

  const captions = [
    ['Golden hour on the ridge', 'Moab, Utah', 'photo'],
    ['Late-night edit session', 'Lisbon, Portugal', 'photo'],
    ['This view is impossible', 'Svalbard', 'photo'],
    ['Saturday market finds', 'Marrakech', 'photo'],
    ['A very slow morning', 'Kyoto', 'photo'],
    ['Trail day 07:12', 'Scottish Highlands', 'photo'],
    ['Coffee, notes, repeat', 'Seoul', 'photo'],
    ['First light from the water', 'Big Sur', 'photo'],
    ['Studio light, real people', 'Berlin', 'photo'],
    ['The city after rain', 'Tokyo', 'photo'],
    ['Made this at 2am', 'Remote', 'photo'],
    ['Weekend plan: one more hike', 'Blue Ridge', 'photo']
  ];
  const authors = ['maya', 'leo', 'priya', 'kenji', 'camila', 'sam', 'amina', 'noah', 'lucia', 'haruto', 'zuri', 'ethan', 'sofia', 'liam', 'nadia', 'andrew'];
  const insertPost = db.prepare('INSERT INTO posts (id, user_id, caption, location, media_url, media_type, created_at) VALUES (?,?,?,?,?,?,?)');
  const now = Date.now();
  captions.forEach(([caption, location], i) => {
    const author = byName.get(authors[i % authors.length]);
    if (!author) return;
    insertPost.run(
      `seed_post_${i + 1}`,
      author.id,
      caption,
      location,
      `https://picsum.photos/seed/vex${i + 1}/1080/1350`,
      'image',
      new Date(now - i * 1000 * 60 * 60 * 6).toISOString()
    );
  });

  const postIds = db.prepare('SELECT id FROM posts ORDER BY created_at DESC LIMIT 12').all().map((r) => r.id);
  const likeUsers = users.map((u) => u.id).slice(0, 14);
  const likeInsert = db.prepare('INSERT OR IGNORE INTO post_likes (post_id, user_id, created_at) VALUES (?,?,?)');
  postIds.forEach((postId, i) => {
    for (const uid of likeUsers.slice(i % 10, i % 10 + 6)) likeInsert.run(postId, uid, new Date(now - i * 1000 * 60 * 60 * 5).toISOString());
  });
  const commentInsert = db.prepare('INSERT INTO comments (id, post_id, user_id, body, created_at) VALUES (?,?,?,?,?)');
  const comments = [
    'This looks unreal. Where was this?',
    'The lighting here is insane.',
    'Okay I need the full trip details.',
    'That edit is so clean.',
    'Adding this to my weekend list.',
    'The colors on this are perfect.'
  ];
  const seedComments = [
    [`seed_comment_1`, postIds[0], byName.get('leo'), comments[0], 2],
    [`seed_comment_2`, postIds[2], byName.get('priya'), comments[1], 4],
    [`seed_comment_3`, postIds[5], byName.get('camila'), comments[4], 7]
  ];
  for (const [id, postId, author, body, hoursAgo] of seedComments) {
    if (!author || !postId) continue;
    commentInsert.run(id, postId, author.id, body, new Date(now - 1000 * 60 * 60 * hoursAgo).toISOString());
  }

  const storyInsert = db.prepare('INSERT INTO stories (id, user_id, media_url, media_type, caption, created_at, expires_at) VALUES (?,?,?,?,?,?,?)');
  ['maya', 'priya', 'camila', 'amina', 'noah', 'haruto'].forEach((name, i) => {
    const u = byName.get(name);
    if (!u) return;
    storyInsert.run(
      `seed_story_${i + 1}`,
      u.id,
      `https://picsum.photos/seed/story${i + 1}/900/1600`,
      'image',
      'Today’s moment',
      new Date(now - i * 1000 * 60 * 60 * 2).toISOString(),
      new Date(now + 24 * 60 * 60 * 1000).toISOString()
    );
  });

  const followInsert = db.prepare('INSERT OR IGNORE INTO follows (follower_id, followee_id, created_at) VALUES (?,?,?)');
  const pairs = [['maya', 'leo'], ['maya', 'priya'], ['leo', 'priya'], ['priya', 'noah'], ['camila', 'sam'], ['amina', 'lucia'], ['noah', 'haruto'], ['ethan', 'andrew'], ['liam', 'zuri'], ['sofia', 'nadia']];
  for (const [a, b] of pairs) {
    const u = byName.get(a), v = byName.get(b);
    if (u && v) followInsert.run(u.id, v.id, new Date(now - 1000 * 60 * 60 * 24 * 3).toISOString());
  }

  /* Seed a couple of direct conversations so the Messages view is never empty. */
  const dmConvInsert = db.prepare(`INSERT OR IGNORE INTO conversations (id, type, title, created_by, created_at, last_message_at, request_status, direct_peer) VALUES (?,?,?,?,?,?,?,?)`);
  const dmMemberInsert = db.prepare(`INSERT OR IGNORE INTO conversation_members (conversation_id, user_id, role, joined_at, last_read_at) VALUES (?,?,?,?,?)`);
  const dmMessageInsert = db.prepare(`INSERT OR IGNORE INTO messages (id, conversation_id, sender_id, body, type, created_at, moderated) VALUES (?,?,?,?,?,?,?)`);
  const dmPairs = [
    ['maya', 'leo', 'Hey! Are you free for a late-night call later?'],
    ['maya', 'priya', 'The new album is out. Want to listen together sometime?']
  ];
  for (const [a, b, first] of dmPairs) {
    const u = byName.get(a), v = byName.get(b);
    if (!u || !v) continue;
    const cid = `seed_dm_${a}_${b}`;
    const t0 = new Date(now - 1000 * 60 * 60 * 30).toISOString();
    const t1 = new Date(now - 1000 * 60 * 60 * 28).toISOString();
    dmConvInsert.run(cid, 'direct', null, u.id, t0, t1, 'accepted', v.id);
    dmMemberInsert.run(cid, u.id, 'member', t0, t1);
    dmMemberInsert.run(cid, v.id, 'member', t0, t1);
    dmMessageInsert.run(`seed_dm_msg_${a}_${b}_1`, cid, u.id, first, 'text', t0, 0);
    dmMessageInsert.run(`seed_dm_msg_${a}_${b}_2`, cid, v.id, "Yeah, sounds good. I'll reply tonight.", 'text', t1, 0);
  }
}

function seedMarketplace(db) {
  const sellers = ['maya', 'leo', 'priya', 'noah', 'sam', 'amina'].map((u) =>
    db.prepare('SELECT id FROM users WHERE username=? LIMIT 1').get(u)
  ).filter(Boolean);
  if (sellers.length === 0) return;
  const items = [
    ['Vintage 35mm film camera', 'A fully serviced 35mm film camera with a clean body and two lenses. Includes a carry bag and manual.', 145, 'like_new', 'Photography', 'London, UK', 'https://picsum.photos/seed/market-cam/900/1100', 0],
    ['Mechanical keyboard', 'Hot-swappable mechanical keyboard with a compact 75% layout, keycaps, and a cable.', 90, 'good', 'Electronics', 'Berlin, DE', 'https://picsum.photos/seed/market-keyboard/900/1100', 1],
    ['Trail running shoes', 'Trail running shoes sized for a normal fit. Freshly cleaned, with light wear on the midsole.', 75, 'fair', 'Sports & outdoors', 'Portland, OR', 'https://picsum.photos/seed/market-shoes/900/1100', 2],
    ['Mid-century bookshelf', 'Solid wood mid-century bookshelf with three shelves. Minor scuffs; easy to resurface.', 120, 'good', 'Home & living', 'Brooklyn, NY', 'https://picsum.photos/seed/market-bookshelf/900/1100', 3],
    ['Vinyl record player', 'Turntable in working condition, tested with a few records. Includes tonearm and stylus.', 210, 'like_new', 'Art & collectibles', 'Portland, OR', 'https://picsum.photos/seed/market-recordplayer/900/1100', 4],
    ['Camera lens set', 'Two prime lenses with a metal mount. Clean glass, original caps, no known issues.', 320, 'like_new', 'Photography', 'Tokyo, JP', 'https://picsum.photos/seed/market-lens/900/1100', 5]
  ];
  const insert = db.prepare(`
    INSERT OR IGNORE INTO marketplace_items
      (id, seller_id, title, description, price, currency, condition, category, location, image_url, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'available', ?, ?)
  `);
  for (let i = 0; i < items.length; i++) {
    const [title, description, price, condition, category, location, imageUrl, sellerIndex] = items[i];
    const seller = sellers[sellerIndex];
    if (!seller) continue;
    const ts = new Date(Date.now() - 1000 * 60 * 60 * (i + 1) * 3).toISOString();
    insert.run(
      `seed_market_item_${i + 1}`, seller.id, title, description, price, 'USD', condition, category,
      location, imageUrl, ts, ts
    );
  }
}
