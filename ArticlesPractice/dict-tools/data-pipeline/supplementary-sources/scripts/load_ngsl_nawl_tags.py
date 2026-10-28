#!/usr/bin/env python3
"""NẠP THẺ BĂNG TẦN SUẤT NGSL/NAWL — gắn thẻ băng tần suất chính thức vào
word_tags từ hai danh sách học thuật công khai (đợt dữ liệu 2026-10-28,
theo WORDCHAIN-W3-DATA-AUDIT.md mục Câu 2).

Nguồn (tải trực tiếp từ trang dự án chính thức newgeneralservicelist.com,
mục /s/ — file lưu ở supplementary-sources/ngsl-nawl-work/):
  * NGSL 1.2 (Browne, Culligan & Phillips) — NGSL_12_stats.csv:
    2.809 lemma kèm SFI Rank chính thức 1..2809. Giấy phép CC BY-SA 4.0.
  * NAWL 1.2 (cùng tác giả) — danh sách alphabetized chính thức trong
    NAWL_12_alphabetized_description.txt: 957 headword. CC BY-SA 4.0.
    (File lemmatized_for_research.csv có 959 dòng: thừa `criteria` —
    changelog 1.2 ghi rõ đã chuyển sang NGSL — và dòng lạ `founds`;
    cả hai bị loại, `criteria` vẫn được phủ qua NGSL.)

Thiết kế thẻ (ghi lý do — đối chiếu khuôn 4 thẻ kỳ thi cambridge/business/
academic/ielts của load_word_tags.py):
  * Thẻ là TRỤC TRUY VẤN của hệ thống (GET /api/vocab/tags + lọc phiên
    Học từ đều theo tag), nên băng phải nằm ở tag — nhét băng vào cột
    `source` thì không bộ lọc hiện có nào dùng được. Vì vậy:
      ngsl      — ô dù: mọi từ thuộc NGSL (source 'ngsl-1.2')
      ngsl-1..5 — băng theo SFI Rank: 1–560 / 561–1120 / 1121–1680 /
                  1681–2240 / 2241–2809 (chia 5×560 kiểu NGSLT; băng 5
                  nhận nốt 9 từ cuối, tổng 569)
      nawl      — mọi từ thuộc NAWL (source 'nawl-1.2')
  * `source` giữ vai trò truy vết nguồn + phiên bản như tiền lệ
    ('pet', 'opal-spoken-words', 'awl-coxhead').
  * Zero migration: word_tags (024) generic chứa được ngay.

Khớp (KHÔNG khớp chuỗi thô): key nguồn → (1) khớp chính xác headword
word_definitions.word → (2) qua word_forms (form → lemma theo priority,
ứng viên đầu tiên có trong DB) → (3) không khớp: ghi log, phân loại
'family_root_only' (key là family_root của từ trong DB nhưng bản thân
không phải headword — KHÔNG gắn thẻ lan sang từ phái sinh) hoặc
'absent' (từ điển chưa có từ này — khoảng hở độ đầy đủ đã biết).

An toàn: --apply tạo bảng backup dict_backup_20261028_wordtags_ngsl
(CTAS IF NOT EXISTS — chạy lại không ghi đè backup gốc) TRƯỚC khi ghi;
INSERT ... ON CONFLICT DO NOTHING: idempotent tuyệt đối.

Chế độ:
  (mặc định)   Dry-run KHÔNG cần DB: mô phỏng DB từ danh sách tái dựng
               local (cefr-gd01-work: original7803 ∪ fvdp_loaded_nonstub)
               + word-forms.json của server; in báo cáo độ phủ.
  --apply      Nạp thật vào DB (--database-url / env DATABASE_URL,
               psycopg v3): backup → khớp trên DB thật → insert → báo cáo.
  --selftest   Fixture kiểm chứng hàm thuần (không DB, không file local).
"""
import argparse, collections, json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from pdfx import word_key  # noqa: E402

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
EXT = os.path.join(BASE, 'extracted')
BACKUP_TABLE = 'dict_backup_20261028_wordtags_ngsl'
LIST_FILES = {'ngsl': 'ngsl-1.2.jsonl', 'nawl': 'nawl-1.2.jsonl'}
TAG_SOURCE = {'ngsl': 'ngsl-1.2', 'nawl': 'nawl-1.2'}


