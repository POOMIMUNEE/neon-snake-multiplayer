const express = require("express");
const http = require("http");
const path = require("path");
const fs = require("fs");
const { WebSocketServer } = require("ws");

const PORT = Number(process.env.PORT) || 3000;
const GRID_SIZE = 24;
const TICK_MS = 100;
const COUNTDOWN_SECONDS = 5;
const MAX_PLAYERS_PER_ROOM = 8;
const MAX_ROOMS = 500;
const MAX_LEADERBOARD_ENTRIES = 100;
const WS_MAX_PAYLOAD_BYTES = 4096;
const WS_HEARTBEAT_MS = 30000;
const GOLDEN_APPLE_POINTS = 30;
const GOLDEN_APPLE_DURATION_MS = 9000;
const GOLDEN_APPLE_SPAWN_MIN_MS = 7000;
const GOLDEN_APPLE_SPAWN_MAX_MS = 12000;
const LEADERBOARD_PATH = path.join(__dirname, "leaderboard.json");

const DEFAULT_LEADERBOARD = [
  { name: "โปรเกมเมอร์", score: 120 },
  { name: "สายฟ้า", score: 80 },
  { name: "น้องงูเขียว", score: 50 },
  { name: "มือใหม่หัดเลื้อย", score: 20 },
];

const SNAKE_PALETTES = [
  { head: "#22d3ee", body: "#34d399", name: "ฟ้า-เขียวมินต์" },
  { head: "#f472b6", body: "#ec4899", name: "ชมพูนีออน" },
  { head: "#facc15", body: "#f59e0b", name: "เหลืองทอง" },
  { head: "#c084fc", body: "#a855f7", name: "ม่วงเลเซอร์" },
  { head: "#fb923c", body: "#f97316", name: "ส้มเพลิง" },
  { head: "#60a5fa", body: "#3b82f6", name: "น้ำเงินไฟฟ้า" },
  { head: "#f87171", body: "#ef4444", name: "แดงทับทิม" },
  { head: "#e2e8f0", body: "#94a3b8", name: "เงินเมทัลลิก" },
];

// จุดเกิด 8 ตำแหน่งกระจายรอบกระดาน หันหน้าเข้ากลางเพื่อความปลอดภัย
const SPAWN_SLOTS = [
  { x: 4, y: 4, dir: { x: 1, y: 0 } },
  { x: 19, y: 19, dir: { x: -1, y: 0 } },
  { x: 19, y: 4, dir: { x: 0, y: 1 } },
  { x: 4, y: 19, dir: { x: 0, y: -1 } },
  { x: 12, y: 3, dir: { x: 0, y: 1 } },
  { x: 12, y: 20, dir: { x: 0, y: -1 } },
  { x: 3, y: 12, dir: { x: 1, y: 0 } },
  { x: 20, y: 12, dir: { x: -1, y: 0 } },
];

const DIRECTIONS = Object.assign(Object.create(null), {
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
});

// === ระบบ Leaderboard กลาง ===
function loadLeaderboard() {
  try {
    if (!fs.existsSync(LEADERBOARD_PATH)) {
      fs.writeFileSync(LEADERBOARD_PATH, JSON.stringify(DEFAULT_LEADERBOARD, null, 2), "utf8");
      return [...DEFAULT_LEADERBOARD];
    }
    const raw = fs.readFileSync(LEADERBOARD_PATH, "utf8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [...DEFAULT_LEADERBOARD];
  } catch {
    return [...DEFAULT_LEADERBOARD];
  }
}

let globalLeaderboard = loadLeaderboard();

function recordScores(players) {
  let changed = false;
  for (const p of players) {
    if (!p || typeof p.score !== "number" || p.score <= 0) continue;
    const cleanName = String(p.name || "ผู้เล่น").trim().slice(0, 20) || "ผู้เล่น";
    const existing = globalLeaderboard.find((entry) => entry.name === cleanName);
    if (existing) {
      if (p.score > existing.score) {
        existing.score = p.score;
        changed = true;
      }
    } else {
      globalLeaderboard.push({ name: cleanName, score: p.score });
      changed = true;
    }
  }
  if (!changed) return;
  globalLeaderboard.sort((a, b) => b.score - a.score);
  if (globalLeaderboard.length > MAX_LEADERBOARD_ENTRIES) {
    globalLeaderboard.length = MAX_LEADERBOARD_ENTRIES;
  }
  fs.promises
    .writeFile(LEADERBOARD_PATH, JSON.stringify(globalLeaderboard, null, 2), "utf8")
    .catch((err) => console.error("Failed to save leaderboard:", err.message));
}

// === จัดการห้องเล่น (Rooms) ===
const rooms = new Map();
let nextPlayerId = 1;

function generateRoomCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  for (let attempt = 0; attempt < 200; attempt++) {
    let code = "";
    for (let i = 0; i < 4; i++) {
      code += chars[Math.floor(Math.random() * chars.length)];
    }
    if (!rooms.has(code)) return code;
  }
  return null;
}

