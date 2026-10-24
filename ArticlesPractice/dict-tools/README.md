# dict-tools — service TẠM cho các đợt dữ liệu từ điển ArticlesPractice

Đợt 1 (Đội 14, 2026-10-24): mở rộng từ điển. Đợt 2 (2026-10-24): áp bằng
chứng CEFR + lớp thẻ kỳ thi — service cộng các endpoint `/jobs/evidence-*`
và `/jobs/tags-apply` chạy nguyên vẹn hai script trong `data-pipeline/`
(xem mục "Đợt 2" ở cuối file).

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

## Đợt 2 — Áp bằng chứng CEFR + lớp thẻ kỳ thi (2026-10-24)

| Thành phần | Vai trò |
|---|---|
| `data-pipeline/supplementary-sources/scripts/apply_evidence.py` | Áp luật bằng chứng Pha ĐO: `--mark-suggested` đặt cờ `cefr_suggested` cho 6.798 từ mở rộng; `--apply` áp 71 thay đổi từ `evidence-apply/evidence-changes.jsonl` (backup vào `dict_backup_20261024_evidence` trước khi UPDATE, idempotent). Bản sao nguyên vẹn từ workspace nghiên cứu (sha256 `84e46b5b…`). |
| `data-pipeline/supplementary-sources/scripts/load_word_tags.py` | Nạp 4 thẻ (cambridge/business/academic/ielts) vào `word_tags` từ `extracted/` (INSERT ON CONFLICT DO NOTHING). Bản sao nguyên vẹn (sha256 `f37d0b98…`). |
| `data-pipeline/` (còn lại) | Dữ liệu đầu vào tối thiểu giữ đúng cấu trúc đường dẫn tương đối mà hai script kỳ vọng: `supplementary-sources/extracted/` (8 file nguồn thẻ/bằng chứng), `supplementary-sources/evidence-apply/`, `expansion/` (+ `team14/`), `full/dictionary.qc.jsonl`. |

Endpoint mới (cùng cơ chế Bearer `TOOL_TOKEN`, chạy async — theo dõi qua
`GET /jobs/pipeline-status`):

- `POST /jobs/evidence-mark-suggested` → `apply_evidence.py --mark-suggested`
- `POST /jobs/evidence-apply` → `apply_evidence.py --apply`
- `POST /jobs/tags-apply` → `load_word_tags.py --apply`

Lưu ý vận hành: `load_word_tags.py` nạp loader qua đường dẫn tuyệt đối
`~/workspace/do_an_tot_nghiep_local/.../load-dictionary.py`; service dựng
HOME giả trong `JOB_DIR/fakehome` trỏ tới chính bản sao `load_dictionary.py`
của dict-tools (byte-identical với bản ở `server/scripts/`) nên script chạy
y hệt bản đã kiểm chứng trên PG scratch mà không sửa một dòng logic nào.
