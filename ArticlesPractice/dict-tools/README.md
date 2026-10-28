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
- `POST /jobs/ngsl-tags-apply` → `load_ngsl_nawl_tags.py --apply` (đợt băng tần suất NGSL/NAWL 2026-10-28: thẻ `ngsl`/`ngsl-1..5`/`nawl`; loader tự tạo backup `dict_backup_20261028_wordtags_ngsl` trước khi ghi; dữ liệu đầu vào `extracted/ngsl-1.2.jsonl` + `extracted/nawl-1.2.jsonl`)

Lưu ý vận hành: `load_word_tags.py` nạp loader qua đường dẫn tuyệt đối
`~/workspace/do_an_tot_nghiep_local/.../load-dictionary.py`; service dựng
HOME giả trong `JOB_DIR/fakehome` trỏ tới chính bản sao `load_dictionary.py`
của dict-tools (byte-identical với bản ở `server/scripts/`) nên script chạy
y hệt bản đã kiểm chứng trên PG scratch mà không sửa một dòng logic nào.

## Đợt 3 — Vá cờ `cefr_suggested` + 2 gloss lệch sau crawl FVDP (2026-10-25)

Bối cảnh: loader (`load_dictionary.py`, giống bản ở `server/scripts/`)
không ghi cột `cefr_suggested`, nên ~64,5 nghìn từ của đợt crawl FVDP
mang cờ `false` dù cấp là gợi ý — làm sai lệch mọi thống kê theo rổ cấp
chuẩn. Đợt này bổ sung vào `dict_tool_service.py`:

| Endpoint | Vai trò |
|---|---|
| `POST /jobs/suggested-count` | Đếm chỉ-đọc: từ của manifest gửi lên có bao nhiêu tồn tại / đã `true` / chưa `true` / không tồn tại. |
| `POST /jobs/suggested-backup` | Sao lưu `(word, cefr_level, cefr_suggested, level_inherited)` vào `dict_backup_20251025_suggested` trước khi UPDATE. |
| `POST /jobs/suggested-apply` | `UPDATE ... SET cefr_suggested = true WHERE word = ANY(...) AND cefr_suggested IS NOT TRUE` trong 1 giao dịch, kèm đếm đối soát; idempotent (chạy lại trả `updated = 0`). Chỉ đặt cờ cho từ trong danh sách gửi lên (manifest `ALL_suggested_words.json` của pha đo FVDP). |
| `POST /jobs/glossfix-backup` | Sao lưu nguyên `definitions` vào `dict_backup_20251025_glossfix`. |
| `POST /jobs/glossfix-apply` | Sửa gloss có chủ đích theo từng fix `{word, pos, meaning_en, expect_vi, new_vi}`: khớp đúng định nghĩa theo pos + nội dung Anh và chỉ thay khi gloss hiện tại đúng như kỳ vọng (chốt chặn chống sửa nhầm). |

`POST /jobs/qc` cộng thêm `q6_by_level_suggested` + `suggested_totals`
để kiểm chứng phân bố cấp × cờ gợi ý trước/sau. Test tối thiểu cho logic
thuần (`_gloss_fix_one`, `_dedupe`): `test_dict_tool_service.py`.

Lưu ý sống còn: các từ "hold" sẽ được cron `fvdp-crawl-resume` nạp trong
những ngày tới vẫn mang cờ `false` khi vào (loader chưa ghi cột này);
sau khi crawl hoàn tất phải chạy lại `suggested-apply` theo manifest một
lượt cuối để đóng hết phần đó.

## Đợt 5 — Kiểm toán CEFR GĐ0 + vá rổ chuẩn GĐ1 (2026-10-26)

Bối cảnh: kiểm toán CEFR phát hiện rổ `cefr_suggested=false` phình từ 7.803
(bộ gốc kiểm chứng) lên 21.724 — 13.257 từ file sóng ghi gợi ý nhưng manifest
apply cuối không phủ nên ở production vẫn mang `false`. Bổ sung vào
`dict_tool_service.py` (mọi endpoint vẫn sau cổng Bearer `TOOL_TOKEN`):

