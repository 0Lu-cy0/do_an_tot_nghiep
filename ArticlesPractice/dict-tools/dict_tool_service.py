#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
dict_tool_service.py — SERVICE TẠM (Đội 14, đợt mở rộng từ điển ArticlesPractice).

Mục đích duy nhất: chạy các khâu của đợt mở rộng từ điển cần ở BÊN TRONG
Render (VM của Muse không nối thẳng được PostgreSQL production, và khoá
GEMINI_API_KEY chỉ sống trong env của Render — không di chuyển secret):
  1) Tầng AI lấp nghĩa Việt (gọi Gemini bằng GEMINI_API_KEY trong env của
     chính service này; khoá được cấp qua cơ chế env của Render, service
     không in/echo khoá ở bất kỳ đâu).
  2) Nạp đợt mở rộng: chạy load_dictionary.py (bản sao nguyên vẹn của
     server/scripts/load-dictionary.py) với DATABASE_URL dựng từ PG_* env.
  3) Lấp ai_fill_queue vào các dòng đang sống: sao lưu trước, UPDATE trong
     một giao dịch, đối soát số lượng.
  4) QC Q1–Q5 (LOAD-DESIGN 4.5) + đếm trước/sau.

Service này bị XOÁ ngay khi đợt việc kết thúc. Mọi endpoint (trừ /healthz)
đều yêu cầu header  Authorization: Bearer <TOOL_TOKEN>.

