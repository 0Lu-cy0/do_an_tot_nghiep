// @vitest-environment jsdom
/**
 * Test panel "AI nhận xét" (TT-02 đợt 4, thiết kế mục 6.3) — đủ 7
 * trạng thái theo dữ liệu giả lập:
 *  1. đang tải (skeleton, aria-busy)
 *  2. chưa đủ dữ liệu (tiến độ bằng số thật từ gate + số còn thiếu
 *     tính đúng; KHÔNG có nút chẩn đoán)
 *  3. đủ dữ liệu chưa có chẩn đoán (nút "Nhận chẩn đoán từ AI")
 *  4. đang sinh (nêu rõ 10–30 giây, không còn nút bấm trùng)
 *  5. đã có chẩn đoán (summary/mẫu/chips bằng chứng/nút luyện;
 *     mẫu < 3 drillWords thì ẨN nút luyện; nhãn nguồn)
 *  6. stale (nhãn dữ liệu mới + nút "Chẩn đoán lại" = force:true)
 *  7. lỗi tải (khung lỗi riêng + "Thử lại" bấm lại được)
 * Cộng 2 đường drill: khớp phiên drill → điều hướng vào phiên;
 * trả phiên mở khác → chặn mềm (cảnh báo + nút tới phiên đang mở,
 * không tự điều hướng).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';

const { navigateMock } = vi.hoisted(() => ({ navigateMock: vi.fn() }));

vi.mock('react-router-dom', () => ({
  useNavigate: () => navigateMock,
}));

vi.mock('../../services/typingDiagnosis', () => ({
  getErrorDiagnosis: vi.fn(),
  requestErrorDiagnosis: vi.fn(),
}));

vi.mock('../../services/vocab', async () => {
  const actual = await vi.importActual<typeof import('../../services/vocab')>(
    '../../services/vocab'
  );
  return { ...actual, createSession: vi.fn() };
});

import ErrorDiagnosisPanel from '../../components/ErrorDiagnosisPanel';
import * as diagApi from '../../services/typingDiagnosis';
import * as vocabApi from '../../services/vocab';
import type {
  ErrorDiagnosisState,
  TypingDiagnosis,
} from '../../services/typingDiagnosis';

const getMock = diagApi.getErrorDiagnosis as unknown as ReturnType<typeof vi.fn>;
const requestMock = diagApi.requestErrorDiagnosis as unknown as ReturnType<typeof vi.fn>;
const createSessionMock = vocabApi.createSession as unknown as ReturnType<typeof vi.fn>;

const DIAG_ID = '7c9e6679-7425-40de-944b-e07fc1fbbb12';
const THRESHOLDS = { attempts: 3, wrongOccurrences: 30, distinctWrongWords: 10 };

function makeDiagnosis(overrides: Partial<TypingDiagnosis> = {}): TypingDiagnosis {
  return {
    id: DIAG_ID,
    windowDays: 7,
    source: 'ai',
    promptVersion: 'tt02-v1',
    generatedAt: '2026-10-24T02:05:00.000Z',
    stale: false,
    summary: 'Mẫu lỗi nổi bật nhất của bạn là bỏ -ed ở thì quá khứ.',
    patterns: [
      {
        code: 'PAST_ED',
        title: 'Hay bỏ -ed ở thì quá khứ',
        description: 'Bạn gõ thiếu đuôi -ed ở phần lớn động từ quá khứ có quy tắc.',
        action: 'Mỗi ngày gõ chậm 10 câu quá khứ, đọc thành tiếng đuôi -ed.',
        evidence: [
          { word: 'walked', occurrences: 7, typedSample: 'walkd' },
          { word: 'decided', occurrences: 5, typedSample: null },
        ],
        drillWords: ['walked', 'decided', 'watched', 'wanted', 'worked'],
      },
      {
        code: 'DOUBLE_LETTER',
        title: 'Hay thiếu chữ đôi',
        description: 'Một số từ có chữ đôi bị gõ thiếu một chữ.',
        action: 'Để ý các từ có chữ đôi khi gõ.',
        evidence: [{ word: 'stopped', occurrences: 3, typedSample: 'stoped' }],
        drillWords: ['stopped', 'dropped'],
      },
    ],
    ...overrides,
  };
}

function readyState(diagnosis: TypingDiagnosis | null): ErrorDiagnosisState {
  return {
    status: 'ready',
    gate: { attempts: 4, wrongOccurrences: 33, distinctWrongWords: 13, thresholds: THRESHOLDS, passed: true },
    diagnosis,
  };
}

function insufficientState(): ErrorDiagnosisState {
  return {
    status: 'insufficient',
    gate: { attempts: 1, wrongOccurrences: 12, distinctWrongWords: 4, thresholds: THRESHOLDS, passed: false },
    diagnosis: null,
  };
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

let container: HTMLDivElement;
let root: Root;

function mount() {
  act(() => {
    root.render(createElement(ErrorDiagnosisPanel));
  });
}

async function flush() {
  for (let i = 0; i < 3; i++) {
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
});

describe('ErrorDiagnosisPanel — 7 trạng thái (TT-02 đợt 4)', () => {
  it('1) đang tải: hiện skeleton có aria-busy, chưa có nội dung chẩn đoán', async () => {
    const d = deferred<ErrorDiagnosisState>();
    getMock.mockReturnValue(d.promise);
    mount();
    expect(container.querySelector('[aria-busy="true"]')).toBeTruthy();
    expect(text()).not.toContain('Nhận chẩn đoán');
    d.resolve(insufficientState());
    await flush();
  });

  it('2) chưa đủ dữ liệu: tiến độ số thật + số còn thiếu đúng, không có nút chẩn đoán', async () => {
    getMock.mockResolvedValue(insufficientState());
    mount();
    await flush();
    expect(text()).toContain('1/3');
    expect(text()).toContain('12/30');
    expect(text()).toContain('4/10');
    expect(text()).toContain('khoảng 2 buổi luyện nữa');
    expect(text()).toContain('thêm 18 lượt từ sai');
    expect(text()).toContain('thêm 6 từ sai khác nhau');
    expect(findButton('Nhận chẩn đoán từ AI')).toBeUndefined();
    expect(findButton('Tới danh sách bài')).toBeTruthy();
  });

  it('3) đủ dữ liệu chưa có chẩn đoán: bấm nút gọi POST không force rồi hiện chẩn đoán', async () => {
    getMock.mockResolvedValue(readyState(null));
    requestMock.mockResolvedValue(readyState(makeDiagnosis()));
    mount();
    await flush();
    expect(text()).toContain('Hồ sơ lỗi của bạn đã đủ để chẩn đoán.');
    clickButton('Nhận chẩn đoán từ AI');
    await flush();
    expect(requestMock).toHaveBeenCalledWith(false);
    expect(text()).toContain('Mẫu lỗi nổi bật nhất của bạn là bỏ -ed ở thì quá khứ.');
  });

  it('4) đang sinh: nêu rõ thường mất 10–30 giây và không còn nút bấm trùng', async () => {
    getMock.mockResolvedValue(readyState(null));
    const d = deferred<ErrorDiagnosisState>();
    requestMock.mockReturnValue(d.promise);
    mount();
    await flush();
    clickButton('Nhận chẩn đoán từ AI');
    await flush();
    expect(text()).toContain('Đang phân tích hồ sơ lỗi của bạn');
    expect(text()).toContain('thường mất 10–30 giây');
    expect(findButton('Nhận chẩn đoán từ AI')).toBeUndefined();
    d.resolve(readyState(makeDiagnosis()));
    await flush();
  });

  it('5) đã có chẩn đoán: summary + mẫu + chips bằng chứng + nút luyện; mẫu <3 từ ẩn nút; meta nguồn AI', async () => {
    getMock.mockResolvedValue(readyState(makeDiagnosis()));
    mount();
    await flush();
    expect(text()).toContain('Mẫu lỗi nổi bật nhất của bạn là bỏ -ed ở thì quá khứ.');
    expect(text()).toContain('Hay bỏ -ed ở thì quá khứ');
    expect(text()).toContain('walked → walkd');
    expect(text()).toContain('sai 7 lần');
    expect(text()).toContain('decided');
    expect(text()).toContain('Mỗi ngày gõ chậm 10 câu quá khứ');
    // Chỉ mẫu 0 (5 drillWords) có nút luyện; mẫu 1 (2 từ) thì không.
    const drillButtons = [...container.querySelectorAll('button')].filter((b) =>
      (b.textContent ?? '').includes('Luyện 5 phút mẫu này')
    );
    expect(drillButtons).toHaveLength(1);
    expect(text()).toContain('Dựa trên 4 buổi trong 7 ngày qua');
    expect(text()).toContain('Nguồn: AI');
    expect(text()).not.toContain('Đã có dữ liệu luyện mới');
  });

  it('5a) STATS-ROWS: mẫu lỗi là dòng accordion — dòng đầu mở sẵn, mở dòng khác đóng dòng cũ, bấm lại dòng đang mở đóng hẳn', async () => {
    getMock.mockResolvedValue(readyState(makeDiagnosis()));
    mount();
    await flush();
    const DESC_0 = 'Bạn gõ thiếu đuôi -ed ở phần lớn động từ quá khứ có quy tắc.';
    const DESC_1 = 'Một số từ có chữ đôi bị gõ thiếu một chữ.';
    const headerOf = (title: string) => findButton(title);

    // (a) Mặc định: mẫu 0 mở (aria-expanded=true, mô tả có mặt),
    // mẫu 1 đóng (mô tả KHÔNG render dù tiêu đề vẫn hiện ở đầu
    // dòng); dòng phụ của mẫu 0 tóm tắt đúng 7+5 = 12 lượt sai.
    expect(headerOf('Hay bỏ -ed ở thì quá khứ')!.getAttribute('aria-expanded')).toBe('true');
    expect(headerOf('Hay thiếu chữ đôi')!.getAttribute('aria-expanded')).toBe('false');
    expect(text()).toContain(DESC_0);
    expect(text()).not.toContain(DESC_1);
    expect(headerOf('Hay bỏ -ed ở thì quá khứ')!.textContent).toContain('12 lượt sai');

    // (b) Bấm đầu dòng mẫu 1 → mẫu 1 mở, mẫu 0 tự đóng: mô tả và
    // nút drill của mẫu 0 biến mất khỏi DOM.
    clickButton('Hay thiếu chữ đôi');
    await flush();
    expect(headerOf('Hay thiếu chữ đôi')!.getAttribute('aria-expanded')).toBe('true');
    expect(headerOf('Hay bỏ -ed ở thì quá khứ')!.getAttribute('aria-expanded')).toBe('false');
    expect(text()).toContain(DESC_1);
    expect(text()).not.toContain(DESC_0);
    expect(findButton('Luyện 5 phút mẫu này')).toBeUndefined();

    // (c) Bấm lại đầu dòng mẫu 1 đang mở → đóng hẳn, cả hai chi
    // tiết cùng vắng.
    clickButton('Hay thiếu chữ đôi');
    await flush();
    expect(headerOf('Hay thiếu chữ đôi')!.getAttribute('aria-expanded')).toBe('false');
    expect(text()).not.toContain(DESC_0);
    expect(text()).not.toContain(DESC_1);
  });

  it('5b) nguồn rules → meta ghi "phân tích tự động"; cửa sổ 28 ngày ghi "4 tuần"', async () => {
    getMock.mockResolvedValue(
      readyState(makeDiagnosis({ source: 'rules', promptVersion: null, windowDays: 28 }))
    );
    mount();
    await flush();
    expect(text()).toContain('Nguồn: phân tích tự động');
    expect(text()).toContain('4 tuần');
  });

  it('6) stale: hiện nhãn dữ liệu mới + nút "Chẩn đoán lại" gọi POST force:true', async () => {
    getMock.mockResolvedValue(readyState(makeDiagnosis({ stale: true })));
    requestMock.mockResolvedValue(readyState(makeDiagnosis({ stale: false })));
    mount();
    await flush();
    expect(text()).toContain('Đã có dữ liệu luyện mới kể từ lần chẩn đoán này');
    clickButton('Chẩn đoán lại');
    await flush();
    expect(requestMock).toHaveBeenCalledWith(true);
    expect(text()).not.toContain('Đã có dữ liệu luyện mới');
  });

  it('7) lỗi tải panel: khung lỗi riêng + nút "Thử lại" tải lại được', async () => {
    getMock
      .mockRejectedValueOnce(new Error('mạng đứt'))
      .mockResolvedValue(insufficientState());
    mount();
    await flush();
    expect(text()).toContain('Không tải được phần nhận xét lỗi gõ');
    clickButton('Thử lại');
    await flush();
    expect(getMock).toHaveBeenCalledTimes(2);
    expect(text()).toContain('1/3');
  });
});

describe('ErrorDiagnosisPanel — nút Luyện 5 phút (nguồn drill)', () => {
  it('tạo đúng phiên drill của mẫu → điều hướng thẳng vào phiên học', async () => {
    getMock.mockResolvedValue(readyState(makeDiagnosis()));
    createSessionMock.mockResolvedValue({
      session: {
        id: 'sess-drill-1',
        sourceConfig: { kind: 'error_drill', diagnosisId: DIAG_ID, patternIndex: 0 },
      },
      items: [],
    });
    mount();
    await flush();
    clickButton('Luyện 5 phút mẫu này');
    await flush();
    expect(createSessionMock).toHaveBeenCalledWith({
      diagnosisPattern: { diagnosisId: DIAG_ID, patternIndex: 0 },
    });
    expect(navigateMock).toHaveBeenCalledWith('/learn/session/sess-drill-1');
  });

  it('server trả phiên mở khác → chặn mềm: cảnh báo + nút tới phiên đang mở, không tự điều hướng', async () => {
    getMock.mockResolvedValue(readyState(makeDiagnosis()));
    createSessionMock.mockResolvedValue({
      session: { id: 'sess-open-9', sourceConfig: { supplementary: false } },
      items: [],
    });
    mount();
    await flush();
    clickButton('Luyện 5 phút mẫu này');
    await flush();
    expect(navigateMock).not.toHaveBeenCalled();
    expect(text()).toContain('Bạn đang có một phiên học chưa xong');
    clickButton('Tới phiên đang mở');
    expect(navigateMock).toHaveBeenCalledWith('/learn/session/sess-open-9');
  });

  it('tạo phiên drill lỗi (422 từ server) → hiện message của server trong panel', async () => {
    getMock.mockResolvedValue(readyState(makeDiagnosis()));
    const { VocabApiError } = await import('../../services/vocab');
    createSessionMock.mockRejectedValue(
      new VocabApiError(422, 'VALIDATION_ERROR', 'Không tìm thấy bản chẩn đoán lỗi gõ để luyện')
    );
    mount();
    await flush();
    clickButton('Luyện 5 phút mẫu này');
    await flush();
    expect(text()).toContain('Không tìm thấy bản chẩn đoán lỗi gõ để luyện');
    expect(navigateMock).not.toHaveBeenCalled();
  });
});

describe('ErrorDiagnosisPanel — lỗi 429 khi chẩn đoán lại (INP-04)', () => {
  it('server trả 429 kèm message → panel hiện đúng message của server (kèm số phút chờ)', async () => {
    getMock.mockResolvedValue(readyState(makeDiagnosis({ stale: true })));
    const { VocabApiError } = await import('../../services/vocab');
    requestMock.mockRejectedValue(
      new VocabApiError(
        429,
        'DIAGNOSIS_FORCE_COOLDOWN',
        'Bạn vừa chẩn đoán lại cách đây chưa lâu. Vui lòng chờ thêm 9 phút rồi hãy chẩn đoán lại.'
      )
    );
    mount();
    await flush();
    clickButton('Chẩn đoán lại');
    await flush();
    expect(requestMock).toHaveBeenCalledWith(true);
    expect(text()).toContain('chờ thêm 9 phút');
    // Không rơi về câu chung chung che mất lý do bị chặn.
    expect(text()).not.toContain('Không sinh được chẩn đoán lúc này');
  });
});
