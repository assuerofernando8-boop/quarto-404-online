'use strict';

const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' },
});

app.use(express.static(path.join(__dirname, 'public')));
app.get('/health', (_req, res) => res.json({ ok: true, rooms: rooms.size }));

/* ============================================================
   DADOS DO JOGO
   ============================================================ */

const CHARACTERS = [
  { id: 'detetive',    name: 'Detetive',    emoji: '🕵️', desc: 'Observador, intuitivo. Não lhe escapa nada.' },
  { id: 'atriz',       name: 'Atriz',       emoji: '🎭', desc: 'Carismática e dramática. Conquista qualquer um.' },
  { id: 'musico',      name: 'Músico',      emoji: '🎸', desc: 'Calmo e romântico. Tem sempre uma melodia na cabeça.' },
  { id: 'medica',      name: 'Médica',      emoji: '🩺', desc: 'Racional e protetora. Cuida de todos.' },
  { id: 'aventureiro', name: 'Aventureiro', emoji: '🔥', desc: 'Impulsivo e corajoso. Não tem medo de nada.' },
];

const OBJECTS = [
  { emoji: '🪑',  label: 'Cadeira'  },
  { emoji: '🗄️',  label: 'Armário'  },
  { emoji: '🖼️',  label: 'Quadro'   },
  { emoji: '🛏️',  label: 'Cama'     },
  { emoji: '📚',  label: 'Estante'  },
  { emoji: '💡',  label: 'Candeeiro'},
  { emoji: '🪟',  label: 'Janela'   },
  { emoji: '🧰',  label: 'Baú'      },
];

const NUM_CLUES = 4;
const MAX_PLAYERS = 8;
const MIN_PLAYERS = 2;

/* ============================================================
   ESTADO EM MEMÓRIA
   ============================================================ */

/** @type {Map<string, Room>} */
const rooms = new Map();

/* ============================================================
   HELPERS
   ============================================================ */

function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function genRoomCode() {
  let code;
  do {
    code = crypto.randomBytes(2).toString('hex').toUpperCase();
  } while (rooms.has(code));
  return code;
}

function makeRoom(hostId) {
  const code = genRoomCode();
  const room = {
    code,
    hostId,
    phase: 'lobby',      // lobby | escape | luck | end
    players: new Map(),  // socketId -> { id, name, characterId, ready }
    objects: [],         // { id, emoji, label, searched, foundBy, clue }
    escapeCode: '',      // string de 4 dígitos
    pool: [],            // números por tirar
    drawn: new Map(),    // socketId -> número
    result: null,        // { pairs: [...], solo: [...] }
  };
  rooms.set(code, room);
  return room;
}

function findRoomBySocket(socketId) {
  for (const room of rooms.values()) {
    if (room.players.has(socketId)) return room;
  }
  return null;
}

/** Serializa o estado para UM jogador específico (esconde números dos outros). */
function publicRoom(room, requesterId) {
  return {
    code: room.code,
    hostId: room.hostId,
    phase: room.phase,
    drawnCount: room.drawn.size,
    totalPlayers: room.players.size,
    objects: room.objects.map(o => ({
      id: o.id,
      emoji: o.emoji,
      label: o.label,
      searched: o.searched,
      foundBy: o.foundBy,
      clue: o.searched && o.clue ? o.clue : null,
    })),
    players: Array.from(room.players.values()).map(p => ({
      id: p.id,
      name: p.name,
      characterId: p.characterId,
      ready: p.ready,
      hasDrawn: room.drawn.has(p.id),
      number: p.id === requesterId ? (room.drawn.get(p.id) ?? null) : null,
    })),
    result: room.result || null,
  };
}

/** Envia o estado personalizado para cada jogador da sala. */
function broadcastRoom(room) {
  for (const pid of room.players.keys()) {
    io.to(pid).emit('roomUpdate', publicRoom(room, pid));
  }
}

/* ============================================================
   LÓGICA DE JOGO
   ============================================================ */

