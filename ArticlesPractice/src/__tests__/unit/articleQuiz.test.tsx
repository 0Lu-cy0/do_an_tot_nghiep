// @vitest-environment jsdom
/**
 * Test component TT-03 (ArticleQuiz.tsx) bằng mock fetch — đủ 7
 * trạng thái thiết kế mục 7.2 + luồng trả lời trọn + khôi phục:
 *  1. chưa mở (GET null → nút "Kiểm tra hiểu bài")
 *  2. đang sinh (nút khoá + skeleton + dòng 10–30 giây)
 *  3. đang trả lời (tiến độ, câu gốc + từ đích in đậm, lựa chọn
 *     nút ≥44px, khoá sau khi chọn, đúng/sai bằng màu + biểu tượng
 *     + chữ, explanation aria-live, dòng hàng ôn, câu tiếp theo)
 *  4. hoàn thành bộ (điểm, chip từ vào hàng ôn, làm lại / bộ mới /
 *     về thư viện)
 *  5. bộ cơ học (nhãn đầu khối)
 *  6. bài không đủ nội dung (QUIZ_NOT_ENOUGH_CONTENT, không nút
 *     sinh lại vô ích)
 *  7. lỗi tải/lỗi mạng (khung lỗi trong khối + "Thử lại")
 * Cộng: khôi phục bộ dở (đúng số câu đã trả lời), làm lại không
 * gọi sinh mới (đếm request), đúng/sai hiển thị "Đúng / Sai".
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';

const { navigateMock } = vi.hoisted(() => ({ navigateMock: vi.fn() }));

vi.mock('react-router-dom', () => ({
  useNavigate: () => navigateMock,
}));

import ArticleQuiz from '../../components/ArticleQuiz';

const ARTICLE_ID = 'article-1';
const BASE = `/api/practice/${ARTICLE_ID}/quiz`;

type FetchResult = { ok: boolean; status: number; json: () => Promise<unknown> };
type FetchHandler = (url: string, init?: RequestInit) => Promise<FetchResult>;

function okRes(body: unknown, status = 200): FetchResult {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}
function errRes(status: number, code: string, message: string): FetchResult {
  return { ok: false, status, json: async () => ({ error: { code, message } }) };
}

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function q(overrides: Record<string, unknown> = {}) {
  return {
    type: 'meaning',
    segmentText: 'The sauce should simmer gently.',
    translation: 'Nước sốt nên đun nhỏ lửa.',
    focusWord: 'simmer',
    stem: 'Từ "simmer" trong câu trên có nghĩa là gì?',
    options: ['đun nhỏ lửa', 'nấu nhanh', 'cắt nhỏ', 'trộn đều'],
    ...overrides,
  };
}

function fiveQuestions() {
  return [
    q(),
    q({
      type: 'cloze',
      segmentText: 'She gradually improved her pronunciation.',
      translation: 'Cô ấy dần cải thiện phát âm.',
      focusWord: 'gradually',
      stem: 'She ___ improved her pronunciation.',
      options: ['gradually', 'quickly', 'loudly', 'rarely'],
    }),
    q({
      type: 'truefalse',
      segmentText: 'The museum opens at nine in the morning.',
      translation: 'Bảo tàng mở cửa lúc chín giờ sáng.',
      focusWord: null,
      stem: 'The museum opens at ten in the morning.',
      options: ['True', 'False'],
    }),
    q({
      type: 'meaning',
      segmentText: 'He decided to postpone the meeting until Monday.',
      translation: 'Anh ấy quyết định hoãn cuộc họp tới thứ Hai.',
      focusWord: 'postpone',
      stem: 'Từ "postpone" trong câu trên có nghĩa là gì?',
      options: ['hoãn lại', 'quyết định', 'bắt đầu', 'kết thúc'],
    }),
    q({
      type: 'cloze',
      segmentText: 'They walked slowly through the old town.',
      translation: 'Họ đi bộ chậm qua khu phố cổ.',
      focusWord: 'slowly',
      stem: 'They walked ___ through the old town.',
      options: ['slowly', 'quickly', 'loudly', 'carefully'],
    }),
  ];
}

function quizFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: 'quiz-1',
    source: 'ai',
    status: 'active',
    questions: fiveQuestions(),
    ...overrides,
  };
}

const CORRECT_INDEX = [0, 0, 1, 0, 0];

function answerBody(questionIndex: number, choiceIndex: number) {
  const correct = choiceIndex === CORRECT_INDEX[questionIndex];
  const focusWord = fiveQuestions()[questionIndex].focusWord;
  return {
    correct,
    correctIndex: CORRECT_INDEX[questionIndex],
    explanation: `Giải thích cho câu ${questionIndex + 1}.`,
    enqueued: !correct && focusWord !== null,
    completed: questionIndex === 4,
    score: questionIndex === 4 ? 4 : null,
    totalQuestions: 5,
  };
}

let container: HTMLDivElement;
let root: Root;
let fetchMock: ReturnType<typeof vi.fn>;

function installFetch(handler: FetchHandler) {
  fetchMock = vi.fn(handler);
  vi.stubGlobal('fetch', fetchMock);
}

function mount() {
  act(() => {
    root.render(createElement(ArticleQuiz, { articleId: ARTICLE_ID }));
  });
}

async function flush() {
  for (let i = 0; i < 4; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

function text(): string {
  return container.textContent ?? '';
}

function findButton(label: string): HTMLButtonElement | undefined {
  return [...container.querySelectorAll('button')].find((b) =>
    (b.textContent ?? '').includes(label)
  ) as HTMLButtonElement | undefined;
}

function clickButton(label: string) {
  const btn = findButton(label);
  expect(btn, `nút "${label}" phải tồn tại`).toBeTruthy();
  act(() => {
    btn!.click();
  });
}

/** Đếm request theo method + khớp hậu tố đường dẫn. */
function countRequests(method: string, suffix: string): number {
  return fetchMock.mock.calls.filter(([url, init]) => {
    const m = (init as RequestInit | undefined)?.method ?? 'GET';
    return m === method && String(url).endsWith(suffix);
  }).length;
}

