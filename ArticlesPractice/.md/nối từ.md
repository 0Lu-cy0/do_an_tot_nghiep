# PROJECT.md — Nối Từ & Học Từ Mới

> File ngữ cảnh cố định cho AI. Dán file này vào đầu mỗi phiên làm việc.

## 1. Mục tiêu sản phẩm

Web app chơi game Nối Từ (Word Chain) multiplayer realtime, kết hợp học từ mới tiếng Anh: mỗi từ trong ván đấu có thể hover để tra nghĩa (EN + VI), có hệ thống rank/level để giữ chân người chơi, chat cộng đồng, và chế độ luyện tập không áp lực rank.

## 2. Đối tượng người dùng

Người học tiếng Việt (học sinh, người muốn mở rộng vốn từ tiếng Anh) + người chơi game giải trí. UI tiếng Việt, từ điển tiếng Anh.

## 3. Tính năng chính

- **3 chế độ chơi**: Solo Rank (tính RP), Tạo phòng (custom, mời bạn bè qua mã), Học từ mới (vocab practice, không rank, 15s/lượt)
- **Gameplay Nối Từ**: tối đa 5 người/phòng (bot lấp chỗ trống), 3 mạng/ván, 10s/lượt (15s vocab), hint 3 lần/ván
- **Hệ thống Rank/RP**: 7 hạng (Đồng → Thách Đấu) × 4 cấp (IV→I), 100 RP/cấp, bảng RP theo thứ hạng
- **Word Hover Dictionary**: hover/tap vào bất kỳ từ tiếng Anh nào → popup nghĩa (EN + AI dịch VI + IPA + audio + ví dụ)
- **Chat**: global (toàn server) + room (trong phòng chơi), có moderation (lọc từ khóa, validate tên hiển thị)
- **Hồ sơ cá nhân**: rank + RP progress bar, stats (ván thắng, chuỗi dài nhất, tổng từ đã nối), lịch sử 20 ván gần nhất
- **Bảng xếp hạng**: top 20 theo RP, hiển thị hạng cá nhân toàn cầu
- **Luyện đọc**: 3 đoạn văn tiếng Anh mẫu, mỗi từ hoverable để tra nghĩa
- **NavBar**: điều hướng giữa Sảnh chờ / Luyện đọc / Phòng riêng / Hồ sơ

## 4. Tech Stack

| Layer | Công nghệ | Phiên bản |
|---|---|---|
| Frontend framework | Next.js (App Router) | 16.1.x |
| Ngôn ngữ | TypeScript | 5.x |
| UI library | React | 19.x |
| Styling | Tailwind CSS | 4.x (PostCSS plugin) |
| Component library | shadcn/ui (New York style) + Lucide icons | — |
| State management | Zustand (client) + TanStack Query (server, sẵn sàng) | — |
| Backend (API routes) | Next.js API Routes (Node.js runtime) | — |
| Backend (realtime game) | Socket.IO mini-service (port 3003) | socket.io 4.8.x |
| Database ORM | Prisma Client | 6.11.x |
| Database | SQLite | qua Prisma |
| Dictionary API | Free Dictionary API (dictionaryapi.dev) + z-ai-web-dev-sdk (AI dịch VI) | — |
| Reverse proxy | Caddy (port 81) | 2.8.x |
| Runtime | Bun | 1.3.x |
| Linting | ESLint + eslint-config-next | — |

**Lưu ý kiến trúc**: SQLite (không PostgreSQL) vì sandbox single-instance. Schema có thể migrate sang PostgreSQL sau — chỉ cần đổi `provider` trong Prisma.

## 5. Cấu trúc thư mục (code thật)

