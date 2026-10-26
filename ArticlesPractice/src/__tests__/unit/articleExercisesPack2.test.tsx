// @vitest-environment jsdom
/**
 * Test gói bài tập 2 phía FE (Mixed + lưu kết quả + khối thống kê):
 *  - Phiên Mixed từ server: chạy trọn dãy 5 câu KHÁC DẠNG liên
 *    tiếp (điền từ → sắp xếp từ → tìm từ sai → điền từ → sắp xếp
 *    câu), cuối phiên hiện điểm + bảng phân rã theo dạng.
 *  - Lưu kết quả: phiên hoàn tất gọi POST /exercises/results
 *    ĐÚNG MỘT lần với breakdown khớp (kể cả phiên đơn dạng).
 *  - Endpoint Mixed không dùng được → client tự lắp bộ trộn
 *    bằng luật (buildRuleMixedSession), phiên vẫn chạy.
 *  - ExerciseStatsBlock: hiện khi có ≥1 phiên đã lưu (đủ số
 *    tổng + từng dạng), ẩn hẳn khi sessions = 0.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';

import ArticleExercises from '../../components/ArticleExercises';
import ExerciseStatsBlock from '../../components/ExerciseStatsBlock';
import { mulberry32 } from '../../utils/exercises';

const SENTENCES = [
  { text: 'The morning train arrives at the station before seven every day.' },
  { text: 'She keeps a small notebook on the table beside her bed.' },
  { text: 'They walked through the quiet market while the rain was falling softly.' },
  { text: 'He has lived in this village for more than twenty years.' },
  { text: 'The children are playing in the garden behind the old house.' },
  { text: 'We usually have dinner together at the weekend with our friends.' },
  { text: 'It is important to drink enough water during the hot summer days.' },
  { text: 'The teacher asked the students to open their books on page twelve.' },
];

const SEED = 42;

/** Bộ Mixed chế sẵn: thứ tự chơi cố định để kịch bản tất định. */
const MIXED_SET = [
  {
    kind: 'fill-blank',
    source: 'ai',
    sentenceIndex: 0,
    sentence: SENTENCES[0].text,
    before: 'The morning train arrives at the',
    after: 'before seven every day.',
    answer: 'station',
    options: ['station', 'harbor', 'meadow', 'baker'],
  },
  {
    kind: 'word-order',
    source: 'rule',
    sentenceIndex: 1,
    sentence: SENTENCES[1].text,
    tokens: SENTENCES[1].text.split(' '),
    shuffled: [...SENTENCES[1].text.split(' ')].reverse(),
  },
  {
    kind: 'spot-error',
    source: 'ai',
    sentenceIndex: 2,
    sentence: SENTENCES[2].text,
    tokens: SENTENCES[2].text.replace('walked', 'walking').split(' '),
    errorIndex: 1,
    wrongWord: 'walking',
    correctWord: 'walked',
  },
  {
    kind: 'fill-blank',
    source: 'rule',
    sentenceIndex: 4,
    sentence: SENTENCES[4].text,
    before: 'The children are playing in the',
    after: 'behind the old house.',
    answer: 'garden',
    options: ['desert', 'garden', 'harbor', 'meadow'],
  },
  {
    kind: 'order-lines',
    source: 'rule',
    lines: [5, 4, 7, 6].map((i) => ({ sentenceIndex: i, text: SENTENCES[i].text })),
    correctOrder: [4, 5, 6, 7],
  },
];

let container: HTMLDivElement;
let root: Root;
let fetchMock: ReturnType<typeof vi.fn>;

function stubFetchByUrl(handler: (url: string) => unknown) {
  fetchMock = vi.fn(async (url: string) => ({
    ok: true,
    status: 200,
    json: async () => handler(String(url)),
  }));
  vi.stubGlobal('fetch', fetchMock);
}

