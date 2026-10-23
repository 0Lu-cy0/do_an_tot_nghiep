#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Script nạp bộ dữ liệu từ điển vào PostgreSQL (bảng word_definitions + word_forms).

Hoàn thiện từ bản phác thảo dictionary-data/design/load-dictionary.SKETCH.py,
theo LOAD-DESIGN.md (mục 4) + QC-REPORT.md (điều kiện nạp C1/C2/C5). Đã dùng
cho đợt nạp bộ dữ liệu Kaikki + FVDP + khung CEFR (xem data/LOAD-REPORT.md).

Điều kiện tiên quyết:
  1. Migration 014 đã áp (server tự chạy khi boot): word_definitions có
     cefr_level / family_root / level_inherited và bảng word_forms tồn tại.
  2. File đầu vào: data/dictionary.jsonl (BẢN QC — dictionary.qc.jsonl của
     pipeline, điều kiện C1) + data/word-forms.json cạnh script này.
  3. Chạy offline trên máy dev. Kết nối: --database-url / DATABASE_URL /
     PG_* trong môi trường hoặc server/.env (cùng quy ước với server).
     Chế độ nạp thật cần psycopg (v3):  pip install "psycopg[binary]"
     Chế độ --dry-run KHÔNG cần DB và KHÔNG cần psycopg.