```
/home/z/my-project/
├── package.json                    # Next.js project + scripts (dev/lint/db:push)
├── next.config.ts
├── tsconfig.json
├── tailwind.config.ts
├── eslint.config.mjs
├── postcss.config.mjs
├── components.json                 # shadcn/ui config
├── Caddyfile                       # gateway :81 → :3000 + ?XTransformPort=:PORT
├── .env                            # DATABASE_URL=file:./db/custom.db
├── dev.log                         # Next.js dev server log
├── worklog.md                      # multi-agent work log (append-only)
│
├── prisma/
│   └── schema.prisma               # User, Match, MatchParticipant, WordDefinition, UserVocabulary
│
├── db/
│   └── custom.db                   # SQLite database file
│
├── src/
│   ├── app/
│   │   ├── layout.tsx              # root layout
│   │   ├── page.tsx                # main router (renders 8 screens based on Zustand `screen` state)
│   │   ├── globals.css             # Tailwind + word-popup CSS
│   │   └── api/
│   │       ├── route.ts            # health check
│   │       ├── users/route.ts      # POST login/register + GET profile (id query)
│   │       ├── leaderboard/route.ts # GET top users by RP + my rank
│   │       ├── matches/save/route.ts # POST save match result (called by game-server)
│   │       └── words/lookup/route.ts # GET word definition (cache + Free Dict API + AI translate)
│   │
│   ├── components/
│   │   ├── game/                   # game-specific UI (13 files)
│   │   │   ├── LoginScreen.tsx
│   │   │   ├── LobbyScreen.tsx     # 3 game modes + rank card + leaderboard + global chat
│   │   │   ├── QueueScreen.tsx
│   │   │   ├── GameScreen.tsx      # 3 lives + hint + room chat + word chain
│   │   │   ├── ResultsScreen.tsx   # RP before/delta/after + word chain recap
│   │   │   ├── ReadingScreen.tsx   # 3 sample passages with HoverableText
│   │   │   ├── ProfileScreen.tsx   # rank + stats + match history
│   │   │   ├── CustomRoomScreen.tsx # create/join with code
│   │   │   ├── CustomLobbyScreen.tsx # waiting room with code + start button
│   │   │   ├── ScoreHeader.tsx     # sticky top: avatar + name + rank + RP + global rank
│   │   │   ├── NavBar.tsx          # nav: Sảnh chờ / Luyện đọc / Phòng riêng / Hồ sơ
│   │   │   ├── ChatPanel.tsx       # chat (global or room channel)
│   │   │   └── RankBadge.tsx       # RankBadge + RpProgressBar components
│   │   │
│   │   ├── dictionary/             # Word Hover Dictionary (3 files)
│   │   │   ├── HoverableText.tsx   # splits paragraph into hoverable word tokens
│   │   │   ├── WordHover.tsx       # wraps single word with hover/tap behavior + popup
│   │   │   └── WordPopup.tsx       # popup with 4 states: loading/success/notfound/error
│   │   │
│   │   └── ui/                     # shadcn/ui (48 components, not modified)
│   │
│   ├── hooks/
│   │   ├── use-game-socket.ts      # Socket.IO singleton client + event handlers
│   │   ├── use-mobile.ts           # shadcn helper
│   │   └── use-toast.ts            # shadcn helper
│   │
│   └── lib/
│       ├── db.ts                   # Prisma Client singleton
│       ├── utils.ts                # shadcn cn() helper
│       ├── game-types.ts           # shared types (Player, GameState, ChatMessage, events)
│       ├── game-store.ts           # Zustand store (user, screen, match, customRoom, chat)
│       ├── rank-system.ts          # 7 tiers × 4 levels, RP computation, TIER_COLORS
│       ├── chat-moderation.ts      # filterMessage() + validateDisplayName()
│       ├── dictionary.ts           # server-only: lookupCached + lookupWord + rate limit
│       └── dictionary-types.ts     # WordLookupResult type + POS_LABELS_VI
│
├── mini-services/
│   └── game-server/                # Socket.IO server (port 3003)
│       ├── package.json            # socket.io 4.8.1, bun --hot index.ts
│       ├── index.ts                # main: matchmaking, custom rooms, turn flow, chat
│       ├── game.ts                 # 3 lives, validateWord, botPickWord, generateHints, RP table
│       ├── types.ts                # shared types (mirrors src/lib/game-types.ts)
│       ├── dictionary.ts           # loads words.txt + words-common.txt into Set
│       ├── chatModeration.ts       # server copy of chat-moderation.ts
│       ├── words.txt               # 248k English words (lowercase, 2-10 chars)
│       └── words-common.txt        # 7.6k common English words (for bot preference)
│
├── scripts/
│   ├── package.json                # socket.io-client (for auto-player)
│   ├── auto-player.mjs             # Node.js bot that plays as real player (for testing)
│   ├── check-db.mjs                # print users + matches
│   ├── check-words.mjs             # print cached WordDefinition rows
│   ├── check-final.mjs             # comprehensive DB check
│   └── reset-db.mjs                # delete all data
│
├── download/                       # user-facing deliverables (screenshots)
│   ├── prd-lobby.png
│   ├── prd-results.png
│   ├── prd-profile.png
│   ├── prd-custom-lobby.png
│   ├── navbar-lobby.png
│   ├── navbar-mobile.png
│   ├── word-popup-*.png
│   └── game-*.png
│
└── .zscripts/                      # dev environment scripts (managed by sandbox)
    ├── dev.sh                      # main dev script (Next.js + mini-services)
    ├── dev.pid
    ├── dev.log
    └── mini-service-game-server.log
```