async function flush() {
  for (let i = 0; i < 6; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

function mountExercises() {
  act(() => {
    root.render(
      createElement(ArticleExercises, {
        articleId: 'article-1',
        sentences: SENTENCES,
        onPlaySentence: vi.fn(),
        rng: mulberry32(SEED),
      })
    );
  });
}

function text(): string {
  return container.textContent ?? '';
}

function buttons(): HTMLButtonElement[] {
  return [...container.querySelectorAll('button')] as HTMLButtonElement[];
}

function findButton(label: string): HTMLButtonElement | undefined {
  return buttons().find((b) => (b.textContent ?? '').includes(label));
}

function clickButton(label: string) {
  const btn = findButton(label);
  expect(btn, `nút "${label}" phải tồn tại`).toBeTruthy();
  act(() => {
    btn!.click();
  });
}

/** Bấm chip từ ở vùng lựa chọn (không phải chip đã dựng lên câu). */
function clickChip(token: string) {
  const btn = buttons().find(
    (b) => (b.textContent ?? '') === token && !b.closest('[aria-label="Câu bạn đang dựng"]')
  );
  expect(btn, `chip "${token}" phải tồn tại`).toBeTruthy();
  act(() => {
    btn!.click();
  });
}

function resultsCalls(): any[][] {
  return fetchMock.mock.calls.filter(([url]) => String(url).includes('/exercises/results'));
}

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  document.body.removeChild(container);
  vi.unstubAllGlobals();
});

describe('ArticleExercises — phiên Mixed (gói 2)', () => {
  it('chạy trọn 5 câu khác dạng → điểm + phân rã theo dạng + lưu đúng 1 lần', async () => {
    stubFetchByUrl((url) =>
      url.includes('/exercises/mixed')
        ? { source: 'ai', dailyLimit: 5, usedToday: 1, questions: MIXED_SET }
        : { id: 'session-1' }
    );
    mountExercises();
    clickButton('Trộn các dạng');
    await flush();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/practice/article-1/exercises/mixed',
      expect.objectContaining({ method: 'POST' })
    );
    expect(text()).toContain('Trộn các dạng · Điền từ còn thiếu');
    expect(text()).toContain('Câu 1/5');

    // Câu 1 — điền từ: đúng.
    clickButton('station');
    expect(text()).toContain('✓ Đúng rồi!');
    clickButton('Câu tiếp theo');

    // Câu 2 — sắp xếp từ: bấm chip theo thứ tự gốc.
    expect(text()).toContain('Trộn các dạng · Sắp xếp từ');
    for (const token of SENTENCES[1].text.split(' ')) clickChip(token);
    clickButton('Kiểm tra');
    expect(text()).toContain('✓ Đúng rồi!');
    clickButton('Câu tiếp theo');

    // Câu 3 — tìm từ sai: chạm đúng từ cài lỗi.
    expect(text()).toContain('Trộn các dạng · Tìm từ sai');
    clickButton('walking');
    expect(text()).toContain('✓ Đúng rồi!');
    clickButton('Câu tiếp theo');

    // Câu 4 — điền từ: chọn sai.
    clickButton('desert');
    expect(text()).toContain('✗ Chưa đúng.');
    clickButton('Câu tiếp theo');

    // Câu 5 — sắp xếp câu: chạm theo thứ tự đúng.
    expect(text()).toContain('Trộn các dạng · Sắp xếp câu');
    for (const i of [4, 5, 6, 7]) clickButton(SENTENCES[i].text);
    clickButton('Kiểm tra');
    clickButton('Xem kết quả');
    await flush();

    expect(text()).toContain('Đúng 4/5');
    expect(text()).toContain('Kết quả theo dạng');
    expect(text()).toContain('Điền từ còn thiếu');
    expect(text()).toContain('1/2');

    // Lưu kết quả đúng một lần, breakdown khớp kết quả phiên.
    const calls = resultsCalls();
    expect(calls).toHaveLength(1);
    const body = JSON.parse((calls[0][1] as any).body as string);
    expect(body).toEqual({
      kind: 'mixed',
      total: 5,
      correct: 4,
      breakdown: {
        'word-order': { total: 1, correct: 1 },
        'order-lines': { total: 1, correct: 1 },
        'fill-blank': { total: 2, correct: 1 },
        'spot-error': { total: 1, correct: 1 },
      },
    });
  });

  it('endpoint Mixed không dùng được → tự lắp bộ trộn bằng luật, phiên vẫn chạy', async () => {
    stubFetchByUrl(() => ({ source: 'unavailable', questions: null }));
    mountExercises();
    clickButton('Trộn các dạng');
    await flush();
    expect(text()).toContain('Trộn các dạng ·');
    expect(text()).toContain('Câu 1/5');
  });

  it('phiên đơn dạng hoàn tất cũng lưu đúng một lần với breakdown một mục', async () => {
    stubFetchByUrl(() => ({ source: 'unavailable', questions: null }));
    mountExercises();
    clickButton('Sắp xếp từ');
    // Chơi trọn phiên luật bằng cách trả lời qua generator cùng seed:
    // đơn giản hơn — bấm chip theo câu hiện tại hiển thị đáp án khi sai.
    // Ở đây chỉ cần phiên KẾT THÚC: trả lời từng câu bằng cách bấm
    // "Kiểm tra" sau khi dựng câu từ vùng đáp án của view (dùng
    // chính thứ tự token gốc đọc từ câu hỏi qua nút nghe không có)
    // — thay vào đó dùng dạng Điền từ cho tất định.
    clickButton('Chọn dạng khác');
    clickButton('Điền từ còn thiếu');
    await flush();
    // Trả lời 5 câu: mỗi câu bấm lựa chọn đầu tiên rồi đi tiếp.
    for (let q = 0; q < 5; q++) {
      const optionButtons = buttons().filter((b) =>
        (b.getAttribute('aria-pressed') !== null) && !(b.textContent ?? '').includes('Câu')
      );
      // Nhóm lựa chọn điền từ là các nút có aria-pressed trong vùng câu hỏi.
      const group = container.querySelector('[aria-label="Lựa chọn điền từ"]');
      const first = group?.querySelector('button') as HTMLButtonElement | undefined;
      expect(first ?? optionButtons[0]).toBeTruthy();
      act(() => {
        (first ?? optionButtons[0])!.click();
      });
      clickButton(q === 4 ? 'Xem kết quả' : 'Câu tiếp theo');
    }
    await flush();
    const calls = resultsCalls();
    expect(calls).toHaveLength(1);
    const body = JSON.parse((calls[0][1] as any).body as string);
    expect(body.kind).toBe('fill-blank');
    expect(body.total).toBe(5);
    expect(Object.keys(body.breakdown)).toEqual(['fill-blank']);
    expect(body.breakdown['fill-blank'].total).toBe(5);
  });
});

