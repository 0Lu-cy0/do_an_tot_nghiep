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


def test_dedupe():
    assert svc._dedupe(["a", "b", "a", "", "c", "b"]) == ["a", "b", "c"]


if __name__ == "__main__":
    test_gloss_fix_applied()
    test_gloss_fix_expect_mismatch()
    test_gloss_fix_no_match()
    test_dedupe()
    print("OK — 4 tests passed")