| Endpoint | Vai trò |
|---|---|
| `POST /jobs/cefr-audit` | Chỉ đọc: phân bố `cefr_level × cefr_suggested × level_inherited`, đếm `cefr_basis` nếu cột đã có, mẫu từ cụ thể, và phân loại rổ `false` theo các tập đối chiếu VM gửi lên (`sets`: original / direct_trusted / L1 / allwaves) + xuất phần dư. |
| `POST /jobs/cefr-backup` | Sao lưu (word, cefr_level, cefr_suggested, level_inherited, cefr_basis) của TOÀN BỘ `word_definitions` vào `dict_backup_20261026_cefr` trước khi sửa. |
| `POST /jobs/cefr-gd1-apply` | 1 giao dịch: đặt `cefr_suggested=true` cho danh sách L1 đang chưa true + điền `cefr_basis` theo lô `{basis: [words]}` (chỉ dòng đang khác giá trị đích). Idempotent. KHÔNG đổi `cefr_level`. |
| `POST /jobs/cefr-gd1-restore` | Khôi phục `cefr_suggested` + `cefr_basis` từ bảng sao lưu cho mọi dòng đang lệch. |

Test logic thuần (`_cefr_classify`): `test_dict_tool_service.py` (16 test).
Khi dựng lại service đợt này PHẢI sao thêm env `PG_SSL` từ backend (Neon
bắt buộc TLS; các script dựng cũ tiền-Neon không có biến này).

## Đợt 6 — CEFR GĐ2: gán lại cấp cho từ thông dụng ngoài khung (2026-10-26)

Bối cảnh: kiểm toán CEFR mục 5 — GĐ2 gán lại `cefr_level` cho từ thông
dụng (hạng OpenSubtitles ≤ 20.000) thuộc các basis ngoài khung
(`efllex` / `freq_default` / `llm_suggested`) theo thang bằng chứng
khung theo loại từ → Oxford-exact → trần PET/FCE/business → LLM theo lô
đối chiếu dải tần suất + rà tay. Manifest thay đổi cuối: 2.185 từ
(`cefr-gd2-work/gd2_changes.jsonl` trong hồ sơ nghiên cứu ngoài repo).
Bổ sung vào `dict_tool_service.py` (mọi endpoint vẫn sau cổng Bearer
`TOOL_TOKEN`):

| Endpoint | Vai trò |
|---|---|
| `POST /jobs/cefr-gd2-backup` | Sao lưu (word, cefr_level, cefr_suggested, level_inherited, cefr_basis) của ĐÚNG các dòng sẽ đổi (theo `{"words": [...]}`) vào `dict_backup_20261026_cefr_gd2`; số dòng phải khớp số từ thay đổi trước khi apply. Idempotent (không ghi đè bản chụp đầu). |
| `POST /jobs/cefr-gd2-apply` | 1 giao dịch: UPDATE `cefr_level` + `cefr_basis` + `cefr_suggested` theo `{changes: [{word, old_level, new_level, new_basis, new_suggested}]}` — chỉ dòng đang lệch giá trị đích và chỉ khi cấp hiện tại còn khớp `old_level`. Idempotent (chạy lại trả `updated = 0`). |
| `POST /jobs/cefr-gd2-restore` | Khôi phục `cefr_level` + `cefr_suggested` + `cefr_basis` từ bảng sao lưu GĐ2 cho mọi dòng đang lệch. |

Test logic thuần (`_validate_gd2_apply`): `test_dict_tool_service.py`.
Kịch bản điều phối (audit trước → backup đối chứng → apply → apply lại
chứng idempotent → audit sau + ca điểm danh) nằm ở hồ sơ nghiên cứu
`cefr-gd2-work/run_gd2_apply.py`.

## Đợt 7 — Align nghĩa từ điển B7 (2026-10-27)

Bối cảnh: chương trình "Sửa cả cụm trước 7/11" mục 8 — vá nghĩa từ điển
theo tầng: Tầng 0 áp các verdict đã qua mắt người của lượt rà mẫu D-02;
Tầng 1 sinh + chấm đề xuất cho các quần thể hay chạm nhất, chỉ áp sau
khi điều phối ra lệnh, mỗi quần thể một bảng backup riêng. Bổ sung vào
`dict_tool_service.py` (mọi endpoint vẫn sau cổng Bearer `TOOL_TOKEN`):

