---
name: add-snake-powerup
description: >-
  Use this skill when the user asks to add a new power-up, special fruit,
  speed boost, shield, or bonus item to the Neon Snake Multiplayer game.
---

# Add Snake Power-Up Skill

คู่มือขั้นตอนมาตรฐานสำหรับการเพิ่มไอเทมพิเศษ (Power-up) เข้าไปในเกม Neon Snake Multiplayer โดยยังคงสถาปัตยกรรม Server-Authoritative

## ขั้นตอนการเพิ่ม Power-up ใหม่

1. **นิยามสเปกไอเทมใน `server.js`:**
   - กำหนดประเภทไอเทม (เช่น `golden_apple`, `speed_boost`, `shield`) สี และระยะเวลาผลของไอเทม (ms)
   - เพิ่มโครงสร้าง `room.powerUps = []` ในแต่ละห้อง และสุ่มเกิดบนช่องว่างที่ไม่ทับงูหรือแอปเปิลสีเขียว
2. **ตรวจการเก็บและคำนวณผลฝั่ง Server (`server.js`):**
   - ใน `tickRoom(room)` ตรวจว่า `nextHead` ชนกับไอเทมหรือไม่
   - อัปเดตผลของไอเทมบนตัวผู้เล่น (เช่น เพิ่มคะแนนพิเศษ `+30`, ตั้งเวลา `shieldUntil`, หรือ `speedBoostUntil`)
   - ส่งข้อมูล `powerUps` และสถานะไอเทมของผู้เล่นแต่ละคนแนบไปใน `serializeGameState(room)`
3. **วาดไอเทมและเอฟเฟกต์ฝั่ง Client (`public/game.js`):**
   - เพิ่มฟังก์ชันวาดไอเทมบน Canvas ให้แยกออกจากแอปเปิลสีเขียวได้ชัดเจน (เช่น แอปเปิลทองเปล่งประกาย, ไอคอนสายฟ้า หรือวงแหวนโล่รอบหัวงู)
   - แสดงสถานะ Power-up ที่กำลังทำงานอยู่ในแถบผู้เล่น (Sidebar) หรือป้ายบนหัวงู
4. **ตรวจสอบความถูกต้อง (Validation):**
   - รัน `node --check server.js` และ `node --check public/game.js`
   - รีสตาร์ทเซิร์ฟเวอร์และทดสอบผ่านเบราว์เซอร์ว่าไอเทมเกิด เก็บได้ และไม่มี Console Error
