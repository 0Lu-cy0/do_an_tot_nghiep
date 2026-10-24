#!/usr/bin/env python3
"""ÁP BẰNG CHỨNG — áp luật bằng chứng của Pha ĐO lên 6.798 từ mở rộng.

Bảng luật đầy đủ: ~/workspace/articles-practice-viet-hoa/AP-BANG-CHUNG-THE-CHECKPOINT.md mục 2.
Tóm tắt luật (khoảng cấp [lo, hi]: trần C -> [A1, C]; dải A1-A2 -> [A1, A2]; exact L -> [L, L]):
  (a) PET <=B1 / FCE <=B2 / dải A1-A2 (đã kiểm chứng): usable vô điều kiện,
      gợi ý cao hơn trần -> hạ xuống đúng trần.
  (b) Business <=B1 (hạ hạng 88,5%): chỉ usable khi có claim khác có hi <= B1.
  (c) Exact Oxford3000-online: chỉ usable khi có claim khác có khoảng chứa L;
      không bao giờ là căn cứ duy nhất. Exact + trần -> lấy mức thấp hơn.
  (d) OPAL + Oxford3000-Drive: KHÔNG dùng làm bằng chứng cấp.
  Xác nhận: >=1 claim usable và cấp hiện tại nằm trong MỌI khoảng usable
      -> xoá cờ gợi ý, giữ cấp. Không bao giờ nâng cấp.

Chế độ:
  (mặc định)        Dry-run trên dữ liệu local: tái lập neo Pha ĐO
                    (143 / 76 / 61 — sai là dừng), tính quyết định, xuất
                    evidence-apply/evidence-changes.jsonl + evidence-summary.json.
  --selftest        Chạy fixture kiểm chứng luật (không cần DB, không cần psycopg).
  --mark-suggested  (cần DB) Đặt cefr_suggested=true cho từ thuộc lô mở rộng
                    có mặt trong DB — bước tiền lệ của đợt phát hành.
  --apply           (cần DB) Áp evidence-changes.jsonl: chụp backup vào
                    dict_backup_20261024_evidence rồi UPDATE có chốt chặn
                    (chỉ dòng còn cờ gợi ý + còn đúng cấp cũ) — idempotent.

Kết nối DB: --database-url hoặc env DATABASE_URL (psycopg v3, vd venv
~/workspace/demo-stack/loader-venv/bin/python).
"""
import argparse, collections, json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from pdfx import word_key  # noqa: E402 — dùng cho đối chiếu họ từ/khoá, như measure.py

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))  # supplementary-sources/
DD = os.path.normpath(os.path.join(BASE, '..'))                     # dictionary-data/
EXT = os.path.join(BASE, 'extracted')
OUTDIR = os.path.join(BASE, 'evidence-apply')
BACKUP_TABLE = 'dict_backup_20261024_evidence'

LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2']
LI = {l: i for i, l in enumerate(LEVELS)}


def jl(path):
    return [json.loads(l) for l in open(path, encoding='utf-8')]


# ---------------------------------------------------------------- claims
def load_claim_sources():
    """Nạp các tập khoá bằng chứng đúng như measure.py (chỉ từ đơn)."""
    def word_keys(name, vias=None):
        out = collections.defaultdict(list)
        for r in jl(os.path.join(EXT, f'{name}.jsonl')):
            if r['kind'] != 'word':
                continue
            if vias is not None and r['extra'].get('via') not in vias:
                continue
            out[r['key']].append(r)
        return out

    online = word_keys('oxford3000-online')
    online_min = {k: min((r['evidence_level'] for r in rs), key=lambda l: LI[l])
                  for k, rs in online.items()}
    return {
        'online_min': online_min,
        'pet': set(word_keys('pet')),
        'business': set(word_keys('business')),
        'fce': set(word_keys('fce')),
        'a1a2': set(word_keys('a1a2-list')),
    }


def claims_for(key, src):
    """Danh sách claim cấp trên một khoá — cùng thứ tự/kiểu như measure.evidence_for."""
    ev = []
    if key in src['online_min']:
        ev.append({'kind': 'exact', 'level': src['online_min'][key],
                   'source': 'oxford3000-online'})
    if key in src['pet']:
        ev.append({'kind': 'ceiling', 'level': 'B1', 'source': 'pet'})
    if key in src['business']:
        ev.append({'kind': 'ceiling', 'level': 'B1', 'source': 'business'})
    if key in src['fce']:
        ev.append({'kind': 'ceiling', 'level': 'B2', 'source': 'fce'})
    if key in src['a1a2']:
        ev.append({'kind': 'band', 'level': 'A1-A2', 'source': 'a1a2-list'})
    return ev