| Endpoint | Vai trò |
|---|---|
| `POST /jobs/align-backup` | `{table, fixes?\|words?}` — chụp từng định nghĩa (word, pos, meaning_en, meaning_vi) của các dòng sẽ sửa vào bảng backup caller chỉ định (họ `dict_backup_*`, whitelist tên bảng). Idempotent: khoá định nghĩa đã chụp thì giữ bản đầu. |
| `POST /jobs/align-apply` | `{fixes:[{word,pos,meaning_en,expect_vi,new_vi}]}` — 1 giao dịch, theo đúng mẫu glossfix: chỉ UPDATE khi gloss hiện tại == `expect_vi`; trả `applied`/`skipped` + đếm chi tiết. |
| `POST /jobs/align-restore` | `{table}` — khôi phục `meaning_vi` từ backup cho mọi định nghĩa đang lệch. |
| `POST /jobs/align-sample` | `{seed, limit, population}` — rút mẫu ngẫu nhiên tái lập được (sắp xếp theo khoá xác định + `random.Random(seed)`) từ một quần thể (`t1a`/`t1b`/`t1c`/`all`/`words`). |
| `POST /jobs/align-population` | Trả 3 quần thể Tầng 1 kèm đếm + danh sách định nghĩa: (a) pool chơi được của game Nối Từ (tái lập luật `gradedPool.ts`: allowlist gốc trong `cefr-allowlist.json` đóng gói kèm service + `word_forms`, loại chuỗi kết thúc `x`); (b) từ tra nhiều nhất theo `dictionary_lookup_history` (tối đa 500 từ, kèm `lookup_count`); (c) rổ chuẩn CEFR `cefr_suggested` chưa true, cấp A1→B2. |

Test logic thuần (`_validate_align_table`, `_validate_align_fixes`,
`_align_sample_items`, `_pool_playable_words`): `test_dict_tool_service.py`
(25 test). Khi dựng lại service đợt này PHẢI sao thêm env `PG_SSL` từ
backend (Neon bắt buộc TLS) như Đợt 5/6.

## Đợt 4 — Chuyển database sang Neon (2026-10-25)

Thực thi `NEON-MIGRATION-RUNBOOK.md`: service tạm là phương tiện chạy bên
trong Render để dump/restore (VM không nối thẳng được DB). Bổ sung vào
`dict_tool_service.py`:

| Endpoint | Vai trò |
|---|---|
| `POST /jobs/neon-toolcheck` | Kiểm tra binary `pg_dump`/`pg_restore`/`psql` trong image + phiên bản. |
| `POST /jobs/db-counts` | `{"target": "source"\|"neon"}` → số dòng MỌI bảng public + kích thước DB + điểm `decide` (baseline/đối chiếu). |
| `POST /jobs/neon-migrate` | Chạy nền (theo dõi qua `GET /jobs/neon-status`): chuyển toàn bộ DB nguồn sang Neon rồi tự đối chiếu từng bảng. |
| `GET /jobs/neon-status` | Trạng thái job chuyển + bảng đối chiếu nguồn/Neon. |

Đích lấy từ env `NEON_DATABASE_URL` của chính service (không qua
body/log). Hai đường chuyển: **A** — `pg_dump -Fc` + `pg_restore`
(chỉ khi binary ≥ 16; mật khẩu truyền qua env `PGPASSWORD` của tiến
trình con, không nằm trong argv); **B** (dự phòng) — tạo schema bằng
chuỗi migration của app rồi chép dữ liệu bằng COPY protocol của
psycopg. Thư mục `neon_migrations/` là bản sao **nguyên vẹn** của
`server/src/db/*.sql` (đã đối chiếu byte) cộng file
`001b_segments_audio_clip_url_nullable.sql` tái hiện đoạn ALTER inline
trong `migrate.ts`; thứ tự chạy trong service khớp đúng `migrate.ts`.
`database_url()` nay tôn trọng `PG_SSL=true` (thêm `sslmode=require`),
cùng quy ước với backend — dùng để trỏ chính service này sang Neon sau
khi chuyển xong. Test logic thuần (`_split_sql`, `_topo_order`,
`_pg_major`, `_counts_diff`, `database_url`): `test_dict_tool_service.py`
(12 test).
