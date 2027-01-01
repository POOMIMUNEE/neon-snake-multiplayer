const PLAYER_NAME_KEY = "neon_snake_player_name_v1";
const SOUND_ENABLED_KEY = "neon_snake_sound_v1";

// === ระบบเสียงเอฟเฟกต์ (Web Audio API — ไม่ต้องโหลดไฟล์เสียงภายนอก) ===
const soundFX = {
  ctx: null,
  enabled: localStorage.getItem(SOUND_ENABLED_KEY) !== "false",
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
  playTone(freq, duration, type = "sine", volume = 0.12, delay = 0) {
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

// DOM Elements
const soundToggleBtn = document.getElementById("sound-toggle-btn");
const statusDotEl = document.getElementById("status-dot");
const statusTextEl = document.getElementById("status-text");
const entryPanelEl = document.getElementById("entry-panel");
const gameSectionEl = document.getElementById("game-section");
const playerNameInputEl = document.getElementById("player-name-input");
const roomCodeInputEl = document.getElementById("room-code-input");
const createRoomBtn = document.getElementById("create-room-btn");
const joinRoomBtn = document.getElementById("join-room-btn");
const entryErrorEl = document.getElementById("entry-error");

const roomCodeDisplayEl = document.getElementById("room-code-display");
const copyLinkBtn = document.getElementById("copy-link-btn");
const leaveRoomBtn = document.getElementById("leave-room-btn");
const spectatorBannerEl = document.getElementById("spectator-banner");

const canvas = document.getElementById("game-canvas");
const ctx = canvas.getContext("2d");
const countdownOverlayEl = document.getElementById("countdown-overlay");
const countdownNumberEl = document.getElementById("countdown-number");
const lobbyOverlayEl = document.getElementById("lobby-overlay");
const startGameBtn = document.getElementById("start-game-btn");
const waitingHostTextEl = document.getElementById("waiting-host-text");

const gameoverOverlayEl = document.getElementById("gameover-overlay");
const gameoverTitleEl = document.getElementById("gameover-title");
const winnerBannerEl = document.getElementById("winner-banner");
const yourNameDisplayEl = document.getElementById("your-name-display");
const yourScoreDisplayEl = document.getElementById("your-score-display");
const higherScoresListEl = document.getElementById("higher-scores-list");
const replayBtn = document.getElementById("replay-btn");
const replayWaitingTextEl = document.getElementById("replay-waiting-text");

const playerCountEl = document.getElementById("player-count");
const roomPlayersListEl = document.getElementById("room-players-list");

// Client State
const client = {
  ws: null,
  playerId: null,
  roomCode: null,
  isHost: false,
  status: "lobby", // "lobby" | "countdown" | "running" | "gameover"
  gridSize: 24,
  tickMs: 100,
  apples: [],
  powerUps: [],
  players: [],
  prevSnakes: new Map(),
  lastStateAt: performance.now(),
  desiredDir: null,
  pingMs: null,
  pingTimerId: null,
  lastMyScore: 0,
  lastMyAlive: false,
};

function syncSoundButton() {
  if (!soundToggleBtn) return;
  soundToggleBtn.textContent = soundFX.enabled ? "🔊 เสียง: เปิด" : "🔇 เสียง: ปิด";
}
syncSoundButton();
if (soundToggleBtn) {
  soundToggleBtn.addEventListener("click", () => {
    soundFX.enabled = !soundFX.enabled;
    localStorage.setItem(SOUND_ENABLED_KEY, String(soundFX.enabled));
    syncSoundButton();
    if (soundFX.enabled) soundFX.playCountdownTick(false);
  });
}

// โหลดชื่อล่าสุด + ตรวจสอบ ?room=XXXX ใน URL
playerNameInputEl.value = localStorage.getItem(PLAYER_NAME_KEY) || "";
const urlRoom = new URLSearchParams(window.location.search).get("room");
if (urlRoom) {
  roomCodeInputEl.value = urlRoom.toUpperCase();
}

function getCleanPlayerName() {
  const name = playerNameInputEl.value.trim().slice(0, 20) || "ผู้เล่น";
  localStorage.setItem(PLAYER_NAME_KEY, name);
  return name;
}

function showEntryError(msg) {
  entryErrorEl.textContent = msg;
  entryErrorEl.classList.remove("hidden");
}

function clearEntryError() {
  entryErrorEl.classList.add("hidden");
}

function connectWebSocket() {
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  const wsUrl = `${protocol}//${window.location.host}`;
  const ws = new WebSocket(wsUrl);
  client.ws = ws;

  ws.addEventListener("open", () => {
    statusDotEl.className = "status-dot connected";
    statusTextEl.textContent = "เชื่อมต่อแล้ว";
    clearInterval(client.pingTimerId);
    const sendPing = () => {
      sendMsg({ type: "ping_rtt", t: performance.now() });
    };
    sendPing();
    client.pingTimerId = setInterval(sendPing, 3000);
  });

  ws.addEventListener("close", () => {
    clearInterval(client.pingTimerId);
    client.pingMs = null;
    statusDotEl.className = "status-dot disconnected";
    statusTextEl.textContent = "การเชื่อมต่อขาดหาย กำลังเชื่อมต่อใหม่...";
    // รีเซ็ตสถานะหน้าห้องเพื่อไม่ให้ค้างหน้าจอหลังเน็ตหลุด
    if (client.roomCode) {
      client.roomCode = null;
      client.players = [];
      client.status = "lobby";
      gameSectionEl.classList.add("hidden");
      entryPanelEl.classList.remove("hidden");
      spectatorBannerEl.classList.add("hidden");
      countdownOverlayEl.classList.add("hidden");
    }
    setTimeout(connectWebSocket, 2000);
  });

  ws.addEventListener("message", (event) => {
    let msg;
    try {
      msg = JSON.parse(event.data);
    } catch {
      return;
    }
    handleServerMessage(msg);
  });
}

function sendMsg(payload) {
  if (client.ws && client.ws.readyState === WebSocket.OPEN) {
    client.ws.send(JSON.stringify(payload));
  }
}

function handleServerMessage(msg) {
  if (msg.type === "pong_rtt") {
    if (typeof msg.t === "number") {
      client.pingMs = Math.max(1, Math.round(performance.now() - msg.t));
      statusTextEl.textContent = `เชื่อมต่อแล้ว (${client.pingMs} ms)`;
    }
    return;
  }

  if (msg.type === "welcome") {
    client.playerId = msg.playerId;
    return;
  }

  if (msg.type === "error") {
    showEntryError(msg.message);
    return;
  }

  if (msg.type === "left_room") {
    client.roomCode = null;
    client.players = [];
    gameSectionEl.classList.add("hidden");
    entryPanelEl.classList.remove("hidden");
    spectatorBannerEl.classList.add("hidden");
    return;
  }

  if (msg.type === "room_state") {
    clearEntryError();
    client.roomCode = msg.roomCode;
    client.status = msg.status;
    client.gridSize = msg.gridSize || 24;
    client.players = msg.players || [];

    const me = client.players.find((p) => p.id === client.playerId);
    client.isHost = Boolean(me && me.isHost);

    entryPanelEl.classList.add("hidden");
    gameSectionEl.classList.remove("hidden");
    roomCodeDisplayEl.textContent = client.roomCode;

    updateHostControls();
    renderPlayersSidebar();

    if (client.status === "lobby") {
      lobbyOverlayEl.classList.remove("hidden");
      gameoverOverlayEl.classList.add("hidden");
      countdownOverlayEl.classList.add("hidden");
      spectatorBannerEl.classList.add("hidden");
      drawBoard();
    }
    return;
  }

  if (msg.type === "countdown") {
    lobbyOverlayEl.classList.add("hidden");
    gameoverOverlayEl.classList.add("hidden");
    spectatorBannerEl.classList.add("hidden");

    if (msg.seconds > 0) {
      client.status = "countdown";
      client.desiredDir = null;
      const me = client.players.find((p) => p.id === client.playerId);
      client.lastMyScore = me ? me.score : 0;
      client.lastMyAlive = Boolean(me && me.alive);
      soundFX.playCountdownTick(false);
      countdownNumberEl.textContent = String(msg.seconds);
      countdownNumberEl.style.animation = "none";
      void countdownNumberEl.offsetWidth;
      countdownNumberEl.style.animation = "";
      countdownOverlayEl.classList.remove("hidden");
    } else {
      client.status = "running";
      soundFX.playCountdownTick(true);
      countdownOverlayEl.classList.add("hidden");
    }
    return;
  }

  if (msg.type === "game_state") {
    const prevScore = client.lastMyScore;
    const prevAlive = client.lastMyAlive;

    // เก็บตำแหน่งงูเฟรมก่อนหน้าไว้ทำ 60 FPS Smooth Interpolation
    const nextPrevSnakes = new Map();
    for (const oldP of client.players) {
      if (oldP.alive && Array.isArray(oldP.snake) && oldP.snake.length > 0) {
        nextPrevSnakes.set(
          oldP.id,
          oldP.snake.map((s) => ({ x: s.x, y: s.y }))
        );
      }
    }
    client.prevSnakes = nextPrevSnakes;
    client.lastStateAt = performance.now();

    client.status = msg.status;
    client.gridSize = msg.gridSize || 24;
    if (msg.tickMs) client.tickMs = msg.tickMs;
    client.apples = msg.apples || [];
    client.powerUps = msg.powerUps || [];
    client.players = msg.players || [];

    const me = client.players.find((p) => p.id === client.playerId);
    client.isHost = Boolean(me && me.isHost);
    updateHostControls();
    renderPlayersSidebar();

    if (me && (client.status === "running" || client.status === "gameover")) {
      const diff = me.score - prevScore;
      if (diff >= 30) {
        soundFX.playEatGoldenApple();
      } else if (diff >= 10) {
        soundFX.playEatGreenApple();
      }
      if (prevAlive && !me.alive) {
        soundFX.playCrash();
      }
      client.lastMyScore = me.score;
      client.lastMyAlive = me.alive;
    }

    if (client.status === "running") {
      lobbyOverlayEl.classList.add("hidden");
      gameoverOverlayEl.classList.add("hidden");
      if (me && !me.alive) {
        spectatorBannerEl.classList.remove("hidden");
      } else {
        spectatorBannerEl.classList.add("hidden");
      }
    }

    drawBoard();
    return;
  }

  if (msg.type === "round_over") {
    client.status = "gameover";
    countdownOverlayEl.classList.add("hidden");
    spectatorBannerEl.classList.add("hidden");

    const me = (msg.roomResults || []).find((p) => p.id === client.playerId);
    const myName = me ? me.name : getCleanPlayerName();
    const myScore = me ? me.score : 0;

    gameoverTitleEl.textContent = msg.isMultiplayer ? "จบรอบการแข่งขัน!" : "จบเกม!";
    if (msg.isMultiplayer && msg.winner) {
      winnerBannerEl.textContent = `👑 ผู้ชนะรอบนี้: ${msg.winner.name} (${msg.winner.score} คะแนน)`;
      winnerBannerEl.classList.remove("hidden");
    } else {
      winnerBannerEl.classList.add("hidden");
    }

    yourNameDisplayEl.textContent = myName;
    yourScoreDisplayEl.textContent = `${myScore} คะแนน`;

    const higherPlayers = (msg.globalLeaderboard || []).filter(
      (entry) => entry.score > myScore && entry.name !== myName
    );
    higherScoresListEl.innerHTML = "";

    if (higherPlayers.length === 0) {
      const li = document.createElement("li");
      li.className = "empty-msg";
      li.textContent = "🎉 คุณคืออันดับ 1 ของเซิร์ฟเวอร์! ยังไม่มีใครได้คะแนนมากกว่าคุณ";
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

    updateHostControls();
    gameoverOverlayEl.classList.remove("hidden");
  }
}

function updateHostControls() {
  if (client.isHost) {
    startGameBtn.classList.remove("hidden");
    waitingHostTextEl.classList.add("hidden");
    replayBtn.classList.remove("hidden");
    replayWaitingTextEl.classList.add("hidden");
  } else {
    startGameBtn.classList.add("hidden");
    waitingHostTextEl.classList.remove("hidden");
    replayBtn.classList.add("hidden");
    replayWaitingTextEl.classList.remove("hidden");
  }
}

function renderPlayersSidebar() {
  playerCountEl.textContent = String(client.players.length);
  roomPlayersListEl.innerHTML = "";

  const sorted = [...client.players].sort((a, b) => b.score - a.score);
  for (const p of sorted) {
    const li = document.createElement("li");
    if (p.id === client.playerId) li.classList.add("is-me");
    if (client.status === "running" && !p.alive) li.classList.add("is-dead");

    const meta = document.createElement("span");
    meta.className = "player-meta";

    const dot = document.createElement("span");
    dot.className = "color-dot";
    dot.style.background = p.palette ? p.palette.head : "#22d3ee";

    const nameEl = document.createElement("span");
    nameEl.className = "player-name";
    const hostTag = p.isHost ? " 👑" : "";
    const bonusTag = p.goldenEffect ? " ✨+30" : "";
    const statusTag = client.status === "running" && !p.alive ? " 💀" : "";
    nameEl.textContent = `${p.name}${hostTag}${bonusTag}${statusTag}`;

    meta.appendChild(dot);
    meta.appendChild(nameEl);

    const scoreEl = document.createElement("strong");
    scoreEl.textContent = `${p.score}`;

    li.appendChild(meta);
    li.appendChild(scoreEl);
    roomPlayersListEl.appendChild(li);
  }
}

// === วาดกระดาน แอปเปิลสีเขียว และงูทุกคน ===
function drawGrid(tileSize) {
  ctx.fillStyle = "#070b16";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.strokeStyle = "rgba(37, 50, 87, 0.32)";
  ctx.lineWidth = 1;
  for (let i = 1; i < client.gridSize; i++) {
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

function drawGreenApple(gridX, gridY, tileSize) {
  const cx = gridX * tileSize + tileSize / 2;
  const cy = gridY * tileSize + tileSize / 2 + 1;
  const r = tileSize * 0.36;

  ctx.save();
  ctx.shadowColor = "#84cc16";
  ctx.shadowBlur = 12;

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

  // ก้านแอปเปิล
  ctx.strokeStyle = "#a16207";
  ctx.lineWidth = 2;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(cx, cy - r * 0.65);
  ctx.quadraticCurveTo(cx + 1, cy - r * 1.15, cx + 3, cy - r * 1.25);
  ctx.stroke();

  // ใบไม้สีเขียวอ่อน
  ctx.fillStyle = "#4ade80";
  ctx.beginPath();
  ctx.ellipse(cx + r * 0.38, cy - r * 0.95, r * 0.38, r * 0.18, -0.45, 0, Math.PI * 2);
  ctx.fill();

  // แสงสะท้อน
  ctx.fillStyle = "rgba(255, 255, 255, 0.55)";
  ctx.beginPath();
  ctx.ellipse(cx - r * 0.38, cy - r * 0.28, r * 0.18, r * 0.1, -0.6, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

function drawGoldenApple(item, tileSize) {
  const cx = item.x * tileSize + tileSize / 2;
  const cy = item.y * tileSize + tileSize / 2 + 1;
  const r = tileSize * 0.4;
  const ratio = Math.max(0, Math.min(1, (item.remainingMs || 0) / (item.durationMs || 9000)));

  ctx.save();
  // วงแหวนนับเวลาถอยหลังรอบแอปเปิลทอง
  ctx.strokeStyle = "rgba(250, 204, 21, 0.75)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, r + 4, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * ratio);
  ctx.stroke();

  // แสงเรืองรองสีทอง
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

  // ก้านและใบสีทอง-เขียว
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

  // ป้าย +30 เหนือแอปเปิลทอง
  ctx.font = "bold 10px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.fillStyle = "#fef08a";
  ctx.fillText("+30", cx, Math.max(10, cy - r - 6));

  ctx.restore();
}

function drawBoard() {
  const tileSize = canvas.width / client.gridSize;
  drawGrid(tileSize);

  const now = performance.now();
  const alpha =
    client.status === "running"
      ? Math.max(0, Math.min(1, (now - client.lastStateAt) / Math.max(40, client.tickMs)))
      : 1;

  for (const apple of client.apples) {
    drawGreenApple(apple.x, apple.y, tileSize);
  }

  for (const item of client.powerUps || []) {
    if (item.type === "golden_apple") {
      drawGoldenApple(item, tileSize);
    }
  }

  for (const p of client.players) {
    if (!p.alive || !Array.isArray(p.snake) || p.snake.length === 0) continue;
    const headColor = p.palette ? p.palette.head : "#22d3ee";
    const bodyColor = p.palette ? p.palette.body : "#34d399";
    const prevSnake = client.prevSnakes.get(p.id);

    const interpSegments = p.snake.map((seg, index) => {
      if (!prevSnake || prevSnake.length === 0 || alpha >= 1) {
        return { x: seg.x, y: seg.y };
      }
      const prevSeg = prevSnake[Math.min(index, prevSnake.length - 1)];
      if (Math.abs(seg.x - prevSeg.x) > 1 || Math.abs(seg.y - prevSeg.y) > 1) {
        return { x: seg.x, y: seg.y };
      }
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
      ctx.fillStyle = isHead ? headColor : bodyColor;
      if (isHead) {
        ctx.shadowColor = headColor;
        ctx.shadowBlur = 10;
      }
      ctx.beginPath();
      ctx.roundRect(x, y, size, size, isHead ? 6 : 4);
      ctx.fill();
      ctx.restore();
    });

    // วาดตาและทิศหัวงู (หันทันที 0ms เมื่อผู้เล่นกดปุ่ม)
    const head = interpSegments[0];
    let dirX = 0;
    let dirY = 0;
    if (p.id === client.playerId && client.desiredDir) {
      const dMap = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
      [dirX, dirY] = dMap[client.desiredDir] || [0, 0];
    } else if (p.snake.length > 1) {
      dirX = Math.sign(p.snake[0].x - p.snake[1].x);
      dirY = Math.sign(p.snake[0].y - p.snake[1].y);
    }
    const hcx = head.x * tileSize + tileSize / 2;
    const hcy = head.y * tileSize + tileSize / 2;
    const eyeForward = tileSize * 0.18;
    const eyeSpread = tileSize * 0.18;
    const perpX = -dirY;
    const perpY = dirX;
    ctx.save();
    ctx.fillStyle = "#06131c";
    ctx.beginPath();
    ctx.arc(hcx + dirX * eyeForward + perpX * eyeSpread, hcy + dirY * eyeForward + perpY * eyeSpread, 2.3, 0, Math.PI * 2);
    ctx.arc(hcx + dirX * eyeForward - perpX * eyeSpread, hcy + dirY * eyeForward - perpY * eyeSpread, 2.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // ป้ายชื่อบนหัวงู
    const labelX = head.x * tileSize + tileSize / 2;
    const labelY = Math.max(12, head.y * tileSize - 5);
    ctx.save();
    ctx.font = "bold 11px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillStyle = "rgba(7, 11, 22, 0.78)";
    const textWidth = ctx.measureText(p.name).width;
    ctx.fillRect(labelX - textWidth / 2 - 4, labelY - 10, textWidth + 8, 13);
    ctx.fillStyle = p.id === client.playerId ? "#ffffff" : headColor;
    ctx.fillText(p.name, labelX, labelY);
    ctx.restore();
  }
}

// ลูปวาด 60 FPS ต่อเนื่องเพื่อให้งูเลื้อยลื่นไหลแบบ Real-time
function renderLoop() {
  drawBoard();
  requestAnimationFrame(renderLoop);
}

// === ปุ่มควบคุม W/A/S/D (ทั้งคีย์บอร์ดไทย-อังกฤษ) + ลูกศร ===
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

window.addEventListener("keydown", (e) => {
  if (document.activeElement && document.activeElement.tagName === "INPUT") {
    return;
  }
  if (client.status !== "running" && client.status !== "countdown") return;

  const dir = CODE_DIR_MAP[e.code] || KEY_DIR_MAP[e.key];
  if (!dir) return;
  e.preventDefault();
  sendDirectionInput(dir);
});

// === ปุ่มสัมผัสสำหรับมือถือ (Touch D-Pad) + ปัดนิ้วบนกระดาน (Swipe) ===
function sendDirectionInput(dir) {
  if ((client.status !== "running" && client.status !== "countdown") || !dir) return;
  client.desiredDir = dir;
  sendMsg({ type: "input", dir });
}

document.querySelectorAll(".dpad-btn").forEach((btn) => {
  const dir = btn.getAttribute("data-dir");
  const handlePress = (e) => {
    e.preventDefault();
    btn.classList.add("active");
    if (navigator.vibrate) navigator.vibrate(12);
    sendDirectionInput(dir);
    setTimeout(() => btn.classList.remove("active"), 120);
  };
  btn.addEventListener("pointerdown", handlePress);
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
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 24) return;
    if (Math.abs(dx) > Math.abs(dy)) {
      sendDirectionInput(dx > 0 ? "right" : "left");
    } else {
      sendDirectionInput(dy > 0 ? "down" : "up");
    }
  },
  { passive: true }
);

// === Event Listeners ปุ่มหน้าเว็บ ===
createRoomBtn.addEventListener("click", () => {
  clearEntryError();
  sendMsg({ type: "create_room", name: getCleanPlayerName() });
});

joinRoomBtn.addEventListener("click", () => {
  clearEntryError();
  const code = roomCodeInputEl.value.trim().toUpperCase();
  if (!code) {
    return showEntryError("กรุณากรอกรหัสห้องก่อนเข้าร่วม");
  }
  sendMsg({ type: "join_room", name: getCleanPlayerName(), roomCode: code });
});

roomCodeInputEl.addEventListener("keydown", (e) => {
  if (e.key === "Enter") joinRoomBtn.click();
});

startGameBtn.addEventListener("click", () => {
  startGameBtn.blur();
  sendMsg({ type: "start_game" });
});

replayBtn.addEventListener("click", () => {
  replayBtn.blur();
  sendMsg({ type: "start_game" });
});

let copyLinkResetTimer = null;
const COPY_LINK_DEFAULT_LABEL = "📋 คัดลอกลิงก์ชวนเพื่อน";

copyLinkBtn.addEventListener("click", async () => {
  if (!client.roomCode) return;
  const inviteUrl = `${window.location.origin}/?room=${client.roomCode}`;
  try {
    await navigator.clipboard.writeText(inviteUrl);
    copyLinkBtn.textContent = "✅ คัดลอกลิงก์แล้ว!";
    clearTimeout(copyLinkResetTimer);
    copyLinkResetTimer = setTimeout(() => {
      copyLinkBtn.textContent = COPY_LINK_DEFAULT_LABEL;
    }, 1800);
  } catch {
    window.prompt("คัดลอกลิงก์นี้ส่งให้เพื่อน:", inviteUrl);
  }
});

leaveRoomBtn.addEventListener("click", () => {
  sendMsg({ type: "leave_room" });
});

renderLoop();
connectWebSocket();