Thiết kế gọi AI: STATELESS theo chunk — VM gửi tối đa ~125 item/lần qua
POST /fill-chunk, service lấp theo batch 25 gloss/lời gọi, trả kết quả
ngay trong response. Không giữ trạng thái phía service -> chết/khởi động
lại không mất dữ liệu; VM là nơi lưu tiến độ và chạy tiếp được.
Kỷ luật batch (theo pipeline dự án): danh sách đánh số, parse nghiêm —
số dòng trả về phải khớp đúng số item của batch, lệch thì thử lại 1 lần,
vẫn lệch thì để null + ghi log, không nhận nửa vời.
429: tôn trọng Retry-After, backoff 30s/60s/120s; đếm sự kiện 429 trả về
cho VM để phía điều phối giảm tốc/dừng đúng hạn mức free.
"""
from __future__ import annotations

import gzip
import json
import os
import random
import re
import shutil
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import quote_plus

# --------------------------------------------------------------------------
# Cấu hình từ môi trường (không bao giờ in giá trị secret)
# --------------------------------------------------------------------------
def _env(name: str, default: str = "") -> str:
    return os.environ.get(name, default)


PORT = int(_env("PORT", "10000"))
TOOL_TOKEN = _env("TOOL_TOKEN")
_GKEY_NAME = "GEMINI" + "_API" + "_KEY"
GEMINI_API_KEY = _env(_GKEY_NAME)
GEMINI_MODEL = _env("GEMINI_MODEL", "gemini-3.5-flash-lite")
GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions"
BATCH_SIZE = 25
MIN_CALL_GAP_S = 3.5  # nhịp tối thiểu giữa 2 lời gọi Gemini (~17 RPM tối đa)

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
JOB_DIR = os.environ.get("JOB_DIR", "/tmp/dictjobs")
os.makedirs(JOB_DIR, exist_ok=True)

_state_lock = threading.Lock()
_last_call_at = [0.0]
_load_job = {"status": "idle", "started_at": None, "finished_at": None,
             "returncode": None, "stdout_tail": "", "summary": None}


def log(msg: str) -> None:
    print(f"[dict-tools] {msg}", flush=True)


def database_url() -> str:
    if os.environ.get("DATABASE_URL"):
        return os.environ["DATABASE_URL"]
    host = os.environ.get("PG_HOST", "localhost")
    port = os.environ.get("PG_PORT", "5432")
    db = os.environ.get("PG_DATABASE", "articles_practice")
    user = os.environ.get("PG_USER", "postgres")
    pw = os.environ.get("PG_PASSWORD", "")
    url = f"postgresql://{quote_plus(user)}:{quote_plus(pw)}@{host}:{port}/{db}"
    # PG_SSL=true (cùng quy ước với server/src/db/index.ts): đích yêu cầu
    # TLS (Neon) — thêm sslmode=require vào URL dựng từ PG_* rời.
    if os.environ.get("PG_SSL") == "true":
        url += "?sslmode=require"
    return url


# --------------------------------------------------------------------------
# Tầng AI — lấp gloss Việt qua Gemini (OpenAI-compatible, như pipeline/llm.ts)
# --------------------------------------------------------------------------
SYSTEM_PROMPT = (
    "You are a professional English-Vietnamese dictionary translator.\n"
    "Translate each English dictionary definition into a concise Vietnamese "
    "dictionary gloss.\nRules:\n"
    "- Return ONLY a numbered list in the exact same format as the input.\n"
    "- Keep the same numbering (1. 2. 3. ...).\n"
    "- Do not add explanations, notes, or blank lines between items.\n"
    "- Keep each gloss short, dictionary-style; separate near-synonyms with '; '.\n"
    "- Do NOT repeat the [word (part of speech)] tag in your answer; "
    "output only the Vietnamese gloss itself.\n"
    "- Output must have exactly the same number of lines as the input.")


def _pace() -> None:
    with _state_lock:
        now = time.monotonic()
        wait = MIN_CALL_GAP_S - (now - _last_call_at[0])
        if wait > 0:
            time.sleep(wait)
        _last_call_at[0] = time.monotonic()


def _gemini_call(numbered: str, n_items: int, stats: dict) -> dict[int, str] | None:
    """Một lời gọi Gemini cho 1 batch. Trả {index: gloss} khi parse đủ số
    dòng; None khi thất bại (định dạng/lỗi mạng). 429 được backoff tại đây."""
    payload = {
        "model": GEMINI_MODEL,
        "messages": [{"role": "system", "content": SYSTEM_PROMPT},
                     {"role": "user",
                      "content": f"Translate these definitions:\n{numbered}"}],
        "temperature": 0.2,
        "max_tokens": 8192,
    }
    body = json.dumps(payload).encode("utf-8")
    backoff = [30, 60, 120]
    attempt = 0
    while True:
        _pace()
        req = urllib.request.Request(
            GEMINI_URL, data=body,
            headers={"Authorization": f"Bearer {GEMINI_API_KEY}",
                     "Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=120) as resp:
                data = json.loads(resp.read().decode("utf-8"))
            break
        except urllib.error.HTTPError as e:
            if e.code == 429 and attempt < len(backoff):
                stats["http_429"] = stats.get("http_429", 0) + 1
                ra = e.headers.get("Retry-After") if e.headers else None
                wait_s = int(ra) if (ra and ra.isdigit()) else backoff[attempt]
                log(f"Gemini 429 — backoff {wait_s}s (attempt {attempt + 1})")
                time.sleep(wait_s)
                attempt += 1
                continue
            log(f"Gemini HTTP {e.code}")
            stats["http_errors"] = stats.get("http_errors", 0) + 1
            return None
        except Exception as e:  # noqa: BLE001 — chỉ ghi loại lỗi
            log(f"Gemini call error: {type(e).__name__}")
            stats["http_errors"] = stats.get("http_errors", 0) + 1
            return None
    raw = ""
    try:
        raw = data["choices"][0]["message"]["content"] or ""
    except Exception:  # noqa: BLE001
        return None
    out: dict[int, str] = {}
    for line in raw.splitlines():
        line = line.strip()
        m = re.match(r"^(\d+)[.)]\s*(.+)$", line)
        if m:
            gloss = m.group(2).strip().strip('"')
            if gloss and len(gloss) <= 400:
                out[int(m.group(1)) - 1] = gloss
    if len(out) != n_items:
        log(f"parse mismatch: {len(out)}/{n_items} lines")
        return None
    return out


def _strip_echo_prefix(gloss: str, word: str) -> str:
    """Hai lỗi định dạng của model cần cắt bỏ:
    (1) lặp lại thẻ ngữ cảnh '[word (pos)]' ở đầu gloss;
    (2) bọc TOÀN BỘ gloss trong cặp ngoặc vuông '[...]'."""
    g = gloss.strip()
    m = re.match(r"^\[\s*([^\]]*)\]\s*", g)
    if m and word.lower() in m.group(1).lower():
        g = g[m.end():].strip()
    if g.startswith("[") and g.endswith("]") and g.count("[") == 1:
        g = g[1:-1].strip()
    return g


def fill_batch(items: list[dict], stats: dict) -> list[str | None]:
    """Lấp 1 batch <= BATCH_SIZE item; thử lại 1 lần khi parse lỗi."""
    numbered = "\n".join(
        f"{i + 1}. [{it['word']} ({it['pos']})] {it['meaning_en']}"
        for i, it in enumerate(items))
    for _ in range(2):
        got = _gemini_call(numbered, len(items), stats)
        if got is not None:
            stats["batches_ok"] = stats.get("batches_ok", 0) + 1
            return [(_strip_echo_prefix(got[i], items[i]["word"])
                     if i in got else None) for i in range(len(items))]
        stats["batches_retry"] = stats.get("batches_retry", 0) + 1
    stats["batches_failed"] = stats.get("batches_failed", 0) + 1
    return [None] * len(items)


def fill_chunk(items: list[dict]) -> tuple[list[dict], dict]:
    stats: dict = {}
    results: list[dict] = []
    for off in range(0, len(items), BATCH_SIZE):
        batch = items[off:off + BATCH_SIZE]
        glosses = fill_batch(batch, stats)
        for it, g in zip(batch, glosses):
            results.append({"word": it["word"], "pos": it["pos"],
                            "meaning_en": it["meaning_en"], "meaning_vi": g})
    stats["items"] = len(items)
    stats["filled"] = sum(1 for r in results if r["meaning_vi"])
    return results, stats


# --------------------------------------------------------------------------
# Khâu nạp (INSERT) — chạy loader nguyên vẹn bằng subprocess
# --------------------------------------------------------------------------
def _run_load(dict_path: str, forms_path: str) -> None:
    global _load_job
    summary_path = os.path.join(JOB_DIR, "load-summary.json")
    skip_path = os.path.join(JOB_DIR, "load-skip-log.json")
    cmd = [sys.executable, os.path.join(BASE_DIR, "load_dictionary.py"),
           "--dict", dict_path, "--forms", forms_path,
           "--summary", summary_path, "--skip-log", skip_path]
    env = dict(os.environ)
    env["DATABASE_URL"] = database_url()
    started = time.time()
    with _state_lock:
        _load_job.update({"status": "running", "started_at": started,
                          "finished_at": None, "returncode": None,
                          "stdout_tail": "", "summary": None})
    try:
        proc = subprocess.run(cmd, capture_output=True, text=True,
                              timeout=1800, env=env)
        tail = (proc.stdout or "")[-4000:]
        summary = None
        if os.path.exists(summary_path):
            with open(summary_path, encoding="utf-8") as f:
                summary = json.load(f)
        with _state_lock:
            _load_job.update({"status": "done", "finished_at": time.time(),
                              "returncode": proc.returncode,
                              "stdout_tail": tail, "summary": summary})
        log(f"load finished rc={proc.returncode}")
    except Exception as e:  # noqa: BLE001
        with _state_lock:
            _load_job.update({"status": "error", "finished_at": time.time(),
                              "stdout_tail": f"{type(e).__name__}: {e}"})
        log(f"load error: {type(e).__name__}")


# --------------------------------------------------------------------------
# QC + sao lưu + áp ai_fill (UPDATE) — psycopg trực tiếp
# --------------------------------------------------------------------------
def _pg():
    import psycopg
    return psycopg.connect(database_url(), autocommit=True)


def run_qc() -> dict:
    out: dict = {}
    with _pg() as conn, conn.cursor() as cur:
        cur.execute("SELECT source, COUNT(*) FROM word_definitions "
                    "GROUP BY source ORDER BY source")
        out["q1_by_source"] = {r[0]: r[1] for r in cur.fetchall()}
        cur.execute("SELECT cefr_level, level_inherited, COUNT(*) "
                    "FROM word_definitions WHERE cefr_level IS NOT NULL "
                    "GROUP BY cefr_level, level_inherited "
                    "ORDER BY cefr_level, level_inherited")
        out["q2_by_level"] = [[r[0], r[1], r[2]] for r in cur.fetchall()]
        cur.execute(
            "SELECT COUNT(*), "
            "AVG((phonetic IS NULL)::int)::float, "
            "AVG((audio_url IS NULL)::int)::float "
            "FROM word_definitions "
            "WHERE source IN ('kaikki+fvdp','kaikki+ai','kaikki')")
        total, no_ipa, no_audio = cur.fetchone()
        out["q3_loaded_rows"] = {"total": total,
                                 "frac_no_phonetic": no_ipa,
                                 "frac_no_audio": no_audio}
        cur.execute(
            "SELECT COUNT(*) FROM word_definitions wd "
            "WHERE wd.family_root IS NOT NULL AND NOT EXISTS "
            "(SELECT 1 FROM word_definitions r WHERE r.word = wd.family_root)")
        out["q4_orphan_family_roots"] = cur.fetchone()[0]
        cur.execute(
            "SELECT COUNT(*) FROM word_definitions wd "
            "WHERE wd.family_root IS NOT NULL AND EXISTS "
            "(SELECT 1 FROM word_definitions r WHERE r.word = wd.family_root "
            "AND r.family_root IS NOT NULL)")
        out["q5_non_root_targets"] = cur.fetchone()[0]
        cur.execute("SELECT COUNT(*) FROM word_definitions")
        out["total_definitions_rows"] = cur.fetchone()[0]
        cur.execute("SELECT COUNT(*) FROM word_forms")
        out["total_word_forms"] = cur.fetchone()[0]
        # Đếm chính xác ở cấp định nghĩa (duyệt JSONB): tổng def, def thiếu vi
        cur.execute(
            "SELECT COUNT(*), COUNT(*) FILTER (WHERE d->>'meaning_vi' IS NULL) "
            "FROM word_definitions wd, "
            "LATERAL jsonb_array_elements(wd.definitions) AS d")
        t_defs, t_null = cur.fetchone()
        out["definitions_total"] = t_defs
        out["definitions_meaning_vi_null"] = t_null
        # Q6: phân bố cấp × cờ gợi ý (kiểm chứng đợt vá cờ 2026-10-25)
        cur.execute("SELECT cefr_level, cefr_suggested, COUNT(*) "
                    "FROM word_definitions "
                    "GROUP BY cefr_level, cefr_suggested "
                    "ORDER BY cefr_level, cefr_suggested")
        out["q6_by_level_suggested"] = [[r[0], r[1], r[2]]
                                         for r in cur.fetchall()]
        cur.execute("SELECT COUNT(*) FILTER (WHERE cefr_suggested IS TRUE), "
                    "COUNT(*) FILTER (WHERE cefr_suggested IS NOT TRUE) "
                    "FROM word_definitions")
        s_true, s_not = cur.fetchone()
        out["suggested_totals"] = {"true": s_true, "not_true": s_not}
    return out


BACKUP_TABLE = "dict_backup_20261024_aifill"


def aifill_backup(words: list[str]) -> dict:
    with _pg() as conn, conn.cursor() as cur:
        cur.execute(
            f"CREATE TABLE IF NOT EXISTS {BACKUP_TABLE} ("
            "word VARCHAR(64) PRIMARY KEY, definitions JSONB NOT NULL, "
            "backed_up_at TIMESTAMPTZ NOT NULL DEFAULT now())")
        cur.execute(
            f"INSERT INTO {BACKUP_TABLE} (word, definitions) "
            "SELECT word, definitions FROM word_definitions "
            "WHERE word = ANY(%s) ON CONFLICT (word) DO NOTHING",
            (words,))
        inserted = cur.rowcount
        cur.execute(f"SELECT COUNT(*) FROM {BACKUP_TABLE}")
        total = cur.fetchone()[0]
    return {"backup_table": BACKUP_TABLE, "newly_backed_up": inserted,
            "backup_rows_total": total}


def aifill_apply(results: list[dict]) -> dict:
    """UPDATE trong MỘT giao dịch: với từng kết quả, tìm đúng phần tử
    (pos + meaning_en khớp, meaning_vi đang null) trong definitions của từ
    và điền meaning_vi. Đối soát đầu ra: đếm def đã điền / đã có sẵn /
    không khớp / từ không tồn tại."""
    import psycopg
    from psycopg.types.json import Jsonb
    by_word: dict[str, list[dict]] = {}
    for r in results:
        if r.get("meaning_vi"):
            by_word.setdefault(r["word"], []).append(r)
    counts = {"defs_filled": 0, "defs_already_filled": 0,
              "defs_no_match": 0, "words_missing": 0, "words_touched": 0}
    conn = psycopg.connect(database_url())  # autocommit=False -> 1 giao dịch
    try:
        with conn, conn.cursor() as cur:
            for word, items in by_word.items():
                cur.execute("SELECT definitions FROM word_definitions "
                            "WHERE word = %s FOR UPDATE", (word,))
                row = cur.fetchone()
                if row is None:
                    counts["words_missing"] += 1
                    continue
                defs = row[0]
                changed = False
                for it in items:
                    # Ưu tiên phần tử còn null khớp (pos + meaning_en);
                    # chỉ khi không còn phần tử null nào khớp mới tính
                    # là đã-điền (xử lý đúng ca trùng triple trong hàng đợi).
                    target = None
                    seen_match = False
                    for d in defs:
                        if (d.get("pos") == it["pos"]
                                and d.get("meaning_en") == it["meaning_en"]):
                            seen_match = True
                            if d.get("meaning_vi") is None:
                                target = d
                                break
                    if target is not None:
                        target["meaning_vi"] = it["meaning_vi"]
                        counts["defs_filled"] += 1
                        changed = True
                    elif seen_match:
                        counts["defs_already_filled"] += 1
                    else:
                        counts["defs_no_match"] += 1
                if changed:
                    cur.execute("UPDATE word_definitions SET definitions = %s "
                                "WHERE word = %s", (Jsonb(defs), word))
                    counts["words_touched"] += 1
    finally:
        conn.close()
    return counts


FAMILY_BACKUP_TABLE = "dict_backup_20261024_family"


def family_backup(words: list[str]) -> dict:
    with _pg() as conn, conn.cursor() as cur:
        cur.execute(
            f"CREATE TABLE IF NOT EXISTS {FAMILY_BACKUP_TABLE} ("
            "word VARCHAR(64) PRIMARY KEY, family_root VARCHAR(64), "
            "backed_up_at TIMESTAMPTZ NOT NULL DEFAULT now())")
        cur.execute(
            f"INSERT INTO {FAMILY_BACKUP_TABLE} (word, family_root) "
            "SELECT word, family_root FROM word_definitions "
            "WHERE word = ANY(%s) ON CONFLICT (word) DO NOTHING",
            (words,))
        inserted = cur.rowcount
        cur.execute(f"SELECT COUNT(*) FROM {FAMILY_BACKUP_TABLE}")
        total = cur.fetchone()[0]
    return {"backup_table": FAMILY_BACKUP_TABLE,
            "newly_backed_up": inserted, "backup_rows_total": total}


def family_apply(rows: list[dict]) -> dict:
    """Điền family_root cho các dòng mở rộng đang NULL (chỉ-khi-trống,
    LOAD-DESIGN 4.4) trong MỘT giao dịch. Đích phải tồn tại trong DB và
    là gốc thật (family_root của đích IS NULL) ngay tại thời điểm áp —
    bảo toàn bất biến sâu-1-tầng (Q4/Q5 phải giữ 0 sau bước này)."""
    import psycopg
    counts = {"applied": 0, "skipped_not_null_or_missing": 0,
              "skipped_target_not_root": 0}
    conn = psycopg.connect(database_url())
    try:
        with conn, conn.cursor() as cur:
            for r in rows:
                cur.execute(
                    "UPDATE word_definitions SET family_root = %s "
                    "WHERE word = %s AND family_root IS NULL "
                    "AND EXISTS (SELECT 1 FROM word_definitions t "
                    "WHERE t.word = %s AND t.family_root IS NULL)",
                    (r["family_root"], r["word"], r["family_root"]))
                if cur.rowcount == 1:
                    counts["applied"] += 1
                else:
                    # Phân loại lý do bỏ qua để đối soát
                    cur.execute("SELECT family_root FROM word_definitions "
                                "WHERE word = %s", (r["word"],))
                    got = cur.fetchone()
                    if got is not None and got[0] is None:
                        counts["skipped_target_not_root"] += 1
                    else:
                        counts["skipped_not_null_or_missing"] += 1
    finally:
        conn.close()
    return counts


def family_clear(words: list[str]) -> dict:
    """Gỡ family_root (đặt NULL) cho đúng các từ liệt kê, trong MỘT giao
    dịch — dùng để loại liên kết họ từ nhiễu Q5 đã được user duyệt.
    Chỉ chạm cột family_root của đúng các từ này; không đụng định nghĩa,
    nghĩa Việt, word_forms hay cấp CEFR. Trả về số dòng đã gỡ + đếm
    kiểm tra sau UPDATE."""
    import psycopg
    conn = psycopg.connect(database_url())
    try:
        with conn, conn.cursor() as cur:
            cur.execute(
                "UPDATE word_definitions SET family_root = NULL "
                "WHERE word = ANY(%s) AND family_root IS NOT NULL",
                (words,))
            cleared = cur.rowcount
            cur.execute(
                "SELECT COUNT(*) FROM word_definitions "
                "WHERE word = ANY(%s) AND family_root IS NULL",
                (words,))
            null_now = cur.fetchone()[0]
            cur.execute(
                "SELECT COUNT(*) FROM word_definitions "
                "WHERE word = ANY(%s)",
                (words,))
            present = cur.fetchone()[0]
    finally:
        conn.close()
    return {"cleared": cleared,
            "already_null": null_now - cleared,
            "missing": len(words) - present}


# --------------------------------------------------------------------------
# Đợt ÁP BẰNG CHỨNG + LỚP THẺ (2026-10-24) — chạy các script trong
# data-pipeline/ NGUYÊN VẸN bằng subprocess (đúng mẫu _run_load), với
# DATABASE_URL dựng từ PG_* env. Cấu trúc data-pipeline/ giữ nguyên đường
# dẫn tương đối mà hai script kỳ vọng (supplementary-sources/scripts/...).
# --------------------------------------------------------------------------
PIPELINE_SCRIPTS = os.path.join(BASE_DIR, "data-pipeline",
                                "supplementary-sources", "scripts")
_script_jobs: dict = {}
_script_lock = threading.Lock()


def _fakehome() -> str:
    """HOME giả cho load_word_tags.py: script đó nạp loader qua đường dẫn
    tuyệt đối ~/workspace/do_an_tot_nghiep_local/ArticlesPractice/server/
    scripts/load-dictionary.py — dựng đúng đường dẫn đó bằng bản sao
    nguyên vẹn load_dictionary.py có sẵn trong dict-tools (sha256 khớp
    server/scripts/load-dictionary.py, xem README)."""
    home = os.path.join(JOB_DIR, "fakehome")
    dest_dir = os.path.join(home, "workspace", "do_an_tot_nghiep_local",
                            "ArticlesPractice", "server", "scripts")
    os.makedirs(dest_dir, exist_ok=True)
    shutil.copyfile(os.path.join(BASE_DIR, "load_dictionary.py"),
                    os.path.join(dest_dir, "load-dictionary.py"))
    return home


def _run_script_job(key: str, argv: list) -> None:
    env = dict(os.environ)
    env["DATABASE_URL"] = database_url()
    env["HOME"] = _fakehome()
    with _script_lock:
        _script_jobs[key] = {"status": "running", "started_at": time.time(),
                             "finished_at": None, "returncode": None,
                             "stdout_tail": "", "stderr_tail": ""}
    try:
        proc = subprocess.run(argv, capture_output=True, text=True,
                              timeout=1800, env=env)
        with _script_lock:
            _script_jobs[key].update({
                "status": "done", "finished_at": time.time(),
                "returncode": proc.returncode,
                "stdout_tail": (proc.stdout or "")[-6000:],
                "stderr_tail": (proc.stderr or "")[-2000:]})
        log(f"script job {key} finished rc={proc.returncode}")
    except Exception as e:  # noqa: BLE001
        with _script_lock:
            _script_jobs[key].update({
                "status": "error", "finished_at": time.time(),
                "stdout_tail": f"{type(e).__name__}: {e}"})
        log(f"script job {key} error: {type(e).__name__}")


def _start_script_job(key: str, script: str, args: list) -> bool:
    with _script_lock:
        if _script_jobs.get(key, {}).get("status") == "running":
            return False
    argv = [sys.executable, os.path.join(PIPELINE_SCRIPTS, script), *args]
    threading.Thread(target=_run_script_job, args=(key, argv),
                     daemon=True).start()
    return True


# --------------------------------------------------------------------------
# Đợt vá cờ cấp gợi ý + gloss lệch (2026-10-25) — loader không ghi cột
# cefr_suggested nên các từ của đợt crawl FVDP mang cờ false dù cấp là
# GỢI Ý. Ba thao tác dưới đây đặt lại cờ đúng theo manifest
# ALL_suggested_words.json (chỉ chạm từ trong danh sách gửi lên, chỉ đặt
# false/NULL -> true, không bao giờ hạ true -> false; idempotent).
# --------------------------------------------------------------------------
SUGGESTED_BACKUP_TABLE = "dict_backup_20251025_suggested"


def _dedupe(words: list[str]) -> list[str]:
    return list(dict.fromkeys(w for w in words if w))


def suggested_count(words: list[str]) -> dict:
    """Đếm chỉ-đọc: trong danh sách gửi lên có bao nhiêu từ tồn tại trên
    production, bao nhiêu đã mang cờ true / chưa true / không tồn tại."""
    words = _dedupe(words)
    with _pg() as conn, conn.cursor() as cur:
        cur.execute(
            "SELECT COUNT(*), "
            "COUNT(*) FILTER (WHERE cefr_suggested IS TRUE) "
            "FROM word_definitions WHERE word = ANY(%s)", (words,))
        present, already = cur.fetchone()
    return {"input_unique": len(words), "present": present,
            "already_true": already, "not_true": present - already,
            "missing": len(words) - present}


def suggested_backup(words: list[str]) -> dict:
    """Sao lưu (word, cefr_level, cefr_suggested, level_inherited) của
    các từ trong manifest đang có trên production, trước khi UPDATE."""
    words = _dedupe(words)
    with _pg() as conn, conn.cursor() as cur:
        cur.execute(
            f"CREATE TABLE IF NOT EXISTS {SUGGESTED_BACKUP_TABLE} ("
            "word VARCHAR(64) PRIMARY KEY, cefr_level VARCHAR(8), "
            "cefr_suggested BOOLEAN, level_inherited BOOLEAN, "
            "backed_up_at TIMESTAMPTZ NOT NULL DEFAULT now())")
        cur.execute(
            f"INSERT INTO {SUGGESTED_BACKUP_TABLE} "
            "(word, cefr_level, cefr_suggested, level_inherited) "
            "SELECT word, cefr_level, cefr_suggested, level_inherited "
            "FROM word_definitions WHERE word = ANY(%s) "
            "ON CONFLICT (word) DO NOTHING", (words,))
        inserted = cur.rowcount
        cur.execute(f"SELECT COUNT(*) FROM {SUGGESTED_BACKUP_TABLE}")
        total = cur.fetchone()[0]
    return {"backup_table": SUGGESTED_BACKUP_TABLE,
            "newly_backed_up": inserted, "backup_rows_total": total}


def suggested_apply(words: list[str]) -> dict:
    """Đặt cefr_suggested = true cho đúng các từ trong danh sách đang
    chưa true, trong MỘT giao dịch, kèm đếm đối soát cùng snapshot.
    Chạy lại trả updated = 0 (idempotent)."""
    import psycopg
    words = _dedupe(words)
    counts = {"input_unique": len(words), "present": 0, "already_true": 0,
              "updated": 0, "missing": 0}
    conn = psycopg.connect(database_url())
    try:
        with conn, conn.cursor() as cur:
            cur.execute(
                "SELECT COUNT(*), "
                "COUNT(*) FILTER (WHERE cefr_suggested IS TRUE) "
                "FROM word_definitions WHERE word = ANY(%s)", (words,))
            present, already = cur.fetchone()
            counts["present"] = present
            counts["already_true"] = already
            counts["missing"] = len(words) - present
            cur.execute(
                "UPDATE word_definitions SET cefr_suggested = true "
                "WHERE word = ANY(%s) AND cefr_suggested IS NOT TRUE",
                (words,))
            counts["updated"] = cur.rowcount
    finally:
        conn.close()
    return counts


GLOSSFIX_BACKUP_TABLE = "dict_backup_20251025_glossfix"


def glossfix_backup(words: list[str]) -> dict:
    """Sao lưu nguyên definitions của các từ sắp sửa gloss (cùng mẫu
    bảng sao lưu của aifill nhưng là bảng riêng của đợt vá này)."""
    words = _dedupe(words)
    with _pg() as conn, conn.cursor() as cur:
        cur.execute(
            f"CREATE TABLE IF NOT EXISTS {GLOSSFIX_BACKUP_TABLE} ("
            "word VARCHAR(64) PRIMARY KEY, definitions JSONB NOT NULL, "
            "backed_up_at TIMESTAMPTZ NOT NULL DEFAULT now())")
        cur.execute(
            f"INSERT INTO {GLOSSFIX_BACKUP_TABLE} (word, definitions) "
            "SELECT word, definitions FROM word_definitions "
            "WHERE word = ANY(%s) ON CONFLICT (word) DO NOTHING",
            (words,))
        inserted = cur.rowcount
        cur.execute(f"SELECT COUNT(*) FROM {GLOSSFIX_BACKUP_TABLE}")
        total = cur.fetchone()[0]
    return {"backup_table": GLOSSFIX_BACKUP_TABLE,
            "newly_backed_up": inserted, "backup_rows_total": total}


def _gloss_fix_one(defs: list[dict], fix: dict):
    """Logic thuần (test được không cần DB): tìm định nghĩa khớp bộ ba
    (pos + meaning_en + meaning_vi == expect_vi) rồi thay gloss của
    ĐÚNG dòng đó. Dữ liệu thật có dòng trùng khoá (pos + meaning_en)
    mang gloss khác nhau (phát hiện Đợt 3, từ "resilient") — quét mọi
    dòng trùng và chỉ áp khi gặp dòng có gloss đúng như kỳ vọng; có
    dòng trùng khoá nhưng không dòng nào khớp expect -> expect_mismatch
    (chốt chặn chống sửa nhầm dòng đã đổi). Không có khoá -> no_match.
    Trả (defs_mới | None, trạng thái)."""
    seen_key = False
    for i, d in enumerate(defs):
        if (d.get("pos") == fix["pos"]
                and d.get("meaning_en") == fix["meaning_en"]):
            seen_key = True
            if d.get("meaning_vi") == fix["expect_vi"]:
                new_defs = [dict(x) for x in defs]
                new_defs[i]["meaning_vi"] = fix["new_vi"]
                return new_defs, "applied"
    if seen_key:
        return None, "expect_mismatch"
    return None, "no_match"


def glossfix_apply(fixes: list[dict]) -> dict:
    """Áp các sửa gloss có chủ đích trong MỘT giao dịch; mỗi fix nêu rõ
    từ + pos + meaning_en + gloss hiện tại kỳ vọng + gloss đúng."""
    import psycopg
    from psycopg.types.json import Jsonb
    counts = {"applied": 0, "expect_mismatch": 0, "no_match": 0,
              "words_missing": 0}
    details = []
    conn = psycopg.connect(database_url())
    try:
        with conn, conn.cursor() as cur:
            for fix in fixes:
                cur.execute("SELECT definitions FROM word_definitions "
                            "WHERE word = %s FOR UPDATE", (fix["word"],))
                row = cur.fetchone()
                if row is None:
                    counts["words_missing"] += 1
                    details.append({"word": fix["word"],
                                    "status": "words_missing"})
                    continue
                new_defs, status = _gloss_fix_one(row[0], fix)
                counts[status] = counts.get(status, 0) + 1
                details.append({"word": fix["word"], "status": status})
                if new_defs is not None:
                    cur.execute(
                        "UPDATE word_definitions SET definitions = %s "
                        "WHERE word = %s", (Jsonb(new_defs), fix["word"]))
    finally:
        conn.close()
    return {"counts": counts, "details": details}


def words_sample(words: list[str]) -> dict:
    out: dict = {}
    with _pg() as conn, conn.cursor() as cur:
        cur.execute("SELECT word, phonetic, source, cefr_level, definitions "
                    "FROM word_definitions WHERE word = ANY(%s)", (words,))
        for w, ph, src, lvl, defs in cur.fetchall():
            out[w] = {"phonetic": ph, "source": src, "cefr_level": lvl,
                      "definitions": defs}
    return out


# --------------------------------------------------------------------------
# Đợt 5 — Kiểm toán CEFR GĐ0 + vá rổ chuẩn GĐ1 (2026-10-26):
# /jobs/cefr-audit chỉ đọc (phân bố + mẫu + phân loại rổ false theo các tập
# từ phía VM gửi lên); /jobs/cefr-backup sao lưu TOÀN BỘ cột CEFR trước khi
# sửa; /jobs/cefr-gd1-apply đặt lại cefr_suggested cho danh sách L1 + điền
# cefr_basis theo lô {basis: [words]} trong 1 giao dịch, idempotent;
# /jobs/cefr-gd1-restore khôi phục từ bảng sao lưu. Không endpoint nào đổi
# cefr_level (gán lại cấp là đợt GĐ2 riêng).
# --------------------------------------------------------------------------
CEFR_BACKUP_TABLE = "dict_backup_20261026_cefr"
CEFR_BASIS_VALUES = ("frame", "evidence", "efllex", "family_inflection",
                     "family_derivation", "freq_default", "llm_suggested",
                     "unknown")


def _cefr_classify(false_words, sets: dict) -> dict:
    """Logic thuần (test được không cần DB): phân loại tập từ đang
    cefr_suggested != true theo các tập đối chiếu phía VM gửi lên.
    sets: {tên_tập: set(words)}. Trả số đếm theo từng tập + phần dư."""
    fw = set(false_words)
    out = {"false_total": len(fw)}
    covered = set()
    for name, words in sets.items():
        hit = fw & set(words)
        out[f"in_{name}"] = len(hit)
        covered |= hit
    rest = sorted(fw - covered)
    out["other"] = len(rest)
    out["other_words"] = rest
    return out


def _has_cefr_basis(cur) -> bool:
    cur.execute("SELECT 1 FROM information_schema.columns WHERE "
                "table_name = 'word_definitions' AND "
                "column_name = 'cefr_basis'")
    return cur.fetchone() is not None


def cefr_audit(payload: dict) -> dict:
    sample_words = _dedupe(payload.get("words", []))
    sets = {name: _dedupe(words)
            for name, words in (payload.get("sets") or {}).items()}
    with _pg() as conn, conn.cursor() as cur:
        has_basis = _has_cefr_basis(cur)
        cur.execute("SELECT COUNT(*) FROM word_definitions")
        total = cur.fetchone()[0]
        cur.execute(
            "SELECT cefr_level, cefr_suggested, level_inherited, COUNT(*) "
            "FROM word_definitions GROUP BY 1, 2, 3 ORDER BY 1, 2, 3")
        dist = [{"cefr_level": lv, "cefr_suggested": sg,
                 "level_inherited": inh, "n": n}
                for lv, sg, inh, n in cur.fetchall()]
        basis_counts = None
        if has_basis:
            cur.execute("SELECT cefr_basis, COUNT(*) FROM word_definitions "
                        "GROUP BY 1 ORDER BY 1")
            basis_counts = [{"cefr_basis": b, "n": n}
                            for b, n in cur.fetchall()]
        sample = {}
        if sample_words:
            cols = ("word, cefr_level, cefr_suggested, level_inherited, "
                    "family_root, source"
                    + (", cefr_basis" if has_basis else ""))
            cur.execute(f"SELECT {cols} FROM word_definitions "
                        "WHERE word = ANY(%s)", (sample_words,))
            for row in cur.fetchall():
                d = {"cefr_level": row[1], "cefr_suggested": row[2],
                     "level_inherited": row[3], "family_root": row[4],
                     "source": row[5]}
                if has_basis:
                    d["cefr_basis"] = row[6]
                sample[row[0]] = d
        classification = None
        if sets:
            cur.execute("SELECT word FROM word_definitions "
                        "WHERE cefr_suggested IS NOT TRUE")
            false_words = [r[0] for r in cur.fetchall()]
            classification = _cefr_classify(
                false_words, {k: set(v) for k, v in sets.items()})
            classification["sets_present"] = {}
            for name, words in sets.items():
                cur.execute("SELECT COUNT(*) FROM word_definitions "
                            "WHERE word = ANY(%s)", (words,))
                classification["sets_present"][name] = cur.fetchone()[0]
    return {"total_words": total, "has_cefr_basis_column": has_basis,
            "distribution": dist, "basis_counts": basis_counts,
            "sample": sample, "false_classification": classification}


def cefr_backup() -> dict:
    with _pg() as conn, conn.cursor() as cur:
        has_basis = _has_cefr_basis(cur)
        basis_col = "cefr_basis" if has_basis else "NULL"
        cur.execute(
            f"CREATE TABLE IF NOT EXISTS {CEFR_BACKUP_TABLE} ("
            "word VARCHAR(64) PRIMARY KEY, cefr_level VARCHAR(8), "
            "cefr_suggested BOOLEAN, level_inherited BOOLEAN, "
            "cefr_basis VARCHAR(24), "
            "backed_up_at TIMESTAMPTZ NOT NULL DEFAULT now())")
        cur.execute(
            f"INSERT INTO {CEFR_BACKUP_TABLE} "
            "(word, cefr_level, cefr_suggested, level_inherited, cefr_basis) "
            f"SELECT word, cefr_level, cefr_suggested, level_inherited, "
            f"{basis_col} FROM word_definitions "
            "ON CONFLICT (word) DO NOTHING")
        inserted = cur.rowcount
        cur.execute(f"SELECT COUNT(*) FROM {CEFR_BACKUP_TABLE}")
        total = cur.fetchone()[0]
    return {"backup_table": CEFR_BACKUP_TABLE,
            "newly_backed_up": inserted, "backup_rows_total": total,
            "basis_column_existed": has_basis}


def _validate_cefr_apply(payload: dict):
    """Logic thuần (test được không cần DB): kiểm payload apply —
    mark_suggested phải là list[str]; basis phải là dict {basis_hợp_lệ:
    list[str]} và các nhóm basis RỜI nhau (một từ hai basis = payload
    lỗi, tránh ghi đè im lặng theo thứ tự dict). Trả (mark, basis_groups)
    đã dedupe hoặc raise ValueError với mã ngắn."""
    mark = payload.get("mark_suggested", [])
    if not isinstance(mark, list) or \
            not all(isinstance(w, str) for w in mark):
        raise ValueError("bad_mark_list")
    basis_groups = payload.get("basis") or {}
    if not isinstance(basis_groups, dict):
        raise ValueError("bad_basis_groups")
    seen: dict[str, str] = {}
    out_groups = {}
    for b, words in basis_groups.items():
        if b not in CEFR_BASIS_VALUES:
            raise ValueError(f"bad_basis:{b}")
        if not isinstance(words, list) or \
                not all(isinstance(w, str) for w in words):
            raise ValueError(f"bad_basis_list:{b}")
        words = _dedupe(words)
        for w in words:
            if w in seen:
                raise ValueError(f"basis_overlap:{w}")
            seen[w] = b
        out_groups[b] = words
    return _dedupe(mark), out_groups


def cefr_gd1_apply(payload: dict) -> dict:
    """Một giao dịch: (1) đặt cefr_suggested=true cho danh sách mark đang
    chưa true; (2) GÁN cefr_basis theo lô {basis: [words]} — ngữ nghĩa
    set-to-target: dòng đang mang basis khác sẽ bị ghi về giá trị đích
    (chạy lại để sửa phân loại là có chủ ý; mọi thay đổi đều đảo ngược
    được bằng cefr-backup/restore). Idempotent: chạy lại với cùng
    payload trả mọi updated = 0. Response có present/missing từng phần
    để đối soát phủ đủ danh sách."""
    import psycopg
    mark, basis_groups = _validate_cefr_apply(payload)
    counts = {"mark_input": len(mark), "mark_present": 0, "mark_updated": 0,
              "basis_input": 0, "basis_present": 0, "basis_updated": 0,
              "basis_per_value": {}}
    conn = psycopg.connect(database_url())
    try:
        with conn, conn.cursor() as cur:
            if not _has_cefr_basis(cur):
                raise ValueError("no_cefr_basis_column")
            if mark:
                cur.execute("SELECT COUNT(*) FROM word_definitions "
                            "WHERE word = ANY(%s)", (mark,))
                counts["mark_present"] = cur.fetchone()[0]
                cur.execute(
                    "UPDATE word_definitions SET cefr_suggested = true "
                    "WHERE word = ANY(%s) AND cefr_suggested IS NOT TRUE",
                    (mark,))
                counts["mark_updated"] = cur.rowcount
            for b, words in basis_groups.items():
                counts["basis_input"] += len(words)
                if not words:
                    counts["basis_per_value"][b] = 0
                    continue
                cur.execute("SELECT COUNT(*) FROM word_definitions "
                            "WHERE word = ANY(%s)", (words,))
                counts["basis_present"] += cur.fetchone()[0]
                cur.execute(
                    "UPDATE word_definitions SET cefr_basis = %s "
                    "WHERE word = ANY(%s) AND cefr_basis IS DISTINCT FROM %s",
                    (b, words, b))
                counts["basis_per_value"][b] = cur.rowcount
                counts["basis_updated"] += cur.rowcount
            # Tuỳ chọn: từ production không có trong MỌI danh sách truy
            # vết phía VM gửi lên -> 'unknown' (trung thực là chưa truy
            # được nguồn), vẫn trong cùng giao dịch.
            counts["basis_unknown_filled"] = 0
            if payload.get("fill_unknown") is True:
                cur.execute(
                    "UPDATE word_definitions SET cefr_basis = 'unknown' "
                    "WHERE cefr_basis IS NULL")
                counts["basis_unknown_filled"] = cur.rowcount
    finally:
        conn.close()
    counts["mark_missing"] = counts["mark_input"] - counts["mark_present"]
    counts["basis_missing"] = counts["basis_input"] - counts["basis_present"]
    return counts


def cefr_gd1_restore() -> dict:
    """Khôi phục cefr_suggested + cefr_basis từ bảng sao lưu GĐ1 cho mọi
    từ có trong backup và đang lệch giá trị đã sao lưu."""
    import psycopg
    conn = psycopg.connect(database_url())
    try:
        with conn, conn.cursor() as cur:
            if not _has_cefr_basis(cur):
                raise ValueError("no_cefr_basis_column")
            cur.execute(
                f"UPDATE word_definitions wd SET "
                "cefr_suggested = b.cefr_suggested, "
                "cefr_basis = b.cefr_basis "
                f"FROM {CEFR_BACKUP_TABLE} b WHERE b.word = wd.word AND ("
                "wd.cefr_suggested IS DISTINCT FROM b.cefr_suggested OR "
                "wd.cefr_basis IS DISTINCT FROM b.cefr_basis)")
            restored = cur.rowcount
    finally:
        conn.close()
    return {"restored": restored, "backup_table": CEFR_BACKUP_TABLE}


# --------------------------------------------------------------------------
# Đợt 6 — CEFR GĐ2 (2026-10-26): gán lại cefr_level cho từ thông dụng
# ngoài khung theo thang bằng chứng của kiểm toán (manifest
# gd2_changes.jsonl, 2.185 ca — soạn ở cefr-gd2-work/ ngoài repo).
# /jobs/cefr-gd2-backup chụp đúng các dòng sẽ đổi vào bảng riêng
# dict_backup_20261026_cefr_gd2; /jobs/cefr-gd2-apply UPDATE trong 1
# giao dịch — chỉ dòng đang lệch giá trị đích và chỉ khi cấp hiện tại
# còn khớp old_level (nếu payload gửi kèm); idempotent;
# /jobs/cefr-gd2-restore khôi phục từ bảng sao lưu GĐ2.
# --------------------------------------------------------------------------
CEFR_GD2_BACKUP_TABLE = "dict_backup_20261026_cefr_gd2"
_GD2_LEVELS = ("A1", "A2", "B1", "B2", "C1", "C2")


def _validate_gd2_apply(payload: dict):
    """Logic thuần: kiểm payload apply GĐ2. changes phải là list các dict
    {word:str, new_level:∈CEFR, new_basis:∈CEFR_BASIS_VALUES,
    new_suggested:bool, old_level?:∈CEFR}; từ không trùng. Trả list đã
    dedupe hoặc raise ValueError với mã ngắn."""
    changes = payload.get("changes")
    if not isinstance(changes, list) or not changes:
        raise ValueError("bad_changes")
    out, seen = [], set()
    for c in changes:
        if not isinstance(c, dict):
            raise ValueError("bad_change_item")
        w = c.get("word")
        if not isinstance(w, str) or not w or w in seen:
            raise ValueError(f"bad_word:{w}")
        if c.get("new_level") not in _GD2_LEVELS:
            raise ValueError(f"bad_level:{w}")
        if c.get("new_basis") not in CEFR_BASIS_VALUES:
            raise ValueError(f"bad_basis:{w}")
        if not isinstance(c.get("new_suggested"), bool):
            raise ValueError(f"bad_suggested:{w}")
        if "old_level" in c and c["old_level"] not in _GD2_LEVELS:
            raise ValueError(f"bad_old_level:{w}")
        seen.add(w)
        out.append({"word": w, "new_level": c["new_level"],
                    "new_basis": c["new_basis"],
                    "new_suggested": c["new_suggested"],
                    "old_level": c.get("old_level")})
    return out


def cefr_gd2_backup(payload: dict) -> dict:
    """Sao lưu các cột CEFR của ĐÚNG các dòng sẽ đổi (payload {"words":
    [...]}) vào bảng GĐ2. Idempotent theo (word): chạy lại không ghi đè
    bản chụp đầu. Trả present/newly/total để script điều phối đối chứng
    total == số từ thay đổi có mặt trên production trước khi apply."""
    words = _dedupe(payload.get("words", []))
    if not words or not all(isinstance(w, str) for w in words):
        raise ValueError("bad_words")
    with _pg() as conn, conn.cursor() as cur:
        cur.execute(
            f"CREATE TABLE IF NOT EXISTS {CEFR_GD2_BACKUP_TABLE} ("
            "word VARCHAR(64) PRIMARY KEY, cefr_level VARCHAR(8), "
            "cefr_suggested BOOLEAN, level_inherited BOOLEAN, "
            "cefr_basis VARCHAR(24), "
            "backed_up_at TIMESTAMPTZ NOT NULL DEFAULT now())")
        cur.execute("SELECT COUNT(*) FROM word_definitions "
                    "WHERE word = ANY(%s)", (words,))
        present = cur.fetchone()[0]
        cur.execute(
            f"INSERT INTO {CEFR_GD2_BACKUP_TABLE} "
            "(word, cefr_level, cefr_suggested, level_inherited, cefr_basis) "
            "SELECT word, cefr_level, cefr_suggested, level_inherited, "
            "cefr_basis FROM word_definitions WHERE word = ANY(%s) "
            "ON CONFLICT (word) DO NOTHING", (words,))
        inserted = cur.rowcount
        cur.execute(f"SELECT COUNT(*) FROM {CEFR_GD2_BACKUP_TABLE}")
        total = cur.fetchone()[0]
    return {"backup_table": CEFR_GD2_BACKUP_TABLE, "input": len(words),
            "present": present, "newly_backed_up": inserted,
            "backup_rows_total": total}


def cefr_gd2_apply(payload: dict) -> dict:
    """Một giao dịch: với mỗi change, UPDATE đúng dòng đang lệch giá trị
    đích; nếu payload có old_level thì chỉ áp khi cấp hiện tại còn khớp
    (chống áp lên trạng thái đã đổi bởi đợt khác). Idempotent."""
    import psycopg
    changes = _validate_gd2_apply(payload)
    counts = {"input": len(changes), "present": 0, "updated": 0,
              "skipped_old_level_mismatch": 0}
    conn = psycopg.connect(database_url())
    try:
        with conn, conn.cursor() as cur:
            for c in changes:
                cur.execute("SELECT cefr_level FROM word_definitions "
                            "WHERE word = %s", (c["word"],))
                row = cur.fetchone()
                if row is None:
                    continue
                counts["present"] += 1
                if c["old_level"] is not None and row[0] != c["old_level"]:
                    counts["skipped_old_level_mismatch"] += 1
                    continue
                cur.execute(
                    "UPDATE word_definitions SET cefr_level = %s, "
                    "cefr_basis = %s, cefr_suggested = %s WHERE word = %s "
                    "AND (cefr_level IS DISTINCT FROM %s OR "
                    "cefr_basis IS DISTINCT FROM %s OR "
                    "cefr_suggested IS DISTINCT FROM %s)",
                    (c["new_level"], c["new_basis"], c["new_suggested"],
                     c["word"], c["new_level"], c["new_basis"],
                     c["new_suggested"]))
                counts["updated"] += cur.rowcount
    finally:
        conn.close()
    counts["missing"] = counts["input"] - counts["present"]
    return counts


def cefr_gd2_restore() -> dict:
    """Khôi phục cefr_level + cefr_suggested + cefr_basis từ bảng sao lưu
    GĐ2 cho mọi dòng đang lệch."""
    import psycopg
    conn = psycopg.connect(database_url())
    try:
        with conn, conn.cursor() as cur:
            cur.execute(
                f"UPDATE word_definitions wd SET "
                "cefr_level = b.cefr_level, "
                "cefr_suggested = b.cefr_suggested, "
                "cefr_basis = b.cefr_basis "
                f"FROM {CEFR_GD2_BACKUP_TABLE} b WHERE b.word = wd.word AND ("
                "wd.cefr_level IS DISTINCT FROM b.cefr_level OR "
                "wd.cefr_suggested IS DISTINCT FROM b.cefr_suggested OR "
                "wd.cefr_basis IS DISTINCT FROM b.cefr_basis)")
            restored = cur.rowcount
    finally:
        conn.close()
    return {"restored": restored, "backup_table": CEFR_GD2_BACKUP_TABLE}


# --------------------------------------------------------------------------
# Gieo RP cho TÀI KHOẢN KIỂM THỬ (2026-10-25, mục 6 đợt hậu-audit UX):
# kiểm chứng nhánh RP tăng/giảm từ mức dương trên live cần một hồ sơ game
# có sẵn RP. Endpoint tối thiểu, chỉ chạm đúng cột rp của hồ sơ liên kết
# với email được nêu đích danh; vẫn sau cổng Bearer token như mọi job.
# --------------------------------------------------------------------------
SEED_RP_MAX = 5000


def _validate_seed_rp(payload: dict):
    """Logic thuần (test được không cần DB): trả (email, rp) hoặc raise
    ValueError với mã lỗi ngắn."""
    email = payload.get("email")
    if not isinstance(email, str) or not email.strip() or "@" not in email:
        raise ValueError("bad_email")
    rp = payload.get("rp")
    if isinstance(rp, bool) or not isinstance(rp, int):
        raise ValueError("bad_rp_type")
    if rp < 0 or rp > SEED_RP_MAX:
        raise ValueError("bad_rp_range")
    return email.strip(), rp


def test_seed_rp(payload: dict) -> dict:
    """Đặt rp cho hồ sơ game liên kết với tài khoản có email cho trước.
    Chỉ UPDATE cột rp; wins/streak/total_words giữ nguyên. Trả trạng
    thái trước/sau để đối chiếu; không tìm thấy → {"error": ...}."""
    email, rp = _validate_seed_rp(payload)
    with _pg() as conn, conn.cursor() as cur:
        cur.execute("SELECT id FROM accounts WHERE email = %s", (email,))
        row = cur.fetchone()
        if row is None:
            return {"error": "account_not_found", "email": email}
        account_id = row[0]
        cur.execute("SELECT id, rp FROM profiles WHERE account_id = %s",
                    (account_id,))
        row = cur.fetchone()
        if row is None:
            return {"error": "profile_not_found", "email": email}
        profile_id, rp_before = row
        cur.execute("UPDATE profiles SET rp = %s, updated_at = now() "
                    "WHERE id = %s", (rp, profile_id))
    log(f"test-seed-rp: {email} profile {profile_id}: {rp_before} -> {rp}")
    return {"email": email, "account_id": account_id,
            "profile_id": profile_id, "rp_before": rp_before,
            "rp_after": rp}


# --------------------------------------------------------------------------
# Đợt 7 — ALIGN nghĩa từ điển B7 (2026-10-27, chương trình "Sửa cả cụm
# trước 7/11", mục 8 của SUA-CA-CUM-7-11-DESIGN): bộ endpoint align theo
# đúng mẫu glossfix (backup có tên bảng do caller chỉ định -> apply có
# chốt chặn expect_vi trong 1 giao dịch -> restore từ backup), cộng rút
# mẫu có seed và liệt kê các quần thể Tầng 1:
#   (a) t1a/pool   — định nghĩa của các từ thuộc pool chơi được của game
#       Nối Từ: pool dựng theo server/src/game/gradedPool.ts (allowlist
#       CEFR gốc 7.803 từ trong cefr-allowlist.json đóng gói kèm service
#       + ánh xạ word_forms -> lemma; loại chuỗi kết thúc 'x'; luật loại
#       số nhiều "+s" sau âm xuýt khi có dạng "+es" đúng).
#   (b) t1b/lookup — định nghĩa của các từ được tra nhiều nhất theo
#       dictionary_lookup_history (tổng lookup_count, tối đa 500 từ).
#   (c) t1c/cefr   — rổ chuẩn CEFR: cefr_suggested không phải true, cấp
#       A1 -> B2, thứ tự A1 trước.
# Backup align chụp TỪNG ĐỊNH NGHĨA (word, pos, meaning_en, meaning_vi)
# thay vì nguyên JSONB như glossfix; idempotent theo khoá định nghĩa —
# bản chụp đầu tiên thắng, chạy lại không ghi đè.
# --------------------------------------------------------------------------
_ALIGN_TABLE_RE = re.compile(r"^dict_backup_[a-z0-9_]{1,48}$")
CEFR_ORDER = {"A1": 0, "A2": 1, "B1": 2, "B2": 3, "C1": 4, "C2": 5}
ALIGN_LOOKUP_WORD_LIMIT = 500


def _validate_align_table(name):
    """Logic thuần: tên bảng backup do caller chỉ định phải thuộc họ
    dict_backup_* (chữ thường/số/gạch dưới) — tên này được nội suy vào
    SQL nên whitelist là chốt chặn duy nhất. Trả tên hoặc raise."""
    if not isinstance(name, str) or not _ALIGN_TABLE_RE.match(name):
        raise ValueError("bad_table")
    return name


def _validate_align_fixes(payload: dict):
    """Logic thuần: kiểm payload fixes của align — mỗi fix là dict
    {word, pos, meaning_en, expect_vi, new_vi} với word/new_vi là chuỗi
    khác rỗng, pos là chuỗi, meaning_en/expect_vi là chuỗi hoặc None;
    khoá (word, pos, meaning_en) không được trùng. Trả list đã chuẩn hoá
    hoặc raise ValueError với mã ngắn."""
    fixes = payload.get("fixes")
    if not isinstance(fixes, list) or not fixes:
        raise ValueError("bad_fixes")
    out, seen = [], set()
    for f in fixes:
        if not isinstance(f, dict):
            raise ValueError("bad_fix_item")
        w = f.get("word")
        if not isinstance(w, str) or not w:
            raise ValueError(f"bad_word:{w}")
        if not isinstance(f.get("pos"), str):
            raise ValueError(f"bad_pos:{w}")
        if f.get("meaning_en") is not None and \
                not isinstance(f.get("meaning_en"), str):
            raise ValueError(f"bad_meaning_en:{w}")
        if f.get("expect_vi") is not None and \
                not isinstance(f.get("expect_vi"), str):
            raise ValueError(f"bad_expect_vi:{w}")
        nv = f.get("new_vi")
        if not isinstance(nv, str) or not nv:
            raise ValueError(f"bad_new_vi:{w}")
        key = (w, f["pos"], f.get("meaning_en"))
        if key in seen:
            raise ValueError(f"dup_fix:{w}")
        seen.add(key)
        out.append({"word": w, "pos": f["pos"],
                    "meaning_en": f.get("meaning_en"),
                    "expect_vi": f.get("expect_vi"), "new_vi": nv})
    return out


def _align_sample_items(items: list[dict], seed: int, limit: int):
    """Logic thuần: rút mẫu ngẫu nhiên TÁI LẬP được — sắp xếp quần thể
    theo khoá xác định (word, pos, meaning_en) rồi dùng
    random.Random(seed).sample. limit >= cỡ quần thể -> trả toàn bộ
    (đã sắp xếp). seed/limit sai kiểu -> ValueError."""
    if isinstance(seed, bool) or not isinstance(seed, int):
        raise ValueError("bad_seed")
    if isinstance(limit, bool) or not isinstance(limit, int) or limit <= 0:
        raise ValueError("bad_limit")
    ordered = sorted(items, key=lambda d: (d["word"], d.get("pos") or "",
                                           d.get("meaning_en") or ""))
    if limit >= len(ordered):
        return ordered
    return random.Random(seed).sample(ordered, limit)


def _is_game_word(s: str) -> bool:
    return bool(re.fullmatch(r"[a-z]+", s or "")) and 2 <= len(s) <= 24


def _pool_playable_words(allowlist: dict, form_pairs) -> set:
    """Logic thuần — tái lập phần xác định TẬP CHUỖI CHƠI ĐƯỢC của
    gradedPool.ts (buildGradedPool): lemma hợp lệ theo luật game; form
    chỉ tính khi lemma thuộc allowlist; loại dạng '+s' sai sau âm xuýt
    khi dữ liệu có dạng '+es' đúng cho cùng lemma; chuỗi kết thúc 'x'
    bị loại khỏi pool chơi được ở mọi cấp."""
    valid = {w for w in allowlist if _is_game_word(w)}
    pair_set = {(f, l) for f, l in form_pairs}
    system = set(valid)
    for form, lemma in pair_set:
        if lemma not in valid or form == lemma or not _is_game_word(form):
            continue
        if form == lemma + "s" and re.search(r"(?:s|x|z|ch|sh)$", lemma) \
                and (lemma + "es", lemma) in pair_set:
            continue
        system.add(form)
    return {w for w in system if not w.endswith("x")}


_FLATTEN_SQL = (
    "SELECT wd.word, d->>'pos', d->>'meaning_en', d->>'meaning_vi', "
    "wd.cefr_level FROM word_definitions wd, "
    "LATERAL jsonb_array_elements(wd.definitions) AS d")


def _item(word, pos, meaning_en, meaning_vi, cefr_level, **extra):
    d = {"word": word, "pos": pos, "meaning_en": meaning_en,
         "meaning_vi": meaning_vi, "cefr_level": cefr_level}
    d.update(extra)
    return d


def _defs_for_words(cur, words: list[str]) -> list[dict]:
    if not words:
        return []
    cur.execute(_FLATTEN_SQL + " WHERE wd.word = ANY(%s)", (words,))
    return [_item(*r) for r in cur.fetchall()]


def _pool_population(cur):
    """Quần thể (a): định nghĩa của các từ thuộc pool chơi được."""
    path = os.path.join(BASE_DIR, "cefr-allowlist.json")
    if not os.path.exists(path):
        raise ValueError("allowlist_missing")
    with open(path, encoding="utf-8") as f:
        allowlist = (json.load(f).get("words") or {})
    allowlist = {str(k).lower(): v for k, v in allowlist.items()}
    cur.execute("SELECT DISTINCT form, lemma FROM word_forms "
                "WHERE lemma = ANY(%s)", (sorted(allowlist),))
    pairs = [(r[0].lower(), r[1].lower()) for r in cur.fetchall()]
    playable = _pool_playable_words(allowlist, pairs)
    items = _defs_for_words(cur, sorted(playable))
    return {"population": "t1a_pool", "pool_words": len(playable),
            "words_with_definitions": len({i["word"] for i in items}),
            "definitions": len(items)}, items


def _lookup_population(cur):
    """Quần thể (b): định nghĩa của các từ được tra nhiều nhất."""
    cur.execute(
        "SELECT word, SUM(lookup_count)::int FROM "
        "dictionary_lookup_history GROUP BY word "
        "ORDER BY 2 DESC, word LIMIT %s", (ALIGN_LOOKUP_WORD_LIMIT,))
    rows = cur.fetchall()
    counts = {w: n for w, n in rows}
    items = _defs_for_words(cur, [w for w, _ in rows])
    for it in items:
        it["lookup_count"] = counts.get(it["word"])
    items.sort(key=lambda d: (-(d.get("lookup_count") or 0), d["word"],
                              d.get("pos") or "", d.get("meaning_en") or ""))
    return {"population": "t1b_lookup", "words": len(rows),
            "definitions": len(items),
            "top": [{"word": w, "lookup_count": n} for w, n in rows[:50]]}, \
        items


def _cefr_population(cur, levels=("A1", "A2", "B1", "B2")):
    """Quần thể (c): rổ chuẩn CEFR (cefr_suggested không phải true)."""
    cur.execute(_FLATTEN_SQL + " WHERE wd.cefr_suggested IS NOT TRUE "
                "AND wd.cefr_level = ANY(%s)", (list(levels),))
    items = [_item(*r) for r in cur.fetchall()]
    items.sort(key=lambda d: (CEFR_ORDER.get(d["cefr_level"], 99),
                              d["word"], d.get("pos") or "",
                              d.get("meaning_en") or ""))
    return {"population": "t1c_cefr",
            "words": len({i["word"] for i in items}),
            "definitions": len(items)}, items


def _population_items(cur, spec):
    """spec: chuỗi ('t1a'|'t1b'|'t1c'|'all' + bí danh) hoặc dict
    {kind, words?, levels?}. Trả (meta, items)."""
    if isinstance(spec, str):
        kind, spec = spec, {}
    elif isinstance(spec, dict):
        kind = spec.get("kind", "")
    else:
        raise ValueError("bad_population")
    if kind in ("t1a", "pool", "game_pool"):
        return _pool_population(cur)
    if kind in ("t1b", "lookup", "most_looked_up"):
        return _lookup_population(cur)
    if kind in ("t1c", "cefr", "cefr_basket"):
        levels = spec.get("levels") or ("A1", "A2", "B1", "B2")
        if not all(isinstance(x, str) and x in CEFR_ORDER for x in levels):
            raise ValueError("bad_levels")
        return _cefr_population(cur, tuple(levels))
    if kind == "all":
        cur.execute(_FLATTEN_SQL)
        items = [_item(*r) for r in cur.fetchall()]
        return {"population": "all",
                "words": len({i["word"] for i in items}),
                "definitions": len(items)}, items
    if kind == "words":
        words = _dedupe(spec.get("words") or [])
        if not words:
            raise ValueError("bad_words")
        items = _defs_for_words(cur, words)
        return {"population": "words", "words": len(words),
                "definitions": len(items)}, items
    raise ValueError("bad_population")


def align_population() -> dict:
    with _pg() as conn, conn.cursor() as cur:
        out = {}
        for key, fn in (("t1a_pool", _pool_population),
                        ("t1b_lookup", _lookup_population),
                        ("t1c_cefr", _cefr_population)):
            meta, items = fn(cur)
            out[key] = {**meta, "items": items}
    return out


def align_sample(payload: dict) -> dict:
    seed = payload.get("seed")
    limit = payload.get("limit")
    if isinstance(seed, bool) or not isinstance(seed, int):
        raise ValueError("bad_seed")
    if isinstance(limit, bool) or not isinstance(limit, int) or limit <= 0:
        raise ValueError("bad_limit")
    with _pg() as conn, conn.cursor() as cur:
        meta, items = _population_items(cur, payload.get("population"))
    sample = _align_sample_items(items, seed, limit)
    return {"meta": meta, "seed": seed, "limit": limit,
            "sample_size": len(sample), "items": sample}


def align_backup(payload: dict) -> dict:
    """Chụp (word, pos, meaning_en, meaning_vi) của các dòng SẼ sửa vào
    bảng backup caller chỉ định. Phạm vi: payload.fixes (đúng các định
    nghĩa đó) > payload.words (mọi định nghĩa của các từ) > toàn bộ.
    Idempotent: khoá định nghĩa đã có trong backup thì giữ bản đầu."""
    import psycopg
    table = _validate_align_table(payload.get("table"))
    fixes = None
    if payload.get("fixes"):
        fixes = _validate_align_fixes(payload)
    words = _dedupe(payload.get("words") or [])
    conn = psycopg.connect(database_url())
    try:
        with conn, conn.cursor() as cur:
            cur.execute(
                f"CREATE TABLE IF NOT EXISTS {table} ("
                "word VARCHAR(64) NOT NULL, pos TEXT, meaning_en TEXT, "
                "meaning_vi TEXT, "
                "backed_up_at TIMESTAMPTZ NOT NULL DEFAULT now())")
            if fixes is not None:
                source = []
                for fx in fixes:
                    cur.execute(
                        _FLATTEN_SQL + " WHERE wd.word = %s AND "
                        "d->>'pos' IS NOT DISTINCT FROM %s AND "
                        "d->>'meaning_en' IS NOT DISTINCT FROM %s",
                        (fx["word"], fx["pos"], fx["meaning_en"]))
                    source.extend(cur.fetchall())
            elif words:
                cur.execute(_FLATTEN_SQL + " WHERE wd.word = ANY(%s)",
                            (words,))
                source = cur.fetchall()
            else:
                cur.execute(_FLATTEN_SQL)
                source = cur.fetchall()
            cur.execute(f"SELECT word, pos, meaning_en FROM {table}")
            existing = {(r[0], r[1], r[2]) for r in cur.fetchall()}
            fresh = [r for r in source
                     if (r[0], r[1], r[2]) not in existing]
            for r in fresh:
                cur.execute(
                    f"INSERT INTO {table} (word, pos, meaning_en, "
                    "meaning_vi) VALUES (%s, %s, %s, %s)",
                    (r[0], r[1], r[2], r[3]))
            cur.execute(f"SELECT COUNT(*) FROM {table}")
            total = cur.fetchone()[0]
    finally:
        conn.close()
    return {"backup_table": table, "source_definitions": len(source),
            "newly_backed_up": len(fresh), "backup_rows_total": total}


def align_apply(payload: dict) -> dict:
    """Áp fixes align trong MỘT giao dịch, theo đúng mẫu glossfix: mỗi
    fix chỉ UPDATE khi gloss hiện tại == expect_vi (chốt chặn chống sửa
    nhầm dòng đã drift). Trả applied/skipped + đếm chi tiết."""
    fixes = _validate_align_fixes(payload)
    res = glossfix_apply(fixes)
    counts = res["counts"]
    applied = counts.get("applied", 0)
    skipped = len(fixes) - applied
    return {"applied": applied, "skipped": skipped, "counts": counts,
            "details": res["details"]}


def align_restore(payload: dict) -> dict:
    """Khôi phục meaning_vi từ bảng backup align cho mọi định nghĩa
    đang lệch giá trị đã chụp. Một giao dịch."""
    import psycopg
    from psycopg.types.json import Jsonb
    table = _validate_align_table(payload.get("table"))
    conn = psycopg.connect(database_url())
    try:
        with conn, conn.cursor() as cur:
            cur.execute("SELECT 1 FROM information_schema.tables WHERE "
                        "table_schema = 'public' AND table_name = %s",
                        (table,))
            if cur.fetchone() is None:
                raise ValueError("backup_table_missing")
            cur.execute(f"SELECT word, pos, meaning_en, meaning_vi "
                        f"FROM {table}")
            backup_rows = cur.fetchall()
            by_word: dict[str, list] = {}
            for r in backup_rows:
                by_word.setdefault(r[0], []).append(r)
            restored = 0
            words_touched = 0
            for word, rows in by_word.items():
                cur.execute("SELECT definitions FROM word_definitions "
                            "WHERE word = %s FOR UPDATE", (word,))
                row = cur.fetchone()
                if row is None:
                    continue
                defs = row[0]
                changed = False
                for _, pos, meaning_en, meaning_vi in rows:
                    for d in defs:
                        if d.get("pos") == pos and \
                                d.get("meaning_en") == meaning_en and \
                                d.get("meaning_vi") != meaning_vi:
                            d["meaning_vi"] = meaning_vi
                            restored += 1
                            changed = True
                            break
                if changed:
                    cur.execute(
                        "UPDATE word_definitions SET definitions = %s "
                        "WHERE word = %s", (Jsonb(defs), word))
                    words_touched += 1
    finally:
        conn.close()
    return {"backup_table": table, "backup_rows": len(backup_rows),
            "restored": restored, "words_touched": words_touched}


# --------------------------------------------------------------------------
# Đợt chuyển database sang Neon (2026-10-25) — baseline counts, chuyển
# dữ liệu, đối chiếu. Đích lấy từ env NEON_DATABASE_URL của CHÍNH service
# (không đi qua body, không in ra log/response ở bất kỳ đâu).
# Đường A (đúng runbook): pg_dump/pg_restore bằng binary trong image —
# chỉ dùng khi pg_dump có phiên bản >= 16 (khớp server nguồn PG16).
# Đường B (dự phòng khi image không có binary >= 16): tạo schema trên
# đích bằng chính chuỗi migration của app (bản sao nguyên vẹn trong
# neon_migrations/, thứ tự y hệt server/src/db/migrate.ts) rồi sao chép
# dữ liệu bằng COPY protocol của psycopg (FK trigger tắt trong lúc chép
# bằng quyền owner, thứ tự bảng theo topo FK, setval sequence cuối).
# Cả hai đường đều kết thúc bằng đối chiếu số dòng TỪNG bảng + điểm
# 'decide' — lệch là trạng thái "mismatch", không tự coi là xong.
# --------------------------------------------------------------------------
NEON_URL = _env("NEON_DATABASE_URL")
NEON_MIGRATIONS_DIR = os.path.join(BASE_DIR, "neon_migrations")
NEON_MIGRATION_FILES = [
    "schema.sql",
    "001b_segments_audio_clip_url_nullable.sql",
    "002_wordchain.sql",
    "003_add_guest_id.sql",
    "004_accounts.sql",
    "005_reset_tokens.sql",
    "006_profiles_account_id.sql",
    "007_refactor_platform.sql",
    "008_check_constraints.sql",
    "009_foreign_keys.sql",
    "010_indexes.sql",
    "011_article_attempts.sql",
    "012_merge_practice_articles_profile_id.sql",
    "013_hardening.sql",
    "014_dictionary_dataset.sql",
    "015_accounts_avatar_default.sql",
    "016_token_version.sql",
    "017_job_progress.sql",
    "018_attempt_word_stats.sql",
    "019_attempt_legacy_columns.sql",
    "020_job_idempotency_keys.sql",
    "021_attempt_punctuation_mode.sql",
    "022_vocab_study_fsrs.sql",
    "023_vocab_session_item_state.sql",
    "024_word_tags.sql",
    "025_typing_error_diagnosis.sql",
]
_neon_job: dict = {"status": "idle", "started_at": None,
                   "finished_at": None, "mode": None, "error": None}
_neon_lock = threading.Lock()


def _split_sql(sql_text: str) -> list[str]:
    """Tách script SQL thành từng statement — tôn trọng chuỗi '...',
    định danh "...", chú thích -- và /* */, và dollar-quoting
    $tag$...$tag$ (khối DO trong migration 022/024). Logic thuần."""
    stmts: list[str] = []
    buf: list[str] = []
    i, n = 0, len(sql_text)
    state = None  # None | "'" | '"' | 'line' | 'block' | ('$', tag)
    while i < n:
        ch = sql_text[i]
        nxt = sql_text[i + 1] if i + 1 < n else ""
        if state is None:
            if ch == "-" and nxt == "-":
                state = "line"
                buf.append(ch)
                i += 1
                continue
            if ch == "/" and nxt == "*":
                state = "block"
                buf.append(ch)
                i += 1
                continue
            if ch in ("'", '"'):
                state = ch
                buf.append(ch)
                i += 1
                continue
            if ch == "$":
                m = re.match(r"\$[A-Za-z_][A-Za-z_0-9]*\$|\$\$",
                             sql_text[i:])
                if m:
                    state = ("$", m.group(0))
                    buf.append(m.group(0))
                    i += len(m.group(0))
                    continue
                buf.append(ch)
                i += 1
                continue
            if ch == ";":
                stmt = "".join(buf).strip()
                if stmt:
                    stmts.append(stmt)
                buf = []
                i += 1
                continue
            buf.append(ch)
            i += 1
            continue
        if state == "line":
            buf.append(ch)
            if ch == "\n":
                state = None
            i += 1
            continue
        if state == "block":
            buf.append(ch)
            if ch == "*" and nxt == "/":
                buf.append(nxt)
                i += 2
                state = None
                continue
            i += 1
            continue
        if state in ("'", '"'):
            buf.append(ch)
            if ch == state:
                if nxt == state:
                    buf.append(nxt)
                    i += 2
                    continue
                state = None
            i += 1
            continue
        # dollar-quoting
        tag = state[1]
        if sql_text.startswith(tag, i):
            buf.append(tag)
            i += len(tag)
            state = None
            continue
        buf.append(ch)
        i += 1
    tail = "".join(buf).strip()
    if tail:
        stmts.append(tail)
    return stmts


def _topo_order(tables: list[str],
                edges: list[tuple[str, str]]) -> list[str]:
    """edges: (bảng_phụ_thuộc, bảng_được_tham_chiếu) -> thứ tự chép mà
    bảng được tham chiếu đứng trước. Tự tham chiếu bị bỏ; chu trình còn
    lại phá theo thứ tự tên (phía đích còn DISABLE TRIGGER bảo vệ)."""
    deps: dict[str, set] = {t: set() for t in tables}
    for child, parent in edges:
        if child in deps and parent in deps and child != parent:
            deps[child].add(parent)
    order: list[str] = []
    done: set = set()
    remaining = list(tables)
    while remaining:
        ready = [t for t in remaining if deps[t] <= done]
        if not ready:
            ready = [sorted(remaining)[0]]
        for t in sorted(ready):
            order.append(t)
            done.add(t)
            remaining.remove(t)
    return order


def _connect(url: str, autocommit: bool = True):
    import psycopg
    return psycopg.connect(url, autocommit=autocommit)


def _counts_on(conn) -> dict:
    from psycopg import sql as psql
    out: dict = {}
    with conn.cursor() as cur:
        cur.execute("SELECT pg_database_size(current_database())")
        out["db_size_bytes"] = cur.fetchone()[0]
        cur.execute(
            "SELECT table_name FROM information_schema.tables "
            "WHERE table_schema = 'public' AND table_type = 'BASE TABLE' "
            "ORDER BY table_name")
        tables = [r[0] for r in cur.fetchall()]
        counts: dict = {}
        for t in tables:
            cur.execute(psql.SQL("SELECT COUNT(*) FROM {}")
                        .format(psql.Identifier(t)))
            counts[t] = cur.fetchone()[0]
        out["tables"] = counts
        out["total_tables"] = len(tables)
        out["total_rows"] = sum(counts.values())
        cur.execute("SELECT cefr_level FROM word_definitions "
                    "WHERE word = 'decide'")
        row = cur.fetchone()
        out["decide_cefr"] = row[0] if row else None
        cur.execute("SELECT COUNT(*) FROM word_definitions")
        out["word_definitions_rows"] = cur.fetchone()[0]
    return out


def db_counts(target: str) -> dict:
    if target == "neon":
        if not NEON_URL:
            raise RuntimeError("NEON_DATABASE_URL not set on service")
        url = NEON_URL
    else:
        url = database_url()
    with _connect(url) as conn:
        return _counts_on(conn)


def neon_toolcheck() -> dict:
    out: dict = {}
    for name in ("pg_dump", "pg_restore", "psql"):
        path = shutil.which(name)
        version = None
        if path:
            try:
                p = subprocess.run([path, "--version"], capture_output=True,
                                   text=True, timeout=15)
                version = (p.stdout or p.stderr or "").strip()
            except Exception as e:  # noqa: BLE001
                version = f"err:{type(e).__name__}"
        out[name] = {"path": path, "version": version}
    return out


def _pg_major(version: str | None) -> int | None:
    if not version:
        return None
    m = re.search(r"\)\s*(\d+)", version)
    return int(m.group(1)) if m else None


def _source_parts() -> tuple:
    return (os.environ.get("PG_HOST", "localhost"),
            os.environ.get("PG_PORT", "5432"),
            os.environ.get("PG_DATABASE", "articles_practice"),
            os.environ.get("PG_USER", "postgres"),
            os.environ.get("PG_PASSWORD", ""))


def _neon_parts() -> tuple:
    from urllib.parse import unquote, urlparse
    u = urlparse(NEON_URL)
    return (u.hostname, str(u.port or 5432),
            (u.path or "/neondb").lstrip("/"),
            unquote(u.username or ""), unquote(u.password or ""))


def _pg_env(parts: tuple, sslmode: str | None = None) -> dict:
    host, port, db, user, pw = parts
    env = dict(os.environ)
    env.update({"PGHOST": host, "PGPORT": str(port), "PGDATABASE": db,
                "PGUSER": user, "PGPASSWORD": pw})
    if sslmode:
        env["PGSSLMODE"] = sslmode
    else:
        env.pop("PGSSLMODE", None)
    return env


def _neon_dump_restore() -> dict:
    """Đường A — pg_dump -Fc từ nguồn nội bộ, pg_restore vào Neon.
    Mật khẩu chỉ truyền qua env PGPASSWORD của tiến trình con, không
    bao giờ nằm trong argv. pg_restore có thể trả rc=1 vì cảnh báo
    không nghiêm trọng (--clean trên DB trống): đúng/sai do đối chiếu
    số dòng quyết định, rc + stderr được ghi lại đầy đủ tại đây."""
    dump_path = os.path.join(JOB_DIR, "neon-dump.pgdump")
    d = subprocess.run(
        ["pg_dump", "-Fc", "-f", dump_path],
        env=_pg_env(_source_parts()), capture_output=True, text=True,
        timeout=1800)
    if d.returncode != 0:
        raise RuntimeError(
            f"pg_dump rc={d.returncode}: {(d.stderr or '')[-800:]}")
    size = os.path.getsize(dump_path)
    r = subprocess.run(
        ["pg_restore", "--no-owner", "--no-privileges", "--clean",
         "--if-exists", "-d", _neon_parts()[2], dump_path],
        env=_pg_env(_neon_parts(), sslmode="require"),
        capture_output=True, text=True, timeout=1800)
    return {"dump_bytes": size, "dump_rc": d.returncode,
            "restore_rc": r.returncode,
            "restore_stderr_tail": (r.stderr or "")[-1500:]}


def _apply_neon_schema(conn) -> dict:
    """Tạo schema trên Neon bằng chuỗi migration của app. Đích có sẵn
    bảng (restore dở dang/lần chạy trước) -> xoá schema làm lại từ đầu,
    không vá chắp (database đích là DB mới dành riêng cho đợt này)."""
    files_run: list[str] = []
    total = 0
    with conn.cursor() as cur:
        cur.execute(
            "SELECT COUNT(*) FROM information_schema.tables "
            "WHERE table_schema = 'public' AND table_type = 'BASE TABLE'")
        if cur.fetchone()[0]:
            cur.execute("DROP SCHEMA public CASCADE")
            cur.execute("CREATE SCHEMA public")
    for fname in NEON_MIGRATION_FILES:
        path = os.path.join(NEON_MIGRATIONS_DIR, fname)
        with open(path, encoding="utf-8") as f:
            stmts = _split_sql(f.read())
        # Bỏ statement điều khiển giao dịch trần: các lệnh chạy tuần tự
        # trên kết nối autocommit, lỗi giữa chừng thì dọn schema làm lại.
        stmts = [s for s in stmts
                 if s.strip().upper() not in ("BEGIN", "COMMIT")]
        with conn.cursor() as cur:
            for st in stmts:
                cur.execute(st)
        total += len(stmts)
        files_run.append(fname)
    return {"files": files_run, "statements": total}


def _copy_all(src_url: str, dst_url: str) -> dict:
    """Đường B — sao chép mọi bảng public bằng COPY protocol."""
    from psycopg import sql as psql
    result: dict = {"tables": {}, "order": [], "sequences_set": []}
    src = _connect(src_url)
    dst = _connect(dst_url, autocommit=False)
    try:
        with src.cursor() as cur:
            cur.execute(
                "SELECT table_name FROM information_schema.tables "
                "WHERE table_schema = 'public' "
                "AND table_type = 'BASE TABLE' ORDER BY table_name")
            tables = [r[0] for r in cur.fetchall()]
            cur.execute(
                "SELECT DISTINCT kcu.table_name, ccu.table_name "
                "FROM information_schema.referential_constraints rc "
                "JOIN information_schema.key_column_usage kcu "
                "  ON kcu.constraint_name = rc.constraint_name "
                " AND kcu.constraint_schema = rc.constraint_schema "
                "JOIN information_schema.constraint_column_usage ccu "
                "  ON ccu.constraint_name = rc.constraint_name "
                " AND ccu.constraint_schema = rc.constraint_schema")
            edges = [(r[0], r[1]) for r in cur.fetchall()]
            cols: dict = {}
            for t in tables:
                cur.execute(
                    "SELECT column_name FROM information_schema.columns "
                    "WHERE table_schema = 'public' AND table_name = %s "
                    "AND is_generated = 'NEVER' ORDER BY ordinal_position",
                    (t,))
                cols[t] = [r[0] for r in cur.fetchall()]
        order = _topo_order(tables, edges)
        result["order"] = order
        with dst.cursor() as cur:
            for t in order:
                cur.execute(psql.SQL("ALTER TABLE {} DISABLE TRIGGER ALL")
                            .format(psql.Identifier(t)))
            for t in order:
                collist = psql.SQL(", ").join(
                    psql.Identifier(c) for c in cols[t])
                copy_src = psql.SQL("COPY {} ({}) TO STDOUT").format(
                    psql.Identifier(t), collist)
                copy_dst = psql.SQL("COPY {} ({}) FROM STDIN").format(
                    psql.Identifier(t), collist)
                with src.cursor() as scur, cur.copy(copy_dst) as dcopy:
                    with scur.copy(copy_src) as scopy:
                        for data in scopy:
                            dcopy.write(data)
                cur.execute(psql.SQL("SELECT COUNT(*) FROM {}")
                            .format(psql.Identifier(t)))
                result["tables"][t] = cur.fetchone()[0]
            with src.cursor() as scur:
                scur.execute(
                    "SELECT table_name, column_name "
                    "FROM information_schema.columns "
                    "WHERE table_schema = 'public' "
                    "AND column_default LIKE 'nextval%'")
                seq_cols = scur.fetchall()
            for t, c in seq_cols:
                cur.execute("SELECT pg_get_serial_sequence(%s, %s)", (t, c))
                seqname = cur.fetchone()[0]
                if not seqname:
                    continue
                cur.execute(psql.SQL("SELECT COALESCE(MAX({}), 0) FROM {}")
                            .format(psql.Identifier(c),
                                    psql.Identifier(t)))
                mx = cur.fetchone()[0]
                if mx and mx > 0:
                    cur.execute("SELECT setval(%s, %s, true)", (seqname, mx))
                else:
                    cur.execute("SELECT setval(%s, 1, false)", (seqname,))
                result["sequences_set"].append(f"{t}.{c}")
            for t in order:
                cur.execute(psql.SQL("ALTER TABLE {} ENABLE TRIGGER ALL")
                            .format(psql.Identifier(t)))
        dst.commit()
    finally:
        src.close()
        dst.close()
    return result


def _neon_schema_and_copy() -> dict:
    with _connect(NEON_URL) as conn:
        schema = _apply_neon_schema(conn)
    copy = _copy_all(database_url(), NEON_URL)
    return {"schema": schema, "copy": copy}


def _counts_diff(a: dict, b: dict) -> dict:
    diff: dict = {}
    ta, tb = a.get("tables", {}), b.get("tables", {})
    for t in sorted(set(ta) | set(tb)):
        if ta.get(t) != tb.get(t):
            diff[t] = {"source": ta.get(t), "neon": tb.get(t)}
    if a.get("decide_cefr") != b.get("decide_cefr"):
        diff["__decide_cefr__"] = {"source": a.get("decide_cefr"),
                                   "neon": b.get("decide_cefr")}
    return diff


def _run_neon_migrate() -> None:
    def upd(**kw):
        with _neon_lock:
            _neon_job.update(kw)

    try:
        upd(status="running", started_at=time.time(), finished_at=None,
            mode=None, error=None, mode_a_error=None)
        if not NEON_URL:
            raise RuntimeError("NEON_DATABASE_URL not set on service")
        src_counts = db_counts("source")
        upd(source_counts=src_counts)
        tc = neon_toolcheck()
        upd(toolcheck=tc)
        mode = None
        dump_info = None
        copy_info = None
        major = _pg_major(tc.get("pg_dump", {}).get("version"))
        if (tc.get("pg_dump", {}).get("path")
                and tc.get("pg_restore", {}).get("path")
                and major is not None and major >= 16):
            try:
                dump_info = _neon_dump_restore()
                mode = "pg_dump_restore"
            except Exception as e:  # noqa: BLE001 — rơi xuống đường B
                upd(mode_a_error=f"{type(e).__name__}: {e}")
        if mode is None:
            copy_info = _neon_schema_and_copy()
            mode = ("migrations_copy_fallback"
                    if _neon_job.get("mode_a_error") else "migrations_copy")
        upd(mode=mode, dump=dump_info, copy=copy_info)
        neon_counts = db_counts("neon")
        diff = _counts_diff(src_counts, neon_counts)
        upd(neon_counts=neon_counts, diff=diff,
            status="done" if not diff else "mismatch",
            finished_at=time.time())
        log(f"neon migrate finished status={_neon_job['status']} "
            f"mode={mode}")
    except Exception as e:  # noqa: BLE001
        upd(status="error", error=f"{type(e).__name__}: {e}",
            finished_at=time.time())
        log(f"neon migrate error: {type(e).__name__}")


def neon_migrate_start() -> bool:
    with _neon_lock:
        if _neon_job.get("status") == "running":
            return False
    threading.Thread(target=_run_neon_migrate, daemon=True).start()
    return True


# --------------------------------------------------------------------------
# HTTP
# --------------------------------------------------------------------------
class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):  # noqa: A003 — giảm ồn log
        pass

    # -- helpers ------------------------------------------------------------
    def _send(self, code: int, obj) -> None:
        import decimal
        body = json.dumps(
            obj, ensure_ascii=False,
            default=lambda o: float(o) if isinstance(o, decimal.Decimal)
            else str(o)).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _auth_ok(self) -> bool:
        return bool(TOOL_TOKEN) and \
            self.headers.get("Authorization", "") == f"Bearer {TOOL_TOKEN}"

    def _body_json(self) -> dict:
        n = int(self.headers.get("Content-Length", "0"))
        raw = self.rfile.read(n) if n else b""
        if self.headers.get("Content-Encoding") == "gzip":
            raw = gzip.decompress(raw)
        return json.loads(raw.decode("utf-8")) if raw else {}

    # -- routes -------------------------------------------------------------
    def do_GET(self):  # noqa: N802
        if self.path == "/healthz":
            return self._send(200, {"ok": True})
        if not self._auth_ok():
            return self._send(401, {"error": "unauthorized"})
        if self.path == "/status":
            with _state_lock:
                job = dict(_load_job)
            return self._send(200, {
                "service": "dict-tools-temp",
                "gemini_key_present": bool(GEMINI_API_KEY),
                "gemini_model": GEMINI_MODEL,
                "pg_host_present": bool(os.environ.get("PG_HOST")),
                "load_job": job})
        if self.path == "/jobs/load/summary":
            with _state_lock:
                job = dict(_load_job)
            return self._send(200, job)
        if self.path == "/jobs/pipeline-status":
            with _script_lock:
                jobs = dict(_script_jobs)
            return self._send(200, {"jobs": jobs})
        if self.path == "/jobs/neon-status":
            with _neon_lock:
                job = dict(_neon_job)
            return self._send(200, job)
        return self._send(404, {"error": "not_found"})

    def do_POST(self):  # noqa: N802
        if not self._auth_ok():
            return self._send(401, {"error": "unauthorized"})
        try:
            if self.path == "/fill-chunk":
                payload = self._body_json()
                items = payload.get("items", [])
                if len(items) > 250:
                    return self._send(400, {"error": "chunk_too_large"})
                results, stats = fill_chunk(items)
                return self._send(200, {"results": results, "stats": stats})
            if self.path == "/jobs/load":
                payload = self._body_json()
                dict_path = os.path.join(JOB_DIR, "dictionary-expansion.jsonl")
                forms_path = os.path.join(JOB_DIR, "word-forms-expansion.json")
                with open(dict_path, "w", encoding="utf-8") as f:
                    f.write(payload["dict_jsonl"])
                with open(forms_path, "w", encoding="utf-8") as f:
                    json.dump(payload["forms_json"], f, ensure_ascii=False)
                with _state_lock:
                    if _load_job["status"] == "running":
                        return self._send(409, {"error": "load_running"})
                t = threading.Thread(target=_run_load,
                                     args=(dict_path, forms_path), daemon=True)
                t.start()
                return self._send(202, {"started": True})
            if self.path == "/jobs/qc":
                return self._send(200, run_qc())
            if self.path == "/jobs/neon-toolcheck":
                self._body_json()
                return self._send(200, neon_toolcheck())
            if self.path == "/jobs/db-counts":
                payload = self._body_json()
                target = payload.get("target", "source")
                if target not in ("source", "neon"):
                    return self._send(400, {"error": "bad_target"})
                return self._send(200, db_counts(target))
            if self.path == "/jobs/neon-migrate":
                self._body_json()
                if not neon_migrate_start():
                    return self._send(409, {"error": "neon_job_running"})
                return self._send(202, {"started": True})
            if self.path == "/jobs/aifill-backup":
                payload = self._body_json()
                return self._send(200, aifill_backup(payload.get("words", [])))
            if self.path == "/jobs/aifill-apply":
                payload = self._body_json()
                return self._send(200, aifill_apply(payload.get("results", [])))
            if self.path == "/jobs/family-backup":
                payload = self._body_json()
                return self._send(200, family_backup(payload.get("words", [])))
            if self.path == "/jobs/family-apply":
                payload = self._body_json()
                return self._send(200, family_apply(payload.get("rows", [])))
            if self.path == "/jobs/family-clear":
                # BẮT BUỘC đọc body trước khi trả response (bài học 501:
                # route /jobs/qc không đọc body đã để byte thừa trên
                # keep-alive qua proxy làm request kế tiếp lệch method).
                payload = self._body_json()
                return self._send(200, family_clear(payload.get("words", [])))
            if self.path == "/jobs/suggested-count":
                payload = self._body_json()
                return self._send(200,
                                  suggested_count(payload.get("words", [])))
            if self.path == "/jobs/suggested-backup":
                payload = self._body_json()
                return self._send(200,
                                  suggested_backup(payload.get("words", [])))
            if self.path == "/jobs/suggested-apply":
                payload = self._body_json()
                return self._send(200,
                                  suggested_apply(payload.get("words", [])))
            if self.path == "/jobs/glossfix-backup":
                payload = self._body_json()
                return self._send(200,
                                  glossfix_backup(payload.get("words", [])))
            if self.path == "/jobs/glossfix-apply":
                payload = self._body_json()
                return self._send(200,
                                  glossfix_apply(payload.get("fixes", [])))
            if self.path == "/jobs/align-backup":
                payload = self._body_json()
                try:
                    result = align_backup(payload)
                except ValueError as ve:
                    return self._send(400, {"error": "bad_request",
                                            "detail": str(ve)})
                return self._send(200, result)
            if self.path == "/jobs/align-apply":
                payload = self._body_json()
                try:
                    result = align_apply(payload)
                except ValueError as ve:
                    return self._send(400, {"error": "bad_request",
                                            "detail": str(ve)})
                return self._send(200, result)
            if self.path == "/jobs/align-restore":
                payload = self._body_json()
                try:
                    result = align_restore(payload)
                except ValueError as ve:
                    return self._send(400, {"error": "bad_request",
                                            "detail": str(ve)})
                return self._send(200, result)
            if self.path == "/jobs/align-sample":
                payload = self._body_json()
                try:
                    result = align_sample(payload)
                except ValueError as ve:
                    return self._send(400, {"error": "bad_request",
                                            "detail": str(ve)})
                return self._send(200, result)
            if self.path == "/jobs/align-population":
                self._body_json()
                try:
                    result = align_population()
                except ValueError as ve:
                    return self._send(400, {"error": "bad_request",
                                            "detail": str(ve)})
                return self._send(200, result)
            if self.path == "/jobs/words-sample":
                payload = self._body_json()
                return self._send(200, words_sample(payload.get("words", [])))
            if self.path == "/jobs/cefr-audit":
                payload = self._body_json()
                return self._send(200, cefr_audit(payload))
            if self.path == "/jobs/cefr-backup":
                self._body_json()
                return self._send(200, cefr_backup())
            if self.path == "/jobs/cefr-gd1-apply":
                payload = self._body_json()
                try:
                    result = cefr_gd1_apply(payload)
                except ValueError as ve:
                    return self._send(400, {"error": "bad_request",
                                            "detail": str(ve)})
                return self._send(200, result)
            if self.path == "/jobs/cefr-gd1-restore":
                self._body_json()
                try:
                    result = cefr_gd1_restore()
                except ValueError as ve:
                    return self._send(400, {"error": "bad_request",
                                            "detail": str(ve)})
                return self._send(200, result)
            if self.path == "/jobs/cefr-gd2-backup":
                payload = self._body_json()
                try:
                    result = cefr_gd2_backup(payload)
                except ValueError as ve:
                    return self._send(400, {"error": "bad_request",
                                            "detail": str(ve)})
                return self._send(200, result)
            if self.path == "/jobs/cefr-gd2-apply":
                payload = self._body_json()
                try:
                    result = cefr_gd2_apply(payload)
                except ValueError as ve:
                    return self._send(400, {"error": "bad_request",
                                            "detail": str(ve)})
                return self._send(200, result)
            if self.path == "/jobs/cefr-gd2-restore":
                self._body_json()
                try:
                    result = cefr_gd2_restore()
                except ValueError as ve:
                    return self._send(400, {"error": "bad_request",
                                            "detail": str(ve)})
                return self._send(200, result)
            if self.path == "/jobs/test-seed-rp":
                payload = self._body_json()
                try:
                    result = test_seed_rp(payload)
                except ValueError as ve:
                    return self._send(400, {"error": "bad_request",
                                            "detail": str(ve)})
                if "error" in result:
                    return self._send(404, result)
                return self._send(200, result)
            if self.path in ("/jobs/evidence-mark-suggested",
                             "/jobs/evidence-apply", "/jobs/tags-apply",
                             "/jobs/ngsl-tags-apply",
                             "/jobs/topic-tags-apply"):
                # Đọc body trước khi trả response (bài học 501 — như
                # /jobs/family-clear).
                self._body_json()
                jobs = {
                    "/jobs/evidence-mark-suggested":
                        ("evidence-mark", "apply_evidence.py",
                         ["--mark-suggested"]),
                    "/jobs/evidence-apply":
                        ("evidence-apply", "apply_evidence.py", ["--apply"]),
                    "/jobs/tags-apply":
                        ("tags-apply", "load_word_tags.py", ["--apply"]),
                    # Đợt băng tần suất NGSL/NAWL (2026-10-28): loader
                    # tự backup word_tags trước khi ghi (xem docstring
                    # của load_ngsl_nawl_tags.py).
                    "/jobs/ngsl-tags-apply":
                        ("ngsl-tags-apply", "load_ngsl_nawl_tags.py",
                         ["--apply"]),
                    # Đợt thẻ chủ đề Phòng Nối Từ (2026-10-28): loader
                    # tự backup word_tags trước khi ghi (xem docstring
                    # của load_topic_tags.py).
                    "/jobs/topic-tags-apply":
                        ("topic-tags-apply", "load_topic_tags.py",
                         ["--apply"]),
                }
                key, script, args = jobs[self.path]
                if not _start_script_job(key, script, args):
                    return self._send(409, {"error": "job_running",
                                            "job": key})
                return self._send(202, {"started": True, "job": key})
            return self._send(404, {"error": "not_found"})
        except Exception as e:  # noqa: BLE001 — trả lỗi có cấu trúc, không lộ env
            log(f"handler error on {self.path}: {type(e).__name__}: {e}")
            return self._send(500, {"error": type(e).__name__, "detail": str(e)})


def main() -> int:
    if not TOOL_TOKEN:
        log("TOOL_TOKEN missing — refusing to start")
        return 1
    log(f"starting on :{PORT}; gemini key present={bool(GEMINI_API_KEY)}; "
        f"model={GEMINI_MODEL}")
    ThreadingHTTPServer(("0.0.0.0", PORT), Handler).serve_forever()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