function setupEscape(room) {
  const indices = [...Array(OBJECTS.length).keys()];
  shuffle(indices);
  const chosen = indices.slice(0, NUM_CLUES);

  const digits = [];
  for (let i = 0; i < NUM_CLUES; i++) {
    digits.push(Math.floor(Math.random() * 10));
  }
  room.escapeCode = digits.join('');

  room.objects = OBJECTS.map((obj, i) => {
    const clueIdx = chosen.indexOf(i);
    return {
      id: 'o' + i,
      emoji: obj.emoji,
      label: obj.label,
      searched: false,
      foundBy: null,
      clue: clueIdx >= 0 ? { order: clueIdx + 1, digit: digits[clueIdx] } : null,
    };
  });
}

function setupLuck(room) {
  const players = Array.from(room.players.values());
  const n = players.length;
  const pairsCount = Math.floor(n / 2);

  const pool = [];
  for (let i = 1; i <= pairsCount; i++) {
    pool.push(i);
    pool.push(i);
  }
  if (n % 2 === 1) pool.push(0); // 0 = sem par

  shuffle(pool);
  room.pool = pool;
  room.drawn = new Map();
  room.result = null;
}

function pairMessage(a, b) {
  const ca = CHARACTERS.find(c => c.id === a.characterId);
  const cb = CHARACTERS.find(c => c.id === b.characterId);
  if (!ca || !cb) return 'Um par improvável... mas o destino quis assim! 💫';

  const key = [ca.id, cb.id].sort().join('-');
  const messages = {
    'aventureiro-detetive':  'A intuição do Detetive equilibra a coragem do Aventureiro. Faísca garantida! ⚡',
    'atriz-musico':          'A Atriz e o Músico formam um duo artístico perfeito. 🎭🎸',
    'aventureiro-medica':    'Ela trata as feridas, ele arranja-as. Amor de ação! 🩺🔥',
    'atriz-detetive':        'Ela representa, ele desmascara. Jogo de gato e rato romântico. 🕵️🎭',
    'medica-musico':         'A calma da Médica com a melodia do Músico — pura harmonia. 🩺🎸',
    'detetive-musico':       'Silêncio e observação... o Músico compõe, o Detetive ouve. 🎵',
    'atriz-medica':          'Duas mulheres fortes, duas personalidades intensas. 💪',
    'atriz-aventureiro':     'Drama e adrenalina! Nunca há um momento aborrecido. 🎭🔥',
    'aventureiro-musico':    'O Músico acalma o Aventureiro. O Aventureiro inspira o Músico. 🎸🔥',
    'detetive-medica':       'Racionalidade em dobro. Um par lógico e protetor. 🧠',
  };
  return messages[key] || 'Um par improvável... mas o destino quis assim! 💫';
}

function resolvePairs(room) {
  if (room.phase !== 'luck') return;

  const players = Array.from(room.players.values());
  const byNum = new Map();
  for (const p of players) {
    const n = room.drawn.get(p.id);
    if (n === undefined) continue;
    if (!byNum.has(n)) byNum.set(n, []);
    byNum.get(n).push(p);
  }

  const pairs = [];
  const solo = [];

  for (const [n, list] of byNum) {
    if (n === 0 || list.length === 1) {
      solo.push(...list);
      continue;
    }
    for (let i = 0; i + 1 < list.length; i += 2) {
      pairs.push({ num: n, a: list[i], b: list[i + 1] });
    }
    if (list.length % 2 === 1) solo.push(list[list.length - 1]);
  }

  room.phase = 'end';
  room.result = {
    pairs: pairs.map(p => ({
      num: p.num,
      a: { id: p.a.id, name: p.a.name, characterId: p.a.characterId },
      b: { id: p.b.id, name: p.b.name, characterId: p.b.characterId },
      message: pairMessage(p.a, p.b),
    })),
    solo: solo.map(p => ({
      id: p.id,
      name: p.name,
      characterId: p.characterId,
      number: room.drawn.get(p.id) ?? null,
    })),
  };

  broadcastRoom(room);
}

