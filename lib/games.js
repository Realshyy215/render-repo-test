import { randomUUID } from 'node:crypto';

const shuffle = (a) => {
  const arr = [...a];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
};
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const clean = (s, n = 240) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);

const TRUTHS = [
  'What is the most embarrassing song in your playlist?',
  'What is a talent you have that nobody believes?',
  'What is the weirdest food combination you actually enjoy?',
  'What is your most controversial opinion about a popular movie?',
  'What is the last thing you googled?',
  'What is a small lie you tell all the time?',
  'What is your most irrational fear?',
  'What is the best gift you have ever received?',
  'What is a habit you would like to break?',
  'What is your guilty pleasure television show?',
  'What is the most spontaneous thing you have done?',
  'What is a skill you would love to learn in a week?',
  'What is your most-used emoji?',
  'What is the weirdest thing you have ever eaten?',
  'What is a compliment that made your whole week?'
];

const DARES = [
  'Describe your dream home as if you were a real estate agent.',
  'Give a 20-second motivational speech to the room.',
  'Name three things you would take to a desert island and why.',
  'Show your most-used emoji and explain it.',
  'Impersonate a news anchor announcing your day.',
  'Share a song that describes your mood right now.',
  'Tell the group a secret talent you have.',
  'Describe your ideal weekend without using the word fun.',
  'Role-play a podcast interview with yourself.',
  'Explain your current mood using only weather terms.',
  'Give a compliment to every person in the room.',
  'Tell a story in exactly three sentences.',
  'Describe your phone home screen as a museum exhibit.',
  'Share the last thing that made you laugh.',
  'Introduce the person next to you as your best friend.'
];

const WYR = [
  { a: 'Travel 10 years into the past', b: 'Visit 10 years into the future', tag: 'Time' },
  { a: 'Always have 10 minutes to spare', b: 'Always have 10 minutes less', tag: 'Time' },
  { a: 'Master every language', b: 'Master every instrument', tag: 'Skills' },
  { a: 'Free flights forever', b: 'Free hotels forever', tag: 'Travel' },
  { a: 'Live without music', b: 'Live without movies', tag: 'Entertainment' },
  { a: 'Eat forever', b: 'Never eat again', tag: 'Food' },
  { a: 'Be a famous athlete', b: 'Be a famous artist', tag: 'Fame' },
  { a: 'Never use social media', b: 'Never watch videos', tag: 'Tech' },
  { a: 'Have a personal chef', b: 'Have a personal trainer', tag: 'Life' },
  { a: 'Time travel to yesterday', b: 'Time travel to next year', tag: 'Time' },
  { a: 'Always know the future', b: 'Always change the past', tag: 'Power' },
  { a: 'Live in a treehouse', b: 'Live on a yacht', tag: 'Home' },
  { a: 'Speak five languages fluently', b: 'Play five instruments fluently', tag: 'Skills' },
  { a: 'Win every argument', b: 'Always be right', tag: 'Life' },
  { a: 'Have a mansion in the city', b: 'Have a cabin in the woods', tag: 'Home' },
  { a: 'Be a morning person', b: 'Be a night owl', tag: 'Routine' },
  { a: 'Free tickets to every concert', b: 'Free tickets to every movie', tag: 'Fun' },
  { a: 'Never sleep again', b: 'Never eat sugar again', tag: 'Body' },
  { a: 'Know what everyone is thinking', b: 'Make everyone think what you want', tag: 'Power' },
  { a: 'Write a bestseller', b: 'Compose a hit song', tag: 'Creativity' }
];

const TRIVIA = [
  { q: 'Which planet is known as the Red Planet?', o: ['Venus', 'Mars', 'Jupiter', 'Mercury'], a: 1 },
  { q: 'What is the largest ocean on Earth?', o: ['Atlantic', 'Indian', 'Pacific', 'Arctic'], a: 2 },
  { q: 'Who painted the Mona Lisa?', o: ['Michelangelo', 'Van Gogh', 'Leonardo da Vinci', 'Picasso'], a: 2 },
  { q: 'What is the chemical symbol for gold?', o: ['Go', 'Gd', 'Au', 'Ag'], a: 2 },
  { q: 'How many continents are there?', o: ['Five', 'Six', 'Seven', 'Eight'], a: 2 },
  { q: 'Which instrument has 88 keys?', o: ['Violin', 'Piano', 'Guitar', 'Cello'], a: 1 },
  { q: 'What is the capital of Japan?', o: ['Beijing', 'Seoul', 'Tokyo', 'Bangkok'], a: 2 },
  { q: 'Which gas do plants absorb from the air?', o: ['Oxygen', 'Nitrogen', 'Carbon dioxide', 'Hydrogen'], a: 2 },
  { q: 'What is the fastest land animal?', o: ['Lion', 'Cheetah', 'Greyhound', 'Peregrine falcon'], a: 1 },
  { q: 'Which year did the first Moon landing happen?', o: ['1969', '1972', '1959', '1981'], a: 0 },
  { q: 'What is the largest mammal?', o: ['Elephant', 'Blue whale', 'Giraffe', 'Orca'], a: 1 },
  { q: 'Which language has the most native speakers?', o: ['English', 'Spanish', 'Mandarin', 'Hindi'], a: 2 },
  { q: 'What is the powerhouse of the cell?', o: ['Nucleus', 'Mitochondria', 'Ribosome', 'Membrane'], a: 1 },
  { q: 'Which city is the Eiffel Tower in?', o: ['London', 'Paris', 'Rome', 'Berlin'], a: 1 },
  { q: 'What is the smallest prime number?', o: ['0', '1', '2', '3'], a: 2 },
  { q: 'Who wrote Romeo and Juliet?', o: ['Charles Dickens', 'William Shakespeare', 'Jane Austen', 'Mark Twain'], a: 1 },
  { q: 'What is the main ingredient in guacamole?', o: ['Tomato', 'Avocado', 'Pepper', 'Lime'], a: 1 },
  { q: 'How many strings does a standard violin have?', o: ['Four', 'Five', 'Six', 'Three'], a: 0 },
  { q: 'What is the freezing point of water in Celsius?', o: ['0', '32', '100', '-10'], a: 0 },
  { q: 'Which planet has the most moons (as of recent counts)?', o: ['Saturn', 'Jupiter', 'Neptune', 'Uranus'], a: 0 }
];

