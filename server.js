const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: '*'
  }
});

const PORT = process.env.PORT || 3000;
const DATA_DIR = path.join(__dirname, 'data');
const QUIZZES_FILE = path.join(DATA_DIR, 'quizzes.json');
const ALLOWED_DURATIONS = new Set([10, 15, 20, 30, 60]);

app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// Ensure data storage exists
function ensureStorage() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(QUIZZES_FILE)) {
    fs.writeFileSync(QUIZZES_FILE, '[]', 'utf8');
  }
}

function readQuizzes() {
  ensureStorage();
  try {
    const raw = fs.readFileSync(QUIZZES_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    console.error('Gagal membaca quizzes.json:', err);
    return [];
  }
}

function writeQuizzes(quizzes) {
  ensureStorage();
  fs.writeFileSync(QUIZZES_FILE, JSON.stringify(quizzes, null, 2), 'utf8');
}

function validateQuizPayload(payload) {
  const title = String(payload?.title || '').trim();
  if (!title) {
    return { error: 'Judul kuis wajib diisi.' };
  }
  const rawQuestions = Array.isArray(payload?.questions) ? payload.questions : [];
  if (rawQuestions.length === 0) {
    return { error: 'Tambahkan minimal 1 pertanyaan.' };
  }
  const questions = [];
  for (let i = 0; i < rawQuestions.length; i++) {
    const q = rawQuestions[i];
    const text = String(q?.text || '').trim();
    if (!text) {
      return { error: `Teks pertanyaan ke-${i + 1} wajib diisi.` };
    }
    const rawOpts = Array.isArray(q?.options) ? q.options : [];
    if (rawOpts.length < 2 || rawOpts.length > 4) {
      return { error: `Pertanyaan ke-${i + 1} harus memiliki 2 hingga 4 pilihan jawaban.` };
    }
    const options = rawOpts.map((opt) => String(opt || '').trim());
    if (options.some((opt) => !opt)) {
      return { error: `Semua pilihan jawaban pada pertanyaan ke-${i + 1} wajib diisi.` };
    }
    const correctIndex = Number(q?.correctIndex);
    if (!Number.isInteger(correctIndex) || correctIndex < 0 || correctIndex >= options.length) {
      return { error: `Tentukan satu jawaban benar yang valid pada pertanyaan ke-${i + 1}.` };
    }
    const duration = Number(q?.duration);
    if (!ALLOWED_DURATIONS.has(duration)) {
      return { error: `Durasi pertanyaan ke-${i + 1} harus 10, 15, 20, 30, atau 60 detik.` };
    }
    questions.push({
      id: q?.id ? String(q.id) : crypto.randomUUID(),
      text,
      options,
      correctIndex,
      duration
    });
  }
  return { title, questions };
}

// REST API for Host Quiz CRUD
app.get('/api/quizzes', (req, res) => {
  const quizzes = readQuizzes();
  res.json(quizzes);
});

app.get('/api/quizzes/:id', (req, res) => {
  const quizzes = readQuizzes();
  const found = quizzes.find((q) => q.id === req.params.id);
  if (!found) return res.status(404).json({ error: 'Kuis tidak ditemukan.' });
  res.json(found);
});

app.post('/api/quizzes', (req, res) => {
  const validated = validateQuizPayload(req.body);
  if (validated.error) return res.status(400).json({ error: validated.error });
  const quizzes = readQuizzes();
  const now = new Date().toISOString();
  const newQuiz = {
    id: 'quiz-' + crypto.randomUUID().slice(0, 8),
    title: validated.title,
    questions: validated.questions,
    createdAt: now,
    updatedAt: now
  };
  quizzes.unshift(newQuiz);
  writeQuizzes(quizzes);
  res.status(201).json(newQuiz);
});

app.put('/api/quizzes/:id', (req, res) => {
  const validated = validateQuizPayload(req.body);
  if (validated.error) return res.status(400).json({ error: validated.error });
  const quizzes = readQuizzes();
  const idx = quizzes.findIndex((q) => q.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Kuis tidak ditemukan.' });
  quizzes[idx] = {
    ...quizzes[idx],
    title: validated.title,
    questions: validated.questions,
    updatedAt: new Date().toISOString()
  };
  writeQuizzes(quizzes);
  res.json(quizzes[idx]);
});

app.delete('/api/quizzes/:id', (req, res) => {
  const quizzes = readQuizzes();
  const filtered = quizzes.filter((q) => q.id !== req.params.id);
  if (filtered.length === quizzes.length) {
    return res.status(404).json({ error: 'Kuis tidak ditemukan.' });
  }
  writeQuizzes(filtered);
  res.json({ ok: true });
});

// ==========================================
// REAL-TIME GAME ROOM STATE (SERVER-AUTHORITATIVE)
// ==========================================
const rooms = new Map();

function generateUniquePin() {
  let pin;
  do {
    pin = String(Math.floor(100000 + Math.random() * 900000));
  } while (rooms.has(pin));
  return pin;
}

function getLeaderboard(room) {
  return Object.values(room.players)
    .map((p) => ({
      playerId: p.playerId,
      name: p.name,
      score: p.score,
      correctCount: p.correctCount,
      wrongCount: p.wrongCount,
      unansweredCount: p.unansweredCount,
      connected: p.connected
    }))
    .sort((a, b) => b.score - a.score || b.correctCount - a.correctCount || a.name.localeCompare(b.name));
}

function getAnswerCounts(room, qIndex) {
  const counts = [0, 0, 0, 0];
  let totalAnswered = 0;
  for (const p of Object.values(room.players)) {
    const ans = p.answers[qIndex];
    if (ans && ans.optionIndex !== null && ans.optionIndex !== undefined) {
      totalAnswered++;
      if (counts[ans.optionIndex] !== undefined) {
        counts[ans.optionIndex]++;
      }
    }
  }
  return { counts, totalAnswered, totalPlayers: Object.keys(room.players).length };
}

function clearRoomTimer(room) {
  if (room.timerId) {
    clearTimeout(room.timerId);
    room.timerId = null;
  }
}

function finalizeCurrentQuestion(pin) {
  const room = rooms.get(pin);
  if (!room || room.state !== 'question') return;

  clearRoomTimer(room);
  room.state = 'reveal';

  const qIndex = room.currentQuestionIndex;
  const question = room.quiz.questions[qIndex];
  const { counts, totalAnswered, totalPlayers } = getAnswerCounts(room, qIndex);

  // Mark players who didn't answer in time as unanswered (0 pts)
  for (const p of Object.values(room.players)) {
    if (!p.answers[qIndex]) {
      p.answers[qIndex] = {
        optionIndex: null,
        isCorrect: false,
        points: 0,
        elapsedMs: question.duration * 1000
      };
      p.unansweredCount++;
    }
  }

  const leaderboard = getLeaderboard(room);

  // Host gets full distribution + leaderboard
  io.to(room.hostSocketId).emit('host:question_ended', {
    questionIndex: qIndex,
    correctIndex: question.correctIndex,
    counts,
    totalAnswered,
    totalPlayers,
    leaderboard,
    isLastQuestion: qIndex >= room.quiz.questions.length - 1
  });

  // Each participant gets their OWN result (no answer key leak before game ends!)
  for (const p of Object.values(room.players)) {
    if (p.socketId) {
      const ans = p.answers[qIndex];
      const rank = leaderboard.findIndex((item) => item.playerId === p.playerId) + 1;
      io.to(p.socketId).emit('player:question_result', {
        questionIndex: qIndex,
        answered: ans.optionIndex !== null,
        isCorrect: ans.isCorrect,
        pointsEarned: ans.points,
        totalScore: p.score,
        rank,
        totalPlayers: leaderboard.length
      });
    }
  }
}

function finishGame(pin) {
  const room = rooms.get(pin);
  if (!room) return;
  clearRoomTimer(room);
  room.state = 'finished';

  const leaderboard = getLeaderboard(room);
  const answerKey = room.quiz.questions.map((q, i) => ({
    index: i,
    text: q.text,
    options: q.options,
    correctIndex: q.correctIndex,
    correctText: q.options[q.correctIndex]
  }));

  io.to(room.hostSocketId).emit('host:game_finished', {
    quizTitle: room.quiz.title,
    leaderboard,
    answerKey,
    totalQuestions: room.quiz.questions.length
  });

  for (const p of Object.values(room.players)) {
    if (p.socketId) {
      const rank = leaderboard.findIndex((item) => item.playerId === p.playerId) + 1;
      io.to(p.socketId).emit('player:game_finished', {
        quizTitle: room.quiz.title,
        rank,
        totalPlayers: leaderboard.length,
        totalScore: p.score,
        correctCount: p.correctCount,
        wrongCount: p.wrongCount,
        unansweredCount: p.unansweredCount,
        totalQuestions: room.quiz.questions.length,
        podium: leaderboard.slice(0, 3),
        answerKey
      });
    }
  }
}

function sendQuestion(pin, qIndex) {
  const room = rooms.get(pin);
  if (!room) return;
  const question = room.quiz.questions[qIndex];
  if (!question) {
    finishGame(pin);
    return;
  }

  clearRoomTimer(room);
  room.state = 'question';
  room.currentQuestionIndex = qIndex;
  room.questionStartedAt = Date.now();
  const endsAt = room.questionStartedAt + question.duration * 1000;

  // Send question to Host (Host can see which option is correct only for reference after timer, or hide during play)
  io.to(room.hostSocketId).emit('host:question_started', {
    questionIndex: qIndex,
    totalQuestions: room.quiz.questions.length,
    text: question.text,
    options: question.options,
    duration: question.duration,
    endsAt,
    correctIndex: question.correctIndex,
    totalPlayers: Object.keys(room.players).length
  });

  // Send question to Participants WITHOUT correctIndex (prevents cheating!)
  for (const p of Object.values(room.players)) {
    if (p.socketId) {
      io.to(p.socketId).emit('player:question_started', {
        questionIndex: qIndex,
        totalQuestions: room.quiz.questions.length,
        text: question.text,
        options: question.options,
        duration: question.duration,
        endsAt
      });
    }
  }

  // Server-authoritative timer (+400ms grace for network latency)
  room.timerId = setTimeout(() => {
    finalizeCurrentQuestion(pin);
  }, question.duration * 1000 + 400);
}

io.on('connection', (socket) => {
  // HOST: Create a new game room
  socket.on('host:create_room', ({ quizId }, callback) => {
    const quizzes = readQuizzes();
    const quiz = quizzes.find((q) => q.id === quizId);
    if (!quiz) {
      return callback?.({ error: 'Kuis tidak ditemukan.' });
    }
    const pin = generateUniquePin();
    const hostToken = crypto.randomBytes(16).toString('hex');

    const room = {
      pin,
      hostToken,
      hostSocketId: socket.id,
      quiz: JSON.parse(JSON.stringify(quiz)), // Snapshot so editing quiz won't affect live room
      state: 'lobby', // lobby | question | reveal | finished
      currentQuestionIndex: -1,
      questionStartedAt: 0,
      timerId: null,
      players: {}
    };

    rooms.set(pin, room);
    socket.join(pin);
    socket.data = { role: 'host', pin };

    callback?.({
      pin,
      hostToken,
      quizTitle: room.quiz.title,
      totalQuestions: room.quiz.questions.length
    });
  });

  // HOST: Start Quiz
  socket.on('host:start_quiz', ({ pin, hostToken }, callback) => {
    const room = rooms.get(pin);
    if (!room || room.hostToken !== hostToken) {
      return callback?.({ error: 'Akses ditolak: hanya host yang dapat memulai kuis.' });
    }
    if (room.state !== 'lobby') {
      return callback?.({ error: 'Kuis sudah dimulai.' });
    }
    room.hostSocketId = socket.id;
    sendQuestion(pin, 0);
    callback?.({ ok: true });
  });

  // HOST: Advance to next question or finish
  socket.on('host:next_question', ({ pin, hostToken }, callback) => {
    const room = rooms.get(pin);
    if (!room || room.hostToken !== hostToken) {
      return callback?.({ error: 'Akses ditolak.' });
    }
    room.hostSocketId = socket.id;
    if (room.state === 'question') {
      finalizeCurrentQuestion(pin);
      return callback?.({ ok: true, state: 'reveal' });
    }
    const nextIdx = room.currentQuestionIndex + 1;
    if (nextIdx >= room.quiz.questions.length) {
      finishGame(pin);
      return callback?.({ ok: true, state: 'finished' });
    }
    sendQuestion(pin, nextIdx);
    callback?.({ ok: true, state: 'question' });
  });

  // HOST: Force end game
  socket.on('host:end_game', ({ pin, hostToken }, callback) => {
    const room = rooms.get(pin);
    if (!room || room.hostToken !== hostToken) {
      return callback?.({ error: 'Akses ditolak.' });
    }
    room.hostSocketId = socket.id;
    finishGame(pin);
    callback?.({ ok: true });
  });

  // HOST: Close room completely
  socket.on('host:close_room', ({ pin, hostToken }, callback) => {
    const room = rooms.get(pin);
    if (!room || room.hostToken !== hostToken) {
      return callback?.({ error: 'Akses ditolak.' });
    }
    clearRoomTimer(room);
    io.to(pin).emit('room:closed', { message: 'Host telah menutup ruang kuis.' });
    rooms.delete(pin);
    callback?.({ ok: true });
  });

  // PLAYER: Join room by PIN
  socket.on('player:join_room', ({ pin, name }, callback) => {
    const cleanPin = String(pin || '').trim();
    const cleanName = String(name || '').trim().slice(0, 24);
    const room = rooms.get(cleanPin);

    if (!room) {
      return callback?.({ error: 'Kode PIN room tidak ditemukan.' });
    }
    if (room.state !== 'lobby') {
      return callback?.({ error: 'Permainan sudah dimulai, tidak dapat bergabung sekarang.' });
    }
    if (!cleanName) {
      return callback?.({ error: 'Nama peserta wajib diisi.' });
    }

    const duplicate = Object.values(room.players).some(
      (p) => p.name.toLowerCase() === cleanName.toLowerCase()
    );
    if (duplicate) {
      return callback?.({ error: 'Nama tersebut sudah digunakan di room ini.' });
    }

    const playerId = crypto.randomUUID();
    room.players[playerId] = {
      playerId,
      socketId: socket.id,
      name: cleanName,
      score: 0,
      correctCount: 0,
      wrongCount: 0,
      unansweredCount: 0,
      answers: {},
      connected: true
    };

    socket.join(cleanPin);
    socket.data = { role: 'player', pin: cleanPin, playerId };

    // Notify host of updated player list
    io.to(room.hostSocketId).emit('host:players_updated', {
      players: Object.values(room.players).map((p) => ({
        playerId: p.playerId,
        name: p.name,
        connected: p.connected
      }))
    });

    callback?.({
      ok: true,
      playerId,
      pin: cleanPin,
      name: cleanName,
      quizTitle: room.quiz.title
    });
  });

  // PLAYER: Submit Answer (Server calculates score & prevents edits/cheating!)
  socket.on('player:submit_answer', ({ pin, playerId, questionIndex, optionIndex }, callback) => {
    const room = rooms.get(pin);
    if (!room || room.state !== 'question') {
      return callback?.({ error: 'Waktu menjawab sudah berakhir.' });
    }
    const player = room.players[playerId];
    if (!player || player.socketId !== socket.id) {
      return callback?.({ error: 'Peserta tidak valid.' });
    }
    if (Number(questionIndex) !== room.currentQuestionIndex) {
      return callback?.({ error: 'Pertanyaan tidak sesuai dengan sesi aktif.' });
    }
    if (player.answers[room.currentQuestionIndex]) {
      return callback?.({ error: 'Jawaban sudah dikirim dan tidak bisa diubah.' });
    }

    const q = room.quiz.questions[room.currentQuestionIndex];
    const optIdx = Number(optionIndex);
    if (!Number.isInteger(optIdx) || optIdx < 0 || optIdx >= q.options.length) {
      return callback?.({ error: 'Pilihan jawaban tidak valid.' });
    }

    const durationMs = q.duration * 1000;
    const elapsedMs = Math.max(0, Date.now() - room.questionStartedAt);
    if (elapsedMs > durationMs + 500) {
      return callback?.({ error: 'Waktu habis.' });
    }

    const isCorrect = optIdx === q.correctIndex;
    let points = 0;
    if (isCorrect) {
      const remainingRatio = Math.max(0, Math.min(1, (durationMs - elapsedMs) / durationMs));
      // Base 500 points + up to 500 speed bonus = max 1000 pts
      points = Math.round(500 + 500 * remainingRatio);
      player.score += points;
      player.correctCount++;
    } else {
      player.wrongCount++;
    }

    player.answers[room.currentQuestionIndex] = {
      optionIndex: optIdx,
      isCorrect,
      points,
      elapsedMs
    };

    const { totalAnswered, totalPlayers } = getAnswerCounts(room, room.currentQuestionIndex);
    io.to(room.hostSocketId).emit('host:answer_progress', {
      totalAnswered,
      totalPlayers
    });

    // Lock player UI (do NOT tell them if correct until timer ends or host reveals)
    callback?.({
      ok: true,
      lockedOptionIndex: optIdx
    });

    // If all connected players have answered, end question automatically
    const connectedCount = Object.values(room.players).filter((p) => p.connected).length;
    if (connectedCount > 0 && totalAnswered >= connectedCount) {
      finalizeCurrentQuestion(pin);
    }
  });

  socket.on('disconnect', () => {
    const { role, pin, playerId } = socket.data || {};
    if (!pin || !rooms.has(pin)) return;
    const room = rooms.get(pin);
    if (role === 'player' && playerId && room.players[playerId]) {
      room.players[playerId].connected = false;
      room.players[playerId].socketId = null;
      if (room.state === 'lobby') {
        io.to(room.hostSocketId).emit('host:players_updated', {
          players: Object.values(room.players).map((p) => ({
            playerId: p.playerId,
            name: p.name,
            connected: p.connected
          }))
        });
      }
    }
  });
});

// Helper to display local IP for multi-device testing
function getLocalIp() {
  const os = require('os');
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name]) {
      if (net.family === 'IPv4' && !net.internal) {
        return net.address;
      }
    }
  }
  return 'localhost';
}

server.listen(PORT, '0.0.0.0', () => {
  const ip = getLocalIp();
  console.log('===============================================');
  console.log('🎯 Kuis Interaktif Live Server Berjalan!');
  console.log(`   Lokal (Host)    : http://localhost:${PORT}`);
  console.log(`   Jaringan (HP)   : http://${ip}:${PORT}`);
  console.log('===============================================');
});
