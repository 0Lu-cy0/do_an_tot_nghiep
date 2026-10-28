// @vitest-environment jsdom
/**
 * Màn kết quả solo_rank — dòng giải thích RP khi delta = 0
 * (điểm yếu hiển thị từ điều tra Đội 17: người chơi thấy "+0" và
 * tưởng ván không tính điểm). Server gửi kèm rpDeltaNominal (delta
 * danh nghĩa theo bảng, trước kẹp sàn) ở payload match:end; màn này
 * phải phân biệt:
 *  1. nominal < 0, delta thực = 0 → điểm trừ BỊ SÀN 0 CHẶN: hiện
 *     dòng "…được chặn ở mức sàn 0…".
 *  2. nominal = 0 (hạng 4 ván chỉ có bot — 0 THEO BẢNG nhẹ tay):
 *     KHÔNG hiện câu giải thích sàn (sai lý do).
 *  3. delta âm thật: hiện nguyên số trừ, không kèm giải thích sàn.
 *
 * Pha 3 cộng dòng THƯỞNG NỐI CHỮ HIẾM (server gửi rareConnections +
 * rareConnectionRpBonus theo từng người ở match:end):
 *  4. thưởng > 0 → dòng "+N RP thưởng nối chữ hiếm (M lần)" tách
 *     bạch với delta hạng ở hàng RP.
 *  5. có nối hiếm nhưng thưởng = 0 (ván ranked chỉ 1 người thật) →
 *     ghi chú trung thực "chỉ tính huy hiệu, không cộng RP thưởng".
 *  6. không nối hiếm / server cũ không gửi trường → không dòng nào.
 */
import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import ResultsScreen from '../../components/wordchain/ResultsScreen';
import { useWordChainStore, type MatchResult } from '../../stores/wordChainStore';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

function renderResults(myResult: MatchResult) {
  // Đủ 5 kết quả với placement duy nhất 1..5 như payload thật: ghế
  // của người chơi là myResult, các ghế còn lại là bot.
  const results: MatchResult[] = [1, 2, 3, 4, 5].map(placement =>
    placement === myResult.placement
      ? myResult
      : { userId: `bot-${placement}`, isBot: true, placement, wordsCount: 5 }
  );
  useWordChainStore.setState({
    user: {
      id: 'u1',
      displayName: 'Người Chơi',
      avatar: '😀',
      rp: myResult.rpAfter ?? 0,
      tier: 'Đồng',
      level: 4,
      rankName: 'Đồng IV',
      progress: 0,
      wins: 0,
      bestStreak: 0,
      totalWords: 0,
    },
    results,
    resultWordChain: ['apple', 'elephant'],
    gameMode: 'solo_rank',
    players: [],
  });

  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    // LÝ DO SỬA TEST CŨ (đợt cầu nối FSRS mục 3): ResultsScreen
    // nay dùng useNavigate cho nút "Ôn N từ từ ván này" nên phải
    // render trong Router — bọc MemoryRouter, hành vi được kiểm
    // tra (chữ RP) không đổi.
    root.render(createElement(MemoryRouter, null, createElement(ResultsScreen)));
  });
  return container;
}

beforeEach(() => {
  useWordChainStore.setState({ results: [], gameMode: null });
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  container?.remove();
});

describe('ResultsScreen — giải thích RP khi delta bằng 0', () => {
  it('delta 0 do SÀN chặn (hạng 5, 0 RP, nominal -15): hiện dòng giải thích sàn', () => {
    const el = renderResults({
      userId: 'u1', isBot: false, placement: 5, wordsCount: 2,
      rpBefore: 0, rpDelta: 0, rpAfter: 0, rpDeltaNominal: -15,
    });
    expect(el.textContent).toContain('Hạng 5 · +0 RP');
    expect(el.textContent).toContain('được chặn ở mức sàn 0');
  });

  it('delta 0 THEO BẢNG (hạng 4 ván toàn bot, nominal 0): KHÔNG hiện giải thích sàn', () => {
    const el = renderResults({
      userId: 'u1', isBot: false, placement: 4, wordsCount: 6,
      rpBefore: 50, rpDelta: 0, rpAfter: 50, rpDeltaNominal: 0,
    });
    expect(el.textContent).toContain('RP: 50');
    expect(el.textContent).toContain('→ 50 RP');
    expect(el.textContent).not.toContain('sàn 0');
  });

  it('delta âm thật (hạng 5 ván toàn bot, nominal -5): hiện nguyên số trừ, không kèm giải thích sàn', () => {
    const el = renderResults({
      userId: 'u1', isBot: false, placement: 5, wordsCount: 3,
      rpBefore: 50, rpDelta: -5, rpAfter: 45, rpDeltaNominal: -5,
    });
    expect(el.textContent).toContain('-5');
    expect(el.textContent).not.toContain('sàn 0');
  });
});

describe('ResultsScreen — thưởng nối chữ hiếm (Pha 3)', () => {
  it('thưởng > 0: hiện dòng "+6 RP thưởng nối chữ hiếm (3 lần)" tách bạch với delta tổng', () => {
    const el = renderResults({
      userId: 'u1', isBot: false, placement: 2, wordsCount: 8,
      // +15 hạng 2 + 6 thưởng (trần) = +21 tổng ở hàng RP.
      rpBefore: 100, rpDelta: 21, rpAfter: 121, rpDeltaNominal: 15,
      rareConnections: 3, rareConnectionRpBonus: 6,
    });
    expect(el.textContent).toContain('+21');
    expect(el.textContent).toContain('+6 RP thưởng nối chữ hiếm (3 lần)');
    expect(el.textContent).not.toContain('chỉ tính huy hiệu');
  });

  it('có nối hiếm nhưng ván 1 người thật (thưởng 0): ghi chú chỉ tính huy hiệu', () => {
    const el = renderResults({
      userId: 'u1', isBot: false, placement: 5, wordsCount: 6,
      rpBefore: 50, rpDelta: -5, rpAfter: 45, rpDeltaNominal: -5,
      rareConnections: 4, rareConnectionRpBonus: 0,
    });
    expect(el.textContent).toContain('Bạn nối chữ hiếm 4 lần');
    expect(el.textContent).toContain('chỉ tính huy hiệu, không cộng RP thưởng');
    expect(el.textContent).not.toContain('RP thưởng nối chữ hiếm (');
  });

  it('không nối hiếm lần nào (0 lần, thưởng 0): không hiện dòng thưởng lẫn ghi chú huy hiệu', () => {
    const el = renderResults({
      userId: 'u1', isBot: false, placement: 1, wordsCount: 9,
      rpBefore: 100, rpDelta: 30, rpAfter: 130, rpDeltaNominal: 30,
      rareConnections: 0, rareConnectionRpBonus: 0,
    });
    expect(el.textContent).not.toContain('thưởng nối chữ hiếm');
    expect(el.textContent).not.toContain('chỉ tính huy hiệu');
  });

  it('server cũ không gửi trường hiếm (undefined): không hiện dòng nào về nối hiếm ở khối RP', () => {
    const el = renderResults({
      userId: 'u1', isBot: false, placement: 1, wordsCount: 9,
      rpBefore: 100, rpDelta: 30, rpAfter: 130, rpDeltaNominal: 30,
    });
    expect(el.textContent).not.toContain('thưởng nối chữ hiếm');
    expect(el.textContent).not.toContain('chỉ tính huy hiệu');
  });
});
