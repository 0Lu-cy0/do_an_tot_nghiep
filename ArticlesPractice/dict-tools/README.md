# dict-tools — service TẠM cho đợt mở rộng từ điển (Đội 14, 2026-10-24)

Service tạm chạy **bên trong Render** để thực thi các khâu của đợt mở rộng
từ điển cần ở gần production:

- VM của Muse không nối thẳng được PostgreSQL production (proxy gãy ở
  bắt tay TLS — xem `NEON-MIGRATION-RUNBOOK.md`).
- Tầng AI lấp nghĩa Việt dùng `GEMINI_API_KEY` **đang nằm trong env của
  Render** — khoá được cấp cho service này qua chính cơ chế env của
  Render, không sao chép ra ngoài, không ghi vào repo/file/log.

## Thành phần

| File | Vai trò |
|---|---|
| `dict_tool_service.py` | HTTP service (stdlib + psycopg): `/fill-chunk` lấp gloss Việt qua Gemini theo batch 25 (parse nghiêm, backoff 429); `/jobs/load` chạy loader; `/jobs/qc` chạy QC Q1–Q5; `/jobs/aifill-backup` + `/jobs/aifill-apply` sao lưu + UPDATE ai_fill trong 1 giao dịch; `/jobs/words-sample` đọc mẫu kiểm chứng. Mọi endpoint (trừ `/healthz`) cần `Authorization: Bearer <TOOL_TOKEN>`. |
| `load_dictionary.py` | Bản sao **nguyên vẹn** của `server/scripts/load-dictionary.py` (sha256 `cbd2f1e292e3bfe0dfda94a2877ca0222ed4a6e84b6b563aadc699375f289b9b`) để service tạm tự chạy khâu nạp mà không cần rootDir của backend. |
| `requirements.txt` | `psycopg[binary]` — chỉ cho khâu DB. |

## Vận hành

- Env cần: `TOOL_TOKEN` (tự sinh, giữ bí mật), `GEMINI_API_KEY` +
  `GEMINI_MODEL` (cấp qua env Render từ backend), `PG_*` nội bộ của
  backend (cho loader/QC/UPDATE).
- Service được **xoá khỏi Render ngay khi đợt việc kết thúc**; thư mục
  này giữ lại trong repo làm dấu vết công cụ của đợt mở rộng (cùng vị trí
  lưu trữ với `server/data/` của đợt nạp gốc).