def jl(path):
    return [json.loads(l) for l in open(path, encoding='utf-8')]


def load_entries():
    """Đọc extracted → [{key, list, band, rank}] (chỉ kind='word')."""
    entries = []
    for lst, fname in LIST_FILES.items():
        for r in jl(os.path.join(EXT, fname)):
            if r['kind'] != 'word':
                continue
            entries.append({'key': r['key'], 'list': lst,
                            'band': r['extra'].get('band'),
                            'rank': r['extra'].get('rank')})
    return entries


def tags_for(entry):
    """Một mục nguồn → các (tag, source) sẽ gắn cho từ đã khớp."""
    if entry['list'] == 'ngsl':
        return [('ngsl', TAG_SOURCE['ngsl']),
                (f"ngsl-{entry['band']}", TAG_SOURCE['ngsl'])]
    return [('nawl', TAG_SOURCE['nawl'])]


def resolve(key, db_words, forms_map):
    """key → (word, via) | (None, None). forms_map: form → [lemma,...]
    đã xếp theo priority; chỉ nhận ứng viên có trong DB."""
    if key in db_words:
        return key, 'exact'
    for lemma in forms_map.get(key, []):
        if lemma in db_words:
            return lemma, 'word_forms'
    return None, None


def build_rows(entries, db_words, forms_map, family_roots):
    """Dựng toàn bộ kết quả khớp (thuần): rows cho word_tags + báo cáo
    độ phủ theo danh sách/băng + danh sách không khớp có phân loại."""
    rows = []
    report = {'lists': {}, 'unresolved': {}}
    for lst in LIST_FILES:
        sub = [e for e in entries if e['list'] == lst]
        matched = 0
        by_band = collections.Counter()
        band_total = collections.Counter()
        unresolved = []
        for e in sub:
            if lst == 'ngsl':
                band_total[e['band']] += 1
            word, via = resolve(e['key'], db_words, forms_map)
            if word is None:
                reason = ('family_root_only' if e['key'] in family_roots
                          else 'absent')
                unresolved.append({'key': e['key'], 'reason': reason,
                                   'band': e['band'], 'rank': e['rank']})
                continue
            matched += 1
            if lst == 'ngsl':
                by_band[e['band']] += 1
            for tag, source in tags_for(e):
                rows.append((word, tag, source))
        rep = {'total': len(sub), 'matched': matched,
               'unresolved': len(unresolved)}
        if lst == 'ngsl':
            rep['by_band'] = {str(b): {'total': band_total[b],
                                       'matched': by_band[b]}
                              for b in sorted(band_total)}
        report['lists'][lst] = rep
        report['unresolved'][lst] = unresolved
    # Một (word, tag) chỉ xuất hiện một lần dù hai danh sách cùng trỏ tới.
    rows = sorted(set(rows))
    report['rows_total'] = len(rows)
    report['per_tag'] = dict(collections.Counter(t for _, t, _ in rows))
    return rows, report


# ---------------- dry-run: mô phỏng DB từ file local ----------------

def local_simulation():
    lists_dir = os.path.expanduser(
        '~/workspace/articles-practice-viet-hoa/cefr-gd01-work/lists')
    db_words = set()
    for name in ('original7803.txt', 'fvdp_loaded_nonstub.txt'):
        with open(os.path.join(lists_dir, name), encoding='utf-8') as f:
            db_words |= {l.strip() for l in f if l.strip()}
    forms_path = os.path.expanduser(
        '~/workspace/do_an_tot_nghiep_local/ArticlesPractice/server/data/'
        'word-forms.json')
    raw = json.load(open(forms_path, encoding='utf-8'))['entries']
    forms_map = {form: [c['lemma'] for c in cands]
                 for form, cands in raw.items()}
    # family_root local: lấy từ bản ghi QC nếu có (không bắt buộc cho
    # dry-run — thiếu thì mọi unresolved đều phân loại 'absent').
    family_roots = set()
    qc_path = os.path.normpath(os.path.join(BASE, '..', 'full',
                                            'dictionary.qc.jsonl'))
    if os.path.exists(qc_path):
        for r in jl(qc_path):
            if r.get('family_root'):
                family_roots.add(word_key(r['family_root']))
    return db_words, forms_map, family_roots