function sendJson(ws, payload) {
  if (ws && ws.readyState === 1) {
    try {
      ws.send(JSON.stringify(payload));
    } catch {
      // ignore send errors on closing sockets
    }
  }
}

function broadcast(room, payload) {
  const serialized = JSON.stringify(payload);
  for (const player of room.players.values()) {
    if (player.ws && player.ws.readyState === 1) {
      try {
        player.ws.send(serialized);
      } catch {
        // ignore send errors on closing sockets
      }
    }
  }
}

function getRoomPublicPlayers(room) {
  return Array.from(room.players.values()).map((p) => ({
    id: p.id,
    name: p.name,
    isHost: p.id === room.hostId,
    palette: p.palette,
    score: p.score,
    alive: p.alive,
  }));
}

function broadcastRoomState(room) {
  broadcast(room, {
    type: "room_state",
    roomCode: room.code,
    status: room.status,
    gridSize: GRID_SIZE,
    players: getRoomPublicPlayers(room),
  });
}

function spawnApple(room) {
  const occupied = new Set();
  for (const p of room.players.values()) {
    if (!p.alive) continue;
    for (const seg of p.snake) {
      occupied.add(`${seg.x},${seg.y}`);
    }
  }
  for (const apple of room.apples) {
    occupied.add(`${apple.x},${apple.y}`);
  }
  for (const item of room.powerUps || []) {
    occupied.add(`${item.x},${item.y}`);
  }

  for (let attempt = 0; attempt < 300; attempt++) {
    const x = Math.floor(Math.random() * GRID_SIZE);
    const y = Math.floor(Math.random() * GRID_SIZE);
    if (!occupied.has(`${x},${y}`)) {
      return { x, y };
    }
  }
  return null;
}

function getNextGoldenAppleDelay() {
  return (
    GOLDEN_APPLE_SPAWN_MIN_MS +
    Math.floor(Math.random() * (GOLDEN_APPLE_SPAWN_MAX_MS - GOLDEN_APPLE_SPAWN_MIN_MS))
  );
}

function getDesiredAppleCount(playerCount) {
  if (playerCount <= 1) return 1;
  if (playerCount <= 3) return 2;
  return 3;
}

function initializeRound(room) {
  const playerList = Array.from(room.players.values());
  room.startedWithPlayers = playerList.length;
  room.apples = [];
  room.powerUps = [];
  room.nextPowerUpAt = Date.now() + COUNTDOWN_SECONDS * 1000 + getNextGoldenAppleDelay();

  playerList.forEach((p, idx) => {
    const slot = SPAWN_SLOTS[idx % SPAWN_SLOTS.length];
    p.direction = { ...slot.dir };
    p.inputQueue = [];
    p.score = 0;
    p.alive = true;
    p.goldenEffectUntil = 0;
    p.snake = [
      { x: slot.x, y: slot.y },
      { x: slot.x - slot.dir.x, y: slot.y - slot.dir.y },
      { x: slot.x - slot.dir.x * 2, y: slot.y - slot.dir.y * 2 },
    ];
  });

  const appleCount = getDesiredAppleCount(playerList.length);
  for (let i = 0; i < appleCount; i++) {
    const apple = spawnApple(room);
    if (apple) room.apples.push(apple);
  }
}

