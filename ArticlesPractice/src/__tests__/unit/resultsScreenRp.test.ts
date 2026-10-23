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
 */
import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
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
    root.render(createElement(ResultsScreen));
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
