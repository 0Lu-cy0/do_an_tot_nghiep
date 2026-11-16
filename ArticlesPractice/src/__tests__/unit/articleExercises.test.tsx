// @vitest-environment jsdom
/**
 * Test component gói bài tập nhẹ (ArticleExercises.tsx) — sinh câu
 * hỏi tất định bằng rng gieo seed (mulberry32), kỳ vọng tính trước
 * bằng chính generator với cùng seed nên không phụ thuộc may rủi:
 *  - menu hiện đủ 4 thẻ dạng bài
 *  - fill-blank: trả lời đúng từng câu → qua câu kế → cuối phiên
 *    hiện điểm 5/5; Làm lại về Câu 1/5; Chọn dạng khác về menu
 *  - word-order: chạm chip theo thứ tự gốc → Kiểm tra đúng → qua câu
 *  - spot-error: chạm sai trước (báo còn lượt) rồi chạm đúng từ sai →
 *    hiện giải thích với từ đúng
 *  - bài quá ngắn cho dạng đã chọn → thông điệp "chưa đủ câu" trong
 *    khối, không vỡ phiên
 *  - nút nghe lại gọi onPlaySentence đúng chỉ số câu
 * Mô hình lai (AI chính / luật lui) cho Điền từ + Tìm từ sai:
 *  - mặc định stub fetch trả source 'unavailable' → component rơi
 *    về bộ luật gieo seed (các ca trên vẫn tất định)
 *  - trạng thái chờ có lý do hiện trong lúc chờ AI
 *  - source 'ai' → dùng đúng bộ AI trả về; source 'limit' → luật +
 *    ghi chú "Đã hết lượt tạo bằng AI hôm nay"
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';

import ArticleExercises from '../../components/ArticleExercises';
import { mulberry32 } from '../../utils/exercises';
import { generateFillBlank } from '../../utils/exercises/fillBlank';
import { generateSpotError } from '../../utils/exercises/spotError';
import { generateWordOrder } from '../../utils/exercises/wordOrder';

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

let container: HTMLDivElement;
let root: Root;
let onPlaySentence: ReturnType<typeof vi.fn>;
let fetchMock: ReturnType<typeof vi.fn>;

function stubFetchBody(body: unknown) {
  fetchMock = vi.fn(async () => ({
    ok: true,
    status: 200,
    json: async () => body,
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

function mount(sentences: readonly { text: string }[] = SENTENCES) {
  onPlaySentence = vi.fn();
  act(() => {
    root.render(
      createElement(ArticleExercises, {
        articleId: 'article-1',
        sentences,
        onPlaySentence,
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

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  // Mặc định: AI không khả dụng → hai dạng lai rơi về bộ luật.
  stubFetchBody({ source: 'unavailable', questions: null });
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  document.body.removeChild(container);
  vi.unstubAllGlobals();
});

describe('ArticleExercises — menu', () => {
  it('hiện đủ 5 thẻ dạng bài (gồm Trộn các dạng) và ghi chú kết quả được lưu thống kê', () => {
    mount();
    expect(text()).toContain('Sắp xếp từ');
    expect(text()).toContain('Sắp xếp câu');
    expect(text()).toContain('Điền từ còn thiếu');
    expect(text()).toContain('Tìm từ sai');
    expect(text()).toContain('Trộn các dạng');
    expect(text()).toContain('tổng hợp ở trang Thống kê');
  });

  it('bài quá ngắn → thông điệp chưa đủ câu, vẫn ở menu', () => {
    mount([{ text: 'Hi there.' }]);
    clickButton('Sắp xếp từ');
    expect(text()).toContain('chưa đủ câu phù hợp');
    expect(text()).toContain('Sắp xếp câu');
  });
});

describe('ArticleExercises — phiên Điền từ', () => {
  it('trả lời đúng cả phiên → điểm 5/5; làm lại và về menu chạy được', async () => {
    const expected = generateFillBlank(SENTENCES, mulberry32(SEED));
    expect(expected).toHaveLength(5);
    mount();
    clickButton('Điền từ còn thiếu');
    // AI không khả dụng (stub mặc định) → chờ có lý do, rồi rơi về luật.
    expect(text()).toContain('Đang tạo bộ câu hỏi bằng AI');
    await flush();

    for (let i = 0; i < expected.length; i++) {
      expect(text()).toContain(`Câu ${i + 1}/5`);
      // Nút nghe lại phát đúng câu của câu hỏi hiện tại.
      clickButton('Nghe câu này');
      expect(onPlaySentence).toHaveBeenLastCalledWith(expected[i].sentenceIndex);
      clickButton(expected[i].answer);
      expect(text()).toContain('✓ Đúng rồi!');
      clickButton(i === expected.length - 1 ? 'Xem kết quả' : 'Câu tiếp theo');
    }

    expect(text()).toContain('Đúng 5/5');
    clickButton('Làm lại');
    await flush();
    expect(text()).toContain('Câu 1/5');
    clickButton('Chọn dạng khác');
    expect(text()).toContain('Sắp xếp từ');
    expect(text()).toContain('Tìm từ sai');
  });

  it('trả lời sai → hiện câu đầy đủ và điểm trừ đúng', async () => {
    const expected = generateFillBlank(SENTENCES, mulberry32(SEED));
    mount();
    clickButton('Điền từ còn thiếu');
    await flush();
    const wrongOption = expected[0].options.find((o) => o !== expected[0].answer)!;
    clickButton(wrongOption);
    expect(text()).toContain('✗ Chưa đúng.');
    expect(text()).toContain('Câu đầy đủ:');
    expect(text()).toContain(expected[0].sentence);
  });
});

describe('ArticleExercises — phiên Sắp xếp từ', () => {
  it('chạm chip theo thứ tự gốc → kiểm tra đúng → qua câu kế', () => {
    const expected = generateWordOrder(SENTENCES, mulberry32(SEED));
    expect(expected.length).toBeGreaterThanOrEqual(2);
    mount();
    clickButton('Sắp xếp từ');
    expect(text()).toContain('Câu 1/');

    // Chip chưa chọn là nút không có aria-label (chip đã chọn có
    // aria-label "Bỏ từ …"): bấm lần lượt theo thứ tự câu gốc.
    for (const token of expected[0].tokens) {
      const chip = buttons().find(
        (b) => !b.getAttribute('aria-label') && (b.textContent ?? '') === token
      );
      expect(chip, `chip "${token}" phải còn ở khay chọn`).toBeTruthy();
      act(() => {
        chip!.click();
      });
    }
    clickButton('Kiểm tra');
    expect(text()).toContain('✓ Đúng rồi!');
    clickButton('Câu tiếp theo');
    expect(text()).toContain('Câu 2/');
  });
});

describe('ArticleExercises — phiên Tìm từ sai', () => {
  it('chạm sai trước rồi chạm đúng từ cài lỗi → giải thích hiện từ đúng', async () => {
    const expected = generateSpotError(SENTENCES, mulberry32(SEED));
    expect(expected.length).toBeGreaterThan(0);
    mount();
    clickButton('Tìm từ sai');
    await flush();

    const tokenButtons = () =>
      buttons().filter((b) => (b.getAttribute('aria-label') ?? '').startsWith('Từ '));
    expect(tokenButtons()).toHaveLength(expected[0].tokens.length);

    const wrongIndex = expected[0].tokens.findIndex((_, i) => i !== expected[0].errorIndex);
    act(() => {
      tokenButtons()[wrongIndex].click();
    });
    expect(text()).toContain('Chưa đúng — từ đó không phải từ sai');
    expect(text()).toContain('Còn 1 lần chạm');

    act(() => {
      tokenButtons()[expected[0].errorIndex].click();
    });
    expect(text()).toContain('✓ Đúng rồi!');
    expect(text()).toContain(`từ đúng phải là`);
    expect(text()).toContain(expected[0].correctWord);
  });

  it('hết 2 lần chạm sai → hiện đáp án, câu tính sai', async () => {
    const expected = generateSpotError(SENTENCES, mulberry32(SEED));
    mount();
    clickButton('Tìm từ sai');
    await flush();
    const tokenButtons = buttons().filter((b) =>
      (b.getAttribute('aria-label') ?? '').startsWith('Từ ')
    );
    const wrongIndices = expected[0].tokens
      .map((_, i) => i)
      .filter((i) => i !== expected[0].errorIndex)
      .slice(0, 2);
    for (const idx of wrongIndices) {
      act(() => {
        tokenButtons[idx].click();
      });
    }
    expect(text()).toContain('✗ Chưa đúng.');
    expect(text()).toContain(expected[0].correctWord);
    expect(text()).toContain(expected[0].sentence);
  });
});

describe('ArticleExercises — mô hình lai AI/luật', () => {
  const AI_FILL_BLANK = [
    {
      kind: 'fill-blank',
      sentenceIndex: 0,
      sentence: SENTENCES[0].text,
      before: 'The morning train arrives at the',
      after: 'before seven every day.',
      answer: 'station',
      options: ['station', 'harbor', 'meadow', 'baker'],
    },
    {
      kind: 'fill-blank',
      sentenceIndex: 1,
      sentence: SENTENCES[1].text,
      before: 'She keeps a small',
      after: 'on the table beside her bed.',
      answer: 'notebook',
      options: ['pencil', 'notebook', 'sandwich', 'curtain'],
    },
    {
      kind: 'fill-blank',
      sentenceIndex: 4,
      sentence: SENTENCES[4].text,
      before: 'The children are playing in the',
      after: 'behind the old house.',
      answer: 'garden',
      options: ['desert', 'garden', 'harbor', 'meadow'],
    },
  ];

  it('source ai → dùng đúng bộ AI (kể cả từ nhiễu ngoài kho từ của bài)', async () => {
    stubFetchBody({ source: 'ai', questions: AI_FILL_BLANK });
    mount();
    clickButton('Điền từ còn thiếu');
    expect(text()).toContain('Đang tạo bộ câu hỏi bằng AI');
    await flush();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/practice/article-1/exercises/fill-blank',
      expect.objectContaining({ method: 'POST' })
    );
    expect(text()).toContain('Câu 1/3');
    // "sandwich" không thuộc kho từ của bài — chỉ có thể đến từ bộ AI.
    expect(text()).toContain('station');
    clickButton('station');
    expect(text()).toContain('✓ Đúng rồi!');
    clickButton('Câu tiếp theo');
    expect(text()).toContain('sandwich');
    clickButton('notebook');
    clickButton('Câu tiếp theo');
    clickButton('garden');
    clickButton('Xem kết quả');
    expect(text()).toContain('Đúng 3/3');
    expect(text()).not.toContain('Đã hết lượt tạo bằng AI');
  });

  it('source limit → rơi về bộ luật kèm ghi chú trung thực', async () => {
    stubFetchBody({ source: 'limit', questions: null });
    const expected = generateFillBlank(SENTENCES, mulberry32(SEED));
    mount();
    clickButton('Điền từ còn thiếu');
    await flush();
    expect(text()).toContain('Đã hết lượt tạo bằng AI hôm nay');
    expect(text()).toContain('Câu 1/5');
    clickButton(expected[0].answer);
    expect(text()).toContain('✓ Đúng rồi!');
  });

  it('payload AI hỏng hình dạng → coi như unavailable, rơi về luật im lặng', async () => {
    stubFetchBody({ source: 'ai', questions: [{ kind: 'fill-blank', answer: 42 }] });
    mount();
    clickButton('Điền từ còn thiếu');
    await flush();
    expect(text()).toContain('Câu 1/5');
    expect(text()).not.toContain('Đã hết lượt tạo bằng AI');
  });
});

describe('ArticleExercises — màu trạng thái thay thế trọn bộ (hồi quy ghi đè Tailwind)', () => {
  it('điền từ đã trả lời: nút đáp án xanh / nút chọn sai đỏ, KHÔNG còn màu mặc định trắng', async () => {
    const expected = generateFillBlank(SENTENCES, mulberry32(SEED));
    mount();
    clickButton('Điền từ còn thiếu');
    await flush();
    const wrongOption = expected[0].options.find((o) => o !== expected[0].answer)!;
    clickButton(wrongOption);

    const answerBtn = findButton(expected[0].answer)!;
    expect(answerBtn.className).toContain('bg-emerald-400/25');
    expect(answerBtn.className).toContain('border-emerald-400/60');
    expect(answerBtn.className).toContain('text-emerald-100');
    expect(answerBtn.className).not.toContain('bg-white/5');
    expect(answerBtn.className).not.toContain('border-white/10');
    expect(answerBtn.className).not.toContain('text-white/85');

    const wrongBtn = findButton(wrongOption)!;
    expect(wrongBtn.className).toContain('bg-red-400/25');
    expect(wrongBtn.className).toContain('border-red-400/60');
    expect(wrongBtn.className).toContain('text-red-100');
    expect(wrongBtn.className).not.toContain('bg-white/5');
    expect(wrongBtn.className).not.toContain('border-white/10');
    expect(wrongBtn.className).not.toContain('text-white/85');

    // Lựa chọn còn lại: giữ màu mặc định + opacity-50.
    const otherOption = expected[0].options.find(
      (o) => o !== expected[0].answer && o !== wrongOption
    )!;
    const otherBtn = findButton(otherOption)!;
    expect(otherBtn.className).toContain('bg-white/5');
    expect(otherBtn.className).toContain('opacity-50');

    // Span đáp án đã điền: ternary màu trạng thái vốn đã thay thế sạch,
    // không lẫn màu trắng nào.
    const filledSpan = [...container.querySelectorAll('span')].find((s) =>
      s.className.includes('border-b-2')
    )!;
    expect(filledSpan).toBeTruthy();
    expect(filledSpan.className).toContain('text-red-200');
    expect(filledSpan.className).not.toContain('text-white');
  });

  it('tìm từ sai: token chọn sai đỏ / token lỗi xanh, KHÔNG còn text-white/90 ghi đè', async () => {
    const expected = generateSpotError(SENTENCES, mulberry32(SEED));
    mount();
    clickButton('Tìm từ sai');
    await flush();
    const tokenButtons = () =>
      buttons().filter((b) => (b.getAttribute('aria-label') ?? '').startsWith('Từ '));

    const wrongIndex = expected[0].tokens.findIndex((_, i) => i !== expected[0].errorIndex);
    act(() => {
      tokenButtons()[wrongIndex].click();
    });
    const wrongToken = tokenButtons()[wrongIndex];
    expect(wrongToken.className).toContain('bg-red-500/20');
    expect(wrongToken.className).toContain('text-red-200');
    expect(wrongToken.className).toContain('decoration-red-400');
    expect(wrongToken.className).not.toContain('text-white/90');
    expect(wrongToken.className).not.toContain('decoration-white/20');

    act(() => {
      tokenButtons()[expected[0].errorIndex].click();
    });
    const errorToken = tokenButtons()[expected[0].errorIndex];
    expect(errorToken.className).toContain('bg-emerald-500/20');
    expect(errorToken.className).toContain('text-emerald-200');
    expect(errorToken.className).toContain('decoration-emerald-400');
    expect(errorToken.className).not.toContain('text-white/90');
    expect(errorToken.className).not.toContain('decoration-white/20');

    // Token trung tính giữ nguyên màu mặc định.
    const neutralIndex = expected[0].tokens.findIndex(
      (_, i) => i !== expected[0].errorIndex && i !== wrongIndex
    );
    expect(tokenButtons()[neutralIndex].className).toContain('text-white/90');
  });
});