function serializeGameState(room) {
  const now = Date.now();
  return {
    type: "game_state",
    status: room.status,
    gridSize: GRID_SIZE,
    tickMs: TICK_MS,
    apples: room.apples,
    powerUps: (room.powerUps || []).map((item) => ({
      type: item.type,
      x: item.x,
      y: item.y,
      points: item.points,
      remainingMs: Math.max(0, item.expiresAt - now),
      durationMs: GOLDEN_APPLE_DURATION_MS,
    })),
    players: Array.from(room.players.values()).map((p) => ({
      id: p.id,
      name: p.name,
      isHost: p.id === room.hostId,
      palette: p.palette,
      score: p.score,
      alive: p.alive,
      goldenEffect: now < (p.goldenEffectUntil || 0),
      snake: p.alive ? p.snake : [],
    })),
  };
}

function stopRoomTimers(room) {
  if (room.countdownTimer) {
    clearInterval(room.countdownTimer);
    room.countdownTimer = null;
  }
  if (room.tickTimer) {
    clearInterval(room.tickTimer);
    room.tickTimer = null;
  }
}

function startCountdown(room) {
  if (room.status === "countdown" || room.status === "running") return;
  stopRoomTimers(room);
  initializeRound(room);

  room.status = "countdown";
  let remaining = COUNTDOWN_SECONDS;

  broadcast(room, serializeGameState(room));
  broadcast(room, { type: "countdown", seconds: remaining });

  room.countdownTimer = setInterval(() => {
    remaining -= 1;
    if (remaining > 0) {
      broadcast(room, { type: "countdown", seconds: remaining });
    } else {
      clearInterval(room.countdownTimer);
      room.countdownTimer = null;
      room.status = "running";
      broadcast(room, { type: "countdown", seconds: 0 });
      broadcast(room, serializeGameState(room));
      room.tickTimer = setInterval(() => tickRoom(room), TICK_MS);
    }
  }, 1000);
}

function endRound(room) {
  stopRoomTimers(room);
  room.status = "gameover";

  const players = Array.from(room.players.values());
  recordScores(players);

  const aliveSurvivors = players.filter((p) => p.alive);
  let winner = null;
  if (room.startedWithPlayers > 1) {
    if (aliveSurvivors.length === 1) {
      winner = {
        id: aliveSurvivors[0].id,
        name: aliveSurvivors[0].name,
        score: aliveSurvivors[0].score,
      };
    } else if (players.length > 0) {
      const sorted = [...players].sort((a, b) => b.score - a.score);
      winner = { id: sorted[0].id, name: sorted[0].name, score: sorted[0].score };
    }
  }

  const roomResults = [...players]
    .sort((a, b) => b.score - a.score || Number(b.alive) - Number(a.alive))
    .map((p) => ({
      id: p.id,
      name: p.name,
      score: p.score,
      alive: p.alive,
      palette: p.palette,
    }));

  broadcast(room, serializeGameState(room));
  broadcast(room, {
    type: "round_over",
    isMultiplayer: room.startedWithPlayers > 1,
    winner,
    roomResults,
    globalLeaderboard,
  });
}

