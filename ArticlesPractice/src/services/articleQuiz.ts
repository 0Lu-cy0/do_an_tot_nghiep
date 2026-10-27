/**
 * Service kiểm tra chủ động bằng AI — phía client cho TT-03.
 *
 * Hợp đồng theo TT03-THIET-KE-TRIEN-KHAI mục 4.1 / 5 (sóng BE thi
 * công song song nên bản này xây theo đúng hợp đồng, chưa có
 * endpoint thật để đối chiếu):
 *   GET  /api/practice/:articleId/quiz
 *        — không gọi LLM; trả { quiz: null } khi chưa từng có bộ,
 *        hoặc bộ công khai gần nhất (active, hoặc completed gần
 *        nhất khi không còn bộ active).
 *   POST /api/practice/:articleId/quiz  body { force? }
 *        — chưa có bộ active → sinh bộ mới (201); đã có bộ active
 *        và không force → trả bộ đó (200, cached: true, không gọi
 *        LLM); force: true → đóng bộ cũ rồi sinh bộ mới.
 *   POST /api/practice/:articleId/quiz/:quizId/answers
 *        body { questionIndex, choiceIndex } — chấm từng câu.
 *   POST /api/practice/:articleId/quiz/:quizId/restart
 *        — chỉ reset answers/score trên cùng dòng, KHÔNG gọi LLM,
 *        không tốn lần sinh.
 *
 * Dạng công khai (5.1): câu chưa trả lời TUYỆT ĐỐI không mang
 * correctIndex/explanation — đáp án đúng chỉ xuất hiện sau khi
 * server chấm câu đó. FE KHÔNG tự chấm: chỉ hiển thị những gì
 * server trả (xem ArticleQuiz.tsx).
 *
 * Quy ước ngôn ngữ (4.4): câu nghĩa stem tiếng Việt trích câu gốc
 * tiếng Anh, options nghĩa tiếng Việt; cloze stem tiếng Anh khuyết
 * từ, options từ tiếng Anh; đúng/sai statement tiếng Anh, FE hiển
 * thị "Đúng / Sai"; mọi explanation tiếng Việt.
 *
 * Lỗi ném VocabApiError (dùng chung với services/vocab, khuôn
 * services/typingDiagnosis): status + code + message tiếng Việt
 * từ server, đọc theo shape { error: { code, message } }.
 */

import { VocabApiError } from './vocab';

// ─── Kiểu dữ liệu theo payload server ───────────────────────

export type QuizQuestionType = 'meaning' | 'cloze' | 'truefalse';

export type QuizSource = 'ai' | 'mechanical';

export interface PublicQuizQuestion {
  type: QuizQuestionType;
  segmentText: string;
  translation: string;
  /** null ở câu đúng/sai (không có từ đích). */
  focusWord: string | null;
  stem: string;
  /** Câu đúng/sai: server trả ["True", "False"] — FE hiển thị "Đúng / Sai". */
  options: string[];
  // ── Chỉ có sau khi server chấm câu này (5.1) ──
  /** Lựa chọn user đã khoá cho câu này. */
  yourChoice?: number;
  correctIndex?: number;
  explanation?: string;
  correct?: boolean;
}

export interface ArticleQuiz {
  id: string;
  /** Có thể vắng khi server chỉ trả id + bộ câu hỏi. */
  articleId?: string;
  source: QuizSource;
  /**
   * B11 (Đợt 3): true khi bộ cơ học này được trả vì đã hết lượt
   * tạo quiz bằng AI hôm nay (server trả 200 thay cho 429 cũ).
   * FE dùng cờ này để gắn nhãn "bộ luyện cơ bản" kèm dòng giải
   * thích hết lượt AI — phân biệt với bộ cơ học do AI tạm hỏng.
   * Chỉ có trên response sinh mới; GET khôi phục không mang cờ.
   */
  dailyLimitReached?: boolean;
  status: 'active' | 'completed';
  questions: PublicQuizQuestion[];
  /** Số câu đúng — chỉ có khi completed (null tới khi đó). */
  score?: number | null;
  /** Headword các câu sai đã chảy vào hàng ôn (mục 6) — server có
   *  thể không trả trong dạng công khai; khi vắng, FE suy ra từ
   *  các câu đã trả lời sai (xem ArticleQuiz.tsx). */
  wrongWords?: string[];
  /** Chỉ POST sinh trả: true khi bộ trả về là bộ active đã có. */
  cached?: boolean;
}

