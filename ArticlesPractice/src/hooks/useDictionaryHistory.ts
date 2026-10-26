/**
 * useDictionaryHistory — nguồn dữ liệu cho khối "Lịch sử tra từ" ở
 * trang Từ điển (đợt "Từ điển mở cho khách + lịch sử tra từ",
 * 2026-10-26; tầng lưu: services/dictionaryHistory).
 *
 * Nguồn theo phiên:
 * - KHÁCH (chưa đăng nhập): localStorage — ghi/đọc/xoá tại chỗ.
 * - ĐĂNG NHẬP: server là nguồn sự thật; ghi lượt được cập nhật lạc
 *   quan tại client + POST nền; đổi kiểu sắp xếp thì nạp lại từ
 *   server (server là trọng tài sort).
 *
 * GỘP KHI ĐĂNG NHẬP: ngay khi hook thấy có tài khoản mà bản local
 * còn mục, merge chạy MỘT lần qua promise module-level đang bay —
 * StrictMode/double-effect gọi lại chỉ bám vào cùng promise nên
 * không gộp trùng (count không gấp đôi). Merge thành công mới xoá
 * bản local; lỗi thì giữ nguyên local để lần mở trang sau thử lại.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuthStore } from '../stores/useAuthStore';
import {
  clearLocalHistory,
  clearServerHistory,
  fetchServerHistory,
  mergeServerHistory,
  readLocalHistory,
  recordLocalLookup,
  recordServerLookup,
  sortHistoryItems,
  HISTORY_DISPLAY_LIMIT,
  type DictHistoryItem,
  type DictHistorySort,
} from '../services/dictionaryHistory';

export interface DictionaryHistoryState {
  items: DictHistoryItem[];
  sort: DictHistorySort;
  setSort: (sort: DictHistorySort) => void;
  /** Đã đăng nhập hay chưa (để khối UI quyết định nút lưu nhanh/dòng đồng bộ). */
  isLoggedIn: boolean;
  /** Ghi một lượt tra THÀNH CÔNG. */
  record: (word: string, cefr: string | null, gloss: string | null) => void;
  /** Xoá toàn bộ lịch sử ở tầng hiện tại. */
  clear: () => void;
}

// Promise merge đang bay (module-level): mọi mount/effect trong lúc
// merge chưa xong đều dùng chung, tránh gọi merge hai lần.
let mergeInFlight: Promise<DictHistoryItem[] | null> | null = null;

function mergeLocalIntoServerOnce(): Promise<DictHistoryItem[] | null> {
  if (!mergeInFlight) {
    const localItems = readLocalHistory();
    mergeInFlight = mergeServerHistory(localItems)
      .then((merged) => {
        if (merged !== null) clearLocalHistory();
        return merged;
      })
      .finally(() => {
        mergeInFlight = null;
      });
  }
  return mergeInFlight;
}

/** Cập nhật lạc quan tại client theo cùng ngữ nghĩa dedupe của server. */
function applyOptimisticRecord(
  items: DictHistoryItem[],
  word: string,
  cefr: string | null,
  gloss: string | null,
  now: number,
): DictHistoryItem[] {
  const normalized = word.trim().toLowerCase();
  const index = items.findIndex((item) => item.word === normalized);
  let next: DictHistoryItem[];
  if (index >= 0) {
    next = items.map((item, i) =>
      i === index ? { ...item, cefr, gloss, count: item.count + 1, lastAt: now } : item,
    );
  } else {
    next = [...items, { word: normalized, cefr, gloss, count: 1, firstAt: now, lastAt: now }];
  }
  return sortHistoryItems(next, 'recent');
}

export function useDictionaryHistory(): DictionaryHistoryState {
  const account = useAuthStore((s) => s.account);
  const isAuthLoading = useAuthStore((s) => s.isLoading);
  const isLoggedIn = account !== null;

  const [items, setItems] = useState<DictHistoryItem[]>(() =>
    account ? [] : sortHistoryItems(readLocalHistory(), 'recent'),
  );
  const [sort, setSortState] = useState<DictHistorySort>('recent');
  // Chốt phiên đã nạp: tránh nạp lại khi account object đổi tham chiếu.
  const loadedForRef = useRef<string | null>(null);

  // Nạp nguồn theo phiên + gộp lịch sử khách khi đăng nhập.
  useEffect(() => {
    if (isAuthLoading) return;
    const sessionKey = account ? `account:${account.id}` : 'guest';
    if (loadedForRef.current === sessionKey) return;
    loadedForRef.current = sessionKey;

    if (!account) {
      setItems(sortHistoryItems(readLocalHistory(), 'recent'));
      return;
    }

    let cancelled = false;
    void (async () => {
      if (readLocalHistory().length > 0) {
        const merged = await mergeLocalIntoServerOnce();
        if (cancelled) return;
        if (merged !== null) {
          setItems(sortHistoryItems(merged, 'recent').slice(0, HISTORY_DISPLAY_LIMIT));
          return;
        }
        // Merge lỗi: rơi xuống nạp danh sách server như thường, bản
        // local còn nguyên nên lần mở trang sau sẽ thử gộp lại.
      }
      const list = await fetchServerHistory('recent', HISTORY_DISPLAY_LIMIT);
      if (!cancelled && list !== null) setItems(list);
    })();
    return () => {
      cancelled = true;
    };
  }, [account, isAuthLoading]);

  const setSort = useCallback(
    (nextSort: DictHistorySort) => {
      setSortState(nextSort);
      if (isLoggedIn) {
        void fetchServerHistory(nextSort, HISTORY_DISPLAY_LIMIT).then((list) => {
          if (list !== null) setItems(list);
        });
      } else {
        setItems((current) => sortHistoryItems(current, nextSort));
      }
    },
    [isLoggedIn],
  );

  const record = useCallback(
    (word: string, cefr: string | null, gloss: string | null) => {
      if (isLoggedIn) {
        setItems((current) =>
          sortHistoryItems(
            applyOptimisticRecord(current, word, cefr, gloss, Date.now()),
            sort,
          ).slice(0, HISTORY_DISPLAY_LIMIT),
        );
        void recordServerLookup(word, cefr, gloss);
      } else {
        setItems(
          sortHistoryItems(recordLocalLookup(word, cefr, gloss), sort).slice(
            0,
            HISTORY_DISPLAY_LIMIT,
          ),
        );
      }
    },
    [isLoggedIn, sort],
  );

  const clear = useCallback(() => {
    setItems([]);
    if (isLoggedIn) {
      void clearServerHistory();
    } else {
      clearLocalHistory();
    }
  }, [isLoggedIn]);

  return { items, sort, setSort, isLoggedIn, record, clear };
}