/* ============================================================
   SOCKET.IO — EVENTOS
   ============================================================ */

io.on('connection', (socket) => {
  /* ---------- CRIAR SALA ---------- */
  socket.on('createRoom', ({ name } = {}, cb) => {
    const clean = (name || '').trim().slice(0, 20);
    if (!clean) return cb?.({ error: 'Escreve o teu nome.' });

    const room = makeRoom(socket.id);
    room.players.set(socket.id, {
      id: socket.id,
      name: clean,
      characterId: null,
      ready: false,
    });
    socket.join(room.code);

    cb?.({ ok: true, you: socket.id, room: publicRoom(room, socket.id) });
  });

  /* ---------- ENTRAR NA SALA ---------- */
  socket.on('joinRoom', ({ name, code } = {}, cb) => {
    const clean = (name || '').trim().slice(0, 20);
    const roomCode = (code || '').toUpperCase().trim();

    if (!clean) return cb?.({ error: 'Escreve o teu nome.' });
    const room = rooms.get(roomCode);
    if (!room) return cb?.({ error: 'Sala não encontrada.' });
    if (room.phase !== 'lobby') return cb?.({ error: 'O jogo já começou.' });
    if (room.players.size >= MAX_PLAYERS) return cb?.({ error: 'Sala cheia.' });

    room.players.set(socket.id, {
      id: socket.id,
      name: clean,
      characterId: null,
      ready: false,
    });
    socket.join(room.code);

    broadcastRoom(room);
    cb?.({ ok: true, you: socket.id, room: publicRoom(room, socket.id) });
  });

  /* ---------- ESCOLHER PERSONAGEM ---------- */
  socket.on('pickCharacter', ({ characterId } = {}, cb) => {
    const room = findRoomBySocket(socket.id);
    if (!room) return cb?.({ error: 'Sem sala.' });
    if (room.phase !== 'lobby') return cb?.({ error: 'Já não dá.' });

    const player = room.players.get(socket.id);
    if (!player) return cb?.({ error: 'Sem jogador.' });
    if (!CHARACTERS.find(c => c.id === characterId)) {
      return cb?.({ error: 'Personagem inválida.' });
    }

    const taken = Array.from(room.players.values())
      .some(p => p.id !== socket.id && p.characterId === characterId);
    if (taken) return cb?.({ error: 'Essa personagem já está escolhida.' });

    player.characterId = characterId;
    broadcastRoom(room);
    cb?.({ ok: true });
  });

  /* ---------- MARCAR PRONTO ---------- */
  socket.on('setReady', ({ ready } = {}, cb) => {
    const room = findRoomBySocket(socket.id);
    if (!room) return cb?.({ error: 'Sem sala.' });

    const player = room.players.get(socket.id);
    if (!player) return cb?.({ error: 'Sem jogador.' });
    if (!player.characterId) {
      return cb?.({ error: 'Escolhe primeiro uma personagem.' });
    }

    player.ready = !!ready;
    broadcastRoom(room);
    cb?.({ ok: true });
  });

  /* ---------- INICIAR JOGO ---------- */
  socket.on('startGame', (_data, cb) => {
    const room = findRoomBySocket(socket.id);
    if (!room) return cb?.({ error: 'Sem sala.' });
    if (room.hostId !== socket.id) return cb?.({ error: 'Só o anfitrião pode iniciar.' });
    if (room.phase !== 'lobby') return cb?.({ error: 'Já começou.' });

    const players = Array.from(room.players.values());
    if (players.length < MIN_PLAYERS) return cb?.({ error: 'Mínimo 2 jogadores.' });
    if (players.some(p => !p.characterId)) return cb?.({ error: 'Todos devem escolher personagem.' });
    if (players.some(p => !p.ready)) return cb?.({ error: 'Todos devem estar prontos.' });

    setupEscape(room);
    room.phase = 'escape';

    io.to(room.code).emit('toast', '🔒 A porta trancou-se! Encontrem as pistas...');
    broadcastRoom(room);
    cb?.({ ok: true });
  });

  /* ---------- REVISTAR OBJETO ---------- */
  socket.on('search', ({ objectId } = {}, cb) => {
    const room = findRoomBySocket(socket.id);
    if (!room) return cb?.({ error: 'Sem sala.' });
    if (room.phase !== 'escape') return cb?.({ error: 'Fase errada.' });

    const obj = room.objects.find(o => o.id === objectId);
    if (!obj) return cb?.({ error: 'Objeto inválido.' });
    if (obj.searched) return cb?.({ error: 'Já foi revistado.' });

    obj.searched = true;
    obj.foundBy = socket.id;

    const who = room.players.get(socket.id)?.name || 'Alguém';

    if (obj.clue) {
      io.to(room.code).emit('toast', `🔍 ${who} encontrou uma pista em ${obj.label}!`);
    } else {
      io.to(room.code).emit('toast', `🫙 ${who} revistou ${obj.label} — nada aqui.`);
    }

    broadcastRoom(room);
    cb?.({ ok: true });
  });

  /* ---------- SUBMETER CÓDIGO ---------- */
  socket.on('submitCode', ({ code } = {}, cb) => {
    const room = findRoomBySocket(socket.id);
    if (!room) return cb?.({ error: 'Sem sala.' });
    if (room.phase !== 'escape') return cb?.({ error: 'Fase errada.' });

    const attempt = String(code || '').trim();
    if (attempt !== room.escapeCode) {
      return cb?.({ error: 'Código errado ❌' });
    }

    room.phase = 'luck';
    setupLuck(room);

    io.to(room.code).emit('toast', '🚪 A porta abriu! Agora o jogo da sorte...');
    broadcastRoom(room);
    cb?.({ ok: true });
  });

  /* ---------- TIRAR NÚMERO ---------- */
  socket.on('drawNumber', (_data, cb) => {
    const room = findRoomBySocket(socket.id);
    if (!room) return cb?.({ error: 'Sem sala.' });
    if (room.phase !== 'luck') return cb?.({ error: 'Fase errada.' });
    if (room.drawn.has(socket.id)) return cb?.({ error: 'Já tiraste o teu número.' });
    if (room.pool.length === 0) return cb?.({ error: 'Sem números disponíveis.' });

    const num = room.pool.pop();
    room.drawn.set(socket.id, num);

    broadcastRoom(room);
    cb?.({ ok: true, number: num });

    // Todos tiraram? Resolve os pares.
    if (room.drawn.size === room.players.size) {
      setTimeout(() => resolvePairs(room), 1800);
    }
  });

  /* ---------- REINICIAR (só anfitrião) ---------- */
  socket.on('restart', (_data, cb) => {
    const room = findRoomBySocket(socket.id);
    if (!room) return cb?.({ error: 'Sem sala.' });
    if (room.hostId !== socket.id) return cb?.({ error: 'Só o anfitrião pode reiniciar.' });

    room.phase = 'lobby';
    room.objects = [];
    room.escapeCode = '';
    room.pool = [];
    room.drawn = new Map();
    room.result = null;
    for (const p of room.players.values()) p.ready = false;

    broadcastRoom(room);
    cb?.({ ok: true });
  });

  /* ---------- DESLIGAR ---------- */
  socket.on('disconnect', () => {
    const room = findRoomBySocket(socket.id);
    if (!room) return;

    room.players.delete(socket.id);
    room.drawn.delete(socket.id);

    if (room.players.size === 0) {
      rooms.delete(room.code);
      return;
    }

    // Passa o host para outro jogador se necessário
    if (room.hostId === socket.id) {
      room.hostId = room.players.keys().next().value;
    }

    // Se estávamos na fase da sorte e já todos os restantes tiraram, resolve
    if (room.phase === 'luck' && room.drawn.size === room.players.size) {
      resolvePairs(room);
    }

    broadcastRoom(room);
  });
});

/* ============================================================
   START
   ============================================================ */

server.listen(PORT, () => {
  console.log(`✅ Escape & Match a correr em http://localhost:${PORT}`);
});