const SONGS = [
  { title: 'Blinding Lights', artist: 'The Weeknd', hint: 'Synth-pop, 2019, a driving neon pulse', choices: ['Blinding Lights', 'Save Your Tears', 'Starboy', "Can't Feel My Face"] },
  { title: 'Levitating', artist: 'Dua Lipa', hint: 'Disco-pop, 2020, floaty and danceable', choices: ['Levitating', "Don't Start Now", 'Physical', 'New Rules'] },
  { title: 'Rolling in the Deep', artist: 'Adele', hint: 'Soulful pop, 2010, a big vocal swan song', choices: ['Rolling in the Deep', 'Someone Like You', 'Hello', 'Set Fire to the Rain'] },
  { title: 'Uptown Funk', artist: 'Mark Ronson ft. Bruno Mars', hint: 'Funk-pop, 2014, swagger and brass', choices: ['Uptown Funk', '24K Magic', 'Locked Out of Heaven', 'Treasure'] },
  { title: 'Stay', artist: 'The Kid LAROI & Justin Bieber', hint: 'Pop, 2021, a pleading melodic hook', choices: ['Stay', 'Peaches', 'Montero', 'Butter'] },
  { title: 'Dancing Queen', artist: 'ABBA', hint: 'Euro-pop, 1976, a glittering disco classic', choices: ['Dancing Queen', 'Mamma Mia', 'Gimme! Gimme! Gimme!', 'Super Trouper'] },
  { title: 'Shape of You', artist: 'Ed Sheeran', hint: 'Pop, 2017, a looped rhythm and caption-worthy hook', choices: ['Shape of You', 'Perfect', 'Thinking Out Loud', 'Photograph'] },
  { title: 'Smells Like Teen Spirit', artist: 'Nirvana', hint: 'Grunge, 1991, a loud revolution', choices: ['Smells Like Teen Spirit', 'Everlong', 'Come as You Are', 'Lithium'] },
  { title: "Hips Don't Lie", artist: 'Shakira', hint: 'Latin pop, 2006, an irresistible rhythm', choices: ["Hips Don't Lie", 'Waka Waka', 'Try Everything', 'Dare (La La La)'] },
  { title: 'Sunday Morning', artist: 'Maroon 5', hint: 'Pop, 2004, a warm relaxed start', choices: ['Sunday Morning', 'This Love', 'She Will Be Loved', 'Animals'] }
];

const COUNTRIES_BANK = [
  { name: 'Kenya', flag: '🇰🇪', hint: 'East Africa, the Great Rift Valley, and a famous marathon nation', choices: ['Kenya', 'Tanzania', 'Ethiopia', 'Uganda'] },
  { name: 'Japan', flag: '🇯🇵', hint: 'An island nation in East Asia with Tokyo and Kyoto', choices: ['China', 'Japan', 'South Korea', 'Thailand'] },
  { name: 'Brazil', flag: '🇧🇷', hint: 'South America’s largest country, home to the Amazon', choices: ['Argentina', 'Chile', 'Brazil', 'Peru'] },
  { name: 'Australia', flag: '🇦🇺', hint: 'An island continent in the Southern Hemisphere', choices: ['New Zealand', 'Australia', 'South Africa', 'Indonesia'] },
  { name: 'Canada', flag: '🇨🇦', hint: 'A North American country with ten provinces and a maple leaf', choices: ['Canada', 'Norway', 'Sweden', 'Finland'] },
  { name: 'Nigeria', flag: '🇳🇬', hint: 'A West African nation whose music and film industry are global', choices: ['Ghana', 'Nigeria', 'Senegal', 'Kenya'] },
  { name: 'France', flag: '🇫🇷', hint: 'A Western European country known for Paris and cheese', choices: ['Spain', 'Italy', 'France', 'Germany'] },
  { name: 'India', flag: '🇮🇳', hint: 'A South Asian nation with a huge film industry and diverse cuisine', choices: ['Nepal', 'India', 'Bangladesh', 'Sri Lanka'] }
];

const WORDS = [
  'Ocean', 'Piano', 'Coffee', 'Mountain', 'Galaxy', 'Pizza', 'Rainbow', 'Octopus',
  'Violin', 'Desert', 'Lantern', 'Rocket', 'Bread', 'Forest', 'Echo', 'Compass',
  'Maple', 'Thunder', 'Mirror', 'Honey', 'Volcano', 'Penguin', 'Cedar', 'Circuit'
];

const PERSONALITY = [
  { q: 'When you have a free afternoon, you lean toward…', o: ['Creating something', 'Exploring somewhere new', 'Deep conversation', 'A competitive challenge'] },
  { q: 'Your ideal group dynamic is…', o: ['Laughing loudly', 'Quietly syncing', 'Planning the next thing', 'Solving the puzzle'] },
  { q: 'Which word fits you best?', o: ['Curious', 'Candid', 'Calm', 'Bold'] },
  { q: 'You rally most when…', o: ['There is a story to tell', 'There is a goal to hit', 'There is a problem to fix', 'There is a vibe to share'] },
  { q: 'Your hidden superpower is…', o: ['Making people feel seen', 'Learning fast', 'Staying cool', 'Finding the angle'] },
  { q: 'What drains you fastest?', o: ['Small talk loops', 'Unclear plans', 'Noise', 'Betrayal'] },
  { q: 'You are the friend who…', o: ['Remembers the detail', 'Makes the call', 'Keeps it light', 'Calls the play'] },
  { q: 'What does a great social moment need?', o: ['A surprise', 'A shared goal', 'Honesty', 'Rhythm'] }
];