## 6. Coding Convention

- **TypeScript throughout**, strict mode, ES modules
- **File naming**: `PascalCase.tsx` cho components, `camelCase.ts` cho lib/hooks, `kebab-case.route.ts` cho API routes
- **Components**: function components + hooks, `'use client'` directive cho client components, `'use server'` cho server actions
- **State**: Zustand store (`src/lib/game-store.ts`) cho global state, dùng `useGameStore.getState()` trong socket callbacks (tránh stale closure)
- **Server-only code**: `import 'server-only'` ở đầu `dictionary.ts` (chạy trên Node.js runtime, không Edge)
- **Socket.IO events**: typed qua `ClientToServerEvents` + `ServerToClientEvents` interfaces, mirror giữa `mini-services/game-server/types.ts` và `src/lib/game-types.ts`
- **Prisma**: schema ở `prisma/schema.prisma`, db client qua `import { db } from '@/lib/db'`
- **Styling**: Tailwind CSS 4 với shadcn/ui components, không dùng indigo/blue (theo skill spec), emerald là primary color
- **Path alias**: `@/` = `src/`
- **Lint rule đặc biệt**: KHÔNG `setState` trong `useEffect` body trực tiếp (dùng `useSyncExternalStore` cho mount checks, hoặc `key={word}` để remount component)

## 7. Trạng thái hiện tại

### Đã xong (verified với Agent Browser)

- ✅ **Login + Lobby**: đăng nhập, chọn nhân vật emoji, leaderboard, chat chung
- ✅ **Solo Rank**: matchmaking, 3 lives, 10s timer, bot AI, hint, RP scoring
- ✅ **Custom Room**: tạo/join với mã 6 ký tự, host start, không tính RP
- ✅ **Vocab Practice**: 15s/lượt, không tính RP
- ✅ **Word Hover Dictionary**: hover/tap → popup (EN def + AI dịch VI + IPA + audio + example), cache DB, rate limit
- ✅ **Chat**: global + room, moderation (lọc từ khóa, validate tên)
- ✅ **Rank/RP**: 7 tiers × 4 levels, progress bar, streak tracking
- ✅ **Profile**: rank, stats, 20 match history gần nhất
- ✅ **Results**: RP before/delta/after, word chain recap, placement
- ✅ **NavBar**: 4 mục điều hướng, ẩn khi đang chơi
- ✅ **Reading**: 3 đoạn văn mẫu với HoverableText
- ✅ ESLint sạch, 3 services chạy (Next.js 3000, game-server 3003, Caddy 81)

### Chưa làm (out of scope v1)

- ❌ Flashcard cá nhân / ôn tập từ vựng (có `UserVocabulary` table sẵn, chưa có UI)
- ❌ Cửa hàng trang phục/avatar
- ❌ Đa ngôn ngữ (UI chỉ tiếng Việt)
- ❌ Thành tích/huy hiệu nâng cao, title trong chat
- ❌ Hệ thống tài khoản thật (email/password, OAuth) — đang dùng guest token qua localStorage
- ❌ Đồng bộ dữ liệu giữa thiết bị (cần auth)
- ❌ PWA / offline
- ❌ Dark mode (UI hardcode light theme)

## 8. Quyết định quan trọng đã chốt

