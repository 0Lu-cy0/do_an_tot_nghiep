#!/usr/bin/env python3
"""NẠP THẺ — gắn thẻ kỳ thi/học thuật (lớp thẻ) vào word_tags từ dữ liệu
trích xuất của Pha ĐO. Thiết kế: AP-BANG-CHUNG-THE-CHECKPOINT.md mục 3.

Bốn thẻ (chỉ từ đơn kind='word', khoá = trường key của extracted):
  cambridge = PET ∪ FCE            (source: 'pet' / 'fce' / 'fce,pet')
  business  = Business Preliminary (source: 'business')
  academic  = OPAL spoken ∪ written(source: 'opal-spoken-words' / 'opal-written-words' / cả hai)
  ielts     = AWL Coxhead 2000     (source: 'awl-coxhead') — CHỈ thẻ thành viên
TOEIC không nạp (nguồn yếu — user đã duyệt hoãn).

Ánh xạ: word_definitions.word là token [a-z] thường hoá và với mọi từ
trong DB, word_key(word) == word -> khớp trực tiếp key == word.
INSERT ... ON CONFLICT DO NOTHING: idempotent tuyệt đối.

Chế độ:
  (mặc định)   Dry-run KHÔNG cần DB: mô phỏng tập từ DB từ file local
               (bộ gốc qua đúng validate_record của load-dictionary.py +
               lô mở rộng) rồi in báo cáo đối chiếu neo Pha ĐO + chênh 197.
  --apply      Nạp thật vào DB (--database-url / env DATABASE_URL,
               psycopg v3). In cùng báo cáo đối chiếu trên tập từ DB thật.
  --selftest   Fixture kiểm chứng hàm dựng thẻ thuần (không DB).
"""
import argparse, collections, importlib.util, json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from pdfx import word_key  # noqa: E402

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DD = os.path.normpath(os.path.join(BASE, '..'))
EXT = os.path.join(BASE, 'extracted')
LOADER_PATH = os.path.expanduser(
    '~/workspace/do_an_tot_nghiep_local/ArticlesPractice/server/scripts/load-dictionary.py')

TAG_SOURCES = {
    'cambridge': [('pet', 'pet'), ('fce', 'fce')],
    'business': [('business', 'business')],
    'academic': [('opal-spoken-words', 'opal-spoken-words'),
                 ('opal-written-words', 'opal-written-words')],
    'ielts': [('awl-coxhead', 'awl-coxhead')],
}


def jl(path):
    return [json.loads(l) for l in open(path, encoding='utf-8')]


def source_word_keys(source_id):
    keys = set()
    for r in jl(os.path.join(EXT, f'{source_id}.jsonl')):
        if r['kind'] == 'word':
            keys.add(r['key'])
    return keys


def build_tag_map():
    """key -> {tag: source_str} từ các file extracted (thuần, không DB)."""
    tag_map = collections.defaultdict(dict)
    for tag, srcs in TAG_SOURCES.items():
        per_source = {label: source_word_keys(sid) for sid, label in srcs}
        all_keys = set().union(*per_source.values()) if per_source else set()
        for key in all_keys:
            contributing = sorted(label for label, ks in per_source.items() if key in ks)
            tag_map[key][tag] = ','.join(contributing)
    return tag_map


def load_universe_and_skipped():
    """Vũ trụ local U (như measure.py) + tập khoá của 197 bản ghi bộ gốc
    bị load-dictionary.py loại (validate_record trả None)."""
    spec = importlib.util.spec_from_file_location('load_dictionary', LOADER_PATH)
    loader = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(loader)

    qc = jl(os.path.join(DD, 'full/dictionary.qc.jsonl'))
    D = {}
    skipped_keys = set()
    loadable_words = set()
    for r in qc:
        row, _reason, _warn = loader.validate_record(r)
        if row is None:
            skipped_keys.add(word_key(r['word']))
        else:
            loadable_words.add(row['word'])
        k = word_key(r['word'])
        if k not in D:
            D[k] = r['cefr_level']
    mapA = jl(os.path.join(DD, 'expansion/team14/cefr-normalization-map.jsonl'))
    A_words = {r['word'] for r in mapA}
    U = set(D) | A_words
    exp = jl(os.path.join(DD, 'expansion/dictionary-expansion.final.jsonl'))
    exp_words = set()
    for r in exp:
        row, _reason, _warn = loader.validate_record(r)
        if row is not None:
            exp_words.add(row['word'])
    simulated_db_words = loadable_words | exp_words
    return U, skipped_keys, simulated_db_words