const SPEED_QUESTIONS = [
  'Name three things you would pack for a week on a desert island.',
  'What is your comfort movie and why?',
  'Describe your dream city in one sentence.',
  'What is a small win from your week?',
  'If you had a billboard, what would it say?',
  'What is the best thing you have eaten recently?',
  'What skill would you like to master by next year?',
  'Name two songs that belong on a road trip playlist.'
];

const SECRETS_20 = [
  'a penguin', 'a lighthouse', 'a bicycle', 'a coffee cup', 'a paper airplane',
  'a cactus', 'a violin', 'a submarine', 'a snowman', 'a telescope',
  'a mirror', 'a kite', 'a wallet', 'a skateboard', 'an umbrella',
  'a campfire', 'a clock', 'a piano', 'a bridge', 'a garden gnome'
];

const addScore = (engine, id, n) => { engine.state.scores[id] = (engine.state.scores[id] || 0) + n; };
const sorted = (engine) => [...engine.state.players].sort((a, b) => (engine.state.scores[b.id] || 0) - (engine.state.scores[a.id] || 0));
const rankView = (engine) => sorted(engine).map((p, i) => ({ id: p.id, name: p.name, score: engine.state.scores[p.id] || 0, place: i + 1 }));

export class GameEngine {
  constructor(db, row, participantIds) {
    this.db = db;
    this.row = row;
    this.state = JSON.parse(row.state || '{}');
    this.participants = participantIds || JSON.parse(row.participants || '[]');
    this.state.game = this.state.game || row.game_id;
    this.state.players = this.state.players || this.participants.map((id) => ({ id, name: 'Player' }));
    this.state.scores = this.state.scores || {};
    for (const p of this.state.players) this.state.scores[p.id] ||= 0;
  }

  save() {
    this.row.state = JSON.stringify(this.state);
    this.row.scores = JSON.stringify(this.state.scores);
    this.row.participants = JSON.stringify(this.participants);
    this.db.prepare('UPDATE game_sessions SET state=?, scores=?, participants=? WHERE id=?')
      .run(this.row.state, this.row.scores, this.row.participants, this.row.id);
  }

  publicFor(userId) {
    return GAME_MODULES[this.state.game]?.public(this.state, userId) || this.state;
  }

  start(participants) {
    this.participants = participants;
    this.state.players = participants.map((id) => ({ id, name: this.state.playerNames?.[id] || 'Player' }));
    this.state.scores = Object.fromEntries(participants.map((id) => [id, 0]));
    this.state.status = 'playing';
    this.state.startedAt = new Date().toISOString();
    this.state.ranked = null;
    GAME_MODULES[this.state.game]?.start(this);
    this.save();
    return this.publicFor(null);
  }

  act(userId, action, payload = {}) {
    const s = this.state;
    if (s.status === 'finished') return { ok: false, error: 'Game over' };
    if (!this.participants.includes(userId)) return { ok: false, error: 'You are not a player in this game.', code: 'NOT_PLAYER' };
    if (action === 'start') {
      const mod = GAME_MODULES[s.game];
      if (!mod) return { ok: false, error: 'Unknown game' };
      mod.start(this);
      this.save();
      return { ok: true, state: this.publicFor(userId) };
    }
    if (action === 'end') {
      if (s.hostId && s.hostId !== userId && s.phase !== 'results') return { ok: false, error: 'Only the host can end' };
      s.phase = 'results';
      s.status = 'finished';
      s.ranked = rankView(this);
      this.save();
      return { ok: true, state: this.publicFor(userId) };
    }
    const result = GAME_MODULES[this.state.game]?.act(this, userId, action, payload) || { ok: false, error: 'Unsupported action' };
    if (result.ok) {
      if (s.phase === 'results' && s.status !== 'finished') {
        s.status = 'finished';
        s.ranked = rankView(this);
      }
      this.save();
    }
    return { ok: result.ok, error: result.error, state: result.ok ? this.publicFor(userId) : null };
  }
}

/* ---------------- games ---------------- */

const G = {};

G['truth-or-dare'] = {
  start(engine) {
    const s = engine.state;
    s.phase = 'choose';
    s.turn = 0;
    s.round = 0;
    s.prompt = null;
    s.mode = null;
    s.locked = false;
  },
  act(engine, userId, action, payload) {
    const s = engine.state;
    if (action === 'choose') {
      if (s.phase !== 'choose') return { ok: false, error: 'It is not your turn to choose' };
      if (s.players[s.turn].id !== userId) return { ok: false, error: 'Wait for the current player' };
      s.mode = payload.mode === 'dare' ? 'dare' : 'truth';
      s.prompt = pick(s.mode === 'dare' ? DARES : TRUTHS);
      s.phase = 'prompt';
      s.round += 1;
      return { ok: true };
    }
    if (action === 'next') {
      if (s.phase !== 'prompt') return { ok: false, error: 'Nothing to advance' };
      if (s.players[s.turn].id !== userId) return { ok: false, error: 'Wait for the current player' };
      s.turn = (s.turn + 1) % s.players.length;
      s.phase = 'choose';
      s.prompt = null;
      s.mode = null;
      return { ok: true };
    }
    return { ok: false, error: 'Unknown action' };
  },
  public(s, userId) {
    return {
      game: s.game,
      phase: s.phase,
      players: s.players,
      scores: s.scores,
      turn: s.players[s.turn]?.id,
      turnName: s.players[s.turn]?.name,
      round: s.round,
      prompt: s.prompt,
      mode: s.mode,
      deadline: s.deadline || null
    };
  }
};

