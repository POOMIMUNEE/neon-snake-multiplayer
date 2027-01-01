// === การตั้งค่าพื้นฐานเกมงู Single Player (60 FPS Real-time + Global Leaderboard) ===
const CONFIG = {
  gridSize: 20,
  baseTickMs: 115,
  minTickMs: 65,
  speedStepMs: 2,
  countdownSeconds: 5,
  goldenApplePoints: 30,
  goldenAppleDurationMs: 9000,
  goldenSpawnMinMs: 7000,
  goldenSpawnMaxMs: 12000,
  playerNameKey: "neon_snake_player_name_v1",
  soundKey: "neon_snake_sound_v1",
};

// === ระบบเสียงเอฟเฟกต์ Web Audio API ===
const soundFX = {
  ctx: null,
  enabled: localStorage.getItem(CONFIG.soundKey) !== "false",
  ensureContext() {
    if (!this.enabled) return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  },
  playTone(freq, duration, type = "sine", volume = 0.13, delay = 0) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration);
  },
  playEatGreenApple() {
    this.playTone(520, 0.08, "triangle", 0.14, 0);
    this.playTone(740, 0.11, "triangle", 0.14, 0.06);
  },
  playEatGoldenApple() {
    this.playTone(587.33, 0.09, "sine", 0.15, 0);
    this.playTone(880, 0.09, "sine", 0.15, 0.07);
    this.playTone(1174.66, 0.18, "triangle", 0.16, 0.14);
  },
  playCrash() {
    this.playTone(220, 0.14, "sawtooth", 0.14, 0);
    this.playTone(140, 0.24, "sawtooth", 0.14, 0.1);
  },
  playCountdownTick(isGo = false) {
    if (isGo) {
      this.playTone(880, 0.22, "triangle", 0.15, 0);
    } else {
      this.playTone(440, 0.08, "sine", 0.1, 0);
    }
  },
};

// === DOM Elements ===
const canvas = document.getElementById("game-canvas");
const ctx = canvas.getContext("2d");
const tileSize = canvas.width / CONFIG.gridSize;

const scoreEl = document.getElementById("score");
const topScoreEl = document.getElementById("top-score");
const pauseBtn = document.getElementById("pause-btn");
const soundToggleBtn = document.getElementById("sound-toggle-btn");

const countdownOverlayEl = document.getElementById("countdown-overlay");
const countdownNumberEl = document.getElementById("countdown-number");

const overlayEl = document.getElementById("overlay");
const overlayTitleEl = document.getElementById("overlay-title");
const overlaySubtitleEl = document.getElementById("overlay-subtitle");
const recordBannerEl = document.getElementById("record-banner");
const playerNameBoxEl = document.getElementById("player-name-box");
const playerNameInputEl = document.getElementById("player-name-input");
const gameoverBoardEl = document.getElementById("gameover-board");
const yourNameDisplayEl = document.getElementById("your-name-display");
const yourScoreDisplayEl = document.getElementById("your-score-display");
const higherScoresListEl = document.getElementById("higher-scores-list");
const startBtn = document.getElementById("start-btn");

const globalLeaderboardListEl = document.getElementById("global-leaderboard-list");
const leaderboardStatusEl = document.getElementById("leaderboard-status");

// === Game State ===
const state = {
  snake: [],
  prevSnake: [],
  direction: { x: 1, y: 0 },
  desiredDir: { x: 1, y: 0 },
  inputQueue: [],
  apple: { x: 14, y: 10 },
  goldenApple: null, // { x, y, expiresAt }
  nextGoldenAt: 0,
  score: 0,
  tickMs: CONFIG.baseTickMs,
  lastTickAt: performance.now(),
  status: "idle", // "idle" | "countdown" | "running" | "paused" | "gameover"
  countdownTimerId: null,
  playerName: localStorage.getItem(CONFIG.playerNameKey) || "",
  sessionId: null,
  leaderboard: [],
  topScore: 0,
};

playerNameInputEl.value = state.playerName;