beforeEach(() => {
  vi.clearAllMocks();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  vi.unstubAllGlobals();
});

describe('ArticleQuiz — 7 trạng thái (TT-03 mục 7.2)', () => {
  it('1) chưa mở: GET null → mô tả + nút "Kiểm tra hiểu bài", chưa gọi sinh', async () => {
    installFetch(async (url, init) => okRes({ quiz: null }));
    mount();
    await flush();
    expect(text()).toContain('5 câu hỏi từ chính bài bạn vừa gõ');
    expect(findButton('Kiểm tra hiểu bài')).toBeTruthy();
    expect(countRequests('POST', BASE)).toBe(0);
  });

  it('2) đang sinh: skeleton + dòng 10–30 giây, nút bấm biến mất tới khi có đề', async () => {
    const d = deferred<FetchResult>();
    installFetch(async (url, init) => {
      const method = init?.method ?? 'GET';
      if (method === 'GET') return okRes({ quiz: null });
      return d.promise;
    });
    mount();
    await flush();
    clickButton('Kiểm tra hiểu bài');
    await flush();
    expect(container.querySelector('[aria-busy="true"]')).toBeTruthy();
    expect(text()).toContain('AI đang đọc các câu trong bài và soạn câu hỏi');
    expect(text()).toContain('thường mất 10–30 giây');
    expect(findButton('Kiểm tra hiểu bài')).toBeUndefined();
    d.resolve(okRes(quizFixture()));
    await flush();
    expect(text()).toContain('Câu 1/5');
  });

  it('3) đang trả lời: câu gốc + từ đích in đậm, lựa chọn là nút thật có aria-pressed', async () => {
    installFetch(async (url, init) => {
      const method = init?.method ?? 'GET';
      if (method === 'GET') return okRes({ quiz: quizFixture() });
      return okRes(quizFixture());
    });
    mount();
    await flush();
    clickButton('Kiểm tra hiểu bài');
    await flush();
    expect(text()).toContain('Câu 1/5');
    expect(text()).toContain('Đã trả lời 0/5 câu');
    const strong = container.querySelector('strong');
    expect(strong?.textContent).toBe('simmer');
    const optionButtons = [...container.querySelectorAll('button')].filter((b) =>
      (b.textContent ?? '').includes('đun nhỏ lửa')
    );
    expect(optionButtons).toHaveLength(1);
    expect(optionButtons[0].getAttribute('aria-pressed')).toBe('false');
    expect(container.querySelector('[role="progressbar"]')).toBeTruthy();
  });

  it('4) hoàn thành bộ: điểm + chip từ vào hàng ôn + 3 nút (từ GET completed)', async () => {
    const completed = quizFixture({
      status: 'completed',
      score: 4,
      wrongWords: ['simmer'],
      questions: fiveQuestions().map((item, i) =>
        i === 0
          ? { ...item, yourChoice: 1, correctIndex: 0, explanation: 'Simmer là đun nhỏ lửa.', correct: false }
          : { ...item, yourChoice: CORRECT_INDEX[i], correctIndex: CORRECT_INDEX[i], explanation: 'Đúng.', correct: true }
      ),
    });
    installFetch(async () => okRes({ quiz: completed }));
    mount();
    await flush();
    expect(text()).toContain('Đúng 4/5');
    expect(text()).toContain('simmer');
    expect(text()).toContain('The sauce should simmer gently.');
    expect(findButton('Làm lại bộ này')).toBeTruthy();
    expect(findButton('Bộ câu hỏi mới')).toBeTruthy();
    expect(findButton('Về thư viện')).toBeTruthy();
    clickButton('Về thư viện');
    expect(navigateMock).toHaveBeenCalledWith('/');
  });

  it('5) bộ cơ học: nhãn đầu khối trong cả trạng thái trả lời', async () => {
    installFetch(async (url, init) => {
      const method = init?.method ?? 'GET';
      if (method === 'GET') return okRes({ quiz: quizFixture({ source: 'mechanical' }) });
      return okRes(quizFixture({ source: 'mechanical' }));
    });
    mount();
    await flush();
    clickButton('Kiểm tra hiểu bài');
    await flush();
    expect(text()).toContain('Bộ câu hỏi cơ học — AI tạm thời không khả dụng');
    expect(text()).toContain('Câu 1/5');
  });

  it('5b) B11 hết trần AI: bộ cơ học hiện nhãn "bộ luyện cơ bản" + dòng hết lượt AI, không nhãn AI hỏng', async () => {
    installFetch(async (url, init) => {
      const method = init?.method ?? 'GET';
      if (method === 'GET') return okRes({ quiz: null });
      // Server B11: 200 + cờ ở tầng body, quiz source mechanical.
      return okRes({
        cached: false,
        dailyLimitReached: true,
        quiz: quizFixture({ source: 'mechanical' }),
      });
    });
    mount();
    await flush();
    clickButton('Kiểm tra hiểu bài');
    await flush();
    expect(text()).toContain('Bộ luyện cơ bản');
    expect(text()).toContain('đã hết lượt tạo quiz bằng AI hôm nay');
    expect(text()).toContain('đơn giản hơn bộ AI đầy đủ');
    expect(text()).not.toContain('AI tạm thời không khả dụng');
    expect(text()).toContain('Câu 1/5');
  });

  it('6) bài không đủ nội dung: thông điệp + gợi ý bài dài hơn, không nút sinh lại', async () => {
    installFetch(async (url, init) => {
      const method = init?.method ?? 'GET';
      if (method === 'GET') return okRes({ quiz: null });
      return errRes(422, 'QUIZ_NOT_ENOUGH_CONTENT', 'Bài này quá ngắn để sinh bài kiểm tra.');
    });
    mount();
    await flush();
    clickButton('Kiểm tra hiểu bài');
    await flush();
    expect(text()).toContain('Bài này quá ngắn để sinh bài kiểm tra.');
    expect(text()).toContain('Hãy chọn một bài dài hơn');
    expect(findButton('Thử lại')).toBeUndefined();
    expect(findButton('Kiểm tra hiểu bài')).toBeUndefined();
  });

  it('7) lỗi tải: khung lỗi trong khối + "Thử lại" tải lại được, không vỡ trang', async () => {
    let getCalls = 0;
    installFetch(async (url, init) => {
      const method = init?.method ?? 'GET';
      if (method === 'GET') {
        getCalls += 1;
        return getCalls === 1
          ? errRes(500, 'INTERNAL_ERROR', 'Lỗi máy chủ.')
          : okRes({ quiz: null });
      }
      return okRes(quizFixture());
    });
    mount();
    await flush();
    expect(text()).toContain('Không tải được phần kiểm tra hiểu bài');
    expect(text()).toContain('Phần kết quả gõ phía trên không bị ảnh hưởng');
    clickButton('Thử lại');
    await flush();
    expect(findButton('Kiểm tra hiểu bài')).toBeTruthy();
  });

  it('7b) lỗi sinh chung: khung lỗi + "Thử lại" sinh lại thành công', async () => {
    let generateCalls = 0;
    installFetch(async (url, init) => {
      const method = init?.method ?? 'GET';
      if (method === 'GET') return okRes({ quiz: null });
      generateCalls += 1;
      return generateCalls === 1
        ? errRes(500, 'INTERNAL_ERROR', 'Không sinh được bài kiểm tra lúc này.')
        : okRes(quizFixture());
    });
    mount();
    await flush();
    clickButton('Kiểm tra hiểu bài');
    await flush();
    expect(text()).toContain('Không sinh được bài kiểm tra lúc này.');
    clickButton('Thử lại');
    await flush();
    expect(text()).toContain('Câu 1/5');
  });
});