- **3 mạng/ván** (không phải "loại ngay lượt đó"): mất 1 mạng/lần sai luật, retry cùng player với timer mới, loại khi hết 3 mạng
- **Từ điển tiếng Anh** (không VI): UI tiếng Việt nhưng game chơi nối từ tiếng Anh, tra nghĩa qua Free Dictionary API + AI dịch VI
- **KHÔNG lemmatization** (spec 4.3 v2): tra thẳng từ đúng như xuất hiện ("running" stays "running"), cache theo raw word form
- **RP table**: #1 +30, #2 +15, #3 +5, #4 -5, #5 -15 (không ELO phức tạp), RP floor = 0
- **Hints**: 3 lần/ván, không phạt (không trừ mạng/RP), hiện 2 từ hợp lệ
- **Vocab Practice**: 1 người + 4 bot, 15s/lượt, không tính RP
- **Custom Room**: host-only start, không tính RP, bot lấp chỗ trống khi start
- **Guest identity**: localStorage `wordchain:dbId` (cuid), không auth thật
- **MVP không gồm**: cửa hàng, flashcard, đa ngôn ngữ, title trong chat, PWA, dark mode
- **Cache bypass rate limit**: cached words trả về ngay không cần rate limit, chỉ rate limit khi cache miss
- **Game-server là mini-service tách rời** (port 3003), không nhúng vào Next.js — giao tiếp qua Socket.IO qua Caddy gateway với `?XTransformPort=3003`

## 9. Câu hỏi/vấn đề còn mở

- **Bảng RP có nên dùng ELO?** Hiện tại cố định (+30/+15/+5/-5/-15), không tính chênh lệch rank giữa người chơi. Có thể thêm ELO sau nếu cần.
- **Mạng có cộng lại không?** Hiện tại KHÔNG (giảm dần đến hết ván). Có thể cân nhắc thưởng +1 mạng mỗi 5 từ đúng streak.
- **Từ điển VI riêng?** Hiện tại AI dịch VI mỗi từ mới (cache permanent). Có thể thay bằng dataset Anh-Việt tĩnh nếu muốn giảm chi phí AI.
- **PWA + Dark mode**: chưa làm, cần spec riêng
- **Hệ thống tài khoản**: chưa có, cần spec riêng (email/OAuth)
- **Flashcard UI**: có table `UserVocabulary` sẵn nhưng chưa có screen ôn tập
- **Pre-warm cache**: chưa có script pre-cache top 1000 từ phổ biến

## 10. Lệnh chạy dự án

```bash
# Cài đặt dependencies
cd /home/z/my-project
bun install

# Chạy development (Next.js port 3000 + game-server port 3003)
bun run dev                    # Next.js
# Game-server tự start qua .zscripts/dev.sh, hoặc:
cd mini-services/game-server && bun run dev

# Lint
bun run lint

# Database
bun run db:push                # push schema to SQLite
bun run db:generate            # regenerate Prisma Client
bun run db:migrate             # create migration
bun run db:reset               # reset database

# Build production (KHÔNG dùng trong sandbox — dùng `bun run dev`)
bun run build
bun run start

# Truy cập app
# Mở browser tại http://localhost:81 (qua Caddy gateway)
# Hoặc http://localhost:3000 (Next.js trực tiếp, nhưng Socket.IO sẽ không hoạt động)

# Test scripts (trong scripts/)
node scripts/auto-player.mjs   # chạy bot test chơi thật
node scripts/check-db.mjs      # xem users + matches
node scripts/reset-db.mjs      # xóa toàn bộ data

# Restart game-server (nếu bị chết)
cd mini-services/game-server && (exec bun --hot index.ts) > /home/z/my-project/.zscripts/mini-service-game-server.log 2>&1 &
disown
```

**Lưu ý quan trọng**:
- Next.js tự restart qua `bun run dev` (HMR). KHÔNG cần restart khi sửa code frontend.
- Game-server (mini-service) cần restart thủ công khi sửa code backend game logic (dù `--hot` có sẵn nhưng đôi khi không pickup).
- Socket.IO client kết nối qua Caddy: `io('/?XTransformPort=3003')` — KHÔNG dùng `http://localhost:3003` trực tiếp.
- Database SQLite tại `db/custom.db` — xóa file này để reset hoàn toàn.
