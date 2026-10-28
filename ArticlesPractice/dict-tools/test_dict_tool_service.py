#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Test tối thiểu cho phần code đợt vá 2026-10-25 (chạy: python3
test_dict_tool_service.py). Chỉ test logic thuần — không cần DB."""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
os.environ.setdefault("TOOL_TOKEN", "test-token")

import dict_tool_service as svc  # noqa: E402


def test_gloss_fix_applied():
    defs = [{"pos": "noun", "meaning_en": "Sense A.", "meaning_vi": "sai"},
            {"pos": "noun", "meaning_en": "Sense B.", "meaning_vi": "đúng"}]
    fix = {"word": "w", "pos": "noun", "meaning_en": "Sense A.",
           "expect_vi": "sai", "new_vi": "đúng A"}
    new_defs, status = svc._gloss_fix_one(defs, fix)
    assert status == "applied", status
    assert new_defs[0]["meaning_vi"] == "đúng A"
    assert new_defs[1]["meaning_vi"] == "đúng"  # không đụng định nghĩa khác
    assert defs[0]["meaning_vi"] == "sai"  # không sửa tại chỗ bản gốc


def test_gloss_fix_expect_mismatch():
    defs = [{"pos": "noun", "meaning_en": "Sense A.", "meaning_vi": "khác"}]
    fix = {"word": "w", "pos": "noun", "meaning_en": "Sense A.",
           "expect_vi": "sai", "new_vi": "đúng A"}
    new_defs, status = svc._gloss_fix_one(defs, fix)
    assert status == "expect_mismatch" and new_defs is None


def test_gloss_fix_no_match():
    defs = [{"pos": "verb", "meaning_en": "Sense A.", "meaning_vi": "sai"}]
    fix = {"word": "w", "pos": "noun", "meaning_en": "Sense A.",
           "expect_vi": "sai", "new_vi": "đúng A"}
    new_defs, status = svc._gloss_fix_one(defs, fix)
    assert status == "no_match" and new_defs is None


def test_gloss_fix_duplicate_key_second_row():
    # Dữ liệu thật (Đợt 3, "resilient"): hai dòng trùng (pos, meaning_en)
    # mang gloss khác nhau; fix nhắm dòng thứ hai theo expect_vi.
    defs = [{"pos": "adjective", "meaning_en": "Elastic.",
             "meaning_vi": "bật nảy; đàn hồi"},
            {"pos": "adjective", "meaning_en": "Elastic.",
             "meaning_vi": "sôi nổi; không nản lòng"}]
    fix = {"word": "resilient", "pos": "adjective",
           "meaning_en": "Elastic.",
           "expect_vi": "sôi nổi; không nản lòng",
           "new_vi": "đàn hồi; trở lại hình dạng ban đầu"}
    new_defs, status = svc._gloss_fix_one(defs, fix)
    assert status == "applied", status
    assert new_defs[0]["meaning_vi"] == "bật nảy; đàn hồi"  # dòng 1 nguyên
    assert new_defs[1]["meaning_vi"] == "đàn hồi; trở lại hình dạng ban đầu"


def test_gloss_fix_duplicate_key_none_matches_expect():
    defs = [{"pos": "noun", "meaning_en": "Sense A.", "meaning_vi": "một"},
            {"pos": "noun", "meaning_en": "Sense A.", "meaning_vi": "hai"}]
    fix = {"word": "w", "pos": "noun", "meaning_en": "Sense A.",
           "expect_vi": "sai", "new_vi": "đúng A"}
    new_defs, status = svc._gloss_fix_one(defs, fix)
    assert status == "expect_mismatch" and new_defs is None


def test_dedupe():
    assert svc._dedupe(["a", "b", "a", "", "c", "b"]) == ["a", "b", "c"]


def test_cefr_classify_counts_and_remainder():
    false_words = ["a", "b", "c", "d", "e"]
    sets = {"original": {"a", "b", "x"}, "l1": {"c", "y"}}
    out = svc._cefr_classify(false_words, sets)
    assert out["false_total"] == 5
    assert out["in_original"] == 2
    assert out["in_l1"] == 1
    assert out["other"] == 2
    assert out["other_words"] == ["d", "e"]


def test_cefr_classify_empty_sets():
    out = svc._cefr_classify(["a"], {})
    assert out["false_total"] == 1 and out["other"] == 1
    assert out["other_words"] == ["a"]


def test_validate_cefr_apply_ok_and_dedupe():
    mark, groups = svc._validate_cefr_apply({
        "mark_suggested": ["a", "a", "b"],
        "basis": {"frame": ["x", "x"], "efllex": ["y"]},
    })
    assert mark == ["a", "b"]
    assert groups == {"frame": ["x"], "efllex": ["y"]}


def test_validate_cefr_apply_rejects():
    bad_payloads = [
        {"mark_suggested": "abc"},                      # chuỗi, không phải list
        {"mark_suggested": [1, 2]},                      # phần tử không phải str
        {"basis": {"bogus": ["x"]}},                    # basis ngoài tập giá trị
        {"basis": {"frame": "xyz"}},                    # nhóm không phải list
        {"basis": {"frame": ["x"], "efllex": ["x"]}},   # hai nhóm chồng lấn
        {"basis": ["frame"]},                           # basis không phải dict
    ]
    for p in bad_payloads:
        try:
            svc._validate_cefr_apply(p)
        except ValueError:
            continue
        raise AssertionError(f"không raise cho {p!r}")


def test_validate_gd2_apply_ok():
    out = svc._validate_gd2_apply({"changes": [
        {"word": "listening", "old_level": "C1", "new_level": "A2",
         "new_basis": "llm_suggested", "new_suggested": True},
        {"word": "subscribe", "old_level": "C1", "new_level": "B1",
         "new_basis": "evidence", "new_suggested": False},
        {"word": "noold", "new_level": "B2",
         "new_basis": "frame", "new_suggested": False},
    ]})
    assert len(out) == 3
    assert out[0] == {"word": "listening", "new_level": "A2",
                      "new_basis": "llm_suggested", "new_suggested": True,
                      "old_level": "C1"}
    assert out[2]["old_level"] is None


def test_validate_gd2_apply_rejects():
    good = {"word": "w", "old_level": "C1", "new_level": "B2",
            "new_basis": "evidence", "new_suggested": False}
    bad_payloads = [
        {},                                            # thiếu changes
        {"changes": []},                               # rỗng
        {"changes": "abc"},                            # không phải list
        {"changes": ["w"]},                            # phần tử không phải dict
        {"changes": [{**good, "word": ""}]},           # word rỗng
        {"changes": [good, good]},                     # word trùng
        {"changes": [{**good, "new_level": "D1"}]},    # cấp mới ngoài tập
        {"changes": [{**good, "new_basis": "bogus"}]},  # basis ngoài tập
        {"changes": [{**good, "new_suggested": "yes"}]},  # suggested không bool
        {"changes": [{**good, "old_level": "X9"}]},    # cấp cũ ngoài tập
    ]
    for p in bad_payloads:
        try:
            svc._validate_gd2_apply(p)
        except ValueError:
            continue
        raise AssertionError(f"không raise cho {p!r}")


def test_split_sql_basic_and_string():
    parts = svc._split_sql(
        "CREATE TABLE a (x TEXT DEFAULT 'a;b');\n"
        "INSERT INTO a VALUES ('it''s; ok'); -- comment ; here\n"
        "SELECT 1;")
    assert len(parts) == 3, parts
    assert "'a;b'" in parts[0]
    assert "'it''s; ok'" in parts[1]
    # Chú thích dòng đi kèm statement kế tiếp (hợp lệ khi chạy thật).
    assert parts[2].endswith("SELECT 1"), parts[2]


def test_split_sql_dollar_block():
    parts = svc._split_sql(
        "DO $$\nBEGIN\n  IF true THEN RAISE NOTICE 'x;y'; END IF;\n"
        "END\n$$;\nSELECT 2;")
    assert len(parts) == 2, parts
    assert parts[0].startswith("DO $$")
    assert "RAISE NOTICE 'x;y';" in parts[0]
    assert parts[1] == "SELECT 2"


def test_split_sql_block_comment_and_quoted_ident():
    parts = svc._split_sql(
        '/* multi ; comment */ CREATE TABLE "we;ird" (x INT); SELECT 3')
    assert len(parts) == 2, parts
    assert '"we;ird"' in parts[0]
    assert parts[1] == "SELECT 3"


def test_topo_order():
    order = svc._topo_order(
        ["child", "parent", "solo"],
        [("child", "parent"), ("parent", "parent"), ("child", "ghost")])
    assert order.index("parent") < order.index("child"), order
    assert set(order) == {"child", "parent", "solo"}


def test_pg_major():
    assert svc._pg_major("pg_dump (PostgreSQL) 16.4") == 16
    assert svc._pg_major("pg_restore (PostgreSQL) 17.2 (Debian)") == 17
    assert svc._pg_major(None) is None
    assert svc._pg_major("garbage") is None


def test_counts_diff():
    a = {"tables": {"t1": 3, "t2": 5}, "decide_cefr": "A2"}
    b = {"tables": {"t1": 3, "t2": 4, "t3": 1}, "decide_cefr": "A2"}
    diff = svc._counts_diff(a, b)
    assert diff == {"t2": {"source": 5, "neon": 4},
                    "t3": {"source": None, "neon": 1}}, diff
    assert svc._counts_diff(a, a) == {}


def test_database_url_ssl_flag():
    saved = dict(os.environ)
    try:
        os.environ.pop("DATABASE_URL", None)
        os.environ.update({"PG_HOST": "h", "PG_PORT": "5432",
                           "PG_DATABASE": "d", "PG_USER": "u",
                           "PG_PASSWORD": "p"})
        os.environ.pop("PG_SSL", None)
        assert "sslmode" not in svc.database_url()
        os.environ["PG_SSL"] = "true"
        assert svc.database_url().endswith("?sslmode=require")
        os.environ["PG_SSL"] = "false"
        assert "sslmode" not in svc.database_url()
    finally:
        os.environ.clear()
        os.environ.update(saved)


def test_validate_seed_rp_ok():
    assert svc._validate_seed_rp(
        {"email": " rpverify-2510@example.com ", "rp": 100}) == \
        ("rpverify-2510@example.com", 100)
    assert svc._validate_seed_rp({"email": "a@b.co", "rp": 0})[1] == 0
    assert svc._validate_seed_rp(
        {"email": "a@b.co", "rp": svc.SEED_RP_MAX})[1] == svc.SEED_RP_MAX


def test_validate_seed_rp_rejects():
    bad = [{}, {"email": "", "rp": 1}, {"email": "no-at", "rp": 1},
           {"email": 5, "rp": 1}, {"email": "a@b.co"},
           {"email": "a@b.co", "rp": -1},
           {"email": "a@b.co", "rp": svc.SEED_RP_MAX + 1},
           {"email": "a@b.co", "rp": True},
           {"email": "a@b.co", "rp": 1.5},
           {"email": "a@b.co", "rp": "100"}]
    for payload in bad:
        try:
            svc._validate_seed_rp(payload)
        except ValueError:
            continue
        raise AssertionError(f"không raise cho {payload!r}")


def test_validate_align_table():
    assert svc._validate_align_table(
        "dict_backup_20261027_align_t0") == "dict_backup_20261027_align_t0"
    assert svc._validate_align_table(
        "dict_backup_20261027_align_t1a") == "dict_backup_20261027_align_t1a"
    bad = [None, "", "word_definitions", "dict_backup_X",
           "dict_backup_a; DROP TABLE word_definitions",
           "dict_backup_a b", "xdict_backup_a", 42]
    for name in bad:
        try:
            svc._validate_align_table(name)
        except ValueError:
            continue
        raise AssertionError(f"không raise cho {name!r}")


def test_validate_align_fixes_ok():
    out = svc._validate_align_fixes({"fixes": [
        {"word": "ash", "pos": "noun", "meaning_en": "Fine particles.",
         "expect_vi": "cây tần bì", "new_vi": "tro núi lửa"},
        {"word": "hindostani", "pos": "noun", "meaning_en": None,
         "expect_vi": None, "new_vi": "tiếng Hinduxtani"},
    ]})
    assert len(out) == 2
    assert out[0]["new_vi"] == "tro núi lửa"
    assert out[1]["meaning_en"] is None and out[1]["expect_vi"] is None


def test_validate_align_fixes_rejects():
    good = {"word": "w", "pos": "noun", "meaning_en": "E.",
            "expect_vi": "x", "new_vi": "y"}
    bad_payloads = [
        {}, {"fixes": []}, {"fixes": "abc"}, {"fixes": ["w"]},
        {"fixes": [{**good, "word": ""}]},
        {"fixes": [{**good, "pos": None}]},
        {"fixes": [{**good, "meaning_en": 5}]},
        {"fixes": [{**good, "expect_vi": 5}]},
        {"fixes": [{**good, "new_vi": ""}]},
        {"fixes": [{**good, "new_vi": None}]},
        {"fixes": [good, good]},  # khoá trùng
    ]
    for p in bad_payloads:
        try:
            svc._validate_align_fixes(p)
        except ValueError:
            continue
        raise AssertionError(f"không raise cho {p!r}")


def test_align_sample_deterministic():
    items = [{"word": f"w{i:03d}", "pos": "noun",
              "meaning_en": f"E{i}", "meaning_vi": f"v{i}",
              "cefr_level": "A1"} for i in range(100)]
    a = svc._align_sample_items(items, seed=42, limit=10)
    b = svc._align_sample_items(list(reversed(items)), seed=42, limit=10)
    assert a == b and len(a) == 10  # seed cố định + thứ tự vào không đổi kết quả
    c = svc._align_sample_items(items, seed=43, limit=10)
    assert c != a
    whole = svc._align_sample_items(items, seed=42, limit=250)
    assert len(whole) == 100
    assert whole == sorted(items, key=lambda d: d["word"])
    for seed, limit in (("42", 10), (42, 0), (42, -1), (True, 10),
                        (42, 1.5)):
        try:
            svc._align_sample_items(items, seed=seed, limit=limit)
        except ValueError:
            continue
        raise AssertionError(f"không raise cho seed={seed} limit={limit}")


def test_pool_playable_words():
    allow = {"apple": "A1", "box": "A1", "fox": "A1", "ox": "A1",
             "a": "A1", "sandwich": "A2"}
    pairs = [("apples", "apple"), ("boxes", "box"), ("foxes", "fox"),
             ("sandwichs", "sandwich"), ("sandwiches", "sandwich"),
             ("ghostform", "notlemma")]
    pool = svc._pool_playable_words(allow, pairs)
    # lemma + form hợp lệ, trừ: 'a' (dài <2), 'box'/'fox'/'ox' (chính
    # chuỗi kết thúc 'x'), 'sandwichs' (số nhiều +s sai khi có +es
    # đúng), 'ghostform' (lemma ngoài allowlist). Dạng 'boxes'/'foxes'
    # kết thúc 's' nên vẫn chơi được — đúng luật entry.word endsWith x.
    assert pool == {"apple", "apples", "boxes", "foxes", "sandwich",
                    "sandwiches"}, pool


def test_topic_tags_loader_exact_match():
    # Đợt thẻ chủ đề (2026-10-28): loader của /jobs/topic-tags-apply phải
    # nằm đúng PIPELINE_SCRIPTS, file trích xuất phải đủ 20 thẻ topic:*,
    # và khớp phải CHÍNH XÁC theo headword (không qua word_forms — 'dogs'
    # không được nhận thẻ của 'dog').
    import importlib.util as _ilu
    import json as _json
    script = os.path.join(svc.PIPELINE_SCRIPTS, "load_topic_tags.py")
    assert os.path.exists(script), script
    spec = _ilu.spec_from_file_location("load_topic_tags", script)
    mod = _ilu.module_from_spec(spec)
    spec.loader.exec_module(mod)
    rows, rep = mod.build_rows(
        [("dog", "topic:animals", "kaikki-categories"),
         ("dogs", "topic:animals", "kaikki-topics")], {"dog"})
    assert rows == [("dog", "topic:animals", "kaikki-categories")], rows
    assert rep["unresolved_total"] == 1
    extracted = os.path.join(os.path.dirname(svc.PIPELINE_SCRIPTS),
                             "extracted", "kaikki-topics-core.jsonl")
    tags = set()
    with open(extracted, encoding="utf-8") as f:
        for line in f:
            r = _json.loads(line)
            assert r["source"] in ("kaikki-categories", "kaikki-topics")
            tags.add(r["tag"])
    assert len(tags) == 20 and all(t.startswith("topic:") for t in tags)


def test_neon_migration_files_match():
    import os as _os
    d = svc.NEON_MIGRATIONS_DIR
    for fname in svc.NEON_MIGRATION_FILES:
        assert _os.path.exists(_os.path.join(d, fname)), fname
    assert svc.NEON_MIGRATION_FILES[0] == "schema.sql"
    assert svc.NEON_MIGRATION_FILES[-1] == \
        "025_typing_error_diagnosis.sql"
    assert len(svc.NEON_MIGRATION_FILES) == 26


if __name__ == "__main__":
    test_gloss_fix_applied()
    test_gloss_fix_expect_mismatch()
    test_gloss_fix_no_match()
    test_gloss_fix_duplicate_key_second_row()
    test_gloss_fix_duplicate_key_none_matches_expect()
    test_dedupe()
    test_cefr_classify_counts_and_remainder()
    test_cefr_classify_empty_sets()
    test_validate_cefr_apply_ok_and_dedupe()
    test_validate_cefr_apply_rejects()
    test_validate_gd2_apply_ok()
    test_validate_gd2_apply_rejects()
    test_split_sql_basic_and_string()
    test_split_sql_dollar_block()
    test_split_sql_block_comment_and_quoted_ident()
    test_topo_order()
    test_pg_major()
    test_counts_diff()
    test_database_url_ssl_flag()
    test_validate_seed_rp_ok()
    test_validate_seed_rp_rejects()
    test_validate_align_table()
    test_validate_align_fixes_ok()
    test_validate_align_fixes_rejects()
    test_align_sample_deterministic()
    test_pool_playable_words()
    test_topic_tags_loader_exact_match()
    test_neon_migration_files_match()
    print("OK — 28 tests passed")
