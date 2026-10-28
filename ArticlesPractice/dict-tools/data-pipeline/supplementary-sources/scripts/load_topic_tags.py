#!/usr/bin/env python3
"""NẠP THẺ CHỦ ĐỀ topic:<key> — gắn thẻ chủ đề đời sống (tầng LÕI) vào
word_tags từ tín hiệu Kaikki (đợt Phòng Nối Từ theo chủ đề 2026-10-28,
theo WORDCHAIN-TOPIC-ROOMS-DESIGN.md mục 1 + WORDCHAIN-TOPIC-DATA-ROUND.md).

Nguồn: extracted/kaikki-topics-core.jsonl — trích từ cache Kaikki local
bằng topic-data-work/extract_topic_tags.py, dùng CHÍNH XÁC logic hai tầng
đã đo của measure_coverage.py (slug_decision / encat_decision /
FIELD_SLUGS / word_topics_tiered), CHỈ lấy tầng LÕI, cộng đường (a) giới
hạn 5 encat (xem docstring của script trích xuất). Mỗi dòng đã chuẩn hoá:
{word, tag: 'topic:<key>', source} với source truy vết theo tín hiệu
quyết định: 'kaikki-categories' (từ encat) / 'kaikki-topics' (chỉ từ slug
không-phải-lĩnh-vực). Giấy phép dữ liệu gốc Kaikki/Wiktionary: CC BY-SA.

Thiết kế thẻ: 20 thẻ topic:<key> (family, education, work, food, health,
sports, travel, animals, plants, nature, weather, home, clothing, money,
technology, entertainment, emotions, science, society, language).
Zero migration: tag dài nhất 'topic:entertainment' = 19 <= VARCHAR(32).

Khớp: headword CHÍNH XÁC với word_definitions.word — KHÔNG khớp qua
word_forms (khác loader NGSL/NAWL có chủ đích: thẻ gắn trên lemma/headword
đúng cách tín hiệu Kaikki được trích; từ là form biến đổi không tự nhận
thẻ của lemma). Không khớp -> ghi vào unresolved của báo cáo (log + đếm),
bỏ qua.

An toàn: --apply tạo bảng backup dict_backup_20261028_wordtags_topics
(CTAS IF NOT EXISTS — chạy lại không ghi đè backup gốc) TRƯỚC khi ghi;
INSERT ... ON CONFLICT DO NOTHING: idempotent tuyệt đối (chạy lại ->
inserted_new = 0).

Chế độ:
  (mặc định) / --dry-run
               Chỉ ĐẾM, không ghi, không tạo backup. Có
               --database-url / env DATABASE_URL thì đếm trên DB đó
               (chỉ SELECT); không có thì MÔ PHỎNG DB bằng tập tham chiếu
               local reference_words.jsonl của đợt đo (99.701 từ tái dựng
               — lệch production, số chỉ để đối chiếu; đếm thật phải chạy
               lại trên production).
  --apply      Nạp thật vào DB: backup -> khớp trên DB thật -> insert ->
               báo cáo inserted theo từng thẻ.
  --selftest   Fixture kiểm chứng hàm thuần (không DB, không file local).
"""
import argparse, collections, json, os, sys

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
EXT = os.path.join(BASE, 'extracted')
EXTRACTED_FILE = 'kaikki-topics-core.jsonl'
BACKUP_TABLE = 'dict_backup_20261028_wordtags_topics'
DEFAULT_REFERENCE_WORDS = os.path.expanduser(
    '~/workspace/articles-practice-viet-hoa/topic-data-work/'
    'reference_words.jsonl')


def jl(path):
    return [json.loads(l) for l in open(path, encoding='utf-8')]


def load_entries():
    """Đọc extracted -> [(word, tag, source)] đã khử trùng, sắp ổn định."""
    rows = {(r['word'], r['tag'], r['source'])
            for r in jl(os.path.join(EXT, EXTRACTED_FILE))}
    return sorted(rows)


def build_rows(entries, db_words):
    """Khớp headword CHÍNH XÁC (thuần): trả (rows khớp, báo cáo).
    rows: [(word, tag, source)]; báo cáo đếm theo từng thẻ + unresolved."""
    rows = []
    unresolved = []
    per_tag = collections.defaultdict(
        lambda: {'presented': 0, 'matched': 0, 'unresolved': 0})
    for word, tag, source in entries:
        per_tag[tag]['presented'] += 1
        if word in db_words:
            rows.append((word, tag, source))
            per_tag[tag]['matched'] += 1
        else:
            unresolved.append({'word': word, 'tag': tag, 'source': source})
            per_tag[tag]['unresolved'] += 1
    rows = sorted(set(rows))
    report = {'rows_total': len(entries), 'rows_matched': len(rows),
              'per_tag': {t: per_tag[t] for t in sorted(per_tag)},
              'unresolved_total': len(unresolved),
              'unresolved': unresolved}
    return rows, report


