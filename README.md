# 🐍 Neon Snake Multiplayer

เกมงู **Real-time Multiplayer** บนเว็บเบราว์เซอร์ (Node.js + Express + WebSocket) ที่สร้างขึ้นระหว่างเรียนหลักสูตร Google Antigravity ตั้งแต่ Beginner ถึง Master

## ✨ ฟีเจอร์หลัก
- เล่นพร้อมกันหลายคนผ่าน **Room Code** และลิงก์ชวนเพื่อน (`?room=XXXX`)
- **แอปเปิลสีเขียว (`+10`)** และ **แอปเปิลสีทอง (`+30`)** พร้อมวงแหวนนับเวลาถอยหลัง
- นับถอยหลัง **5 วินาที** (`5 → 4 → 3 → 2 → 1`) พร้อมกันทั้งห้อง
- กติกา **Last Snake Standing** (ชนแล้วดูเพื่อนเล่นต่อจนจบรอบ)
- หน้าจบรอบแสดงคะแนนของคุณ + รายชื่อและคะแนนของคนที่ได้คะแนนมากกว่าจาก **Leaderboard กลาง**
- รองรับ `W/A/S/D` (ทั้งคีย์บอร์ดไทยและอังกฤษ), ปุ่มลูกศร, และ **Touch D-Pad / Swipe** บนมือถือ
- เสียงเอฟเฟกต์ **Web Audio API** + ปุ่มเปิด/ปิดเสียง
- ผ่าน Automated Integration & Security Tests (`npm test`)

## 🚀 Deploy ออนไลน์ 24 ชั่วโมง (ฟรีบน Render)

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/POOMIMUNEE/neon-snake-multiplayer)

## 💻 รันบนเครื่อง (Local)

```bash
npm install
npm start
# เปิด http://localhost:3000
```

## 🧪 รันชุดทดสอบอัตโนมัติ

```bash
npm test
```