def interval(claim):
    """Claim -> (lo, hi) theo thang LI."""
    if claim['kind'] == 'exact':
        return (claim['level'], claim['level'])
    if claim['kind'] == 'ceiling':
        return ('A1', claim['level'])
    return ('A1', 'A2')  # band A1-A2


# ---------------------------------------------------------------- luật áp
STRONG_SOURCES = {'pet', 'fce', 'a1a2-list'}  # luật (a) — usable vô điều kiện


def is_usable(claim, claims):
    if claim['source'] in STRONG_SOURCES:
        return True
    others = [c for c in claims if c is not claim]
    if claim['source'] == 'business':
        # luật (b): cần nguồn khác đồng thuận cùng chiều (hi <= B1)
        return any(LI[interval(c)[1]] <= LI['B1'] for c in others)
    if claim['source'] == 'oxford3000-online':
        # luật (c): cần nguồn khác có khoảng chứa đúng nhãn exact
        lv = LI[claim['level']]
        return any(LI[interval(c)[0]] <= lv <= LI[interval(c)[1]] for c in others)
    return False


def decide(current_level, claims):
    """Quyết định cho một từ. Trả dict:
    {action: 'lower'|'confirm'|'none', new_level, rule, usable_sources,
     all_sources, reason} — rule ∈ ceiling_verified (a) / business_consensus (b)
     / exact_consensus (c) / confirmed / None."""
    all_sources = sorted({c['source'] for c in claims})
    if not claims:
        return {'action': 'none', 'new_level': current_level, 'rule': None,
                'usable_sources': [], 'all_sources': [], 'reason': 'no_claims'}
    usable = [c for c in claims if is_usable(c, claims)]
    if not usable:
        return {'action': 'none', 'new_level': current_level, 'rule': None,
                'usable_sources': [], 'all_sources': all_sources,
                'reason': 'insufficient_consensus'}
    cur = LI[current_level]
    lowers = [c for c in usable if LI[interval(c)[1]] < cur]
    if lowers:
        new_level = min((interval(c)[1] for c in lowers), key=lambda l: LI[l])
        winners = [c for c in lowers if interval(c)[1] == new_level]
        wsrc = {c['source'] for c in winners}
        if wsrc & STRONG_SOURCES:
            rule = 'ceiling_verified'
        elif 'business' in wsrc:
            rule = 'business_consensus'
        else:
            rule = 'exact_consensus'
        return {'action': 'lower', 'new_level': new_level, 'rule': rule,
                'usable_sources': sorted({c['source'] for c in usable}),
                'all_sources': all_sources, 'reason': 'lowered'}
    if all(LI[interval(c)[0]] <= cur <= LI[interval(c)[1]] for c in usable):
        return {'action': 'confirm', 'new_level': current_level, 'rule': 'confirmed',
                'usable_sources': sorted({c['source'] for c in usable}),
                'all_sources': all_sources, 'reason': 'confirmed'}
    return {'action': 'none', 'new_level': current_level, 'rule': None,
            'usable_sources': sorted({c['source'] for c in usable}),
            'all_sources': all_sources, 'reason': 'evidence_higher_no_action'}