function tickRoom(room) {
  if (room.status !== "running") return;

  const now = Date.now();
  // จัดการหมดอายุและการสุ่มเกิดของแอปเปิลทอง (+30 คะแนน)
  room.powerUps = (room.powerUps || []).filter((item) => item.expiresAt > now);
  if (room.powerUps.length === 0 && now >= (room.nextPowerUpAt || 0)) {
    const pos = spawnApple(room);
    if (pos) {
      room.powerUps.push({
        type: "golden_apple",
        x: pos.x,
        y: pos.y,
        points: GOLDEN_APPLE_POINTS,
        expiresAt: now + GOLDEN_APPLE_DURATION_MS,
      });
    }
    room.nextPowerUpAt = now + GOLDEN_APPLE_DURATION_MS + getNextGoldenAppleDelay();
  }

  const alivePlayers = Array.from(room.players.values()).filter((p) => p.alive);
  if (alivePlayers.length === 0) {
    return endRound(room);
  }

  // 1. คำนวณหัวถัดไปและเช็กว่าแต่ละคนจะกินแอปเปิลหรือ Power-up หรือไม่
  const plans = new Map();
  const headCount = new Map();

  for (const p of alivePlayers) {
    if (p.inputQueue.length > 0) {
      p.direction = p.inputQueue.shift();
    }
    const head = p.snake[0];
    const nextHead = {
      x: head.x + p.direction.x,
      y: head.y + p.direction.y,
    };
    const appleIndex = room.apples.findIndex(
      (a) => a.x === nextHead.x && a.y === nextHead.y
    );
    const powerUpIndex = room.powerUps.findIndex(
      (item) => item.x === nextHead.x && item.y === nextHead.y
    );
    const willEat = appleIndex !== -1 || powerUpIndex !== -1;

    plans.set(p.id, { nextHead, appleIndex, powerUpIndex, willEat });
    const key = `${nextHead.x},${nextHead.y}`;
    headCount.set(key, (headCount.get(key) || 0) + 1);
  }

  // 2. เตรียมตำแหน่งลำตัวทั้งหมดที่จะยังอยู่บนกระดานในเฟรมนี้
  const bodyOccupied = new Set();
  for (const p of alivePlayers) {
    const plan = plans.get(p.id);
    const bodySegments = plan.willEat ? p.snake : p.snake.slice(0, -1);
    for (const seg of bodySegments) {
      bodyOccupied.add(`${seg.x},${seg.y}`);
    }
  }

  // 3. ตรวจการชนกำแพง ชนหัวกัน และชนลำตัว
  const newlyDead = new Set();
  for (const p of alivePlayers) {
    const { nextHead } = plans.get(p.id);
    const key = `${nextHead.x},${nextHead.y}`;

    const hitWall =
      nextHead.x < 0 ||
      nextHead.x >= GRID_SIZE ||
      nextHead.y < 0 ||
      nextHead.y >= GRID_SIZE;
    const hitHeadToHead = (headCount.get(key) || 0) > 1;
    const hitBody = bodyOccupied.has(key);

    if (hitWall || hitHeadToHead || hitBody) {
      newlyDead.add(p.id);
    }
  }

  // 4. อัปเดตสถานะผู้เล่นทั้งหมด
  const eatenAppleIndices = new Set();
  const eatenPowerUpIndices = new Set();
  for (const p of alivePlayers) {
    if (newlyDead.has(p.id)) {
      p.alive = false;
      p.snake = [];
      continue;
    }

    const { nextHead, appleIndex, powerUpIndex } = plans.get(p.id);
    p.snake.unshift(nextHead);
    let grew = false;

    if (appleIndex !== -1 && !eatenAppleIndices.has(appleIndex)) {
      eatenAppleIndices.add(appleIndex);
      p.score += 10;
      grew = true;
    }
    if (powerUpIndex !== -1 && !eatenPowerUpIndices.has(powerUpIndex)) {
      eatenPowerUpIndices.add(powerUpIndex);
      const item = room.powerUps[powerUpIndex];
      p.score += item.points || GOLDEN_APPLE_POINTS;
      p.goldenEffectUntil = now + 2200;
      grew = true;
    }

    if (!grew) {
      p.snake.pop();
    }
  }

  // ลบแอปเปิลและ Power-up ที่ถูกกินแล้ว
  if (eatenAppleIndices.size > 0) {
    room.apples = room.apples.filter((_, idx) => !eatenAppleIndices.has(idx));
  }
  if (eatenPowerUpIndices.size > 0) {
    room.powerUps = room.powerUps.filter((_, idx) => !eatenPowerUpIndices.has(idx));
    room.nextPowerUpAt = now + getNextGoldenAppleDelay();
  }
  const desiredApples = getDesiredAppleCount(room.players.size);
  while (room.apples.length < desiredApples) {
    const newApple = spawnApple(room);
    if (!newApple) break;
    room.apples.push(newApple);
  }

  // 5. เช็กเงื่อนไขจบรอบ (Last Snake Standing)
  const remainingAlive = Array.from(room.players.values()).filter((p) => p.alive);
  const shouldEnd =
    room.startedWithPlayers <= 1
      ? remainingAlive.length === 0
      : remainingAlive.length <= 1;

  if (shouldEnd) {
    return endRound(room);
  }

  broadcast(room, serializeGameState(room));
}