def local_simulation_db_words(reference_words_path):
    """Tập từ 'DB mô phỏng': headword của tập tham chiếu đợt đo
    (reference_words.jsonl — tái dựng local, KHÔNG phải production)."""
    return {json.loads(l)['word'] for l in open(reference_words_path,
                                                encoding='utf-8')}


def apply(database_url, entries):  # noqa: D103 — xem docstring module
    import psycopg
    with psycopg.connect(database_url) as conn, conn.cursor() as cur:
        cur.execute('SELECT word FROM word_definitions')
        db_words = {r[0] for r in cur.fetchall()}
        rows, report = build_rows(entries, db_words)
        report['db_word_count'] = len(db_words)

        # Backup TRƯỚC khi ghi (IF NOT EXISTS: giữ backup gốc lần đầu).
        cur.execute("SELECT to_regclass(%s)", (BACKUP_TABLE,))
        existed = cur.fetchone()[0] is not None
        cur.execute(f'CREATE TABLE IF NOT EXISTS {BACKUP_TABLE} '
                    'AS SELECT * FROM word_tags')
        cur.execute(f'SELECT COUNT(*) FROM {BACKUP_TABLE}')
        report['backup'] = {'table': BACKUP_TABLE,
                            'already_existed': existed,
                            'rows': cur.fetchone()[0]}

        inserted = {}
        for tag in sorted({t for _, t, _ in rows}):
            tag_rows = [r for r in rows if r[1] == tag]
            before = conn.execute(
                'SELECT COUNT(*) FROM word_tags WHERE tag = %s',
                (tag,)).fetchone()[0]
            cur.executemany(
                'INSERT INTO word_tags (word, tag, source) VALUES (%s, %s, %s) '
                'ON CONFLICT (word, tag) DO NOTHING', tag_rows)
            after = conn.execute(
                'SELECT COUNT(*) FROM word_tags WHERE tag = %s',
                (tag,)).fetchone()[0]
            inserted[tag] = {'rows_presented': len(tag_rows),
                             'inserted_new': after - before,
                             'total_in_table': after}
        conn.commit()
    report['inserted'] = inserted
    return report


def count_on_db(database_url, entries):
    """--dry-run trên DB thật: chỉ SELECT, không backup, không ghi."""
    import psycopg
    with psycopg.connect(database_url) as conn, conn.cursor() as cur:
        cur.execute('SELECT word FROM word_definitions')
        db_words = {r[0] for r in cur.fetchall()}
    _rows, report = build_rows(entries, db_words)
    report['db_word_count'] = len(db_words)
    return report


def selftest():
    entries = [('dog', 'topic:animals', 'kaikki-categories'),
               ('dogs', 'topic:animals', 'kaikki-topics'),
               ('dog', 'topic:home', 'kaikki-topics'),
               ('ghost', 'topic:food', 'kaikki-topics')]
    db_words = {'dog'}  # 'dogs' là form của dog nhưng KHÔNG được khớp
    rows, rep = build_rows(entries, db_words)
    assert rows == [('dog', 'topic:animals', 'kaikki-categories'),
                    ('dog', 'topic:home', 'kaikki-topics')], rows
    assert rep['rows_matched'] == 2 and rep['unresolved_total'] == 2
    assert {u['word'] for u in rep['unresolved']} == {'dogs', 'ghost'}
    assert rep['per_tag']['topic:animals'] == {
        'presented': 2, 'matched': 1, 'unresolved': 1}
    print('selftest load_topic_tags: OK')
    return 0


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--selftest', action='store_true')
    ap.add_argument('--apply', action='store_true')
    ap.add_argument('--dry-run', action='store_true',
                    help='chỉ đếm, không ghi (mặc định khi không --apply)')
    ap.add_argument('--database-url', default=os.environ.get('DATABASE_URL'))
    ap.add_argument('--reference-words', default=DEFAULT_REFERENCE_WORDS,
                    help='tập từ mô phỏng cho dry-run không DB')
    args = ap.parse_args(argv)
    if args.selftest:
        return selftest()
    entries = load_entries()
    if args.apply:
        if not args.database_url:
            print('Thiếu --database-url / DATABASE_URL', file=sys.stderr)
            return 2
        report = apply(args.database_url, entries)
        report['mode'] = 'apply'
    elif args.database_url:
        report = count_on_db(args.database_url, entries)
        report['mode'] = 'dry-run (đếm trên DB được chỉ định — không ghi)'
    else:
        db_words = local_simulation_db_words(args.reference_words)
        _rows, report = build_rows(entries, db_words)
        report['db_word_count'] = len(db_words)
        report['mode'] = ('dry-run (mô phỏng DB từ reference_words.jsonl '
                          'local — không ghi DB, lệch production)')
    # unresolved có thể rất dài: service chỉ giữ tail của stdout, nên khi
    # in báo cáo đầy đủ hãy bỏ danh sách chi tiết, giữ số đếm + mẫu 20.
    printable = dict(report)
    unresolved = printable.pop('unresolved', [])
    printable['unresolved_sample'] = unresolved[:20]
    print(json.dumps(printable, ensure_ascii=False))
    return 0


if __name__ == '__main__':
    sys.exit(main())