def build_report(tag_map, U, skipped_keys, db_words):
    """Báo cáo đối chiếu: theo thẻ — khoá nguồn, khoá trong vũ trụ (neo
    Pha ĐO), khoá khớp DB, khoá không khớp theo lý do."""
    report = {'db_word_count': len(db_words), 'universe_size': len(U),
              'skipped_197_keys': len(skipped_keys), 'tags': {}}
    all_tagged_db = set()
    for tag in TAG_SOURCES:
        keys = {k for k, m in tag_map.items() if tag in m}
        in_U = keys & U
        matched = in_U & db_words
        unmatched = in_U - db_words
        reasons = collections.Counter()
        for k in unmatched:
            reasons['loader_skipped_base_word' if k in skipped_keys
                    else 'in_universe_not_in_db'] += 1
        report['tags'][tag] = {
            'source_keys_total': len(keys),
            'keys_in_universe_anchor': len(in_U),
            'keys_matched_db': len(matched),
            'keys_unmatched_in_universe': len(unmatched),
            'unmatched_reasons': dict(reasons),
            'source_keys_outside_universe': len(keys - U),
        }
        all_tagged_db |= matched
    report['words_with_any_tag_in_db'] = len(all_tagged_db)
    return report


def selftest():
    fake = {
        'apple': {'cambridge': 'pet', 'business': 'business'},
        'banana': {'cambridge': 'fce,pet', 'academic': 'opal-spoken-words,opal-written-words'},
        'cherry': {'ielts': 'awl-coxhead'},
    }
    U = {'apple', 'banana', 'cherry', 'date'}
    skipped = {'date'}
    db_words = {'apple', 'banana', 'date'}
    rep = build_report(fake, U, skipped, db_words)
    t = rep['tags']
    assert t['cambridge']['keys_in_universe_anchor'] == 2, t['cambridge']
    assert t['cambridge']['keys_matched_db'] == 2, t['cambridge']
    assert t['ielts']['keys_matched_db'] == 0 and \
        t['ielts']['unmatched_reasons'] == {'in_universe_not_in_db': 1}, t['ielts']
    assert rep['words_with_any_tag_in_db'] == 2, rep
    print('selftest load_word_tags: OK')
    return 0


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--selftest', action='store_true')
    ap.add_argument('--apply', action='store_true')
    ap.add_argument('--database-url', default=os.environ.get('DATABASE_URL'))
    args = ap.parse_args(argv)
    if args.selftest:
        return selftest()

    tag_map = build_tag_map()
    U, skipped_keys, simulated = load_universe_and_skipped()

    if args.apply:
        if not args.database_url:
            print('Thiếu --database-url / DATABASE_URL', file=sys.stderr)
            return 2
        import psycopg
        with psycopg.connect(args.database_url) as conn, conn.cursor() as cur:
            cur.execute('SELECT word FROM word_definitions')
            db_words = {r[0] for r in cur.fetchall()}
            report = build_report(tag_map, U, skipped_keys, db_words)
            inserted = {}
            for tag in TAG_SOURCES:
                rows = [(k, tag, m[tag]) for k, m in tag_map.items()
                        if tag in m and k in db_words]
                before = conn.execute('SELECT COUNT(*) FROM word_tags WHERE tag = %s',
                                      (tag,)).fetchone()[0]
                cur.executemany(
                    'INSERT INTO word_tags (word, tag, source) VALUES (%s, %s, %s) '
                    'ON CONFLICT (word, tag) DO NOTHING', rows)
                after = conn.execute('SELECT COUNT(*) FROM word_tags WHERE tag = %s',
                                      (tag,)).fetchone()[0]
                inserted[tag] = {'rows_presented': len(rows), 'inserted_new': after - before,
                                 'total_in_table': after}
            conn.commit()
        report['inserted'] = inserted
        print(json.dumps(report, ensure_ascii=False, indent=1))
        return 0

    report = build_report(tag_map, U, skipped_keys, simulated)
    report['mode'] = 'dry-run (mô phỏng DB từ file local — không ghi DB)'
    print(json.dumps(report, ensure_ascii=False, indent=1))
    return 0


if __name__ == '__main__':
    sys.exit(main())