G['wyr'] = {
  start(engine) {
    const s = engine.state;
    s.question = pick(WYR);
    s.votes = {};
    s.result = null;
    s.round = (s.round || 0) + 1;
    s.phase = 'vote';
  },
  act(engine, userId, action, payload) {
    const s = engine.state;
    if (action === 'vote') {
      if (s.phase !== 'vote') return { ok: false, error: 'Voting is closed' };
      const option = Number(payload.option);
      if (![0, 1].includes(option)) return { ok: false, error: 'Invalid option' };
      if (s.votes[userId]) return { ok: false, error: 'Already voted' };
      s.votes[userId] = option;
      if (Object.keys(s.votes).length >= s.players.length) {
        const tally = [0, 0];
        for (const v of Object.values(s.votes)) tally[v] += 1;
        s.result = tally;
        s.phase = 'reveal';
      }
      return { ok: true };
    }
    if (action === 'next') {
      if (s.phase !== 'reveal') return { ok: false, error: 'Wait for the vote' };
      s.question = pick(WYR);
      s.votes = {};
      s.result = null;
      s.phase = 'vote';
      s.round += 1;
      return { ok: true };
    }
    return { ok: false, error: 'Unknown action' };
  },
  public(s, userId) {
    const revealed = s.phase === 'reveal';
    const counts = revealed ? s.result : Object.values(s.votes).reduce((a, v) => (a[v]++, a), [0, 0]);
    return {
      game: s.game,
      phase: s.phase,
      players: s.players,
      scores: s.scores,
      question: s.question,
      votes: revealed ? s.result : counts,
      voted: Boolean(s.votes[userId]),
      round: s.round
    };
  }
};

G['twenty-questions'] = {
  start(engine) {
    const s = engine.state;
    s.answerer = s.players[0].id;
    s.secret = pick(SECRETS_20);
    s.questions = 0;
    s.history = [];
    s.pending = null;
    s.phase = 'guess';
  },
  act(engine, userId, action, payload) {
    const s = engine.state;
    if (action === 'question') {
      if (s.phase !== 'guess' || s.answerer === userId) return { ok: false, error: 'Not your turn' };
      const text = clean(payload.text, 200);
      if (!text) return { ok: false, error: 'Ask a question' };
      if (s.questions >= 20) return { ok: false, error: 'Out of questions' };
      s.questions += 1;
      s.history.push({ by: userId, text, answer: null });
      s.pending = { by: userId, text, id: randomUUID() };
      s.phase = 'pending';
      return { ok: true };
    }
    if (action === 'answer_question') {
      if (s.phase !== 'pending' || s.answerer !== userId) return { ok: false, error: 'Not the answerer' };
      const answer = payload.answer;
      if (!['yes', 'no', 'maybe'].includes(answer)) return { ok: false, error: 'Invalid answer' };
      s.history[s.history.length - 1].answer = answer;
      s.pending = null;
      s.phase = 'guess';
      return { ok: true };
    }
    if (action === 'guess') {
      if (s.phase !== 'guess') return { ok: false, error: 'Not guessing now' };
      const guess = clean(payload.guess, 80).toLowerCase();
      if (!guess) return { ok: false, error: 'Type a guess' };
      if (guess === s.secret.toLowerCase()) {
        addScore(engine, userId, 200);
        s.phase = 'results';
        s.status = 'finished';
        s.title = `${s.players.find((p) => p.id === userId)?.name} guessed it!`;
        s.winner = userId;
        return { ok: true };
      }
      if (s.questions >= 20) {
        s.phase = 'results';
        s.status = 'finished';
        s.title = 'The answerer survives';
        s.winner = s.answerer;
        return { ok: true };
      }
      return { ok: true };
    }
    if (action === 'next') {
      if (s.phase !== 'results') return { ok: false, error: 'Game over' };
      s.phase = 'guess';
      s.answerer = s.players[0].id;
      s.secret = pick(SECRETS_20);
      s.questions = 0;
      s.history = [];
      s.pending = null;
      return { ok: true };
    }
    return { ok: false, error: 'Unknown action' };
  },
  public(s, userId) {
    const isAns = s.answerer === userId;
    return {
      game: s.game,
      phase: s.phase,
      players: s.players,
      scores: s.scores,
      answerer: s.answerer,
      answererName: s.players.find((p) => p.id === s.answerer)?.name,
      secret: isAns ? s.secret : null,
      questions: s.questions,
      history: s.history,
      pending: s.pending,
      title: s.title || null
    };
  }
};