describe('ArticleQuiz — khôi phục + luồng trả lời trọn', () => {
  it('khôi phục: mount với bộ dở 2/5 → nút "Làm tiếp" đúng số, bấm vào tới Câu 3/5', async () => {
    const inProgress = quizFixture({
      questions: fiveQuestions().map((item, i) => {
        if (i === 0) {
          return { ...item, yourChoice: 1, correctIndex: 0, explanation: 'Sai.', correct: false };
        }
        if (i === 1) {
          return { ...item, yourChoice: 0, correctIndex: 0, explanation: 'Đúng.', correct: true };
        }
        return item;
      }),
    });
    installFetch(async () => okRes({ quiz: inProgress }));
    mount();
    await flush();
    expect(findButton('Làm tiếp bài kiểm tra (đã trả lời 2/5)')).toBeTruthy();
    expect(countRequests('POST', BASE)).toBe(0);
    clickButton('Làm tiếp bài kiểm tra (đã trả lời 2/5)');
    await flush();
    expect(text()).toContain('Câu 3/5');
    expect(text()).toContain('Đã trả lời 2/5 câu');
  });

  it('luồng trọn: trả lời 5 câu → hoàn thành → làm lại không gọi sinh mới (đếm request)', async () => {
    installFetch(async (url, init) => {
      const method = init?.method ?? 'GET';
      const u = String(url);
      if (method === 'GET') return okRes({ quiz: null });
      if (u.endsWith('/answers')) {
        const body = JSON.parse(String(init?.body)) as { questionIndex: number; choiceIndex: number };
        return okRes(answerBody(body.questionIndex, body.choiceIndex));
      }
      if (u.endsWith('/restart')) return okRes(quizFixture());
      return okRes(quizFixture());
    });
    mount();
    await flush();
    clickButton('Kiểm tra hiểu bài');
    await flush();
    expect(text()).toContain('Câu 1/5');

    // Câu 1 (nghĩa): chọn sai → khoá nút, giải thích + hàng ôn, nút câu tiếp theo.
    clickButton('nấu nhanh');
    await flush();
    expect(text()).toContain('Giải thích cho câu 1.');
    expect(text()).toContain('Từ này đã được đưa vào hàng ôn của bạn.');
    const locked = [...container.querySelectorAll('button')].filter((b) =>
      (b.textContent ?? '').includes('đun nhỏ lửa')
    )[0];
    expect(locked.disabled).toBe(true);
    // Phản hồi bằng màu nền: đúng tô xanh, chọn sai tô đỏ; không còn nhãn chữ ở cuối đáp án.
    expect(locked.className).toContain('bg-emerald-400/25');
    expect(locked.textContent).not.toContain('Đáp án đúng');
    const wrongBtn = [...container.querySelectorAll('button')].filter((b) =>
      (b.textContent ?? '').includes('nấu nhanh')
    )[0];
    expect(wrongBtn.className).toContain('bg-red-400/25');
    expect(wrongBtn.textContent).not.toContain('Lựa chọn của bạn — Sai');
    expect(container.querySelector('[aria-live="polite"]')).toBeTruthy();
    clickButton('Câu tiếp theo');
    await flush();
    expect(text()).toContain('Câu 2/5');

    // Câu 2 (cloze): chọn đúng → "Câu tiếp theo".
    clickButton('gradually');
    await flush();
    expect(text()).toContain('✓ Đúng rồi!');
    clickButton('Câu tiếp theo');
    await flush();
    expect(text()).toContain('Câu 3/5');

    // Câu 3 (đúng/sai): options hiển thị "Đúng / Sai", chọn "Sai" là đúng.
    expect(findButton('Đúng')).toBeTruthy();
    expect(findButton('Sai')).toBeTruthy();
    clickButton('Sai');
    await flush();
    expect(text()).toContain('✓ Đúng rồi!');
    clickButton('Câu tiếp theo');
    await flush();
    expect(text()).toContain('Câu 4/5');

    // Câu 4 + 5 đúng → nút "Xem kết quả" thay vì "Câu tiếp theo".
    clickButton('hoãn lại');
    await flush();
    clickButton('Câu tiếp theo');
    await flush();
    expect(text()).toContain('Câu 5/5');
    clickButton('slowly');
    await flush();
    expect(findButton('Câu tiếp theo')).toBeUndefined();
    expect(findButton('Xem kết quả')).toBeTruthy();
    clickButton('Xem kết quả');
    await flush();
    expect(text()).toContain('Đúng 4/5');

    // Làm lại: gọi restart, KHÔNG gọi sinh mới.
    const generateBefore = countRequests('POST', BASE);
    clickButton('Làm lại bộ này');
    await flush();
    expect(text()).toContain('Câu 1/5');
    expect(countRequests('POST', BASE)).toBe(generateBefore);
    expect(countRequests('POST', `${BASE}/quiz-1/restart`)).toBe(1);
    expect(countRequests('POST', `${BASE}/quiz-1/answers`)).toBe(5);
  });

  it('câu sai không vào hàng ôn: hiện đúng dòng trạng thái, không hứa hão', async () => {
    installFetch(async (url, init) => {
      const method = init?.method ?? 'GET';
      const u = String(url);
      if (method === 'GET') return okRes({ quiz: quizFixture({ questions: [q()] }) });
      if (u.endsWith('/answers')) {
        return okRes({
          correct: false,
          correctIndex: 0,
          explanation: 'Simmer là đun nhỏ lửa.',
          enqueued: false,
          completed: false,
          totalQuestions: 1,
        });
      }
      return okRes(quizFixture({ questions: [q()] }));
    });
    mount();
    await flush();
    clickButton('Kiểm tra hiểu bài');
    await flush();
    clickButton('nấu nhanh');
    await flush();
    expect(text()).toContain('Từ này chưa được đưa vào hàng ôn.');
    expect(text()).not.toContain('đã được đưa vào hàng ôn');
  });

  it('bộ câu hỏi mới: từ trạng thái hoàn thành gọi POST force:true rồi sang bộ mới', async () => {
    const completed = quizFixture({
      status: 'completed',
      score: 4,
      questions: fiveQuestions().map((item, i) => ({
        ...item,
        yourChoice: CORRECT_INDEX[i],
        correctIndex: CORRECT_INDEX[i],
        explanation: 'Xong.',
        correct: true,
      })),
    });
    installFetch(async (url, init) => {
      const method = init?.method ?? 'GET';
      const u = String(url);
      if (method === 'GET') return okRes({ quiz: completed });
      if (method === 'POST' && u === BASE) return okRes(quizFixture({ id: 'quiz-2' }));
      return okRes(completed);
    });
    mount();
    await flush();
    expect(text()).toContain('Đúng 4/5');
    clickButton('Bộ câu hỏi mới');
    await flush();
    expect(text()).toContain('Câu 1/5');
    const generateCalls = fetchMock.mock.calls.filter(([url, init]) => {
      const m = (init as RequestInit | undefined)?.method ?? 'GET';
      return m === 'POST' && String(url) === BASE;
    });
    expect(generateCalls).toHaveLength(1);
    expect(JSON.parse(String((generateCalls[0][1] as RequestInit).body))).toEqual({ force: true });
  });
});