# ---------------------------------------------------------------- selftest
def selftest():
    C = lambda kind, level, source: {'kind': kind, 'level': level, 'source': source}
    cases = [
        # (mô tả, cấp hiện tại, claims, kỳ vọng (action, new_level, rule|reason))
        ('(a) PET đơn độc, C1 -> B1', 'C1', [C('ceiling', 'B1', 'pet')],
         ('lower', 'B1', 'ceiling_verified')),
        ('(a) FCE đơn độc, C1 -> B2', 'C1', [C('ceiling', 'B2', 'fce')],
         ('lower', 'B2', 'ceiling_verified')),
        ('(a) dải A1-A2, B2 -> A2', 'B2', [C('band', 'A1-A2', 'a1a2-list')],
         ('lower', 'A2', 'ceiling_verified')),
        ('(b) Business đơn độc -> không đổi', 'C1', [C('ceiling', 'B1', 'business')],
         ('none', 'C1', 'insufficient_consensus')),
        ('(b) Business + PET đồng thuận, C1 -> B1', 'C1',
         [C('ceiling', 'B1', 'business'), C('ceiling', 'B1', 'pet')],
         ('lower', 'B1', 'ceiling_verified')),
        ('(b) Business + FCE (chỉ <=B2) -> FCE hạ B2, business không tính', 'C1',
         [C('ceiling', 'B1', 'business'), C('ceiling', 'B2', 'fce')],
         ('lower', 'B2', 'ceiling_verified')),
        ('(c) Exact đơn độc -> không đổi', 'C1', [C('exact', 'B1', 'oxford3000-online')],
         ('none', 'C1', 'insufficient_consensus')),
        ('(c) Exact B2 + FCE, C1 -> B2', 'C1',
         [C('exact', 'B2', 'oxford3000-online'), C('ceiling', 'B2', 'fce')],
         ('lower', 'B2', 'ceiling_verified')),
        ('(c) Exact A2 + PET, B1 -> A2 theo exact', 'B1',
         [C('exact', 'A2', 'oxford3000-online'), C('ceiling', 'B1', 'pet')],
         ('lower', 'A2', 'exact_consensus')),
        ('(c) Exact C1 mâu thuẫn PET, B2 -> hạ B1 theo trần', 'B2',
         [C('exact', 'C1', 'oxford3000-online'), C('ceiling', 'B1', 'pet')],
         ('lower', 'B1', 'ceiling_verified')),
        ('xác nhận: PET, đang B1', 'B1', [C('ceiling', 'B1', 'pet')],
         ('confirm', 'B1', 'confirmed')),
        ('xác nhận: Exact B1 + Business khoá lẫn nhau, đang B1', 'B1',
         [C('exact', 'B1', 'oxford3000-online'), C('ceiling', 'B1', 'business')],
         ('confirm', 'B1', 'confirmed')),
        ('không nâng: Exact B2 + FCE, đang A2', 'A2',
         [C('exact', 'B2', 'oxford3000-online'), C('ceiling', 'B2', 'fce')],
         ('none', 'A2', 'evidence_higher_no_action')),
        ('Business + Exact B2 không đồng thuận ở B1 -> không đổi', 'C1',
         [C('ceiling', 'B1', 'business'), C('exact', 'B2', 'oxford3000-online')],
         ('none', 'C1', 'insufficient_consensus')),
        ('không claim -> không đổi', 'B2', [],
         ('none', 'B2', 'no_claims')),
    ]
    failed = 0
    for desc, cur, claims, (action, new_level, tag) in cases:
        d = decide(cur, claims)
        got = (d['action'], d['new_level'], d['rule'] or d['reason'])
        ok = got == (action, new_level, tag)
        if not ok:
            failed += 1
        print(f"[{'OK ' if ok else 'FAIL'}] {desc}: got={got} want={(action, new_level, tag)}")
    print(f'selftest: {len(cases) - failed}/{len(cases)} đạt')
    return 1 if failed else 0


# ---------------------------------------------------------------- dry-run
def claims_at_most(claims, maxlvl):
    """Đếm neo kiểu measure.py: MỌI claim (kể cả đơn độc) đều tính."""
    for c in claims:
        if c['kind'] in ('exact', 'ceiling') and LI[c['level']] <= LI[maxlvl]:
            return True
        if c['kind'] == 'band':
            return True
    return False