G['two-truths'] = {
  start(engine) {
    const s = engine.state;
    s.index = 0;
    s.submissions = {};
    s.votes = {};
    s.result = null;
    s.phase = 'submit';
  },
  act(engine, userId, action, payload) {
    const s = engine.state;
    if (action === 'submit_statements') {
      if (s.phase !== 'submit') return { ok: false, error: 'Not submitting' };
      const statements = (payload.statements || []).map((x) => clean(x, 180)).filter(Boolean);
      if (statements.length !== 3) return { ok: false, error: 'Provide exactly three statements' };
      s.submissions[userId] = statements;
      if (s.players.every((p) => s.submissions[p.id])) {
        s.index = 0;
        s.votes = {};
        s.result = null;
        s.phase = 'present';
      }
      return { ok: true };
    }
    if (action === 'vote') {
      if (s.phase !== 'present') return { ok: false, error: 'Not voting' };
      const current = s.players[s.index].id;
      if (current === userId) return { ok: false, error: 'You are presenting' };
      if (s.votes[userId]) return { ok: false, error: 'Already voted' };
      const option = Number(payload.option);
      if (![0, 1, 2].includes(option)) return { ok: false, error: 'Invalid option' };
      s.votes[userId] = option;
      const voters = s.players.filter((p) => p.id !== current);
      if (voters.every((p) => s.votes[p.id] != null)) {
        const tally = [0, 0, 0];
        for (const v of Object.values(s.votes)) tally[v] += 1;
        s.result = tally;
        s.phase = 'reveal';
      }
      return { ok: true };
    }
    if (action === 'next') {
      if (s.phase !== 'reveal') return { ok: false, error: 'Wait for the reveal' };
      s.index += 1;
      if (s.index >= s.players.length) {
        s.phase = 'results';
        s.status = 'finished';
        s.ranked = rankView(engine);
        return { ok: true };
      }
      s.votes = {};
      s.result = null;
      s.phase = 'present';
      return { ok: true };
    }
    return { ok: false, error: 'Unknown action' };
  },
  public(s, userId) {
    if (s.phase === 'submit') {
      return {
        game: s.game, phase: s.phase, players: s.players, scores: s.scores,
        myStatements: s.submissions[userId] || null,
        submittedBy: Object.keys(s.submissions),
        currentIndex: s.index
      };
    }
    if (s.phase === 'present' || s.phase === 'reveal') {
      const current = s.players[s.index];
      return {
        game: s.game, phase: s.phase, players: s.players, scores: s.scores,
        presenter: current.id,
        presenterName: current.name,
        statements: s.submissions[current.id],
        votes: s.phase === 'reveal' ? s.result : null,
        voted: Boolean(s.votes[userId]),
        index: s.index,
        total: s.players.length
      };
    }
    return {
      game: s.game, phase: s.phase, players: s.players, scores: s.scores,
      ranked: s.ranked || [], title: 'Two truths complete'
    };
  }
};

function loadTriviaQuestion(s) {
  const q = s.queue[s.index];
  s.question = q.q;
  s.options = q.o;
  s.answer = q.a;
  s.answers = {};
  s.sentAt = Date.now();
  s.locked = false;
}

function advanceQuiz(engine, kind) {
  const s = engine.state;
  s.index += 1;
  if (s.index >= s.queue.length) {
    s.phase = 'results';
    s.status = 'finished';
    s.ranked = rankView(engine);
    s.title = 'Final results';
    return { ok: true };
  }
  if (kind === 'song') {
    const q = s.queue[s.index];
    s.artist = q.artist;
    s.hint = q.hint;
    s.choices = q.choices;
    s.answer = q.title;
  } else if (kind === 'country') {
    const q = s.queue[s.index];
    s.flag = q.flag;
    s.hint = q.hint;
    s.choices = q.choices;
    s.answer = q.name;
  } else {
    loadTriviaQuestion(s);
  }
  s.answers = {};
  s.sentAt = Date.now();
  s.locked = false;
  s.phase = 'question';
  return { ok: true };
}

function revealQuiz(engine, kind) {
  const s = engine.state;
  const correctIndex = s.answer;
  s.results = s.players.map((p) => {
    const chosen = s.answers[p.id];
    const ok = chosen != null && chosen === correctIndex;
    if (ok) addScore(engine, p.id, 100);
    return { id: p.id, name: p.name, chosen, correct: ok };
  });
  s.phase = 'reveal';
  s.explanation = kind === 'song' ? `It was “${s.answer}” by ${s.artist}.` : kind === 'country' ? `It was ${s.answer}. ${s.flag}` : 'Correct answer highlighted.';
  return { ok: true };
}

G['trivia'] = {
  start(engine) {
    const s = engine.state;
    s.queue = shuffle(TRIVIA).slice(0, 8);
    s.index = 0;
    s.answers = {};
    s.phase = 'question';
    loadTriviaQuestion(s);
  },
  act(engine, userId, action, payload) {
    const s = engine.state;
    if (action === 'answer') {
      if (s.phase !== 'question') return { ok: false, error: 'No question open' };
      if (s.locked) return { ok: false, error: 'Already closed' };
      const choice = Number(payload.choice ?? payload.answerIndex);
      if (!s.options[choice]) return { ok: false, error: 'Invalid choice' };
      if (s.answers[userId]) return { ok: false, error: 'Already answered' };
      s.answers[userId] = choice;
      if (s.players.every((p) => s.answers[p.id] != null) || Date.now() - s.sentAt > 20000) {
        s.locked = true;
        revealQuiz(engine, 'trivia');
      }
      return { ok: true };
    }
    if (action === 'next') {
      if (s.phase !== 'reveal') return { ok: false, error: 'Wait for the reveal' };
      advanceQuiz(engine, 'trivia');
      return { ok: true };
    }
    if (action === 'end') {
      s.phase = 'results';
      s.status = 'finished';
      s.ranked = rankView(engine);
      return { ok: true };
    }
    return { ok: false, error: 'Unknown action' };
  },
  public(s, userId) {
    const revealed = s.phase === 'reveal' || s.phase === 'results';
    return {
      game: s.game, phase: s.phase, players: s.players, scores: s.scores,
      question: s.question, options: s.options || [],
      chosen: revealed ? null : s.answers[userId] ?? null,
      results: revealed ? s.results : null,
      answeredCount: Object.keys(s.answers).length,
      total: s.players.length,
      index: s.index,
      totalRounds: s.queue?.length || 8,
      deadline: s.locked ? null : s.sentAt + 20000
    };
  }
};