function removePlayerFromRoom(player) {
  if (!player.roomCode) return;
  const room = rooms.get(player.roomCode);
  player.roomCode = null;
  if (!room) return;

  room.players.delete(player.id);
  if (room.players.size === 0) {
    stopRoomTimers(room);
    rooms.delete(room.code);
    return;
  }

  // โอนสิทธิ์เจ้าของห้องถ้า Host ออก
  if (room.hostId === player.id) {
    const nextHost = room.players.values().next().value;
    room.hostId = nextHost.id;
  }

  if (room.status === "countdown") {
    room.startedWithPlayers = Array.from(room.players.values()).filter((p) => p.alive).length;
    broadcast(room, serializeGameState(room));
  } else if (room.status === "running") {
    const remainingAlive = Array.from(room.players.values()).filter((p) => p.alive);
    if (
      (room.startedWithPlayers <= 1 && remainingAlive.length === 0) ||
      (room.startedWithPlayers > 1 && remainingAlive.length <= 1)
    ) {
      return endRound(room);
    }
    broadcast(room, serializeGameState(room));
  } else {
    broadcastRoomState(room);
  }
}

// === Express + WebSocket Server ===
const app = express();
app.use(express.static(path.join(__dirname, "public")));

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, activeRooms: rooms.size });
});

const server = http.createServer(app);
const wss = new WebSocketServer({
  server,
  maxPayload: WS_MAX_PAYLOAD_BYTES,
  perMessageDeflate: false, // ปิดการบีบอัดเพื่อลดความหน่วง (Latency) ในเกม Real-time
});

// Heartbeat ป้องกัน Half-open Socket และ Timer Leak
const heartbeatInterval = setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) {
      ws.terminate();
      continue;
    }
    ws.isAlive = false;
    try {
      ws.ping();
    } catch {
      ws.terminate();
    }
  }
}, WS_HEARTBEAT_MS);
heartbeatInterval.unref();