describe('ArticleQuiz — màu trạng thái thay thế trọn bộ (hồi quy ghi đè Tailwind)', () => {
  it('đã trả lời: nút đúng xanh / nút chọn sai đỏ và KHÔNG còn màu mặc định trắng cùng thuộc tính', async () => {
    installFetch(async (url, init) => {
      const method = init?.method ?? 'GET';
      const u = String(url);
      if (method === 'GET') return okRes({ quiz: null });
      if (u.endsWith('/answers')) {
        const body = JSON.parse(String(init?.body)) as {
          questionIndex: number;
          choiceIndex: number;
        };
        return okRes(answerBody(body.questionIndex, body.choiceIndex));
      }
      return okRes(quizFixture());
    });
    mount();
    await flush();
    clickButton('Kiểm tra hiểu bài');
    await flush();

    // Chọn sai ở câu 1: "nấu nhanh" (đáp án đúng là "đun nhỏ lửa").
    clickButton('nấu nhanh');
    await flush();

    const correctBtn = findButton('đun nhỏ lửa')!;
    expect(correctBtn.className).toContain('bg-emerald-400/25');
    expect(correctBtn.className).toContain('border-emerald-400/60');
    expect(correctBtn.className).toContain('text-emerald-100');
    expect(correctBtn.className).not.toContain('bg-white/5');
    expect(correctBtn.className).not.toContain('border-white/10');
    expect(correctBtn.className).not.toContain('text-white/85');

    const wrongBtn = findButton('nấu nhanh')!;
    expect(wrongBtn.className).toContain('bg-red-400/25');
    expect(wrongBtn.className).toContain('border-red-400/60');
    expect(wrongBtn.className).toContain('text-red-100');
    expect(wrongBtn.className).not.toContain('bg-white/5');
    expect(wrongBtn.className).not.toContain('border-white/10');
    expect(wrongBtn.className).not.toContain('text-white/85');

    // Đáp án còn lại: giữ màu mặc định + opacity-50.
    const otherBtn = findButton('cắt nhỏ')!;
    expect(otherBtn.className).toContain('bg-white/5');
    expect(otherBtn.className).toContain('opacity-50');
  });

  it('đang chờ chấm: nút vừa chọn mang màu accent và KHÔNG còn bg-white/5', async () => {
    const pending = deferred<FetchResult>();
    installFetch(async (url, init) => {
      const method = init?.method ?? 'GET';
      const u = String(url);
      if (method === 'GET') return okRes({ quiz: null });
      if (u.endsWith('/answers')) return pending.promise;
      return okRes(quizFixture());
    });
    mount();
    await flush();
    clickButton('Kiểm tra hiểu bài');
    await flush();
    clickButton('nấu nhanh');
    await flush();

    const pendingBtn = findButton('nấu nhanh')!;
    expect(pendingBtn.className).toContain('bg-[var(--accent-soft)]');
    expect(pendingBtn.className).not.toContain('bg-white/5');
    expect(pendingBtn.className).not.toContain('text-white/85');

    // Giải phóng trạng thái chờ để test kết thúc sạch.
    await act(async () => {
      pending.resolve(okRes(answerBody(0, 1)));
    });
    await flush();
  });
});