G['guess-song'] = {
  start(engine) {
    const s = engine.state;
    s.queue = shuffle(SONGS).slice(0, 4);
    s.index = 0;
    s.answers = {};
    s.phase = 'question';
    const q = s.queue[0];
    s.artist = q.artist;
    s.hint = q.hint;
    s.choices = q.choices;
    s.answer = q.title;
    s.sentAt = Date.now();
    s.locked = false;
  },
  act(engine, userId, action, payload) {
    const s = engine.state;
    if (action === 'answer') {
      if (s.phase !== 'question') return { ok: false, error: 'No question open' };
      if (s.locked) return { ok: false, error: 'Already closed' };
      const choice = Number(payload.choice);
      if (!s.choices[choice]) return { ok: false, error: 'Invalid choice' };
      if (s.answers[userId]) return { ok: false, error: 'Already answered' };
      s.answers[userId] = choice;
      if (s.players.every((p) => s.answers[p.id] != null) || Date.now() - s.sentAt > 20000) {
        s.locked = true;
        revealQuiz(engine, 'song');
      }
      return { ok: true };
    }
    if (action === 'next') {
      if (s.phase !== 'reveal') return { ok: false, error: 'Wait for the reveal' };
      advanceQuiz(engine, 'song');
      return { ok: true };
    }
    if (action === 'end') {
      s.phase = 'results'; s.status = 'finished'; s.ranked = rankView(engine);
      return { ok: true };
    }
    return { ok: false, error: 'Unknown action' };
  },
  public(s, userId) {
    const revealed = s.phase === 'reveal' || s.phase === 'results';
    return {
      game: s.game, phase: s.phase, players: s.players, scores: s.scores,
      artist: s.artist, hint: s.hint, choices: s.choices || [],
      chosen: revealed ? null : s.answers[userId] ?? null,
      results: revealed ? s.results : null,
      answeredCount: Object.keys(s.answers).length,
      total: s.players.length,
      index: s.index,
      totalRounds: s.queue?.length || 4,
      deadline: s.locked ? null : s.sentAt + 20000
    };
  }
};

G['word-association'] = {
  start(engine) {
    const s = engine.state;
    s.turn = 0;
    s.last = pick(['sun', 'blue', 'journey', 'music', 'forest']);
    s.history = [s.last];
    s.phase = 'word';
    s.round = 0;
  },
  act(engine, userId, action, payload) {
    const s = engine.state;
    if (action === 'word') {
      if (s.phase !== 'word') return { ok: false, error: 'Not your turn' };
      if (s.players[s.turn].id !== userId) return { ok: false, error: 'Wait for the current player' };
      const word = clean(payload.word, 40).toLowerCase();
      if (!word) return { ok: false, error: 'Enter a word' };
      if (s.history.includes(word)) return { ok: false, error: 'That word has already been used' };
      s.history.push(word);
      s.last = word;
      s.turn = (s.turn + 1) % s.players.length;
      s.round += 1;
      if (s.round >= 8) {
        s.phase = 'results';
        s.status = 'finished';
        s.ranked = rankView(engine);
        s.title = 'Word chain complete';
      }
      return { ok: true };
    }
    if (action === 'next') return { ok: false, error: 'Nothing to advance' };
    return { ok: false, error: 'Unknown action' };
  },
  public(s, userId) {
    return {
      game: s.game, phase: s.phase, players: s.players, scores: s.scores,
      turn: s.players[s.turn]?.id, turnName: s.players[s.turn]?.name,
      last: s.last, history: s.history.slice(-20), round: s.round
    };
  }
};

G['drawing'] = {
  start(engine) {
    const s = engine.state;
    s.drawer = s.players[0].id;
    s.word = pick(WORDS);
    s.strokes = [];
    s.phase = 'draw';
    s.sentAt = Date.now();
    s.round = 0;
  },
  act(engine, userId, action, payload) {
    const s = engine.state;
    if (action === 'stroke') {
      if (s.phase !== 'draw' || s.drawer !== userId) return { ok: false, error: 'Only the drawer' };
      s.strokes = s.strokes || [];
      if (s.strokes.length < 4000) s.strokes.push({ ...payload, user: userId });
      return { ok: true };
    }
    if (action === 'guess') {
      if (s.phase !== 'draw') return { ok: false, error: 'Not guessing now' };
      const guess = clean(payload.guess, 80).toLowerCase();
      if (!guess) return { ok: false, error: 'Type a guess' };
      if (guess === s.word.toLowerCase()) {
        addScore(engine, userId, 200);
        s.round += 1;
        if (s.round >= 3) {
          s.phase = 'results';
          s.status = 'finished';
          s.ranked = rankView(engine);
          s.title = 'Drawing complete';
        } else {
          s.drawer = s.players[s.round % s.players.length].id;
          s.word = pick(WORDS.filter((w) => w.toLowerCase() !== s.word.toLowerCase()));
          s.strokes = [];
          s.sentAt = Date.now();
        }
        return { ok: true };
      }
      return { ok: true };
    }
    if (action === 'next') {
      if (s.phase !== 'results') return { ok: false, error: 'Game over' };
      s.round = 0;
      s.drawer = s.players[0].id;
      s.word = pick(WORDS);
      s.strokes = [];
      s.phase = 'draw';
      s.sentAt = Date.now();
      return { ok: true };
    }
    if (action === 'end') {
      s.phase = 'results'; s.status = 'finished'; s.ranked = rankView(engine);
      return { ok: true };
    }
    return { ok: false, error: 'Unknown action' };
  },
  public(s, userId) {
    return {
      game: s.game, phase: s.phase, players: s.players, scores: s.scores,
      drawer: s.drawer, drawerName: s.players.find((p) => p.id === s.drawer)?.name,
      word: s.drawer === userId ? s.word : null,
      strokes: s.strokes || [],
      round: s.round,
      deadline: s.sentAt ? s.sentAt + 90000 : null
    };
  }
};