def dry_run():
    src = load_claim_sources()
    mapA = jl(os.path.join(DD, 'expansion/team14/cefr-normalization-map.jsonl'))
    A = {r['word']: r for r in mapA}
    assert len(A) == 6798, f'tập A phải có 6.798 từ, thấy {len(A)}'

    claims_by_word = {w: claims_for(w, src) for w in A}

    # --- neo Pha ĐO (phải tái lập đúng trước khi áp luật) ---
    union_claim = {w for w, cs in claims_by_word.items() if cs}
    per_source = {}
    for sname in ['oxford3000-online', 'pet', 'business', 'fce', 'a1a2-list']:
        per_source[sname] = sum(1 for cs in claims_by_word.values()
                                if any(c['source'] == sname for c in cs))
    c1 = {w for w, r in A.items() if r['suggested'] == 'C1'}
    anchors = {
        'union_claim_words': len(union_claim),
        'c1_with_claim_le_B2': sum(1 for w in c1 if claims_at_most(claims_by_word[w], 'B2')),
        'c1_with_claim_le_B1': sum(1 for w in c1 if claims_at_most(claims_by_word[w], 'B1')),
        'per_source_on_A': per_source,
    }
    expected = {'union_claim_words': 143, 'c1_with_claim_le_B2': 76, 'c1_with_claim_le_B1': 61,
                'per_source_on_A': {'oxford3000-online': 14, 'pet': 47, 'business': 86,
                                    'fce': 22, 'a1a2-list': 6}}
    if anchors != expected:
        print('CHÊNH NEO — dừng, không áp luật:', json.dumps(
            {'got': anchors, 'expected': expected}, ensure_ascii=False, indent=1))
        return 1
    print('Neo Pha ĐO tái lập KHỚP: 143 từ có claim · C1<=B2: 76 · C1<=B1: 61 · phủ theo nguồn khớp.')

    # --- áp luật ---
    changes, stats = [], collections.Counter()
    transitions = collections.Counter()
    insuff, higher = [], []
    for w, r in A.items():
        cs = claims_by_word[w]
        d = decide(r['suggested'], cs)
        stats[f"action:{d['action']}"] += 1
        if d['reason'] in ('insufficient_consensus',):
            insuff.append(w)
            stats['reason:insufficient_consensus'] += 1
        if d['reason'] == 'evidence_higher_no_action':
            higher.append(w)
            stats['reason:evidence_higher_no_action'] += 1
        if d['action'] in ('lower', 'confirm'):
            stats[f"rule:{d['rule']}"] += 1
            if d['action'] == 'lower':
                transitions[f"{r['suggested']}>{d['new_level']}"] += 1
            changes.append({
                'word': w, 'old_level': r['suggested'], 'new_level': d['new_level'],
                'action': d['action'], 'rule': d['rule'],
                'sources': d['all_sources'], 'usable_sources': d['usable_sources'],
                'claims': cs,
            })

    # --- đối chiếu chéo cặp family_root (chỉ thống kê, KHÔNG rà cặp ở đợt này) ---
    pairs = {w: r for w, r in A.items() if r.get('match_type') == 'family_root'}
    pair_stats = collections.Counter()
    refuted_words = []
    for w, r in pairs.items():
        cs = claims_by_word[w]
        if not cs:
            pair_stats['no_claims'] += 1
            continue
        pair_stats['with_claims'] += 1
        d = decide(r['suggested'], cs)
        pair_stats[f"decision:{d['action']}"] += 1
        # verdict kiểu measure.py: bác = có trần/dải mâu thuẫn cấp thừa hưởng, không exact
        if not any(c['kind'] == 'exact' for c in cs):
            inherited = r.get('standard')
            ok = True
            for c in cs:
                if c['kind'] == 'ceiling':
                    ok = ok and LI[inherited] <= LI[c['level']]
                elif c['kind'] == 'band':
                    ok = ok and inherited in ('A1', 'A2')
            if not ok:
                refuted_words.append(w)

    summary = {
        'anchors_reproduced': anchors,
        'set_A_size': len(A),
        'decisions': dict(stats),
        'transitions': dict(transitions),
        'changed_words': len(changes),
        'lowered': sum(1 for c in changes if c['action'] == 'lower'),
        'confirmed_flag_cleared': sum(1 for c in changes if c['action'] == 'confirm'),
        'insufficient_consensus_words': sorted(insuff),
        'evidence_higher_no_action_words': sorted(higher),
        'family_pairs_crosstab': dict(pair_stats),
        'family_pairs_measure_refuted_words': sorted(refuted_words),
    }
    os.makedirs(OUTDIR, exist_ok=True)
    with open(os.path.join(OUTDIR, 'evidence-changes.jsonl'), 'w', encoding='utf-8') as f:
        for c in sorted(changes, key=lambda c: c['word']):
            f.write(json.dumps(c, ensure_ascii=False) + '\n')
    with open(os.path.join(OUTDIR, 'evidence-summary.json'), 'w', encoding='utf-8') as f:
        json.dump(summary, f, ensure_ascii=False, indent=1)
    print(json.dumps({k: summary[k] for k in
                      ('decisions', 'transitions', 'changed_words', 'lowered',
                       'confirmed_flag_cleared', 'family_pairs_crosstab')},
                     ensure_ascii=False, indent=1))
    print(f"insufficient_consensus: {len(insuff)} từ · evidence_higher_no_action: {len(higher)} từ")
    print(f"Xuất: {OUTDIR}/evidence-changes.jsonl + evidence-summary.json")
    return 0