# ---------------- apply: DB thật ----------------

def apply(database_url):
    import psycopg
    entries = load_entries()
    with psycopg.connect(database_url) as conn, conn.cursor() as cur:
        cur.execute('SELECT word FROM word_definitions')
        db_words = {r[0] for r in cur.fetchall()}
        cur.execute('SELECT form, lemma FROM word_forms ORDER BY form, priority')
        forms_map = collections.defaultdict(list)
        for form, lemma in cur.fetchall():
            forms_map[form].append(lemma)
        cur.execute('SELECT DISTINCT family_root FROM word_definitions '
                    'WHERE family_root IS NOT NULL')
        family_roots = {r[0] for r in cur.fetchall()}

        rows, report = build_rows(entries, db_words, forms_map, family_roots)
        report['db_word_count'] = len(db_words)

        # Backup TRƯỚC khi ghi (IF NOT EXISTS: giữ backup gốc ở lần đầu).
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


def selftest():
    entries = [
        {'key': 'the', 'list': 'ngsl', 'band': 1, 'rank': 1},
        {'key': 'runs', 'list': 'ngsl', 'band': 3, 'rank': 1500},
        {'key': 'happy', 'list': 'nawl', 'band': None, 'rank': None},
        {'key': 'ghost', 'list': 'nawl', 'band': None, 'rank': None},
        {'key': 'zzz', 'list': 'ngsl', 'band': 5, 'rank': 2700},
    ]
    db_words = {'the', 'run', 'happy'}
    forms_map = {'runs': ['run']}
    family_roots = {'ghost'}
    rows, rep = build_rows(entries, db_words, forms_map, family_roots)
    assert ('the', 'ngsl', 'ngsl-1.2') in rows
    assert ('the', 'ngsl-1', 'ngsl-1.2') in rows
    assert ('run', 'ngsl-3', 'ngsl-1.2') in rows  # qua word_forms
    assert ('happy', 'nawl', 'nawl-1.2') in rows
    assert rep['lists']['ngsl']['matched'] == 2
    assert rep['lists']['ngsl']['by_band']['5'] == {'total': 1, 'matched': 0}
    reasons = {u['key']: u['reason'] for u in rep['unresolved']['nawl']}
    assert reasons == {'ghost': 'family_root_only'}, reasons
    assert rep['unresolved']['ngsl'][0]['reason'] == 'absent'
    print('selftest load_ngsl_nawl_tags: OK')
    return 0


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--selftest', action='store_true')
    ap.add_argument('--apply', action='store_true')
    ap.add_argument('--database-url', default=os.environ.get('DATABASE_URL'))
    args = ap.parse_args(argv)
    if args.selftest:
        return selftest()
    if args.apply:
        if not args.database_url:
            print('Thiếu --database-url / DATABASE_URL', file=sys.stderr)
            return 2
        report = apply(args.database_url)
        report['mode'] = 'apply'
    else:
        entries = load_entries()
        db_words, forms_map, family_roots = local_simulation()
        _rows, report = build_rows(entries, db_words, forms_map, family_roots)
        report['db_word_count'] = len(db_words)
        report['mode'] = 'dry-run (mô phỏng DB từ file local — không ghi DB)'
    # Một JSON compact duy nhất ở CUỐI stdout (service chỉ giữ tail).
    print(json.dumps(report, ensure_ascii=False))
    return 0


if __name__ == '__main__':
    sys.exit(main())