G['personality'] = {
  start(engine) {
    const s = engine.state;
    s.index = 0;
    s.answers = {};
    s.phase = 'question';
    s.results = null;
  },
  act(engine, userId, action, payload) {
    const s = engine.state;
    if (action === 'personality_answer') {
      if (s.phase !== 'question') return { ok: false, error: 'No question open' };
      if (s.index >= PERSONALITY.length) return { ok: false, error: 'Quiz finished' };
      const choice = Number(payload.choice);
      if (!Number.isInteger(choice) || choice < 0 || choice > 3) return { ok: false, error: 'Invalid choice' };
      if (s.answers[userId]) return { ok: false, error: 'Already answered this round' };
      s.answers[userId] = choice;
      if (s.players.every((p) => s.answers[p.id] != null)) {
        if (s.index + 1 >= PERSONALITY.length) {
          const sums = [0, 0, 0, 0];
          for (const p of s.players) sums[s.answers[p.id]] += 1;
          const top = sums.indexOf(Math.max(...sums));
          const labels = ['Creator', 'Explorer', 'Connector', 'Challenger'];
          s.results = { dimension: labels[top], counts: sums, line: `Your answers point to strong ${labels[top].toLowerCase()} energy.` };
          s.phase = 'results';
          s.status = 'finished';
          s.ranked = rankView(engine);
        } else {
          s.index += 1;
          s.answers = {};
        }
      }
      return { ok: true };
    }
    if (action === 'next') return { ok: false, error: 'Wait for everyone to answer' };
    return { ok: false, error: 'Unknown action' };
  },
  public(s, userId) {
    const revealed = s.phase === 'results';
    return {
      game: s.game, phase: s.phase, players: s.players, scores: s.scores,
      index: s.index, total: PERSONALITY.length,
      question: PERSONALITY[s.index]?.q, options: PERSONALITY[s.index]?.o || [],
      chosen: revealed ? null : s.answers[userId] ?? null,
      results: revealed ? s.results : null,
      answeredCount: Object.keys(s.answers).length,
      totalPlayers: s.players.length
    };
  }
};

G['rps'] = {
  start(engine) {
    const s = engine.state;
    s.round = 0;
    s.picks = {};
    s.phase = 'pick';
    s.timer = 8;
    s.results = null;
  },
  act(engine, userId, action, payload) {
    const s = engine.state;
    if (action === 'rps_pick') {
      if (s.phase !== 'pick') return { ok: false, error: 'Not picking' };
      const move = payload.move;
      if (!['rock', 'paper', 'scissors'].includes(move)) return { ok: false, error: 'Invalid move' };
      if (s.picks[userId]) return { ok: false, error: 'Already picked' };
      s.picks[userId] = move;
      if (s.players.every((p) => s.picks[p.id] != null)) resolveRps(engine);
      return { ok: true };
    }
    if (action === 'next') {
      if (s.phase !== 'results') return { ok: false, error: 'Wait for results' };
      if (s.final) return { ok: true };
      if (s.phase === 'pick') return { ok: true };
      s.round += 1;
      s.picks = {};
      s.phase = 'pick';
      return { ok: true };
    }
    if (action === 'end') {
      s.phase = 'results'; s.status = 'finished'; s.ranked = rankView(engine);
      return { ok: true };
    }
    return { ok: false, error: 'Unknown action' };
  },
  public(s, userId) {
    const revealed = s.phase === 'results';
    return {
      game: s.game, phase: s.phase, players: s.players, scores: s.scores,
      round: s.round + 1,
      picks: revealed ? s.picks : Object.fromEntries(Object.keys(s.picks).map((k) => [k, '…'])),
      results: revealed ? s.results : (s.results || null),
      final: Boolean(s.final),
      deadline: s.phase === 'pick' ? Date.now() + s.timer * 1000 : null
    };
  }
};

function resolveRps(engine) {
  const s = engine.state;
  const beats = { rock: 'scissors', paper: 'rock', scissors: 'paper' };
  const wins = {};
  for (const p of s.players) wins[p.id] = 0;
  for (const p of s.players) {
    for (const q of s.players) {
      if (p.id === q.id) continue;
      if (beats[s.picks[p.id]] === s.picks[q.id]) wins[p.id] += 1;
    }
  }
  s.results = s.players.map((p) => ({ id: p.id, name: p.name, move: s.picks[p.id], wins: wins[p.id] }));
  if (s.round + 1 >= 4) {
    const best = Math.max(...s.players.map((p) => wins[p.id]));
    for (const p of s.players) if (wins[p.id] === best) addScore(engine, p.id, 100);
    s.phase = 'results';
    s.status = 'finished';
    s.final = true;
    s.ranked = rankView(engine);
    s.title = 'Match complete';
  } else {
    s.round += 1;
    s.picks = {};
    s.phase = 'pick';
    s.timer = 8;
  }
}

G['guess-country'] = {
  start(engine) {
    const s = engine.state;
    s.queue = shuffle(COUNTRIES_BANK).slice(0, 5);
    s.index = 0;
    s.answers = {};
    s.phase = 'question';
    const q = s.queue[0];
    s.flag = q.flag;
    s.hint = q.hint;
    s.choices = q.choices;
    s.answer = q.name;
    s.sentAt = Date.now();
    s.locked = false;
  },
  act(engine, userId, action, payload) {
    const s = engine.state;
    if (action === 'answer') {
      if (s.phase !== 'question') return { ok: false, error: 'No question open' };
      if (s.locked) return { ok: false, error: 'Already closed' };
      const choice = Number(payload.choice);
      if (!s.choices[choice]) return { ok: false, error: 'Invalid choice' };
      if (s.answers[userId]) return { ok: false, error: 'Already answered' };
      s.answers[userId] = choice;
      if (s.players.every((p) => s.answers[p.id] != null) || Date.now() - s.sentAt > 20000) {
        s.locked = true;
        revealQuiz(engine, 'country');
      }
      return { ok: true };
    }
    if (action === 'next') {
      if (s.phase !== 'reveal') return { ok: false, error: 'Wait for the reveal' };
      advanceQuiz(engine, 'country');
      return { ok: true };
    }
    if (action === 'end') {
      s.phase = 'results'; s.status = 'finished'; s.ranked = rankView(engine);
      return { ok: true };
    }
    return { ok: false, error: 'Unknown action' };
  },
  public(s, userId) {
    const revealed = s.phase === 'reveal' || s.phase === 'results';
    return {
      game: s.game, phase: s.phase, players: s.players, scores: s.scores,
      flag: s.flag, hint: s.hint, choices: s.choices || [],
      chosen: revealed ? null : s.answers[userId] ?? null,
      results: revealed ? s.results : null,
      answeredCount: Object.keys(s.answers).length,
      total: s.players.length,
      index: s.index,
      totalRounds: s.queue?.length || 5,
      deadline: s.locked ? null : s.sentAt + 20000
    };
  }
};

