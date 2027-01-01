const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const path = require("node:path");
const WebSocket = require("ws");

const TEST_PORT = 3456;
const BASE_HTTP = `http://127.0.0.1:${TEST_PORT}`;
const BASE_WS = `ws://127.0.0.1:${TEST_PORT}`;

function waitForMessage(ws, predicate, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.off("message", onMsg);
      reject(new Error("Timed out waiting for WebSocket message"));
    }, timeoutMs);

    function onMsg(raw) {
      const msg = JSON.parse(raw.toString());
      if (predicate(msg)) {
        clearTimeout(timer);
        ws.off("message", onMsg);
        resolve(msg);
      }
    }

    ws.on("message", onMsg);
  });
}

function connectClient() {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(BASE_WS);
    const welcomePromise = waitForMessage(ws, (m) => m.type === "welcome");
    ws.once("error", reject);
    ws.once("open", async () => {
      const welcome = await welcomePromise;
      resolve({ ws, playerId: welcome.playerId });
    });
  });
}

let serverProc;

test.before(async () => {
  serverProc = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], {
    env: { ...process.env, PORT: String(TEST_PORT) },
    stdio: ["ignore", "pipe", "pipe"],
  });

  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Server failed to start")), 5000);
    serverProc.stdout.on("data", (chunk) => {
      if (chunk.toString().includes(String(TEST_PORT))) {
        clearTimeout(timer);
        resolve();
      }
    });
    serverProc.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`Server exited prematurely with code ${code}`));
    });
  });
});

test.after(() => {
  if (serverProc && !serverProc.killed) {
    serverProc.kill();
  }
});

test("Health endpoint returns ok", async () => {
  const res = await fetch(`${BASE_HTTP}/api/health`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
});

test("Room creation, joining, host-only start, and invalid room rejection", async () => {
  const p1 = await connectClient();
  const p2 = await connectClient();

  try {
    // 1. ทดสอบเข้าห้องที่ไม่มีอยู่จริง
    const errPromise = waitForMessage(p2.ws, (m) => m.type === "error");
    p2.ws.send(JSON.stringify({ type: "join_room", name: "ผู้เล่น B", roomCode: "ZZZZ" }));
    const errMsg = await errPromise;
    assert.match(errMsg.message, /ไม่พบห้อง/);

    // 2. ผู้เล่น 1 สร้างห้องใหม่
    const createPromise = waitForMessage(p1.ws, (m) => m.type === "room_state");
    p1.ws.send(JSON.stringify({ type: "create_room", name: "ผู้เล่น A" }));
    const room1 = await createPromise;
    assert.equal(room1.roomCode.length, 4);
    assert.equal(room1.players.length, 1);
    assert.equal(room1.players[0].isHost, true);

    // 3. ผู้เล่น 2 เข้าร่วมห้องเดียวกัน
    const joinP1 = waitForMessage(p1.ws, (m) => m.type === "room_state" && m.players.length === 2);
    const joinP2 = waitForMessage(p2.ws, (m) => m.type === "room_state" && m.players.length === 2);
    p2.ws.send(
      JSON.stringify({ type: "join_room", name: "ผู้เล่น B", roomCode: room1.roomCode })
    );
    const [state1, state2] = await Promise.all([joinP1, joinP2]);
    assert.equal(state1.players.length, 2);
    assert.equal(state2.players.length, 2);
    assert.notEqual(state1.players[0].palette.head, state1.players[1].palette.head);

    // 4. ผู้เล่น 2 (ไม่ใช่ Host) ห้ามกดเริ่มเกม
    const nonHostErr = waitForMessage(p2.ws, (m) => m.type === "error");
    p2.ws.send(JSON.stringify({ type: "start_game" }));
    const startErr = await nonHostErr;
    assert.match(startErr.message, /เจ้าของห้อง/);

    // 5. Host กดเริ่มเกม -> ทั้งคู่ได้รับนับถอยหลัง 5 วินาทีพร้อมกัน
    const cd1 = waitForMessage(p1.ws, (m) => m.type === "countdown" && m.seconds === 5);
    const cd2 = waitForMessage(p2.ws, (m) => m.type === "countdown" && m.seconds === 5);
    p1.ws.send(JSON.stringify({ type: "start_game" }));
    await Promise.all([cd1, cd2]);
  } finally {
    p1.ws.close();
    p2.ws.close();
  }
});

test("Host transfer works when original host disconnects", async () => {
  const p1 = await connectClient();
  const p2 = await connectClient();

  try {
    const created = waitForMessage(p1.ws, (m) => m.type === "room_state");
    p1.ws.send(JSON.stringify({ type: "create_room", name: "Host เดิม" }));
    const room = await created;

    const joined = waitForMessage(p2.ws, (m) => m.type === "room_state" && m.players.length === 2);
    p2.ws.send(JSON.stringify({ type: "join_room", name: "Host ใหม่", roomCode: room.roomCode }));
    await joined;

    const transferPromise = waitForMessage(
      p2.ws,
      (m) => m.type === "room_state" && m.players.length === 1 && m.players[0].isHost === true
    );
    p1.ws.close();
    const afterLeave = await transferPromise;
    assert.equal(afterLeave.players[0].name, "Host ใหม่");
    assert.equal(afterLeave.players[0].isHost, true);
  } finally {
    p1.ws.close();
    p2.ws.close();
  }
});

test("Security regression: null JSON and prototype input do not crash server", async () => {
  const p1 = await connectClient();
  try {
    // ส่ง JSON primitive ที่เคยทำให้ server พัง
    p1.ws.send("null");
    p1.ws.send("123");
    p1.ws.send(JSON.stringify({ type: "input", dir: "toString" }));

    // ตรวจว่าเซิร์ฟเวอร์ยังทำงานปกติและสร้างห้องได้
    const created = waitForMessage(p1.ws, (m) => m.type === "room_state");
    p1.ws.send(JSON.stringify({ type: "create_room", name: "ปลอดภัยแล้ว" }));
    const room = await created;
    assert.equal(room.players[0].name, "ปลอดภัยแล้ว");

    // ตรวจว่า self-rejoin ไม่ทำให้ห้องหาย
    const rejoin = waitForMessage(p1.ws, (m) => m.type === "room_state");
    p1.ws.send(JSON.stringify({ type: "join_room", name: "ปลอดภัยแล้ว", roomCode: room.roomCode }));
    const sameRoom = await rejoin;
    assert.equal(sameRoom.roomCode, room.roomCode);
  } finally {
    p1.ws.close();
  }
});