# ---------------------------------------------------------------- DB modes
def db_connect(url):
    import psycopg
    return psycopg.connect(url)


def mark_suggested(url):
    exp = jl(os.path.join(DD, 'expansion/dictionary-expansion.final.jsonl'))
    words = sorted({r['word'] for r in exp})
    with db_connect(url) as conn, conn.cursor() as cur:
        cur.execute('SELECT COUNT(*) FROM word_definitions WHERE word = ANY(%s)', (words,))
        present = cur.fetchone()[0]
        cur.execute(
            'UPDATE word_definitions SET cefr_suggested = true '
            'WHERE word = ANY(%s) AND cefr_suggested = false', (words,))
        updated = cur.rowcount
        conn.commit()
    print(f'mark-suggested: {present}/{len(words)} từ mở rộng có trong DB; '
          f'đặt cờ mới cho {updated} dòng (chạy lại = 0).')
    return 0


def apply_to_db(url, changes_path):
    changes = jl(changes_path)
    with db_connect(url) as conn, conn.cursor() as cur:
        cur.execute(f"""
            CREATE TABLE IF NOT EXISTS {BACKUP_TABLE} (
              word VARCHAR(64) PRIMARY KEY,
              old_cefr_level VARCHAR(2),
              old_cefr_suggested BOOLEAN,
              backed_up_at TIMESTAMPTZ NOT NULL DEFAULT now()
            )""")
        words = [c['word'] for c in changes]
        cur.execute(
            f'INSERT INTO {BACKUP_TABLE} (word, old_cefr_level, old_cefr_suggested) '
            'SELECT word, cefr_level, cefr_suggested FROM word_definitions '
            'WHERE word = ANY(%s) ON CONFLICT (word) DO NOTHING', (words,))
        backed = cur.rowcount
        applied = already = mismatch = missing = 0
        for c in changes:
            cur.execute('SELECT cefr_level, cefr_suggested FROM word_definitions WHERE word = %s',
                        (c['word'],))
            row = cur.fetchone()
            if row is None:
                missing += 1
                continue
            if row[0] == c['new_level'] and row[1] is False:
                already += 1
                continue
            cur.execute(
                'UPDATE word_definitions SET cefr_level = %s, cefr_suggested = false '
                'WHERE word = %s AND cefr_suggested = true AND cefr_level IS NOT DISTINCT FROM %s',
                (c['new_level'], c['word'], c['old_level']))
            if cur.rowcount == 1:
                applied += 1
            else:
                mismatch += 1
                print(f"  MISMATCH {c['word']}: DB=({row[0]}, suggested={row[1]}), "
                      f"kỳ vọng cũ={c['old_level']}")
        conn.commit()
    print(f'apply: backup mới {backed} dòng · áp {applied} · đã áp từ trước {already} · '
          f'lệch trạng thái {mismatch} · không có trong DB {missing} / tổng {len(changes)} thay đổi.')
    return 0 if mismatch == 0 else 2


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--selftest', action='store_true')
    ap.add_argument('--mark-suggested', action='store_true')
    ap.add_argument('--apply', action='store_true')
    ap.add_argument('--changes', default=os.path.join(OUTDIR, 'evidence-changes.jsonl'))
    ap.add_argument('--database-url', default=os.environ.get('DATABASE_URL'))
    args = ap.parse_args(argv)
    if args.selftest:
        return selftest()
    if args.mark_suggested or args.apply:
        if not args.database_url:
            print('Thiếu --database-url / DATABASE_URL', file=sys.stderr)
            return 2
        rc = 0
        if args.mark_suggested:
            rc = mark_suggested(args.database_url)
        if args.apply and rc == 0:
            rc = apply_to_db(args.database_url, args.changes)
        return rc
    return dry_run()


if __name__ == '__main__':
    sys.exit(main())