G['speed-questions'] = {
  start(engine) {
    const s = engine.state;
    s.queue = shuffle(SPEED_QUESTIONS).slice(0, 8);
    s.index = 0;
    s.answers = {};
    s.phase = 'question';
    s.sentAt = Date.now();
    s.timer = 12;
    s.question = s.queue[0];
    s.locked = false;
  },
  act(engine, userId, action, payload) {
    const s = engine.state;
    if (action === 'speed_answer') {
      if (s.phase !== 'question') return { ok: false, error: 'No open prompt' };
      if (s.locked) return { ok: false, error: 'Closed' };
      const body = clean(payload.body, 400);
      if (!body) return { ok: false, error: 'Answer needed' };
      if (s.answers[userId]) return { ok: false, error: 'Already answered' };
      s.answers[userId] = body;
      s.scores[userId] = (s.scores[userId] || 0) + Math.min(100, body.split(/\s+/).length * 8 + 20);
      if (s.players.every((p) => s.answers[p.id] != null) || Date.now() - s.sentAt > 15000) {
        s.index += 1;
        if (s.index >= s.queue.length) {
          s.phase = 'results';
          s.status = 'finished';
          s.ranked = rankView(engine);
          s.title = 'Speed round complete';
        } else {
          s.question = s.queue[s.index];
          s.answers = {};
          s.sentAt = Date.now();
          s.locked = false;
        }
      }
      return { ok: true };
    }
    if (action === 'next') return { ok: false, error: 'Wait for the round' };
    return { ok: false, error: 'Unknown action' };
  },
  public(s, userId) {
    const revealed = s.phase === 'results';
    return {
      game: s.game, phase: s.phase, players: s.players, scores: s.scores,
      question: s.question, chosen: revealed ? null : s.answers[userId] ?? null,
      results: revealed ? s.results || s.ranked || null : null,
      ranked: revealed ? s.ranked || [] : null,
      index: s.index,
      totalRounds: s.queue?.length || 8,
      deadline: s.locked ? null : s.sentAt + 15000
    };
  }
};

export const GAME_MODULES = G;

export const GAME_META = {
  'truth-or-dare': { name: 'Truth or Dare', emoji: '🔥', blurb: 'Spin the mood and answer, dare, or pass the turn.' },
  'wyr': { name: 'Would You Rather', emoji: '⚖️', blurb: 'Everyone votes on a split-second choice.' },
  'twenty-questions': { name: '20 Questions', emoji: '🔍', blurb: 'One thinker, everyone else asks yes/no.' },
  'two-truths': { name: 'Two Truths and a Lie', emoji: '🎭', blurb: 'Submit three statements; catch the lie.' },
  'trivia': { name: 'Trivia Battles', emoji: '🧠', blurb: 'Eight fast questions, four choices, fastest hands.' },
  'guess-song': { name: 'Guess the Song', emoji: '🎵', blurb: 'Artist, era, and mood reveal the title.' },
  'word-association': { name: 'Word Association', emoji: '🔗', blurb: 'Keep the chain alive without repeats.' },
  'drawing': { name: 'Drawing and Guessing', emoji: '✏️', blurb: 'Draw it, guess it, rotate the artist.' },
  'personality': { name: 'Personality Quiz', emoji: '✨', blurb: 'Eight questions reveal your social archetype.' },
  'rps': { name: 'Rock Paper Scissors', emoji: '✊', blurb: 'Four rounds, best of the match.' },
  'guess-country': { name: 'Guess the Country', emoji: '🌍', blurb: 'Flags, hints, and four plausible options.' },
  'speed-questions': { name: 'Speed Questions', emoji: '⏱️', blurb: 'Quick prompts, quick answers, rising scores.' }
};

export function createGameSession(db, { gameId, roomId = null, conversationId = null, hostId, participants, playerNames }) {
  const code = Math.random().toString(36).slice(2, 8).toUpperCase();
  const id = randomUUID();
  db.prepare(`INSERT INTO game_sessions (id, code, game_id, room_id, conversation_id, host_id, status, state, scores, participants, created_at)
    VALUES (?,?,?,?,?,?, 'waiting', '{}', '{}', ?, ?)`)
    .run(id, code, gameId, roomId, conversationId, hostId, JSON.stringify(participants), new Date().toISOString());
  const row = db.prepare('SELECT * FROM game_sessions WHERE id=?').get(id);
  const engine = new GameEngine(db, row, participants);
  engine.state.game = gameId;
  engine.state.code = code;
  engine.state.hostId = hostId;
  engine.state.playerNames = playerNames || {};
  engine.start(participants);
  return { engine, code };
}

export function getEngine(db, sessionId) {
  const row = db.prepare('SELECT * FROM game_sessions WHERE id=?').get(sessionId);
  if (!row) return null;
  return new GameEngine(db, row, JSON.parse(row.participants || '[]'));
}
