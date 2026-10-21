# BIÊN BẢN NẠP — Bộ dữ liệu từ điển vào `word_definitions` + `word_forms`

> Theo mục 8 của `dictionary-data/design/LOAD-DESIGN.md`.
> **Trạng thái tại thời điểm ghi (21/10/2026): TIỀN NẠP (PREFLIGHT) ĐÃ HOÀN TẤT —
> CHƯA NẠP THẬT.** Máy thực thi đợt tích hợp không có PostgreSQL truy cập được
> (kiểm tra thật: TCP `localhost:5432` theo `server/.env` bị từ chối kết nối,
> không có docker/psql/postgres binary trên máy), nên không có con số nào trong
> biên bản này là số đo từ DB. Toàn bộ số liệu dưới đây là kết quả chạy
> `scripts/load-dictionary.py --dry-run` trên đúng file dữ liệu sẽ nạp, và mục 5
> ghi lệnh chính xác để nạp thật + kiểm chứng trên máy của chủ dự án.

## 1. File dữ liệu đã dùng

| File trong repo | Nguồn gốc | Dung lượng | MD5 |
|---|---|---|---|
| `server/data/dictionary.jsonl` | Bản sao nguyên vẹn của `dictionary-data/full/dictionary.qc.jsonl` — **bản đã qua QC** (điều kiện C1: 0 ví dụ quotation DROP chưa xử lý, validator PASS) | 7.895.797 byte · 7.803 bản ghi | `ab4f2df5398395d5b1ad595506e8cce4` |
| `server/data/word-forms.json` | `dictionary-data/full/word-forms.json` — bản đã sửa lỗi paradigma `be` + lọc form nonstandard/dialectal, 26/26 ca kiểm thử đạt | 3.588.655 byte · 15.246 form / 22.014 ứng viên | `c9f5ef1b1333f35d3629965f4c714446` |

Ngày tạo bộ dữ liệu: 21/10/2026 (crawl Kaikki 4 đợt + ghép + QC cùng ngày).
Schema đích: migration `014_dictionary_dataset.sql` (đã đăng ký trong `src/db/migrate.ts`, server tự áp khi boot).

## 2. Kết quả tiền nạp (preflight — số thật từ `--dry-run`)

### 2.1. `word_definitions`

| Chỉ số | Số |
|---|---|
| Bản ghi đầu vào | 7.803 |
| **Hợp lệ, sẵn sàng nạp** | **7.606** |
| Bỏ qua (skip) | **197 — 100% do quy tắc 1** (từ không phải đơn token `[a-z]` khớp `sanitizeWord`: cụm nhiều chữ như `cd player`, `bus station`; gạch nối `t-shirt`; rút gọn `'m`, `'re`; viết tắt có chấm `a.m.`, `mr.`…). Danh sách đầy đủ kèm lý do: `data/load-skip-log.json`. Đây là các khoá route tra từ không bao giờ chạm tới được — đúng dự kiến ở LOAD-DESIGN R3, chênh lệch 7.803 → 7.606 giải thích trọn vẹn, không có skip vì lý do nào khác. |
| Theo `source` (trong 7.606 hợp lệ) | `kaikki+fvdp`: **7.308** · `kaikki`: **298** |
| Theo mốc CEFR | A1 1.056 · A2 1.197 · B1 2.097 · B2 2.356 · C1 900 |
| Định nghĩa FVDP-only (ngoại lệ C2: `meaning_en = null`, có `meaning_vi`, phonetic/audio đầy đủ) | 39 bản ghi — nằm trong số hợp lệ, không bị loại |

### 2.2. Gia đình từ (sau làm phẳng theo điều kiện C5)

| Chỉ số | Số |
|---|---|
| Con trỏ `family_root` trong file | 3.081 (trong đó 2.943 nằm trên các bản ghi hợp lệ; 138 nằm trên chính 197 bản ghi bị skip) |
| Giữ nguyên gốc trực tiếp | 2.509 |
| Làm phẳng về gốc cuối (chuỗi nhiều cấp) | 423 |
| Hạ xuống `NULL` vì không chạm được gốc nạp được | 11 — đều là gốc cụm từ (`bus → bus station`, `fire → fire station`, `goodbye → good morning`, `swimsuit → swimming costume`, `department → department store`, `digital → digital camera`, `main → main course`, `carbon`/`carbon monoxide → carbon dioxide`, `chew → chewing gum`, `olive → olive oil`, `indefinite → indefinite article`). Bản ghi được GIỮ, chỉ mất liên kết họ (xem quyết định ở mục 4) |
| Tự trỏ bị chặn | 0 |
| **Bản ghi nạp có `family_root`** | **2.932** |
| Kiểm tra toàn vẹn sau làm phẳng (mô phỏng Q4/Q5 trên tập nạp) | 0 con trỏ mồ côi · 0 con trỏ trỏ vào từ không-phải-gốc |

### 2.3. `word_forms`

| Chỉ số | Số |
|---|---|
| Form / ứng viên trong file | 15.246 form / 22.014 ứng viên |
| Ứng viên bị loại | 73 — toàn bộ là **mồ côi theo R7** (lemma thuộc 197 từ bị skip ở mục 2.1 nên không tồn tại trong bộ nạp); 0 ứng viên sai shape; 0 identity |
| **Sẵn sàng nạp** | **15.187 form / 21.941 ứng viên** |

## 3. Kết quả kỳ vọng khi nạp thật (chưa đo — đối chiếu sau khi chạy mục 5)

