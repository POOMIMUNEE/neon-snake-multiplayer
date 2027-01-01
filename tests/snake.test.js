const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const TEST_PORT = 3466;
const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;
const TMP_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "neon-snake-test-"));

let serverProc;

function startServer() {
  return new Promise((resolve, reject) => {
    const proc = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], {
      env: { ...process.env, PORT: String(TEST_PORT), DATA_DIR: TMP_DATA_DIR },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const timer = setTimeout(() => reject(new Error("Server failed to start")), 5000);
    proc.stdout.on("data", (chunk) => {
      if (chunk.toString().includes(String(TEST_PORT))) {
        clearTimeout(timer);
        resolve(proc);
      }
    });
    proc.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`Server exited with code ${code}`));
    });
  });
}

test.before(async () => {
  serverProc = await startServer();
});

test.after(() => {
  if (serverProc && !serverProc.killed) serverProc.kill();
  fs.rmSync(TMP_DATA_DIR, { recursive: true, force: true });
});

test("Health & empty leaderboard work cleanly", async () => {
  const res = await fetch(`${BASE_URL}/api/health`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.topScore, 0);
});

test("Saves permanent highest scores, keeps personal best, and rejects invalid scores", async () => {
  // 1. เริ่มเซสชันและส่งคะแนน 40
  const s1 = await (await fetch(`${BASE_URL}/api/session/start`, { method: "POST" })).json();
  const r1 = await fetch(`${BASE_URL}/api/scores`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "บอล", score: 40, sessionId: s1.sessionId }),
  });
  assert.equal(r1.status, 200);
  const d1 = await r1.json();
  assert.equal(d1.saved, true);
  assert.equal(d1.isNewTopRecord, true);
  assert.equal(d1.topScore, 40);

  // 2. ส่งคะแนนน้อยกว่าเดิม (20) ต้องไม่ทับสถิติสูงสุดเดิม (40)
  const s2 = await (await fetch(`${BASE_URL}/api/session/start`, { method: "POST" })).json();
  const r2 = await fetch(`${BASE_URL}/api/scores`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "บอล", score: 20, sessionId: s2.sessionId }),
  });
  const d2 = await r2.json();
  assert.equal(d2.saved, false);
  assert.equal(d2.bestScore, 40);

  // 3. ผู้เล่นอีกคนทำได้ 60 -> ขึ้นอันดับ 1
  const s3 = await (await fetch(`${BASE_URL}/api/session/start`, { method: "POST" })).json();
  const r3 = await fetch(`${BASE_URL}/api/scores`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "แอน", score: 60, sessionId: s3.sessionId }),
  });
  const d3 = await r3.json();
  assert.equal(d3.rank, 1);
  assert.equal(d3.leaderboard[0].name, "แอน");
  assert.equal(d3.leaderboard[1].name, "บอล");

  // 4. ปฏิเสธคะแนนปลอมที่ไม่มี sessionId หรือไม่ใช่พหุคูณของ 10
  const badRes = await fetch(`${BASE_URL}/api/scores`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "แฮกเกอร์", score: 9999, sessionId: "fake" }),
  });
  assert.equal(badRes.status, 400);

  // 5. ยืนยันว่าไฟล์ leaderboard.json ถูกบันทึกลง DATA_DIR จริง
  const savedFile = JSON.parse(
    fs.readFileSync(path.join(TMP_DATA_DIR, "leaderboard.json"), "utf8")
  );
  assert.equal(savedFile.length, 2);
  assert.equal(savedFile[0].name, "แอน");
  assert.equal(savedFile[0].score, 60);
});