export interface GetQuizResponse {
  quiz: ArticleQuiz | null;
}

export interface AnswerQuizResponse {
  correct: boolean;
  correctIndex: number;
  explanation: string;
  /** true = focusWord của câu sai đã vào hàng ôn (mục 6); false =
   *  câu đúng, câu không có từ đích, từ ngoài dataset, hoặc từ đã
   *  thuộc — FE không hứa hão trong mọi trường hợp false này. */
  enqueued: boolean;
  completed: boolean;
  score?: number | null;
  totalQuestions: number;
}

// ─── Gọi API ────────────────────────────────────────────────

function quizPath(articleId: string): string {
  return `/api/practice/${encodeURIComponent(articleId)}/quiz`;
}

async function quizFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const err = (body as { error?: { code?: string; message?: string } } | null)?.error;
    throw new VocabApiError(
      res.status,
      err?.code ?? 'INTERNAL_ERROR',
      err?.message ?? `Yêu cầu thất bại (${res.status})`
    );
  }
  return body as T;
}

/**
 * Chuẩn hoá bộ quiz: server có thể trả bộ trần hoặc bọc trong
 * { quiz } (GET trả { quiz: null } khi chưa có bộ). Trả null khi
 * không có bộ dùng được — component tự reset cục bộ trong trường
 * hợp đó thay vì vỡ giao diện.
 */
export function normalizeQuiz(raw: unknown): ArticleQuiz | null {
  if (!raw || typeof raw !== 'object') return null;
  const wrapper = raw as { quiz?: unknown; dailyLimitReached?: unknown };
  const candidate = wrapper.quiz !== undefined ? wrapper.quiz : raw;
  if (!candidate || typeof candidate !== 'object') return null;
  const q = candidate as Partial<ArticleQuiz>;
  if (typeof q.id !== 'string' || !Array.isArray(q.questions)) return null;
  const quiz = q as ArticleQuiz;
  // B11: cờ hết trần có thể nằm ở tầng body (cạnh { quiz }) hoặc
  // ngay trong quiz — gộp về quiz để component chỉ đọc một chỗ.
  if (wrapper.dailyLimitReached === true) quiz.dailyLimitReached = true;
  return quiz;
}

/** Trạng thái quiz hiện hành (không kích hoạt sinh mới). */
export async function getQuiz(articleId: string): Promise<ArticleQuiz | null> {
  const body = await quizFetch<GetQuizResponse | ArticleQuiz>(quizPath(articleId));
  return normalizeQuiz(body);
}

/**
 * Sinh bộ quiz theo sự kiện bấm nút. `force = true` đóng bộ active
 * hiện tại rồi sinh bộ mới (tốn một lần sinh, chịu trần ngày);
 * không force mà đã có bộ active → trả bộ đó, không gọi LLM.
 */
export async function generateQuiz(
  articleId: string,
  force = false
): Promise<ArticleQuiz> {
  const body = await quizFetch<GetQuizResponse | ArticleQuiz>(quizPath(articleId), {
    method: 'POST',
    body: JSON.stringify({ force }),
  });
  const quiz = normalizeQuiz(body);
  if (!quiz) {
    throw new VocabApiError(500, 'INTERNAL_ERROR', 'Máy chủ không trả về bộ câu hỏi.');
  }
  return quiz;
}

/** Chấm một câu — server là trọng tài cuối, FE chỉ hiển thị. */
export async function answerQuestion(
  articleId: string,
  quizId: string,
  questionIndex: number,
  choiceIndex: number
): Promise<AnswerQuizResponse> {
  return quizFetch<AnswerQuizResponse>(
    `${quizPath(articleId)}/${encodeURIComponent(quizId)}/answers`,
    {
      method: 'POST',
      body: JSON.stringify({ questionIndex, choiceIndex }),
    }
  );
}

/**
 * Làm lại bộ này: reset answers/score trên cùng dòng, KHÔNG gọi
 * LLM. Trả null khi server không trả bộ dùng được — component khi
 * đó reset cục bộ từ bộ cũ (xoá các trường đáp án đã khoá).
 */
export async function restartQuiz(
  articleId: string,
  quizId: string
): Promise<ArticleQuiz | null> {
  const body = await quizFetch<GetQuizResponse | ArticleQuiz | Record<string, never>>(
    `${quizPath(articleId)}/${encodeURIComponent(quizId)}/restart`,
    { method: 'POST' }
  );
  return normalizeQuiz(body);
}