wss.on("connection", (ws, req) => {
  // เปิด TCP_NODELAY เพื่อส่งแพ็กเก็ตเกมทันทีโดยไม่รอ Nagle buffer
  if (req && req.socket && typeof req.socket.setNoDelay === "function") {
    req.socket.setNoDelay(true);
  }

  ws.isAlive = true;
  ws.on("pong", () => {
    ws.isAlive = true;
  });

  // Rate limiter อย่างง่ายต่อ 1 socket (สูงสุด 60 ข้อความ/วินาที สำหรับกดปุ่มเร็ว)
  let msgCount = 0;
  let msgWindowStart = Date.now();

  const player = {
    id: `p${nextPlayerId++}`,
    ws,
    name: "ผู้เล่น",
    roomCode: null,
    palette: SNAKE_PALETTES[0],
    snake: [],
    direction: { x: 1, y: 0 },
    inputQueue: [],
    score: 0,
    alive: false,
  };

  sendJson(ws, {
    type: "welcome",
    playerId: player.id,
    globalLeaderboard,
  });

  ws.on("error", () => {
    removePlayerFromRoom(player);
  });

  ws.on("message", (raw) => {
    const now = Date.now();
    if (now - msgWindowStart > 1000) {
      msgWindowStart = now;
      msgCount = 0;
    }
    if (++msgCount > 60) return;

    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }
    if (!msg || typeof msg !== "object" || Array.isArray(msg) || typeof msg.type !== "string") {
      return;
    }

    if (msg.type === "create_room") {
      if (rooms.size >= MAX_ROOMS) {
        return sendJson(ws, { type: "error", message: "เซิร์ฟเวอร์มีห้องเต็มขีดจำกัดแล้ว กรุณาลองใหม่" });
      }
      removePlayerFromRoom(player);
      const rawName = typeof msg.name === "string" ? msg.name : "ผู้เล่น";
      const cleanName = rawName.trim().slice(0, 20) || "ผู้เล่น";
      player.name = cleanName;
      player.palette = SNAKE_PALETTES[0];

      const code = generateRoomCode();
      if (!code) {
        return sendJson(ws, { type: "error", message: "ไม่สามารถสร้างรหัสห้องได้ กรุณาลองใหม่" });
      }
      const room = {
        code,
        hostId: player.id,
        status: "lobby",
        players: new Map([[player.id, player]]),
        apples: [],
        powerUps: [],
        startedWithPlayers: 1,
        countdownTimer: null,
        tickTimer: null,
      };
      rooms.set(code, room);
      player.roomCode = code;

      broadcastRoomState(room);
      return;
    }

    if (msg.type === "join_room") {
      const code = typeof msg.roomCode === "string" ? msg.roomCode.trim().toUpperCase() : "";
      if (player.roomCode === code) {
        const existingRoom = rooms.get(code);
        if (existingRoom) broadcastRoomState(existingRoom);
        return;
      }
      const room = rooms.get(code);
      if (!room) {
        return sendJson(ws, { type: "error", message: `ไม่พบห้องรหัส "${code}"` });
      }
      if (room.players.size >= MAX_PLAYERS_PER_ROOM) {
        return sendJson(ws, { type: "error", message: "ห้องนี้เต็มแล้ว (สูงสุด 8 คน)" });
      }

      removePlayerFromRoom(player);
      if (!rooms.has(code)) {
        return sendJson(ws, { type: "error", message: `ไม่พบห้องรหัส "${code}"` });
      }

      const rawName = typeof msg.name === "string" ? msg.name : "ผู้เล่น";
      const cleanName = rawName.trim().slice(0, 20) || "ผู้เล่น";
      player.name = cleanName;

      // เลือกสีที่ยังไม่ถูกใช้ในห้อง
      const usedHeads = new Set(Array.from(room.players.values()).map((p) => p.palette.head));
      player.palette =
        SNAKE_PALETTES.find((pal) => !usedHeads.has(pal.head)) ||
        SNAKE_PALETTES[room.players.size % SNAKE_PALETTES.length];
      player.alive = false;
      player.snake = [];
      player.score = 0;

      room.players.set(player.id, player);
      player.roomCode = code;

      broadcastRoomState(room);
      if (room.status === "running" || room.status === "countdown") {
        sendJson(ws, serializeGameState(room));
      }
      return;
    }

    if (msg.type === "start_game") {
      const room = rooms.get(player.roomCode);
      if (!room) return;
      if (room.hostId !== player.id) {
        return sendJson(ws, { type: "error", message: "เฉพาะเจ้าของห้องเท่านั้นที่กดเริ่มเกมได้" });
      }
      startCountdown(room);
      return;
    }

    if (msg.type === "ping_rtt") {
      return sendJson(ws, { type: "pong_rtt", t: msg.t });
    }

    if (msg.type === "input") {
      const room = rooms.get(player.roomCode);
      if (!room || (room.status !== "running" && room.status !== "countdown") || !player.alive) {
        return;
      }

      if (typeof msg.dir !== "string" || !Object.hasOwn(DIRECTIONS, msg.dir)) return;
      const nextDir = DIRECTIONS[msg.dir];

      const lastPlanned =
        player.inputQueue.length > 0
          ? player.inputQueue[player.inputQueue.length - 1]
          : player.direction;

      const isOpposite = lastPlanned.x + nextDir.x === 0 && lastPlanned.y + nextDir.y === 0;
      const isSame = lastPlanned.x === nextDir.x && lastPlanned.y === nextDir.y;

      if (!isOpposite && !isSame && player.inputQueue.length < 2) {
        player.inputQueue.push(nextDir);
      }
      return;
    }

    if (msg.type === "leave_room") {
      removePlayerFromRoom(player);
      sendJson(ws, { type: "left_room" });
    }
  });

  ws.on("close", () => {
    removePlayerFromRoom(player);
  });
});

server.listen(PORT, () => {
  console.log(`Neon Snake Multiplayer Server running at http://localhost:${PORT}`);
});
