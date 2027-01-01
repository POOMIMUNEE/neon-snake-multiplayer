const express = require("express");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");

const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : __dirname;
const LEADERBOARD_PATH = path.join(DATA_DIR, "leaderboard.json");
const MAX_LEADERBOARD_ENTRIES = 100;
const SESSION_TTL_MS = 60 * 60 * 1000; // 1 ชั่วโมง

// สร้างโฟลเดอร์เก็บข้อมูลถ้ายังไม่มี (รองรับ Persistent Volume เช่น /data)
try {
  fs.mkdirSync(DATA_DIR, { recursive: true });
} catch (err) {
  console.error("Failed to ensure DATA_DIR:", err.message);
}

// === ระบบโหลด/บันทึก Leaderboard ถาวร ===
function loadLeaderboard() {
  try {
    if (!fs.existsSync(LEADERBOARD_PATH)) {
      return [];
    }
    const raw = fs.readFileSync(LEADERBOARD_PATH, "utf8");
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (e) =>
          e &&
          typeof e.name === "string" &&
          typeof e.score === "number" &&
          Number.isFinite(e.score) &&
          e.score > 0
      )
      .sort((a, b) => b.score - a.score || (a.updatedAt || 0) - (b.updatedAt || 0))
      .slice(0, MAX_LEADERBOARD_ENTRIES);
  } catch (err) {
    console.error("Failed to load leaderboard:", err.message);
    return [];
  }
}

let leaderboard = loadLeaderboard();
let writeChain = Promise.resolve();

function persistLeaderboard() {
  const snapshot = JSON.stringify(leaderboard, null, 2);
  const tmpPath = `${LEADERBOARD_PATH}.tmp`;
  writeChain = writeChain
    .then(async () => {
      await fs.promises.writeFile(tmpPath, snapshot, "utf8");
      await fs.promises.rename(tmpPath, LEADERBOARD_PATH);
    })
    .catch((err) => {
      console.error("Failed to persist leaderboard:", err.message);
    });
  return writeChain;
}

// === เซสชันเกมสำหรับตรวจสอบความถูกต้องของคะแนนฝั่ง Server ===
const activeSessions = new Map();

function cleanupExpiredSessions() {
  const now = Date.now();
  for (const [id, sess] of activeSessions.entries()) {
    if (now - sess.startedAt > SESSION_TTL_MS) {
      activeSessions.delete(id);
    }
  }
}
const sessionCleanupTimer = setInterval(cleanupExpiredSessions, 5 * 60 * 1000);
sessionCleanupTimer.unref();

// Rate limiter อย่างง่ายต่อ IP สำหรับส่งคะแนน
const ipRateMap = new Map();
function isRateLimited(ip) {
  const now = Date.now();
  const entry = ipRateMap.get(ip);
  if (!entry || now - entry.windowStart > 60_000) {
    ipRateMap.set(ip, { windowStart: now, count: 1 });
    return false;
  }
  entry.count += 1;
  return entry.count > 60;
}

const app = express();
app.use(express.json({ limit: "4kb" }));
app.use(express.static(path.join(__dirname, "public")));

app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    playersCount: leaderboard.length,
    topScore: leaderboard.length > 0 ? leaderboard[0].score : 0,
    storageDir: DATA_DIR,
  });
});

app.get("/api/leaderboard", (_req, res) => {
  res.json({
    leaderboard,
    topScore: leaderboard.length > 0 ? leaderboard[0].score : 0,
  });
});

app.post("/api/session/start", (_req, res) => {
  if (activeSessions.size > 5000) {
    cleanupExpiredSessions();
  }
  const sessionId = crypto.randomBytes(16).toString("hex");
  activeSessions.set(sessionId, { startedAt: Date.now() });
  res.json({ sessionId });
});

app.post("/api/scores", async (req, res) => {
  const ip = req.ip || req.socket.remoteAddress || "unknown";
  if (isRateLimited(ip)) {
    return res.status(429).json({ error: "ส่งคะแนนถี่เกินไป กรุณารอสักครู่" });
  }

  const body = req.body;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return res.status(400).json({ error: "ข้อมูลไม่ถูกต้อง" });
  }

  const rawName = typeof body.name === "string" ? body.name : "";
  const cleanName = rawName.trim().slice(0, 20);
  if (!cleanName) {
    return res.status(400).json({ error: "กรุณาระบุชื่อผู้เล่น" });
  }

  const score = body.score;
  if (
    typeof score !== "number" ||
    !Number.isInteger(score) ||
    score < 0 ||
    score > 100000 ||
    score % 10 !== 0
  ) {
    return res.status(400).json({ error: "ค่าคะแนนไม่ถูกต้อง" });
  }

  // ตรวจสอบ sessionId และระยะเวลาเล่นเบื้องต้น
  const sessionId = typeof body.sessionId === "string" ? body.sessionId : "";
  const session = activeSessions.get(sessionId);
  if (!session) {
    return res.status(400).json({ error: "ไม่พบเซสชันการเล่น กรุณาเริ่มรอบใหม่" });
  }
  activeSessions.delete(sessionId);

  const elapsedSec = Math.max(0.5, (Date.now() - session.startedAt) / 1000);
  // คะแนนสูงสุดที่เป็นไปได้ต่อวินาที (เผื่อแอปเปิลเขียว+แอปเปิลทอง)
  if (score > 0 && score > Math.ceil(elapsedSec * 50) + 60) {
    return res.status(400).json({ error: "คะแนนไม่สอดคล้องกับเวลาที่เล่น" });
  }

  let saved = false;
  let isNewPersonalBest = false;
  let isNewTopRecord = false;
  const previousTopScore = leaderboard.length > 0 ? leaderboard[0].score : 0;

  if (score > 0) {
    const existing = leaderboard.find(
      (entry) => entry.name.toLowerCase() === cleanName.toLowerCase()
    );
    if (existing) {
      if (score > existing.score) {
        existing.name = cleanName;
        existing.score = score;
        existing.updatedAt = Date.now();
        saved = true;
        isNewPersonalBest = true;
      }
    } else {
      leaderboard.push({
        name: cleanName,
        score,
        updatedAt: Date.now(),
      });
      saved = true;
      isNewPersonalBest = true;
    }

    if (saved) {
      leaderboard.sort((a, b) => b.score - a.score || (a.updatedAt || 0) - (b.updatedAt || 0));
      if (leaderboard.length > MAX_LEADERBOARD_ENTRIES) {
        leaderboard.length = MAX_LEADERBOARD_ENTRIES;
      }
      if (score > previousTopScore) {
        isNewTopRecord = true;
      }
      await persistLeaderboard();
    }
  }

  const rankIndex = leaderboard.findIndex(
    (entry) => entry.name.toLowerCase() === cleanName.toLowerCase()
  );

  res.json({
    ok: true,
    saved,
    isNewPersonalBest,
    isNewTopRecord,
    rank: rankIndex >= 0 ? rankIndex + 1 : null,
    bestScore: rankIndex >= 0 ? leaderboard[rankIndex].score : score,
    topScore: leaderboard.length > 0 ? leaderboard[0].score : 0,
    leaderboard,
  });
});

app.listen(PORT, () => {
  console.log(`Neon Snake Server running at http://localhost:${PORT} (storage: ${LEADERBOARD_PATH})`);
});
