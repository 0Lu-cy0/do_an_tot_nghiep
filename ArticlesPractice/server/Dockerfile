# ============================================================
# ArticlesPractice — Dockerfile đa giai đoạn (FE + BE một image)
# Vị trí: ArticlesPractice/server/Dockerfile
# Build context: thư mục ArticlesPractice/ (Railway: Root Directory =
# ArticlesPractice, Dockerfile Path = server/Dockerfile).
# Từ 2026-11-12: image đóng gói CẢ frontend (stage fe) để server tự
# phục vụ giao diện trên cùng origin (public/ cạnh dist/ — xem khối
# "Frontend tĩnh" trong server/src/index.ts). Trước đó context chỉ là
# server/ và FE sống riêng trên Vercel.
# Lệnh build thật: FE `pnpm build` (tsc -b && vite build);
# BE `npm run build` (tsc + copy-sql) rồi `node dist/index.js`.
# Server đọc cổng từ biến PORT (Railway tự cấp).
# ============================================================

# ---------- Stage fe: build frontend ----------
FROM node:20-bookworm-slim AS fe
WORKDIR /fe
RUN corepack enable && corepack prepare pnpm@9.15.0 --activate
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
COPY index.html vite.config.ts tsconfig.json tsconfig.app.json tsconfig.node.json postcss.config.js tailwind.config.js ./
COPY public ./public
COPY src ./src
RUN pnpm build

# ---------- Stage build: build backend ----------
FROM node:20-bookworm-slim AS build
WORKDIR /app
# Công cụ build dự phòng cho module native (argon2) nếu không có prebuild
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*
COPY server/package.json server/package-lock.json ./
RUN npm ci
COPY server/tsconfig.json server/tsconfig.build.json ./
COPY server/src ./src
COPY server/scripts ./scripts
# tsc + copy-sql.mjs: file .sql migration được chép vào dist/db/ — bắt buộc phải có khi chạy
RUN npm run build \
  && npm prune --omit=dev

# ---------- Stage runtime ----------
FROM node:20-bookworm-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app
# ffmpeg: pipeline tách/nén audio | yt-dlp: tạo bài từ URL video
# aria2: trình tải ngoài ĐA KẾT NỐI cho yt-dlp (--downloader aria2c) —
# YouTube bóp tốc độ tải media theo từng kết nối với IP máy chủ nên
# trình tải tích hợp đơn kết nối bò vô hạn với file lớn (vá đợt 2,
# 2026-10-26). downloader.ts tự kiểm tra aria2c lúc chạy và rơi về
# trình tải tích hợp khi vắng mặt, nên thiếu gói này không làm hỏng
# tính năng — chỉ mất lợi thế tốc độ.
# yt-dlp[default]: kèm gói yt-dlp-ejs — bắt buộc để yt-dlp giải JS challenge
# của YouTube bằng JS runtime (mục Dependencies trong tài liệu yt-dlp)
# yt-dlp[...,curl-cffi]: extra curl-cffi cấp impersonate target cho các
# extractor cần đóng giả trình duyệt (TikTok) — thiếu nó extractor báo
# "no impersonate target is available" và bị trang anti-bot chặn
# (kiểm chứng live 2026-10-23, job 01364de1)
# python3 + psycopg: để chạy scripts/load-dictionary.py NGAY TRONG container
# fonts-dejavu-core: font DejaVu Sans (có đủ tiếng Việt) cho export PDF
# phía server (services/articleExport.ts dò font này đầu tiên; thiếu
# font tiếng Việt thì export PDF báo EXPORT_FONT_UNAVAILABLE)
RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg aria2 python3 python3-pip ca-certificates fonts-dejavu-core \
  && pip3 install --no-cache-dir --break-system-packages "psycopg[binary]" "yt-dlp[default,curl-cffi]" \
  && rm -rf /var/lib/apt/lists/*
# Kiểm chứng aria2c chạy được ngay tại build (như deno --version bên dưới)
RUN aria2c --version
# Deno: JS runtime cho yt-dlp — Node 20 trong image KHÔNG đạt yêu cầu của
# bộ giải JS challenge yt-dlp-ejs (cần Deno ≥2.3 hoặc Node ≥22; kiểm chứng
# live 2026-10-23: --js-runtimes node báo "n challenge solving failed",
# yt-dlp chỉ lấy được ảnh, không có format media). Deno là runtime yt-dlp
# khuyến nghị mặc định. Ghim phiên bản qua image bin-* chính thức và chạy
# thử ngay tại build để log build chứng minh binary hoạt động.
COPY --from=denoland/deno:bin-2.9.8 /deno /usr/local/bin/deno
RUN deno --version
COPY --from=build /app/dist ./dist
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/package.json ./package.json
# Bản build frontend — server tự phục vụ ở public/ (cạnh dist/)
COPY --from=fe /fe/dist ./public
# Loader + file dữ liệu từ điển (dictionary.jsonl ~7,9 MB + word-forms.json ~3,6 MB)
COPY server/scripts/load-dictionary.py ./scripts/load-dictionary.py
COPY server/data ./data
# Thư mục tạm cho pipeline upload/xử lý audio — tiến trình chạy bằng user node phải ghi được
RUN mkdir -p temp && chown -R node:node /app
USER node
EXPOSE 3001
CMD ["node", "dist/index.js"]
