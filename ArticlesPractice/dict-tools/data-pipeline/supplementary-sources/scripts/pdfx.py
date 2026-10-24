#!/usr/bin/env python3
"""Core helpers for Pha DO extraction: bbox-based PDF reading + normalization.

Reading model:
- pdftotext -bbox gives word tokens with coordinates in PDF stream order
  (for these InDesign/Cambridge PDFs the stream order == reading order:
  column by column, top to bottom — verified on Oxford 3000 by-CEFR + OPAL).
- lines_of_page(): cluster tokens of one page into visual lines (by y),
  each line = list of (x0, text) sorted by x; also returns column bands
  detected from line-start x positions.
"""
import re, subprocess, unicodedata, html as _html

WORD_RE = re.compile(r'<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">([^<]*)</word>')
PAGE_RE = re.compile(r'<page[^>]*>')

def read_tokens(pdf_path):
    """Return list of pages; each page = list of token dicts in stream order."""
    out = subprocess.run(['pdftotext', '-bbox', pdf_path, '-'],
                         capture_output=True, text=True, check=True).stdout
    pages = []
    parts = PAGE_RE.split(out)
    for part in parts[1:]:
        toks = []
        for m in WORD_RE.finditer(part):
            toks.append({'x0': float(m.group(1)), 'y0': float(m.group(2)),
                         'x1': float(m.group(3)), 'y1': float(m.group(4)),
                         't': _html.unescape(m.group(5))})
        pages.append(toks)
    return pages

def read_text(pdf_path):
    return subprocess.run(['pdftotext', '-layout', pdf_path, '-'],
                          capture_output=True, text=True, check=True).stdout

# ---------- normalization for matching ----------
_TAIL_PUNCT = '.,;:!?*•·…"\u201d\u201c'
def norm(s):
    """Lowercase, unify apostrophes/quotes, drop trailing punctuation, collapse spaces."""
    if s is None:
        return ''
    s = unicodedata.normalize('NFC', str(s))
    s = s.replace('\u00b4', "'").replace('\u2019', "'").replace('\u2018', "'").replace('\u201c', '"').replace('\u201d', '"')
    s = s.strip().lower()
    s = re.sub(r'\s+', ' ', s)
    s = s.strip(_TAIL_PUNCT + ' ')
    # strip a trailing parenthetical-less punctuation again after space collapse
    prev = None
    while prev != s:
        prev = s
        s = s.strip().strip(_TAIL_PUNCT)
    return s

def word_key(surface):
    """Matching key for a headword: norm + strip homonym number (can1 -> can)."""
    k = norm(surface)
    k = re.sub(r'^([a-z][a-z\'\-]*?)(\d+)$', r'\1', k)
    return k

# ---------- line clustering ----------
def lines_of_page(tokens, y_tol=2.5):
    """Cluster one page's tokens into lines. Returns list of lines sorted by y;
    each line = list of tokens sorted by x0."""
    lines = []
    for tok in sorted(tokens, key=lambda t: (round(t['y0'], 1), t['x0'])):
        placed = False
        for ln in lines[-3:]:
            if abs(ln[0]['y0'] - tok['y0']) <= y_tol:
                ln.append(tok)
                placed = True
                break
        if not placed:
            lines.append([tok])
    for ln in lines:
        ln.sort(key=lambda t: t['x0'])
    lines.sort(key=lambda ln: ln[0]['y0'])
    return lines

def column_bands(lines, n_cols=None, gap=25.0):
    """Detect column start x positions from line-start x0 histogram (min-gap clustering)."""
    starts = sorted({round(ln[0]['x0']) for ln in lines if ln})
    if not starts:
        return []
    bands = [[starts[0]]]
    for x in starts[1:]:
        if x - bands[-1][-1] <= gap:
            bands[-1].append(x)
        else:
            bands.append([x])
    centers = [sum(b) / len(b) for b in bands]
    if n_cols and len(centers) > n_cols:
        # merge closest centers until n_cols remain
        while len(centers) > n_cols:
            diffs = [centers[i + 1] - centers[i] for i in range(len(centers) - 1)]
            i = diffs.index(min(diffs))
            centers[i:i + 2] = [(centers[i] + centers[i + 1]) / 2]
    return centers

def split_line_columns(line, centers):
    """Split one visual line's tokens into per-column token lists by nearest band."""
    cols = {i: [] for i in range(len(centers))}
    if not centers:
        return {0: list(line)}
    bounds = [(centers[i] + centers[i + 1]) / 2 for i in range(len(centers) - 1)]
    for tok in line:
        c = 0
        while c < len(bounds) and tok['x0'] > bounds[c]:
            c += 1
        cols[c].append(tok)
    return cols

# ---------- token-stream POS-split parser (Oxford 3000 style) ----------
POS_SINGLE = {'n.', 'v.', 'adj.', 'adv.', 'prep.', 'conj.', 'det.', 'pron.',
              'exclam.', 'number', 'det./pron.', 'pron./det.'}
POS_TAIL = {'n.,', 'v.,', 'adj.,', 'adv.,', 'prep.,', 'conj.,', 'det.,', 'pron.,',
            'exclam.,', 'det./pron.,'}
POS_GLUE = {'modal', 'auxiliary', 'indefinite', 'article', 'linking'}
_POS_ATOM = r'(?:n|v|adj|adv|prep|conj|det|pron|exclam)'
POS_COMBO_RE = re.compile(r'^' + _POS_ATOM + r'\.(?:/' + _POS_ATOM + r'\.)*,?$')

def _is_pos(tok):
    return tok in POS_SINGLE or tok in POS_TAIL or bool(POS_COMBO_RE.match(tok))

def parse_pos_stream(tokens):
    """Parse a flat token stream of `headword ... POS` entries.
    Returns list of (headword_surface, pos_string)."""
    entries = []
    head = []
    i = 0
    toks = list(tokens)
    while i < len(toks):
        t = toks[i]
        if t.startswith('(') and not head:
            # parenthetical note after a completed entry (e.g. "(abbr. Apr.)"):
            # skip until the token that closes the parenthesis
            while i < len(toks) and ')' not in toks[i]:
                i += 1
            i += 1  # skip the closing token too
            continue
        if _is_pos(t) or t in POS_GLUE:
            # consume the whole POS group
            pos = [t]
            i += 1
            while i < len(toks) and (_is_pos(toks[i]) or toks[i] in POS_GLUE):
                pos.append(toks[i])
                i += 1
            if head:
                entries.append((' '.join(head), ' '.join(pos)))
            head = []
        else:
            head.append(t)
            i += 1
    return entries