- `word_definitions`: chèn mới tối đa 7.606 dòng; số thật = 7.606 − (số từ đã có sẵn dòng cache runtime trong DB đích, do `ON CONFLICT DO NOTHING` giữ nguyên dòng cũ — rủi ro R1 đã biết). Loader in ra đúng số chèn mới từ `rowcount`.
- `word_forms`: chèn mới tối đa 21.941 ứng viên.
- QC sau nạp Q1–Q5 (LOAD-DESIGN 4.5): Q4 = 0, Q5 = 0 là bắt buộc; phân bố mốc khớp mục 2.1 trừ phần trùng runtime.

## 4. Các quyết định/chênh lệch so với thiết kế gốc (ghi để truy vết)

1. **`source = 'kaikki'` được chấp nhận nạp** (298 bản ghi hợp lệ): LOAD-DESIGN 2.4 dự kiến tập source chỉ `{kaikki+fvdp, kaikki+ai}`, nhưng bộ dữ liệu QC thật dùng `kaikki` cho các bản ghi Kaikki không có đóng góp nghĩa Việt từ FVDP. Loader giữ allowlist tường minh 3 mã này — ngoài ra loại hết.
2. **`family_root` không hợp lệ → null-hoá thay vì bỏ cả bản ghi**: quy tắc 6 của LOAD-DESIGN viết "bỏ qua + skip-log"; áp dụng nguyên văn sẽ làm mất các từ lõi (vd `bus`) chỉ vì gốc của chúng là cụm từ vốn đã bị quy tắc 1 loại. Xử lý theo tinh thần quy tắc 3 (trường tuỳ chọn hỏng → null-hoá, giữ từ), đếm công khai ở mục 2.2. Tự trỏ vẫn bị chặn tuyệt đối (không bao giờ nạp `family_root = word`).
3. **Làm phẳng `family_root` ngay trong loader** (điều kiện C5 của QC-REPORT): DB luôn sâu 1 tầng, truy vấn họ từ của API là 1 câu SQL không đệ quy.
4. **Bảng `word_forms` thêm cột `priority`** so với đặc tả ở WORD-FORMS-DESIGN mục 2: giữ thứ tự ứng viên đã sắp trong file nguồn để API chọn ứng viên mặc định tất định.

## 5. Lệnh nạp thật trên máy của chủ dự án (chạy theo thứ tự)

```bat
:: 1) Khởi động PostgreSQL (và MinIO) như thường lệ, rồi chạy server MỘT lần
::    để migration 014 tự áp (lần 2 để kiểm chứng tính idempotent — bắt buộc
::    vì runner chạy lại toàn bộ migration mỗi lần boot, rủi ro R5):
cd /d D:\DoAnTotNghiep\<thư mục dự án>\ArticlesPractice\server
npm run build
npm start
::    -> log phải có "[DB] Migrations applied", không lỗi. Ctrl+C, chạy lại y hệt lần nữa.

:: 2) Cài thư viện cho loader (một lần):
pip install "psycopg[binary]"

:: 3) Tiền nạp lại trên máy đích (tuỳ chọn — số phải khớp mục 2 của biên bản này):
python scripts\load-dictionary.py --dry-run

:: 4) Nạp thật (loader tự đọc PG_* trong server\.env):
python scripts\load-dictionary.py
::    -> ghi data\load-summary.json với số chèn mới thật.

:: 5) QC sau nạp: chạy Q1–Q5 (LOAD-DESIGN mục 4.5) và EXPLAIN T1–T3
::    (LOAD-DESIGN mục 5.5) trên psql của máy đích; tiêu chí đạt: Q4 = Q5 = 0,
::    T1/T2 dùng Index Scan, T3 không có nút Sort, mỗi truy vấn < 5 ms.
```

## 6. Ghi nguồn dữ liệu (bắt buộc kèm theo bộ dữ liệu — từ `dictionary-data/legal/ATTRIBUTION.md`)

> **Nguồn dữ liệu của từ điển này**
> - Mốc CEFR A1–B2: The CEFR-J Wordlist Version 1.5, compiled by Yukio Tono, Tokyo University of Foreign Studies. Retrieved from http://www.cefr-j.org/download.html
> - Mốc CEFR C1: Octanove Vocabulary Profile C1/C2 (Version 1.0), Octanove Labs — Creative Commons Attribution-ShareAlike 4.0 International (CC BY-SA 4.0): https://creativecommons.org/licenses/by-sa/4.0/
> - Phiên âm IPA, định nghĩa tiếng Anh, câu ví dụ và liên kết âm thanh: English Wiktionary (https://en.wiktionary.org) thông qua Kaikki.org (https://kaikki.org) — CC BY-SA 4.0. Trích dẫn công cụ trích xuất: Ylonen, T. (2022). *Wiktextract: Wiktionary as Machine-Readable Structured Data*. Proceedings of LREC 2022, pp. 1317–1325. Âm thanh phát âm chỉ lưu liên kết tới Wikimedia Commons; giấy phép từng file theo trang mô tả của file đó.
> - Nghĩa tiếng Việt: cơ sở dữ liệu từ điển Anh–Việt của Free Vietnamese Dictionary Project (FVDP), biên soạn bởi Ho Ngoc Duc và các thành viên của dự án. Copyright © 1997–2003 The Free Vietnamese Dictionary Project. Phát hành theo GNU General Public License (GNU GPL).
>
> Bộ dữ liệu từ điển của ứng dụng là **dữ liệu dẫn xuất** từ các nguồn mở trên và được chia sẻ lại theo đúng các giấy phép đó (xem `dictionary-data/legal/OBLIGATIONS.md`). Đây không phải dữ liệu sở hữu riêng của tác giả đồ án.