describe('ExerciseStatsBlock (gói 2)', () => {
  it('có phiên đã lưu → hiện tổng phiên/câu/độ chính xác và từng dạng', async () => {
    stubFetchByUrl(() => ({
      sessions: 3,
      totalQuestions: 13,
      correctAnswers: 9,
      accuracy: 69.23,
      byKind: {
        'fill-blank': { total: 8, correct: 6 },
        'word-order': { total: 5, correct: 3 },
      },
    }));
    act(() => {
      root.render(createElement(ExerciseStatsBlock));
    });
    await flush();
    expect(text()).toContain('Bài tập');
    expect(text()).toContain('Phiên đã làm');
    expect(text()).toContain('Điền từ còn thiếu');
    expect(text()).toContain('6/8 câu');
    expect(text()).toContain('Sắp xếp từ');
    expect(text()).toContain('3/5 câu');
  });

  it('chưa có phiên nào (sessions = 0) → khối ẩn hẳn, không hiện số 0', async () => {
    stubFetchByUrl(() => ({
      sessions: 0,
      totalQuestions: 0,
      correctAnswers: 0,
      accuracy: 0,
      byKind: {},
    }));
    act(() => {
      root.render(createElement(ExerciseStatsBlock));
    });
    await flush();
    expect(text()).not.toContain('Phiên đã làm');
    expect(text()).not.toContain('Bài tập');
  });
});