Bất biến cốt lõi:
  * IDEMPOTENT — INSERT ... ON CONFLICT DO NOTHING: chạy lại bao nhiêu lần
    cũng không nhân đôi, không ghi đè dòng đã có (kể cả dòng cache runtime
    source='dictionaryapi'). Xem rủi ro R1 trong LOAD-DESIGN.md.
  * KHOÁ PHẢI KHỚP RUNTIME — route tra từ chuẩn hoá bằng sanitizeWord
    (server/src/routes/wordchain/validation.ts): lowercase + chỉ giữ [a-z].
    Loader chỉ nạp từ mà dạng lowercase là MỘT token [a-z] thuần và
    sanitize(từ gốc) == từ nạp — từ nhiều token ("cd player"), gạch chéo
    ("internet/internet"), rút gọn ("'m"), gạch nối ("t-shirt") bị bỏ qua
    + skip-log, vì nạp vào cũng không bao giờ tra trúng (LOAD-DESIGN 4.2 #1).
  * KHÔNG nạp definitions rỗng; definition thiếu pos/meaning_en bị loại cả
    bản ghi — NGOẠI LỆ C2 (QC-REPORT): definition có meaning_en = null được
    chấp nhận khi có meaning_vi khác rỗng VÀ source của bản ghi chứa 'fvdp'
    (39 bản ghi FVDP-only: april, august, minutiae...).
  * GIA ĐÌNH TỪ LÀM PHẲNG KHI NẠP (điều kiện C5): family_root trong file là
    "gốc kề trực tiếp thắng cuộc" — có chuỗi nhiều cấp (450 con trỏ). Loader
    duyệt chuỗi theo chính dữ liệu file tới GỐC CUỐI và nạp gốc cuối, để DB
    luôn sâu đúng 1 tầng như LOAD-DESIGN 2.3 giả định (QC sau nạp Q5 = 0).
    family_root không hợp lệ (tự trỏ, không phải đơn token, hoặc chuỗi
    không chạm được từ nào nạp được) -> hạ xuống NULL + đếm cảnh báo, GIỮ
    bản ghi: family_root là metadata tuỳ chọn (tinh thần quy tắc 3 của
    LOAD-DESIGN: trường tuỳ chọn hỏng thì null-hoá, không bỏ cả từ) — bỏ cả
    bản ghi sẽ làm mất các từ lõi như 'bus' chỉ vì gốc của nó là cụm từ
    'bus station' vốn không nạp được theo quy tắc 1.
  * WORD_FORMS (R7 của WORD-FORMS-DESIGN): ứng viên nào có lemma KHÔNG nằm
    trong tập từ nạp được thì bị loại khỏi bảng word_forms + đếm vào summary
    (ánh xạ mồ côi không được phép tồn tại trong DB).

Cách dùng:
  python3 scripts/load-dictionary.py --dry-run     # tiền nạp: chỉ đếm + log
  python3 scripts/load-dictionary.py               # nạp thật (cần DB + psycopg)
"""

import argparse
import json
import os
import re
import sys
from collections import Counter

# ---------------------------------------------------------------------------
# Hằng số / từ điển giá trị kiểm soát
# ---------------------------------------------------------------------------
SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
SERVER_DIR = os.path.dirname(SCRIPT_DIR)
DEFAULT_DICT = os.path.join(SERVER_DIR, "data", "dictionary.jsonl")
DEFAULT_FORMS = os.path.join(SERVER_DIR, "data", "word-forms.json")
DEFAULT_SKIP_LOG = os.path.join(SERVER_DIR, "data", "load-skip-log.json")
DEFAULT_SUMMARY = os.path.join(SERVER_DIR, "data", "load-summary.json")

ALLOWED_LEVELS = {"A1", "A2", "B1", "B2", "C1", "C2"}
# Tập source kiểm soát của đợt nạp. LOAD-DESIGN 2.4 dự kiến {kaikki+fvdp,
# kaikki+ai}; dữ liệu QC thật còn dùng 'kaikki' cho 395 bản ghi Kaikki không
# có đóng góp nghĩa Việt của FVDP — phải chấp nhận để nạp được đúng bộ dữ
# liệu đã qua QC (ghi rõ trong LOAD-REPORT.md). Ngoài 3 mã này: loại.
ALLOWED_SOURCES = {"kaikki+fvdp", "kaikki+ai", "kaikki"}
MAX_WORD_LEN = 64        # = VARCHAR(64) của cột word
MAX_PHONETIC_LEN = 64    # = VARCHAR(64) của cột phonetic
MAX_POS_LEN = 32         # = VARCHAR(32) của cột word_forms.pos
MAX_FORM_CLASS_LEN = 40  # = VARCHAR(40) của cột word_forms.form_class
DEFAULT_BATCH_SIZE = 1000

INSERT_WORD_SQL = """
INSERT INTO word_definitions
  (word, phonetic, audio_url, definitions, source, cached_at,
   cefr_level, family_root, level_inherited)
VALUES (%(word)s, %(phonetic)s, %(audio_url)s, %(definitions)s,
        %(source)s, now(), %(cefr_level)s, %(family_root)s, %(level_inherited)s)
ON CONFLICT (word) DO NOTHING
"""

INSERT_FORM_SQL = """
INSERT INTO word_forms (form, lemma, pos, form_class, label_vi, priority)
VALUES (%(form)s, %(lemma)s, %(pos)s, %(form_class)s, %(label_vi)s, %(priority)s)
ON CONFLICT (form, lemma, pos, form_class) DO NOTHING
"""

# ---------------------------------------------------------------------------
# Kiểm tra tiền nạp (pre-flight) — 100% phía loader, DB không phải lưới an toàn
# ---------------------------------------------------------------------------
SINGLE_TOKEN = re.compile(r"^[a-z]+$")


def sanitize_like_runtime(word: str) -> str:
    """Ánh xạ 1-1 với sanitizeWord() phía server: lowercase, bỏ mọi ký tự
    không phải a-z. Dùng để KIỂM TRA, không dùng để sửa từ rồi nạp."""
    return re.sub(r"[^a-z]", "", word.lower().strip())


def _blank(v) -> bool:
    return v is None or (isinstance(v, str) and v.strip() == "")


def validate_record(rec: dict):
    """Trả (row, None, warnings) nếu hợp lệ, (None, lý_do_bỏ, warnings) nếu không.
    row ở đây chưa có family_root cuối — family_root được chốt ở bước làm phẳng."""
    warnings = []
    raw_word = (rec.get("word") or "").strip()
    word = raw_word.lower()

    # 1. Khoá phải là một token [a-z] thuần sau khi lowercase và khớp
    #    sanitizeWord của runtime (LOAD-DESIGN 4.2 quy tắc 1 + 2).
    if not SINGLE_TOKEN.match(word) or sanitize_like_runtime(raw_word) != word:
        return None, f"word không phải đơn token [a-z] khớp sanitizeWord: {raw_word!r}", warnings
    if len(word) > MAX_WORD_LEN:
        return None, f"word dài hơn {MAX_WORD_LEN}: {raw_word!r}", warnings

    # 5 (làm sớm vì quy tắc 4 cần source). source thuộc tập kiểm soát.
    source = rec.get("source")
    if source not in ALLOWED_SOURCES:
        return None, f"source ngoài tập kiểm soát: {word} -> {source!r}", warnings

    # 4. definitions: mảng KHÔNG rỗng; mỗi phần tử bắt buộc pos + meaning_en,
    #    trừ ngoại lệ FVDP-only C2 (meaning_en null + meaning_vi có + source fvdp).
    defs_in = rec.get("definitions")
    if not isinstance(defs_in, list) or len(defs_in) == 0:
        return None, f"definitions rỗng/thiếu: {word}", warnings
    defs = []
    for d in defs_in:
        if not isinstance(d, dict) or _blank(d.get("pos")):
            return None, f"định nghĩa thiếu pos: {word}", warnings
        meaning_en = d.get("meaning_en")
        meaning_vi = d.get("meaning_vi")
        if _blank(meaning_en):
            fvdp_only = (not _blank(meaning_vi)) and ("fvdp" in source)
            if not fvdp_only:
                return None, f"định nghĩa thiếu meaning_en (ngoài ngoại lệ FVDP-only): {word}", warnings
            meaning_en = None
        defs.append({
            "pos": d.get("pos"),
            "meaning_en": meaning_en,
            "meaning_vi": None if _blank(meaning_vi) else meaning_vi,
            "example": None if _blank(d.get("example")) else d.get("example"),
        })

    # 3. phonetic quá dài -> hạ None + cảnh báo (không bỏ cả từ).
    phonetic = rec.get("phonetic")
    if phonetic is not None and not isinstance(phonetic, str):
        phonetic = None
        warnings.append(f"phonetic sai kiểu -> null: {word}")
    if phonetic and len(phonetic) > MAX_PHONETIC_LEN:
        phonetic = None
        warnings.append(f"phonetic dài hơn {MAX_PHONETIC_LEN} -> null: {word}")

    # 5b. cefr_level thuộc danh mục hoặc null.
    cefr = rec.get("cefr_level")
    if cefr is not None and cefr not in ALLOWED_LEVELS:
        return None, f"cefr_level ngoài danh mục: {word} -> {cefr!r}", warnings

    row = {
        "word": word,
        "phonetic": phonetic,
        "audio_url": rec.get("audio_url") or None,
        "definitions": defs,
        "source": source,
        "cefr_level": cefr,
        "family_root": None,  # chốt ở bước làm phẳng
        "level_inherited": bool(rec.get("level_inherited", False)),
        "_family_root_raw": (rec.get("family_root") or "").strip().lower() or None,
    }
    return row, None, warnings


def resolve_family_root(word: str, direct_root, raw_family: dict, loadable: set):
    """Duyệt chuỗi family_root (theo bản đồ thô của CHÍNH file dữ liệu) tới
    gốc cuối; trả (family_root_để_nạp | None, trạng_thái) với trạng_thái:
    'none' | 'direct' | 'flattened' | 'dropped' | 'self_blocked'."""
    if direct_root is None:
        return None, "none"
    if direct_root == word:
        return None, "self_blocked"
    chain = []
    seen = {word}
    cur = direct_root
    while cur is not None and cur not in seen and len(chain) < 32:
        chain.append(cur)
        seen.add(cur)
        cur = raw_family.get(cur)
    # chain[0] = gốc trực tiếp ... chain[-1] = tổ tiên cao nhất lần được.
    # Chọn tổ tiên CAO NHẤT mà nạp được — đó là gốc cuối của họ.
    for anc in reversed(chain):
        if anc in loadable and anc != word:
            return anc, ("direct" if anc == direct_root else "flattened")
    return None, "dropped"


def preflight(dict_path: str, forms_path: str):
    """Chạy toàn bộ kiểm tra tiền nạp. Trả (rows, form_rows, summary, skipped)."""
    records = []
    with open(dict_path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line:
                records.append(json.loads(line))

    # Bản đồ family thô từ CHÍNH file (mọi bản ghi, kể cả bản sẽ bị skip —
    # cần để duyệt chuỗi xuyên qua các mắt xích không nạp được).
    raw_family = {}
    for rec in records:
        w = (rec.get("word") or "").strip().lower()
        if w and w not in raw_family:
            fr = rec.get("family_root")
            raw_family[w] = fr.strip().lower() if isinstance(fr, str) and fr.strip() else None

    rows = []
    skipped = []
    skip_reasons = Counter()
    warning_counts = Counter()
    seen = set()
    for rec in records:
        row, reason, warnings = validate_record(rec)
        for wtext in warnings:
            warning_counts[wtext.split(":")[0]] += 1
        if row is None:
            skipped.append({"word": rec.get("word"), "reason": reason})
            skip_reasons[reason.split(":")[0]] += 1
            continue
        # 9. Trùng word ngay trong file đầu vào: giữ bản đầu.
        if row["word"] in seen:
            skipped.append({"word": row["word"], "reason": "trùng trong file đầu vào"})
            skip_reasons["trùng trong file đầu vào"] += 1
            continue
        seen.add(row["word"])
        rows.append(row)

    loadable = {r["word"] for r in rows}

    # Làm phẳng family_root (C5) + quy tắc 7 (level_inherited cần cefr + root).
    fam_stats = Counter()
    final_rows = []
    for row in rows:
        direct = row.pop("_family_root_raw")
        resolved, status = resolve_family_root(row["word"], direct, raw_family, loadable)
        fam_stats[status] += 1
        row["family_root"] = resolved
        if row["level_inherited"] and (row["cefr_level"] is None or resolved is None):
            skipped.append({"word": row["word"],
                            "reason": "level_inherited nhưng thiếu cefr_level/family_root sau làm phẳng"})
            skip_reasons["level_inherited thiếu cefr/family_root"] += 1
            loadable.discard(row["word"])
            continue
        final_rows.append(row)
    rows = final_rows

    # ---- word_forms: lọc ứng viên mồ côi (R7) + kiểm tra shape ----
    form_rows = []
    forms_in = candidates_in = 0
    drop_orphan = drop_invalid = drop_identity = 0
    if forms_path and os.path.exists(forms_path):
        with open(forms_path, encoding="utf-8") as f:
            wf = json.load(f)
        entries = wf.get("entries", {})
        forms_in = len(entries)
        for form, cands in entries.items():
            form_key = (form or "").strip().lower()
            kept = []
            for idx, c in enumerate(cands or []):
                candidates_in += 1
                lemma = (c.get("lemma") or "").strip().lower()
                pos = c.get("pos")
                form_class = c.get("form_class")
                label_vi = c.get("label_vi")
                if lemma == form_key:
                    drop_identity += 1
                    continue
                if (not lemma or _blank(pos) or _blank(form_class) or _blank(label_vi)
                        or len(form_key) > MAX_WORD_LEN or len(lemma) > MAX_WORD_LEN
                        or len(pos) > MAX_POS_LEN or len(form_class) > MAX_FORM_CLASS_LEN):
                    drop_invalid += 1
                    continue
                if lemma not in loadable:
                    drop_orphan += 1
                    continue
                kept.append({
                    "form": form_key, "lemma": lemma, "pos": pos,
                    "form_class": form_class, "label_vi": label_vi, "priority": idx,
                })
            form_rows.extend(kept)

    summary = {
        "input_records": len(records),
        "valid_records": len(rows),
        "skipped_records": len(skipped),
        "skip_reasons": dict(skip_reasons),
        "warnings": dict(warning_counts),
        "by_source": dict(Counter(r["source"] for r in rows)),
        "by_cefr_level": dict(Counter(r["cefr_level"] for r in rows)),
        "family": {
            "pointers_in_file": sum(1 for v in raw_family.values() if v),
            "resolved_direct": fam_stats["direct"],
            "resolved_flattened": fam_stats["flattened"],
            "dropped_unresolvable": fam_stats["dropped"],
            "self_pointer_blocked": fam_stats["self_blocked"],
            "records_with_family_root": sum(1 for r in rows if r["family_root"]),
        },
        "word_forms": {
            "forms_in_file": forms_in,
            "candidates_in_file": candidates_in,
            "candidates_dropped_orphan_lemma": drop_orphan,
            "candidates_dropped_invalid": drop_invalid,
            "candidates_dropped_identity": drop_identity,
            "forms_to_load": len({r["form"] for r in form_rows}),
            "candidates_to_load": len(form_rows),
        },
    }
    return rows, form_rows, summary, skipped


# ---------------------------------------------------------------------------
# Kết nối DB (chỉ khi nạp thật)
# ---------------------------------------------------------------------------
def resolve_database_url(cli_url):
    """DATABASE_URL / --database-url, nếu không có thì dựng từ PG_* (môi
    trường hoặc server/.env) — cùng giá trị mặc định với server/src/db."""
    if cli_url:
        return cli_url, "tham số --database-url"
    if os.environ.get("DATABASE_URL"):
        return os.environ["DATABASE_URL"], "biến môi trường DATABASE_URL"
    env = dict(os.environ)
    dotenv = os.path.join(SERVER_DIR, ".env")
    if os.path.exists(dotenv):
        with open(dotenv, encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                k, v = line.split("=", 1)
                env.setdefault(k.strip(), v.strip().strip('"').strip("'"))
    from urllib.parse import quote_plus
    host = env.get("PG_HOST", "localhost")
    port = env.get("PG_PORT", "5432")
    db = env.get("PG_DATABASE", "articles_practice")
    user = env.get("PG_USER", "postgres")
    pw = env.get("PG_PASSWORD", "")
    url = f"postgresql://{quote_plus(user)}:{quote_plus(pw)}@{host}:{port}/{db}"
    return url, f"PG_* (host={host}, db={db}, user={user})"


def load_into_db(rows, form_rows, database_url, batch_size):
    import psycopg  # psycopg v3 — chỉ import khi thật sự nạp
    try:
        from psycopg.types.json import Jsonb
        def wrap_defs(defs):
            return Jsonb(defs)
    except Exception:
        def wrap_defs(defs):
            return json.dumps(defs, ensure_ascii=False)

    inserted_words = 0
    with psycopg.connect(database_url) as conn:
        with conn.cursor() as cur:
            for i in range(0, len(rows), batch_size):
                batch = [dict(r, definitions=wrap_defs(r["definitions"]))
                         for r in rows[i:i + batch_size]]
                cur.executemany(INSERT_WORD_SQL, batch)
                inserted_words += cur.rowcount
                conn.commit()
                print(f"  word_definitions batch {i // batch_size + 1}: "
                      f"đã xử lý {len(batch)}, tổng chèn mới = {inserted_words}")
        inserted_forms = 0
        with conn.cursor() as cur:
            for i in range(0, len(form_rows), batch_size):
                batch = form_rows[i:i + batch_size]
                cur.executemany(INSERT_FORM_SQL, batch)
                inserted_forms += cur.rowcount
                conn.commit()
                print(f"  word_forms batch {i // batch_size + 1}: "
                      f"đã xử lý {len(batch)}, tổng chèn mới = {inserted_forms}")
    return inserted_words, inserted_forms


# ---------------------------------------------------------------------------
# Luồng chính
# ---------------------------------------------------------------------------
def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="Nạp bộ dữ liệu từ điển vào word_definitions + word_forms")
    ap.add_argument("--dict", default=DEFAULT_DICT, help="file dictionary.jsonl (bản QC)")
    ap.add_argument("--forms", default=DEFAULT_FORMS, help="file word-forms.json")
    ap.add_argument("--dry-run", action="store_true",
                    help="chỉ chạy tiền nạp (preflight): đếm + skip-log, không chạm DB")
    ap.add_argument("--database-url", default=None, help="postgres://... (mặc định: PG_* / server/.env)")
    ap.add_argument("--skip-log", default=DEFAULT_SKIP_LOG)
    ap.add_argument("--summary", default=DEFAULT_SUMMARY)
    ap.add_argument("--batch-size", type=int, default=DEFAULT_BATCH_SIZE)
    args = ap.parse_args(argv)

    rows, form_rows, summary, skipped = preflight(args.dict, args.forms)

    with open(args.skip_log, "w", encoding="utf-8") as f:
        json.dump(skipped, f, ensure_ascii=False, indent=1)

    print(f"Đầu vào: {summary['input_records']} bản ghi | Hợp lệ: {summary['valid_records']} "
          f"| Bỏ qua: {summary['skipped_records']} (xem {os.path.basename(args.skip_log)})")
    print(f"  theo source: {summary['by_source']}")
    print(f"  theo mốc: {summary['by_cefr_level']}")
    print(f"  gia đình từ: {summary['family']}")
    print(f"  word_forms: {summary['word_forms']}")

    if args.dry_run:
        summary["mode"] = "dry-run (chưa nạp)"
        with open(args.summary, "w", encoding="utf-8") as f:
            json.dump(summary, f, ensure_ascii=False, indent=1)
        print("DRY-RUN: không kết nối DB. Số trên là số SẴN SÀNG NẠP.")
        return 0

    url, origin = resolve_database_url(args.database_url)
    print(f"Kết nối DB qua {origin}")
    inserted_words, inserted_forms = load_into_db(rows, form_rows, url, args.batch_size)
    summary["mode"] = "load"
    summary["inserted_word_definitions"] = inserted_words
    summary["inserted_word_forms"] = inserted_forms
    summary["already_existing_word_definitions"] = len(rows) - inserted_words
    summary["already_existing_word_forms"] = len(form_rows) - inserted_forms
    with open(args.summary, "w", encoding="utf-8") as f:
        json.dump(summary, f, ensure_ascii=False, indent=1)
    print(f"Hoàn tất. word_definitions chèn mới: {inserted_words}/{len(rows)} hợp lệ "
          f"(còn lại đã tồn tại — đúng kỳ vọng idempotent).")
    print(f"word_forms chèn mới: {inserted_forms}/{len(form_rows)} ứng viên.")
    print("Tiếp theo: chạy bộ truy vấn QC ở LOAD-DESIGN.md mục 4.5.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
