# ============================================================
# Backend ArticlesPractice — Dockerfile đa giai đoạn
# Vị trí: ArticlesPractice/server/Dockerfile
# Build context: thư mục server/ (Render: dockerContext = ArticlesPractice/server)
# Lệnh build thật của dự án (server/package.json):
#   build: tsc -p tsconfig.build.json && node scripts/copy-sql.mjs
#   start: node dist/index.js
# Server đọc cổng từ biến PORT (Render tự cấp) — không khoá cứng 3001.
# ============================================================

# ---------- Stage 1: build ----------
FROM node:20-bookworm-slim AS build
WORKDIR /app
# Công cụ build dự phòng cho module native (argon2) nếu không có prebuild
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
COPY scripts ./scripts
# tsc + copy-sql.mjs: file .sql migration được chép vào dist/db/ — bắt buộc phải có khi chạy
RUN npm run build \
  && npm prune --omit=dev

# ---------- Stage 2: runtime ----------
FROM node:20-bookworm-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app
# ffmpeg: pipeline tách/nén audio | yt-dlp: tạo bài từ URL video
# yt-dlp[default]: kèm gói yt-dlp-ejs — bắt buộc để yt-dlp giải JS challenge
#   của YouTube bằng JS runtime (mục Dependencies trong tài liệu yt-dlp)
# python3 + psycopg: để chạy scripts/load-dictionary.py NGAY TRONG container
#   (Render Shell: python3 scripts/load-dictionary.py)
RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg python3 python3-pip ca-certificates \
  && pip3 install --no-cache-dir --break-system-packages "psycopg[binary]" "yt-dlp[default]" \
  && rm -rf /var/lib/apt/lists/*
COPY --from=build /app/dist ./dist
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/package.json ./package.json
# Loader + file dữ liệu từ điển (dictionary.jsonl ~7,9 MB + word-forms.json ~3,6 MB)
COPY scripts/load-dictionary.py ./scripts/load-dictionary.py
COPY data ./data
# Thư mục tạm cho pipeline upload/xử lý audio — tiến trình chạy bằng user node phải ghi được
RUN mkdir -p temp && chown -R node:node /app
USER node
EXPOSE 3001
CMD ["node", "dist/index.js"]
