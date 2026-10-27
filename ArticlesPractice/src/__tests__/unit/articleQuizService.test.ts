/**
 * Test service FE TT-03 (src/services/articleQuiz.ts) bằng mock fetch:
 * đúng endpoint/method/body/credentials, chuẩn hoá bộ quiz (trần
 * hoặc bọc { quiz }), đọc lỗi theo shape { error: { code, message } }.
 * Sóng BE đang làm song song nên test bám hợp đồng thiết kế mục
 * 4.1/5, chưa đối chiếu endpoint thật.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  answerQuestion,
  generateQuiz,
  getQuiz,
  normalizeQuiz,
  restartQuiz,
} from '../../services/articleQuiz';
import { VocabApiError } from '../../services/vocab';

function mockFetchOnce(response: { status: number; body?: unknown }) {
  const fetchMock = vi.fn(async (_url: string, _init?: unknown) => ({
    status: response.status,
    ok: response.status >= 200 && response.status < 300,
    json: async () => response.body,
  }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

const ARTICLE_ID = '67a0dba5-e5d3-4370-a22e-8668e5f027d6';
const QUIZ_ID = 'quiz-123';

function publicQuiz(overrides: Record<string, unknown> = {}) {
  return {
    id: QUIZ_ID,
    source: 'ai',
    status: 'active',
    questions: [
      {
        type: 'meaning',
        segmentText: 'The sauce should simmer gently.',
        translation: 'Nước sốt nên đun nhỏ lửa.',
        focusWord: 'simmer',
        stem: 'Từ "simmer" trong câu trên có nghĩa là gì?',
        options: ['đun nhỏ lửa', 'nấu nhanh', 'cắt nhỏ', 'trộn đều'],
      },
    ],
    ...overrides,
  };
}

describe('articleQuiz service — hợp đồng API TT-03', () => {
  it('GET quiz: đúng endpoint + credentials include; { quiz: null } → null', async () => {
    const fetchMock = mockFetchOnce({ status: 200, body: { quiz: null } });
    await expect(getQuiz(ARTICLE_ID)).resolves.toBeNull();
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`/api/practice/${ARTICLE_ID}/quiz`);
    expect(init.credentials).toBe('include');
    expect(init.method).toBeUndefined();
  });

  it('GET quiz: bộ bọc { quiz } được chuẩn hoá thành bộ trần', async () => {
    mockFetchOnce({ status: 200, body: { quiz: publicQuiz() } });
    const quiz = await getQuiz(ARTICLE_ID);
    expect(quiz?.id).toBe(QUIZ_ID);
    expect(quiz?.questions).toHaveLength(1);
    expect(quiz?.questions[0]).not.toHaveProperty('correctIndex');
  });

  it('generateQuiz: POST body { force } đúng endpoint; force:true cho bộ mới', async () => {
    const fetchMock = mockFetchOnce({ status: 201, body: publicQuiz({ cached: false }) });
    const quiz = await generateQuiz(ARTICLE_ID, true);
    expect(quiz.id).toBe(QUIZ_ID);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`/api/practice/${ARTICLE_ID}/quiz`);
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({ force: true });
  });

  it('generateQuiz: không force mặc định gửi force:false', async () => {
    const fetchMock = mockFetchOnce({ status: 200, body: publicQuiz({ cached: true }) });
    await generateQuiz(ARTICLE_ID);
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({ force: false });
  });

  it('answerQuestion: POST đúng đường answers + body chỉ số câu/lựa chọn', async () => {
    const fetchMock = mockFetchOnce({
      status: 200,
      body: {
        correct: false,
        correctIndex: 0,
        explanation: 'Simmer nghĩa là đun nhỏ lửa.',
        enqueued: true,
        completed: false,
        totalQuestions: 5,
      },
    });
    const res = await answerQuestion(ARTICLE_ID, QUIZ_ID, 0, 2);
    expect(res.correct).toBe(false);
    expect(res.enqueued).toBe(true);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`/api/practice/${ARTICLE_ID}/quiz/${QUIZ_ID}/answers`);
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({ questionIndex: 0, choiceIndex: 2 });
  });

  it('restartQuiz: POST đúng đường restart; body rỗng không dùng được → null', async () => {
    const fetchMock = mockFetchOnce({ status: 200, body: {} });
    await expect(restartQuiz(ARTICLE_ID, QUIZ_ID)).resolves.toBeNull();
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`/api/practice/${ARTICLE_ID}/quiz/${QUIZ_ID}/restart`);
    expect(init.method).toBe('POST');
  });

  it('lỗi server: đọc đúng shape { error: { code, message } } thành VocabApiError', async () => {
    mockFetchOnce({
      status: 422,
      body: { error: { code: 'QUIZ_NOT_ENOUGH_CONTENT', message: 'Bài quá ngắn.' } },
    });
    await expect(generateQuiz(ARTICLE_ID)).rejects.toMatchObject({
      status: 422,
      code: 'QUIZ_NOT_ENOUGH_CONTENT',
      message: 'Bài quá ngắn.',
    });
    await expect(generateQuiz(ARTICLE_ID)).rejects.toBeInstanceOf(VocabApiError);
  });

  it('B11: generateQuiz hết trần — cờ dailyLimitReached ở tầng body được gộp vào quiz', async () => {
    mockFetchOnce({
      status: 200,
      body: { cached: false, dailyLimitReached: true, quiz: publicQuiz({ source: 'mechanical' }) },
    });
    const quiz = await generateQuiz(ARTICLE_ID);
    expect(quiz.source).toBe('mechanical');
    expect(quiz.dailyLimitReached).toBe(true);
  });

  it('normalizeQuiz: bộ thiếu id hoặc thiếu questions → null (không vỡ giao diện)', () => {
    expect(normalizeQuiz(null)).toBeNull();
    expect(normalizeQuiz({ quiz: { id: 'x' } })).toBeNull();
    expect(normalizeQuiz(publicQuiz())).not.toBeNull();
  });
});