function syncSoundButton() {
  soundToggleBtn.textContent = soundFX.enabled ? "🔊 เสียง" : "🔇 ปิดเสียง";
}
syncSoundButton();
soundToggleBtn.addEventListener("click", () => {
  soundFX.enabled = !soundFX.enabled;
  localStorage.setItem(CONFIG.soundKey, String(soundFX.enabled));
  syncSoundButton();
  if (soundFX.enabled) soundFX.playCountdownTick(false);
});

function getCleanPlayerName() {
  const name = playerNameInputEl.value.trim().slice(0, 20) || "ผู้เล่น";
  state.playerName = name;
  localStorage.setItem(CONFIG.playerNameKey, name);
  return name;
}

// === API: โหลดและบันทึก Leaderboard ถาวรบน Server ===
async function fetchLeaderboard() {
  try {
    const res = await fetch("/api/leaderboard", { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    state.leaderboard = Array.isArray(data.leaderboard) ? data.leaderboard : [];
    state.topScore = Number(data.topScore || 0);
    topScoreEl.textContent = String(state.topScore);
    leaderboardStatusEl.textContent = "ออนไลน์";
    renderGlobalSidebar();
  } catch {
    leaderboardStatusEl.textContent = "ออฟไลน์";
  }
}

async function startServerSession() {
  try {
    const res = await fetch("/api/session/start", { method: "POST" });
    if (!res.ok) return null;
    const data = await res.json();
    return data.sessionId || null;
  } catch {
    return null;
  }
}

async function submitScoreToServer(playerName, score, sessionId) {
  try {
    const res = await fetch("/api/scores", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: playerName, score, sessionId }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (Array.isArray(data.leaderboard)) {
      state.leaderboard = data.leaderboard;
      state.topScore = Number(data.topScore || 0);
      topScoreEl.textContent = String(state.topScore);
      renderGlobalSidebar();
    }
    return data;
  } catch {
    return null;
  }
}

function renderGlobalSidebar() {
  globalLeaderboardListEl.innerHTML = "";
  if (state.leaderboard.length === 0) {
    const li = document.createElement("li");
    li.className = "muted-row";
    li.textContent = "ยังไม่มีสถิติ — มาเป็นอันดับ 1 คนแรกเลย!";
    globalLeaderboardListEl.appendChild(li);
    return;
  }

  const myLower = (state.playerName || "").trim().toLowerCase();
  const topList = state.leaderboard.slice(0, 20);
  topList.forEach((entry, idx) => {
    const li = document.createElement("li");
    if (idx === 0) li.classList.add("is-top1");
    if (myLower && entry.name.toLowerCase() === myLower) li.classList.add("is-me");

    const meta = document.createElement("span");
    meta.className = "player-meta";

    const rank = document.createElement("span");
    rank.className = "rank-num";
    rank.textContent = idx === 0 ? "🥇" : idx === 1 ? "🥈" : idx === 2 ? "🥉" : `#${idx + 1}`;

    const nameEl = document.createElement("span");
    nameEl.className = "player-name";
    nameEl.textContent = entry.name;

    meta.appendChild(rank);
    meta.appendChild(nameEl);

    const scoreSpan = document.createElement("strong");
    scoreSpan.textContent = `${entry.score}`;

    li.appendChild(meta);
    li.appendChild(scoreSpan);
    globalLeaderboardListEl.appendChild(li);
  });
}

// === Logic เกมงู Single Player ===
function getNextGoldenDelay() {
  return (
    CONFIG.goldenSpawnMinMs +
    Math.floor(Math.random() * (CONFIG.goldenSpawnMaxMs - CONFIG.goldenSpawnMinMs))
  );
}

function spawnEmptyTile() {
  const occupied = new Set(state.snake.map((s) => `${s.x},${s.y}`));
  if (state.apple) occupied.add(`${state.apple.x},${state.apple.y}`);
  if (state.goldenApple) occupied.add(`${state.goldenApple.x},${state.goldenApple.y}`);

  for (let i = 0; i < 200; i++) {
    const x = Math.floor(Math.random() * CONFIG.gridSize);
    const y = Math.floor(Math.random() * CONFIG.gridSize);
    if (!occupied.has(`${x},${y}`)) return { x, y };
  }
  for (let y = 0; y < CONFIG.gridSize; y++) {
    for (let x = 0; x < CONFIG.gridSize; x++) {
      if (!occupied.has(`${x},${y}`)) return { x, y };
    }
  }
  return null;
}

function resetGame() {
  state.snake = [
    { x: 10, y: 10 },
    { x: 9, y: 10 },
    { x: 8, y: 10 },
  ];
  state.prevSnake = state.snake.map((s) => ({ ...s }));
  state.direction = { x: 1, y: 0 };
  state.desiredDir = { x: 1, y: 0 };
  state.inputQueue = [];
  state.score = 0;
  state.tickMs = CONFIG.baseTickMs;
  state.goldenApple = null;
  state.apple = { x: 14, y: 10 };
  const freshApple = spawnEmptyTile();
  if (freshApple) state.apple = freshApple;
  scoreEl.textContent = "0";
}

function showCountdownNumber(num) {
  countdownNumberEl.textContent = String(num);
  countdownNumberEl.style.animation = "none";
  void countdownNumberEl.offsetWidth;
  countdownNumberEl.style.animation = "";
}

async function startGame() {
  if (state.status === "countdown") return;
  clearInterval(state.countdownTimerId);

  getCleanPlayerName();
  resetGame();

  overlayEl.classList.add("hidden");
  gameoverBoardEl.classList.add("hidden");
  recordBannerEl.classList.add("hidden");
  pauseBtn.classList.add("hidden");

  // ขอ sessionId จากเซิร์ฟเวอร์แบบไม่ขวางการนับถอยหลัง
  state.sessionId = null;
  startServerSession().then((id) => {
    state.sessionId = id;
  });

  let remaining = CONFIG.countdownSeconds;
  state.status = "countdown";
  showCountdownNumber(remaining);
  soundFX.playCountdownTick(false);
  countdownOverlayEl.classList.remove("hidden");

  state.countdownTimerId = setInterval(() => {
    remaining -= 1;
    if (remaining > 0) {
      showCountdownNumber(remaining);
      soundFX.playCountdownTick(false);
    } else {
      clearInterval(state.countdownTimerId);
      countdownOverlayEl.classList.add("hidden");
      soundFX.playCountdownTick(true);
      state.status = "running";
      state.lastTickAt = performance.now();
      state.nextGoldenAt = performance.now() + getNextGoldenDelay();
      pauseBtn.classList.remove("hidden");
      pauseBtn.textContent = "⏸️ หยุด";
    }
  }, 1000);
}

function togglePause() {
  if (state.status === "running") {
    state.status = "paused";
    pauseBtn.textContent = "▶️ เล่นต่อ";
    playerNameBoxEl.classList.add("hidden");
    gameoverBoardEl.classList.add("hidden");
    recordBannerEl.classList.add("hidden");
    showOverlay("หยุดชั่วคราว", "กด Space หรือปุ่มด้านล่างเพื่อเล่นต่อ", "เล่นต่อ");
  } else if (state.status === "paused") {
    state.status = "running";
    state.lastTickAt = performance.now();
    pauseBtn.textContent = "⏸️ หยุด";
    overlayEl.classList.add("hidden");
  }
}

function showOverlay(title, subtitle, buttonLabel) {
  overlayTitleEl.textContent = title;
  overlaySubtitleEl.innerHTML = subtitle;
  overlaySubtitleEl.style.display = subtitle ? "block" : "none";
  startBtn.textContent = buttonLabel;
  overlayEl.classList.remove("hidden");
}

function renderGameOverBoard(playerName, score, leaderboard) {
  yourNameDisplayEl.textContent = playerName;
  yourScoreDisplayEl.textContent = `${score} คะแนน`;

  const myLower = playerName.toLowerCase();
  const higherPlayers = leaderboard.filter(
    (entry) => entry.score > score && entry.name.toLowerCase() !== myLower
  );

  higherScoresListEl.innerHTML = "";
  if (higherPlayers.length === 0) {
    const li = document.createElement("li");
    li.className = "empty-msg";
    li.textContent = "🎉 คุณคืออันดับ 1 ตลอดกาล! ยังไม่มีใครได้คะแนนมากกว่าคุณ";
    higherScoresListEl.appendChild(li);
  } else {
    higherPlayers.forEach((entry, idx) => {
      const li = document.createElement("li");

      const left = document.createElement("span");
      left.className = "rank-name";
      const rank = document.createElement("span");
      rank.className = "rank-badge";
      rank.textContent = `#${idx + 1}`;
      const nameSpan = document.createElement("span");
      nameSpan.textContent = entry.name;
      left.appendChild(rank);
      left.appendChild(nameSpan);

      const right = document.createElement("strong");
      right.textContent = `${entry.score} คะแนน`;

      li.appendChild(left);
      li.appendChild(right);
      higherScoresListEl.appendChild(li);
    });
  }
}

async function gameOver() {
  state.status = "gameover";
  pauseBtn.classList.add("hidden");
  soundFX.playCrash();

  const playerName = state.playerName || "ผู้เล่น";
  const finalScore = state.score;

  // แสดงหน้าจอจบเกมทันที (ระหว่างรอเซิร์ฟเวอร์บันทึกคะแนนถาวร)
  renderGameOverBoard(playerName, finalScore, state.leaderboard);
  playerNameBoxEl.classList.remove("hidden");
  gameoverBoardEl.classList.remove("hidden");
  showOverlay("จบเกม!", "", "เล่นอีกครั้ง (นับถอยหลัง 5 วิ)");

  // ส่งคะแนนขึ้นเซิร์ฟเวอร์เพื่อบันทึกสถิติสูงสุดตลอดกาล
  const result = await submitScoreToServer(playerName, finalScore, state.sessionId);
  if (result) {
    if (result.isNewTopRecord && finalScore > 0) {
      recordBannerEl.textContent = `👑 ทำลายสถิติสูงสุดตลอดกาลใหม่! (${finalScore} คะแนน)`;
      recordBannerEl.classList.remove("hidden");
    } else if (result.isNewPersonalBest && finalScore > 0) {
      recordBannerEl.textContent = `✨ สถิติสูงสุดใหม่ของคุณ! (อันดับ #${result.rank})`;
      recordBannerEl.classList.remove("hidden");
    }
    renderGameOverBoard(playerName, finalScore, state.leaderboard);
  }
}

function stepGame(now) {
  // จัดการแอปเปิลสีทอง (+30 คะแนน)
  if (state.goldenApple && now >= state.goldenApple.expiresAt) {
    state.goldenApple = null;
    state.nextGoldenAt = now + getNextGoldenDelay();
  }
  if (!state.goldenApple && now >= state.nextGoldenAt) {
    const pos = spawnEmptyTile();
    if (pos) {
      state.goldenApple = {
        x: pos.x,
        y: pos.y,
        expiresAt: now + CONFIG.goldenAppleDurationMs,
      };
    }
  }

  state.prevSnake = state.snake.map((s) => ({ x: s.x, y: s.y }));

  if (state.inputQueue.length > 0) {
    state.direction = state.inputQueue.shift();
  }

  const head = state.snake[0];
  const nextHead = {
    x: head.x + state.direction.x,
    y: head.y + state.direction.y,
  };

  // ชนกำแพง
  if (
    nextHead.x < 0 ||
    nextHead.x >= CONFIG.gridSize ||
    nextHead.y < 0 ||
    nextHead.y >= CONFIG.gridSize
  ) {
    return gameOver();
  }

  const ateGreen = state.apple && nextHead.x === state.apple.x && nextHead.y === state.apple.y;
  const ateGolden =
    state.goldenApple && nextHead.x === state.goldenApple.x && nextHead.y === state.goldenApple.y;
  const willGrow = ateGreen || ateGolden;

  // ชนลำตัวตัวเอง
  const bodyToCheck = willGrow ? state.snake : state.snake.slice(0, -1);
  if (bodyToCheck.some((seg) => seg.x === nextHead.x && seg.y === nextHead.y)) {
    return gameOver();
  }

  state.snake.unshift(nextHead);

  if (ateGreen) {
    state.score += 10;
    scoreEl.textContent = String(state.score);
    if (state.score > state.topScore) {
      topScoreEl.textContent = String(state.score);
    }
    state.tickMs = Math.max(CONFIG.minTickMs, state.tickMs - CONFIG.speedStepMs);
    soundFX.playEatGreenApple();
    state.apple = spawnEmptyTile();
  }

  if (ateGolden) {
    state.score += CONFIG.goldenApplePoints;
    scoreEl.textContent = String(state.score);
    if (state.score > state.topScore) {
      topScoreEl.textContent = String(state.score);
    }
    state.goldenApple = null;
    state.nextGoldenAt = now + getNextGoldenDelay();
    soundFX.playEatGoldenApple();
  }

  if (!willGrow) {
    state.snake.pop();
  }
}

// === การวาดภาพ 60 FPS แบบลื่นไหล (Real-time Interpolation) ===
function drawGrid() {
  ctx.fillStyle = "#070b16";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.strokeStyle = "rgba(37, 50, 87, 0.34)";
  ctx.lineWidth = 1;
  for (let i = 1; i < CONFIG.gridSize; i++) {
    const pos = i * tileSize;
    ctx.beginPath();
    ctx.moveTo(pos, 0);
    ctx.lineTo(pos, canvas.height);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(0, pos);
    ctx.lineTo(canvas.width, pos);
    ctx.stroke();
  }
}

function drawGreenApple(gridX, gridY) {
  const cx = gridX * tileSize + tileSize / 2;
  const cy = gridY * tileSize + tileSize / 2 + 1;
  const r = tileSize * 0.36;

  ctx.save();
  ctx.shadowColor = "#84cc16";
  ctx.shadowBlur = 14;

  const grad = ctx.createRadialGradient(cx - r * 0.3, cy - r * 0.3, r * 0.15, cx, cy, r);
  grad.addColorStop(0, "#bef264");
  grad.addColorStop(0.65, "#84cc16");
  grad.addColorStop(1, "#4d7c0f");
  ctx.fillStyle = grad;

  ctx.beginPath();
  ctx.arc(cx - r * 0.22, cy, r * 0.82, 0, Math.PI * 2);
  ctx.arc(cx + r * 0.22, cy, r * 0.82, 0, Math.PI * 2);
  ctx.fill();

  ctx.shadowBlur = 0;

  // ก้านสีน้ำตาล
  ctx.strokeStyle = "#a16207";
  ctx.lineWidth = 2;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(cx, cy - r * 0.65);
  ctx.quadraticCurveTo(cx + 1, cy - r * 1.15, cx + 3, cy - r * 1.25);
  ctx.stroke();

  // ใบสีเขียวอ่อน
  ctx.fillStyle = "#4ade80";
  ctx.beginPath();
  ctx.ellipse(cx + r * 0.38, cy - r * 0.95, r * 0.38, r * 0.18, -0.45, 0, Math.PI * 2);
  ctx.fill();

  // จุดสะท้อนแสง
  ctx.fillStyle = "rgba(255, 255, 255, 0.55)";
  ctx.beginPath();
  ctx.ellipse(cx - r * 0.38, cy - r * 0.28, r * 0.18, r * 0.1, -0.6, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

function drawGoldenApple(item, now) {
  const cx = item.x * tileSize + tileSize / 2;
  const cy = item.y * tileSize + tileSize / 2 + 1;
  const r = tileSize * 0.4;
  const ratio = Math.max(0, Math.min(1, (item.expiresAt - now) / CONFIG.goldenAppleDurationMs));

  ctx.save();
  ctx.strokeStyle = "rgba(250, 204, 21, 0.8)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, r + 4, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * ratio);
  ctx.stroke();

  ctx.shadowColor = "#facc15";
  ctx.shadowBlur = 16;

  const grad = ctx.createRadialGradient(cx - r * 0.3, cy - r * 0.3, r * 0.15, cx, cy, r);
  grad.addColorStop(0, "#fef08a");
  grad.addColorStop(0.55, "#facc15");
  grad.addColorStop(1, "#b45309");
  ctx.fillStyle = grad;

  ctx.beginPath();
  ctx.arc(cx - r * 0.22, cy, r * 0.84, 0, Math.PI * 2);
  ctx.arc(cx + r * 0.22, cy, r * 0.84, 0, Math.PI * 2);
  ctx.fill();

  ctx.shadowBlur = 0;

  ctx.strokeStyle = "#92400e";
  ctx.lineWidth = 2;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(cx, cy - r * 0.65);
  ctx.quadraticCurveTo(cx + 1, cy - r * 1.15, cx + 3, cy - r * 1.25);
  ctx.stroke();

  ctx.fillStyle = "#fde047";
  ctx.beginPath();
  ctx.ellipse(cx + r * 0.38, cy - r * 0.95, r * 0.38, r * 0.18, -0.45, 0, Math.PI * 2);
  ctx.fill();

  ctx.font = "bold 10px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.fillStyle = "#fef08a";
  ctx.fillText("+30", cx, Math.max(10, cy - r - 6));
  ctx.restore();
}

function draw(now) {
  drawGrid();

  if (state.apple) {
    drawGreenApple(state.apple.x, state.apple.y);
  }
  if (state.goldenApple) {
    drawGoldenApple(state.goldenApple, now);
  }

  const alpha =
    state.status === "running"
      ? Math.max(0, Math.min(1, (now - state.lastTickAt) / state.tickMs))
      : 1;

  const interpSegments = state.snake.map((seg, index) => {
    if (alpha >= 1 || state.prevSnake.length === 0) {
      return { x: seg.x, y: seg.y };
    }
    const prevSeg = state.prevSnake[Math.min(index, state.prevSnake.length - 1)];
    return {
      x: prevSeg.x + (seg.x - prevSeg.x) * alpha,
      y: prevSeg.y + (seg.y - prevSeg.y) * alpha,
    };
  });

  interpSegments.forEach((seg, index) => {
    const pad = 2;
    const x = seg.x * tileSize + pad;
    const y = seg.y * tileSize + pad;
    const size = tileSize - pad * 2;
    const isHead = index === 0;

    ctx.save();
    ctx.fillStyle = isHead ? "#22d3ee" : "#34d399";
    if (isHead) {
      ctx.shadowColor = "#22d3ee";
      ctx.shadowBlur = 12;
    }
    ctx.beginPath();
    ctx.roundRect(x, y, size, size, isHead ? 7 : 5);
    ctx.fill();
    ctx.restore();
  });

  // วาดตางูที่หันตามปุ่มที่กดทันที 0ms
  if (interpSegments.length > 0) {
    const head = interpSegments[0];
    const dir = state.desiredDir || state.direction;
    const hcx = head.x * tileSize + tileSize / 2;
    const hcy = head.y * tileSize + tileSize / 2;
    const eyeForward = tileSize * 0.2;
    const eyeSpread = tileSize * 0.19;
    const perpX = -dir.y;
    const perpY = dir.x;

    ctx.save();
    ctx.fillStyle = "#06131c";
    ctx.beginPath();
    ctx.arc(hcx + dir.x * eyeForward + perpX * eyeSpread, hcy + dir.y * eyeForward + perpY * eyeSpread, 2.5, 0, Math.PI * 2);
    ctx.arc(hcx + dir.x * eyeForward - perpX * eyeSpread, hcy + dir.y * eyeForward - perpY * eyeSpread, 2.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

function gameLoop(now) {
  if (state.status === "running") {
    while (now - state.lastTickAt >= state.tickMs) {
      state.lastTickAt += state.tickMs;
      stepGame(now);
      if (state.status !== "running") break;
    }
  }
  draw(now);
  requestAnimationFrame(gameLoop);
}

// === การรับปุ่มกด 0ms Real-time (W/A/S/D ไทย-อังกฤษ + ลูกศร + D-Pad + Swipe) ===
const DIR_VECTORS = {
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
};

const CODE_DIR_MAP = {
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
  KeyW: "up",
  KeyS: "down",
  KeyA: "left",
  KeyD: "right",
};

const KEY_DIR_MAP = {
  w: "up",
  s: "down",
  a: "left",
  d: "right",
  W: "up",
  S: "down",
  A: "left",
  D: "right",
  ไ: "up",
  ห: "down",
  ฟ: "left",
  ก: "right",
};

function queueDirection(dirKey) {
  if (state.status !== "running" && state.status !== "countdown") return;
  const nextDir = DIR_VECTORS[dirKey];
  if (!nextDir) return;

  const lastPlanned =
    state.inputQueue.length > 0
      ? state.inputQueue[state.inputQueue.length - 1]
      : state.direction;

  const isOpposite = lastPlanned.x + nextDir.x === 0 && lastPlanned.y + nextDir.y === 0;
  const isSame = lastPlanned.x === nextDir.x && lastPlanned.y === nextDir.y;

  if (!isOpposite && !isSame && state.inputQueue.length < 2) {
    state.inputQueue.push(nextDir);
    state.desiredDir = nextDir;
  }
}

window.addEventListener("keydown", (e) => {
  if (document.activeElement === playerNameInputEl) {
    if (e.key === "Enter") {
      e.preventDefault();
      playerNameInputEl.blur();
      startGame();
    }
    return;
  }

  if (e.code === "Space") {
    e.preventDefault();
    if (state.status === "countdown") return;
    if (state.status === "idle" || state.status === "gameover") {
      startGame();
    } else {
      togglePause();
    }
    return;
  }

  const dirKey = CODE_DIR_MAP[e.code] || KEY_DIR_MAP[e.key];
  if (!dirKey) return;
  e.preventDefault();
  queueDirection(dirKey);
});

document.querySelectorAll(".dpad-btn").forEach((btn) => {
  const dirKey = btn.getAttribute("data-dir");
  btn.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    btn.classList.add("active");
    if (navigator.vibrate) navigator.vibrate(12);
    queueDirection(dirKey);
    setTimeout(() => btn.classList.remove("active"), 110);
  });
});

let touchStart = null;
canvas.addEventListener(
  "touchstart",
  (e) => {
    if (e.touches.length !== 1) return;
    touchStart = { x: e.touches[0].clientX, y: e.touches[0].clientY };
  },
  { passive: true }
);

canvas.addEventListener(
  "touchend",
  (e) => {
    if (!touchStart || e.changedTouches.length !== 1) return;
    const dx = e.changedTouches[0].clientX - touchStart.x;
    const dy = e.changedTouches[0].clientY - touchStart.y;
    touchStart = null;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 22) return;
    if (Math.abs(dx) > Math.abs(dy)) {
      queueDirection(dx > 0 ? "right" : "left");
    } else {
      queueDirection(dy > 0 ? "down" : "up");
    }
  },
  { passive: true }
);

startBtn.addEventListener("click", () => {
  startBtn.blur();
  if (state.status === "paused") {
    togglePause();
  } else {
    startGame();
  }
});

pauseBtn.addEventListener("click", () => {
  pauseBtn.blur();
  togglePause();
});

// เริ่มต้นเกมและโหลดอันดับคะแนนสูงสุดตลอดกาลจากเซิร์ฟเวอร์
resetGame();
fetchLeaderboard();
requestAnimationFrame(gameLoop);
