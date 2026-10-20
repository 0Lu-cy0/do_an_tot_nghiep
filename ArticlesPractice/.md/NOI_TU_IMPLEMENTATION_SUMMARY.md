# Tóm tắt triển khai Module "Nối Từ" (Word Chain)

> **Ngày thực hiện:** 2026-07-04  
> **Đặc tả gốc:** [`specs/SPEC_NOI_TU_MODULE.md`](../specs/SPEC_NOI_TU_MODULE.md)  
> **Chiến lược:** Additive-only — không sửa/xóa code, route, bảng DB đã hoạt động của Articles Practice

---

## 1. Tổng quan kiến trúc

```
┌─────────────────────────────────────────────────────────┐
│  Frontend (Vite + React 18) — port 5173                 │
│  ┌──────────────────┐  ┌──────────────────────────────┐ │
│  │ Trang cũ (giữ    │  │ Trang Nối Từ (MỚI)          │ │
│  │ nguyên): List,    │  │ Login → Lobby → Game →      │ │
│  │ Create, Practice  │  │ Results / Reading / Profile  │ │
│  └────────┬─────────┘  └────────┬──────────┬──────────┘ │
│           │ REST                │ REST     │ WebSocket  │
└───────────┼─────────────────────┼──────────┼────────────┘
            ▼                     ▼          ▼
┌───────────────────────┐ ┌──────────────────────────────┐
│ Express Backend       │ │ Game Server (MỚI)            │
│ port 3001             │ │ Bun + Socket.IO — port 3003  │
│ ┌───────────────────┐ │ │                              │
│ │ Route cũ:         │ │ │ Matchmaking, Game Logic,     │
│ │ /api/practice/*   │ │ │ Bot AI, Chat, Room Mgmt     │
│ │ /api/pipeline/*   │ │ │                              │
│ ├───────────────────┤ │ │    │ POST /matches/save      │
│ │ Route MỚI:        │◄├─┘   (internal, shared secret) │
│ │ /api/wordchain/*  │ │                                │
│ └────────┬──────────┘ │ └──────────────────────────────┘
│          ▼            │
│    PostgreSQL         │
│    (schema gộp)       │
└───────────────────────┘
```

---

## 2. Những gì đã làm — Theo Phase

### Phase 1: Database + Backend REST API

**5 bảng mới** (file `server/src/db/002_wordchain.sql`):

| Bảng | Mục đích |
|---|---|
| `users` | Guest ID, tên, avatar, RP, thống kê |
| `matches` | 1 ván đấu (mode, word_chain JSONB, timestamps) |
| `match_participants` | Kết quả từng người trong ván (placement, RP delta) |
| `word_definitions` | Cache từ điển vĩnh viễn (EN + VI + IPA + audio) |
| `user_vocabulary` | Dự phòng cho flashcard v2 (có bảng, chưa có UI) |

**4 nhóm API** (mount tại `/api/wordchain/*`):

| Endpoint | Chức năng |
|---|---|
| `POST /users` | Tạo guest user |
| `GET /users/:id` | Lấy hồ sơ + lịch sử 20 ván |
| `GET /leaderboard` | Top 20 RP + rank cá nhân |
| `POST /matches/save` | Lưu kết quả ván (chỉ game-server gọi, bảo vệ bằng shared secret) |
| `GET /matches/history` | Lịch sử ván đấu |
| `GET /words/lookup` | Tra từ điển cache-first (Free Dictionary API + Groq AI dịch VI) |

**4 module logic**:
- `rank-system.ts` — 7 hạng × 4 cấp, bảng RP cố định (+30/+15/+5/−5/−15)
- `validation.ts` — Validate tên, avatar, từ, mã phòng, mode, participants
- `chat-moderation.ts` — Lọc từ khóa cấm, chặn giả mạo tên
- `dictionary.ts` — Cache-first lookup + rate limiter + AI translate

---

### Phase 2: Game Server (Bun + Socket.IO)

**Project riêng** tại `mini-services/game-server/` (port 3003):

| Module | Chức năng |
|---|---|
| `game.ts` | Core: lượt chơi, validate từ (nối chữ cuối, không lặp, có trong wordlist), 3 mạng, 3 hint, elimination, tính placement |
| `matchmaking.ts` | Solo Rank queue (15s timeout, bù bot), Vocab Practice (1 người + 4 bot) |
| `room.ts` | Custom Room: tạo mã 6 ký tự, join, start (host only), bù bot |
| `bot.ts` | Bot AI: chọn từ từ common wordlist, timing ngẫu nhiên 1.5-5s, 5% fail rate |
| `chat.ts` | Lọc chat global + room |
| `words.ts` | Load 370K từ (`words.txt`) + 10K từ phổ biến (`words-common.txt`) vào memory Set |
| `index.ts` | Socket.IO server, xử lý tất cả events, lưu kết quả ván về backend với retry |

**Socket.IO Events** (đúng spec mục 7.2):
- Client→Server: `queue:join`, `room:create`, `room:join`, `room:start`, `word:submit`, `hint:request`, `chat:send`
- Server→Client: `match:start`, `turn:start`, `word:accepted`, `life:lost`, `hint:reveal`, `player:eliminated`, `match:end`, `chat:message`

---

### Phase 3: Frontend — Components & State

**Zustand store** (`src/stores/wordChainStore.ts`):
- Quản lý 9 screen states, socket connection, user profile, game state, chat
- Guest ID persistence qua `localStorage` key `wordchain:dbId`

**15 React components mới**:

| Component | Mô tả |
|---|---|
| `LoginScreen` | Nhập tên + chọn emoji avatar (29 emoji whitelist) |
| `LobbyScreen` | 3 mode cards (Solo Rank / Phòng riêng / Học từ mới) + leaderboard + chat |
| `QueueScreen` | Spinner chờ ghép trận Solo Rank |
| `GameScreen` | Ván đấu: player bar, timer đếm ngược, chữ cần nối, input, hints, chain display, chat room |
| `ResultsScreen` | Kết quả: placement, RP delta, recap chuỗi từ |
| `ReadingScreen` | 3 đoạn văn tiếng Anh, mỗi từ clickable tra từ điển |
| `ProfileScreen` | Rank card, stats grid, top 20 leaderboard, lịch sử 20 ván |
| `CustomRoomScreen` | Tabs tạo/vào phòng riêng bằng mã 6 ký tự |
| `CustomLobbyScreen` | Phòng chờ: mã phòng, danh sách người chơi, nút Start (host only) |
| `NavBar` | Sub-navigation 4 mục, tự ẩn khi đang chơi (FR-16) |
| `RankBadge` | Huy hiệu rank gradient + progress bar |
| `ChatPanel` | Chat 2 kênh (global/room) với message bubbles |
| `WordChainDisplay` | Chuỗi từ nối nhau với badge chữ liên kết |
| `GameTimer` | Đếm ngược 10s/15s, đỏ pulse khi ≤3s |
| `HoverableText` + `WordPopup` | Dictionary: click từ → popup 4 trạng thái (loading/success/notfound/error) |

---

### Phase 4: Integration Points (code cũ)

Chỉ **4 file** hiện có bị sửa, tổng **~20 dòng thêm**, không xóa gì:

| File | Thay đổi |
|---|---|
| `server/src/index.ts` | +2 dòng: import + `app.use('/api/wordchain', wordchainRouter)` |
| `server/src/db/migrate.ts` | +3 dòng: chạy thêm `002_wordchain.sql` |
| `src/App.tsx` | +2 dòng: import + `<Route path="/word-chain">` |
| `src/components/Sidebar.tsx` | +9 dòng: thêm item "Nối Từ" với link icon |
| `vite.config.ts` | +5 dòng: proxy `/socket.io` → port 3003 |

---

### Phase 5: Dependencies & Verification

**Dependencies mới** (frontend):
- `zustand` 5.0.14 — state management
- `socket.io-client` 4.8.3 — WebSocket client
- `@paralleldrive/cuid2` 3.3.0 — sinh Guest ID

**TypeScript checks:**
- ✅ Frontend `npx tsc --noEmit` — PASS
- ✅ Server `npx tsc --noEmit` — PASS

---

## 3. Cách khởi chạy

```bash
# 1. Cài dependencies game-server (1 lần)
cd mini-services/game-server
bun install

# 2. Chạy 3 service (3 terminal riêng)
# Terminal 1 — Frontend
pnpm run dev                    # → http://localhost:5173

# Terminal 2 — Backend Express
cd server && npm run dev         # → http://localhost:3001

# Terminal 3 — Game Server
cd mini-services/game-server && bun run dev  # → port 3003
```

**Truy cập:** http://localhost:5173 → Click "Nối Từ" ở sidebar → Tạo hồ sơ → Chơi!

---

## 4. Cấu hình cần thiết

### Biến môi trường mới (`server/.env`)
```env
WORDCHAIN_DICTIONARY_RATE_LIMIT=30
WORDCHAIN_AI_TRANSLATE_PROVIDER=groq
WORDCHAIN_MATCHES_SAVE_SECRET=<tạo-chuỗi-bí-mật-thật>
```

### Biến môi trường game-server (`mini-services/game-server/.env`)
```env
GAME_SERVER_PORT=3003
BACKEND_INTERNAL_URL=http://localhost:3001
WORDCHAIN_MATCHES_SAVE_SECRET=<cùng-chuỗi-bí-mật-với-server>
```

> ⚠️ **Quan trọng:** `WORDCHAIN_MATCHES_SAVE_SECRET` phải **giống nhau** ở cả 2 file `.env`

---

## 5. Yêu cầu hệ thống

| Thành phần | Yêu cầu |
|---|---|
| Node.js | 22.5.1+ (đã có) |
| Bun | 1.3.x+ (cần cài nếu chưa có — https://bun.sh) |
| PostgreSQL | Đang chạy (migration tự tạo 5 bảng mới) |
| Groq API Key | Đã có trong `server/.env` (dùng chung cho AI dịch VI) |

---

## 6. Rollback Plan

Vì kiến trúc additive-only, rollback rất đơn giản:

1. **Comment 1 dòng** `app.use('/api/wordchain', wordchainRouter)` trong `server/src/index.ts`
2. **Xóa item "Nối Từ"** khỏi `NAV_ITEMS` trong `Sidebar.tsx`
3. **Dừng** tiến trình game-server
4. **Không cần** rollback DB (bảng mới không ảnh hưởng code cũ)

---

## 7. Mục chưa hoàn thành (cần test thủ công)

- [ ] Chạy regression checklist (spec mục 12.3): pipeline luyện gõ cũ vẫn hoạt động
- [ ] E2E: chơi 1 ván Solo Rank đầy đủ (matchmaking → chơi → kết quả → RP cập nhật)
- [ ] E2E: Custom Room (tạo → vào bằng mã → chơi)
- [ ] E2E: Vocab Practice (1 người + 4 bot)
- [ ] E2E: hover/click từ → popup từ điển EN + VI
- [ ] E2E: chat global + room
- [ ] Đổi `WORDCHAIN_MATCHES_SAVE_SECRET` thành chuỗi bí mật thật
