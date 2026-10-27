/**
 * Test hoà giải tiến trình server ↔ localStorage (đợt tiến trình
 * theo tài khoản, 2026-10-26).
 *
 * Lỗi gốc: tiến trình chỉ ở localStorage của từng trình duyệt →
 * học máy này, mở máy khác thấy 0%. Hàm reconcileProgress quyết
 * định khi mở bài: bản nào là "sự thật hiệu lực" để gieo vào
 * localStorage cho engine khôi phục, và có cần đẩy bản local lên
 * server (di trú) hay không. Nguyên tắc khoá ở đây:
 *  1. Chỉ server có → gieo từ server.
 *  2. Chỉ local có → giữ local + đẩy lên server (di trú một lần).
 *  3. Cả hai có → bản ở VỊ TRÍ XA HƠN thắng; hoà vị trí thì bản
 *     mới hơn thắng; hoà nữa thì server thắng. Thắng = local thì
 *     đẩy lên để server bắt kịp.
 *  4. Server đã completed: bản local cũ hơn mốc hoàn thành là
 *     bản thừa của phiên trước → coi như đã xong, lần lưu đầu
 *     của phiên mới phải kèm reset (xoá completed phía server).
 *     Bản local MỚI hơn mốc hoàn thành = phiên học lại đang dở
 *     thật → giữ + đẩy kèm reset.
 *  5. Chỉ dấu completed local (bài học xong trước khi có tính
 *     năng server) → báo completed + yêu cầu đẩy một bản ghi
 *     completed lên server để thiết bị khác thấy "Đã xong".
 *
 * B2 (2026-10-27) — hai tiến trình song song theo chế độ dấu câu:
 *  6. reconcileProgress nhận thêm currentMode; `server` là dòng
 *     CỦA MODE ĐANG MỞ. Bản local khác mode: không gieo, nhưng
 *     được trả qua pushToServer để đẩy về server dưới mode của
 *     chính nó (không mất dữ liệu khi localStorage bị gieo đè).
 *  7. completed/pendingReset/pushCompletedOnly chỉ xét dòng của
 *     mode đang mở — bản local mode kia, dù mới hơn, không được
 *     coi là "phiên học lại" của mode đang mở.
 * B10: hasTypedFrontier là điều kiện modal Học tiếp — frontier
 * (0,0) thì không modal, bất kể timeSpent bao nhiêu.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  reconcileProgress,
  serverProgressToLocal,
  localProgressToServer,
  hasTypedFrontier,
  fetchServerProgress,
  deleteServerProgress,
  type ServerProgress,
} from '../../services/practiceProgress';
import type { Progress } from '../../types';

function makeLocal(overrides: Partial<Progress> = {}): Progress {
  return {
    segmentIndex: 3,
    wordIndex: 1,
    charIndex: 0,
    punctuationMode: false,
    stats: { correct: 20, wrong: 2, wrongWordsSet: ['hello'] },
    timeSpent: 90,
    savedAt: '2026-10-26T01:00:00.000Z',
    ...overrides,
  };
}

function makeServer(overrides: Partial<ServerProgress> = {}): ServerProgress {
  return {
    segmentIndex: 3,
    wordIndex: 1,
    punctuationMode: false,
    correct: 20,
    wrong: 2,
    wrongWords: ['hello'],
    timeSpentSeconds: 90,
    completedAt: null,
    updatedAt: '2026-10-26T01:00:00.000Z',
    ...overrides,
  };
}

describe('converters server ↔ local', () => {
  it('serverProgressToLocal giữ đủ trường khôi phục', () => {
    const local = serverProgressToLocal(makeServer({ segmentIndex: 7, wordIndex: 2, punctuationMode: true, correct: 55, wrong: 4, wrongWords: ['a', 'b'], timeSpentSeconds: 300, updatedAt: '2026-10-26T02:00:00.000Z' }));
    expect(local).toEqual({
      segmentIndex: 7,
      wordIndex: 2,
      charIndex: 0,
      punctuationMode: true,
      stats: { correct: 55, wrong: 4, wrongWordsSet: ['a', 'b'] },
      timeSpent: 300,
      savedAt: '2026-10-26T02:00:00.000Z',
    });
  });

  it('localProgressToServer ánh xạ ngược đúng + cờ completed/reset tuỳ chọn', () => {
    const body = localProgressToServer(makeLocal({ segmentIndex: 4, wordIndex: 0 }), { completed: true });
    expect(body).toMatchObject({
      segmentIndex: 4,
      wordIndex: 0,
      punctuationMode: false,
      correct: 20,
      wrong: 2,
      wrongWords: ['hello'],
      timeSpentSeconds: 90,
      completed: true,
    });
    expect(body.reset).toBeUndefined();
  });
});

describe('reconcileProgress', () => {
  it('chỉ server có → gieo từ server, không đẩy gì lên', () => {
    const r = reconcileProgress(null, false, makeServer({ segmentIndex: 9 }), false);
    expect(r.completed).toBe(false);
    expect(r.effective?.segmentIndex).toBe(9);
    expect(r.pushToServer).toBeNull();
    expect(r.pushReset).toBe(false);
  });

  it('chỉ local có → giữ local + đẩy lên server (di trú)', () => {
    const local = makeLocal({ segmentIndex: 6 });
    const r = reconcileProgress(local, false, null, false);
    expect(r.completed).toBe(false);
    expect(r.effective).toBe(local);
    expect(r.pushToServer).toBe(local);
    expect(r.pushReset).toBe(false);
  });

  it('không bên nào có → không gì cả', () => {
    const r = reconcileProgress(null, false, null, false);
    expect(r.effective).toBeNull();
    expect(r.pushToServer).toBeNull();
    expect(r.completed).toBe(false);
  });

  it('cả hai có: server ở vị trí xa hơn → server thắng dù local mới hơn', () => {
    const local = makeLocal({ segmentIndex: 4, savedAt: '2026-10-26T05:00:00.000Z' });
    const server = makeServer({ segmentIndex: 11, updatedAt: '2026-10-26T01:00:00.000Z' });
    const r = reconcileProgress(local, false, server, false);
    expect(r.effective?.segmentIndex).toBe(11);
    expect(r.pushToServer).toBeNull();
  });

  it('cả hai có: local ở vị trí xa hơn → local thắng + đẩy lên server', () => {
    const local = makeLocal({ segmentIndex: 15, wordIndex: 0 });
    const server = makeServer({ segmentIndex: 8 });
    const r = reconcileProgress(local, false, server, false);
    expect(r.effective).toBe(local);
    expect(r.pushToServer).toBe(local);
  });

  it('cả hai có: cùng vị trí, local mới hơn → local thắng + đẩy lên', () => {
    const local = makeLocal({ segmentIndex: 5, wordIndex: 2, savedAt: '2026-10-26T06:00:00.000Z', timeSpent: 400 });
    const server = makeServer({ segmentIndex: 5, wordIndex: 2, updatedAt: '2026-10-26T01:00:00.000Z', timeSpentSeconds: 90 });
    const r = reconcileProgress(local, false, server, false);
    expect(r.effective).toBe(local);
    expect(r.pushToServer).toBe(local);
  });

  it('cả hai có: cùng vị trí, server mới hơn → server thắng', () => {
    const local = makeLocal({ segmentIndex: 5, wordIndex: 2, savedAt: '2026-10-26T01:00:00.000Z' });
    const server = makeServer({ segmentIndex: 5, wordIndex: 2, updatedAt: '2026-10-26T06:00:00.000Z' });
    const r = reconcileProgress(local, false, server, false);
    expect(r.effective?.savedAt).toBe('2026-10-26T06:00:00.000Z');
    expect(r.pushToServer).toBeNull();
  });

  it('server đã completed + local cũ hơn mốc hoàn thành → completed, không gieo tiến trình dở, lần lưu sau phải reset', () => {
    const local = makeLocal({ segmentIndex: 10, savedAt: '2026-10-25T01:00:00.000Z' });
    const server = makeServer({ segmentIndex: 37, completedAt: '2026-10-26T01:00:00.000Z', updatedAt: '2026-10-26T01:00:00.000Z' });
    const r = reconcileProgress(local, false, server, false);
    expect(r.completed).toBe(true);
    expect(r.effective).toBeNull();
    expect(r.pendingReset).toBe(true);
  });

  it('server đã completed + local MỚI hơn mốc hoàn thành (đang học lại) → giữ local + đẩy kèm reset', () => {
    const local = makeLocal({ segmentIndex: 2, savedAt: '2026-10-26T08:00:00.000Z' });
    const server = makeServer({ segmentIndex: 37, completedAt: '2026-10-26T01:00:00.000Z', updatedAt: '2026-10-26T01:00:00.000Z' });
    const r = reconcileProgress(local, false, server, false);
    expect(r.completed).toBe(false);
    expect(r.effective).toBe(local);
    expect(r.pushToServer).toBe(local);
    expect(r.pushReset).toBe(true);
  });

  it('chỉ dấu completed local (chưa từng có bản ghi server) → completed + yêu cầu đẩy bản completed lên server', () => {
    const r = reconcileProgress(null, true, null, false);
    expect(r.completed).toBe(true);
    expect(r.effective).toBeNull();
    expect(r.pushCompletedOnly).toBe(true);
  });

  it('server completed + local cũng đã completed → completed, không đẩy gì thêm', () => {
    const server = makeServer({ segmentIndex: 37, completedAt: '2026-10-26T01:00:00.000Z' });
    const r = reconcileProgress(null, true, server, false);
    expect(r.completed).toBe(true);
    expect(r.pushCompletedOnly).toBe(false);
    expect(r.pushToServer).toBeNull();
  });
});

describe('reconcileProgress — theo mode (B2)', () => {
  it('mở Bật, local là bản Tắt@10, server Bật chưa có → effective null (không gieo bản Tắt), bản Tắt được đẩy về server dưới mode của chính nó', () => {
    const localOff = makeLocal({ segmentIndex: 10, wordIndex: 0, punctuationMode: false });
    const r = reconcileProgress(localOff, false, null, true);
    expect(r.effective).toBeNull();
    expect(r.completed).toBe(false);
    expect(r.pushCompletedOnly).toBe(false);
    // Kênh bảo toàn: nơi gọi PUT bản này — body đóng dấu mode từ
    // chính bản ghi nên phải ra mode Tắt (false), không phải Bật.
    expect(r.pushToServer).toBe(localOff);
    expect(localProgressToServer(r.pushToServer!).punctuationMode).toBe(false);
  });

  it('local khác mode + server của mode đang mở có → gieo từ server mode đang mở, bản kia vẫn được bảo toàn qua pushToServer', () => {
    const localOff = makeLocal({ segmentIndex: 10, wordIndex: 0, punctuationMode: false });
    const serverOn = makeServer({ segmentIndex: 4, wordIndex: 1, punctuationMode: true });
    const r = reconcileProgress(localOff, false, serverOn, true);
    expect(r.effective?.segmentIndex).toBe(4);
    expect(r.effective?.punctuationMode).toBe(true);
    expect(r.pushToServer).toBe(localOff);
  });

  it('server mode đang mở đã completed + local mode kia MỚI hơn mốc completed → vẫn completed của mode đang mở (bản kia không phải bằng chứng học lại của mode này), bản kia được bảo toàn', () => {
    const localOff = makeLocal({
      segmentIndex: 6,
      punctuationMode: false,
      savedAt: '2026-10-26T08:00:00.000Z',
    });
    const serverOn = makeServer({
      segmentIndex: 37,
      punctuationMode: true,
      completedAt: '2026-10-26T01:00:00.000Z',
      updatedAt: '2026-10-26T01:00:00.000Z',
    });
    const r = reconcileProgress(localOff, false, serverOn, true);
    expect(r.completed).toBe(true);
    expect(r.pendingReset).toBe(true);
    expect(r.effective).toBeNull();
    expect(r.pushReset).toBe(false);
    expect(r.pushToServer).toBe(localOff);
  });

  it('cùng mode Bật: local Bật xa hơn server Bật → local thắng như luật cũ', () => {
    const local = makeLocal({ segmentIndex: 8, punctuationMode: true });
    const server = makeServer({ segmentIndex: 3, punctuationMode: true });
    const r = reconcileProgress(local, false, server, true);
    expect(r.effective).toBe(local);
    expect(r.pushToServer).toBe(local);
  });

  it('pushCompletedOnly khi mở ở mode Bật → cờ bật; bản đẩy mang mode đang mở do nơi gọi đóng dấu currentMode', () => {
    // Khoá ở tầng reconcile: khi currentMode = true và chỉ có dấu
    // completed local, kết quả phải là pushCompletedOnly — và hợp
    // đồng với PracticePage là body PUT dùng punctuationMode =
    // currentMode (true), không còn ghim cứng false như bản cũ.
    const r = reconcileProgress(null, true, null, true);
    expect(r.completed).toBe(true);
    expect(r.pushCompletedOnly).toBe(true);
    expect(r.effective).toBeNull();
  });

  it('KỊCH BẢN VÒNG LẶP ĐẦY ĐỦ: Tắt@10 → mở Bật (sạch, giữ Tắt) → gõ Bật@3 → mở lại Tắt ra đúng Tắt@10, không lặp', () => {
    // Bước 1 — đang học Tắt tới câu 10: local (và server Tắt) ở 10.
    const localOff = makeLocal({ segmentIndex: 10, wordIndex: 0, punctuationMode: false });

    // Bước 2 — bật công tắc, mở lại bài: fetch server Bật = null.
    // Hoà giải KHÔNG được gieo bản Tắt cho buổi Bật (đây là mắt
    // xích sinh vòng lặp ở bản cũ: gieo → engine vứt vì khác mode
    // → mở lần nào cũng lại gieo/đẩy mù). Buổi Bật bắt đầu sạch;
    // bản Tắt ra kênh bảo toàn để lên server Tắt.
    const openOn = reconcileProgress(localOff, false, null, true);
    expect(openOn.effective).toBeNull();
    expect(openOn.pushToServer).toBe(localOff);
    expect(localProgressToServer(openOn.pushToServer!).punctuationMode).toBe(false);

    // Bước 3 — gõ Bật tới câu 3: local mới là bản Bật@3; mở lại
    // (server Bật vẫn chưa có/null do lượt đẩy chưa kịp, hoặc có
    // cũng cùng mode) → bản Bật được giữ và đẩy ĐÚNG mode Bật.
    const localOn = makeLocal({ segmentIndex: 3, wordIndex: 0, punctuationMode: true });
    const reopenOn = reconcileProgress(localOn, false, null, true);
    expect(reopenOn.effective).toBe(localOn);
    expect(reopenOn.pushToServer).toBe(localOn);
    expect(localProgressToServer(reopenOn.pushToServer!).punctuationMode).toBe(true);

    // Bước 4 — tắt công tắc, mở lại: localStorage đang giữ bản
    // Bật@3, server Tắt có Tắt@10. Hiệu lực phải là TẮT@10 (Học
    // tiếp đúng câu 10 của mode Tắt), bản Bật@3 ra kênh bảo toàn
    // — không bản nào bị vứt về 0, không vòng lặp.
    const serverOff = makeServer({ segmentIndex: 10, wordIndex: 0, punctuationMode: false });
    const backToOff = reconcileProgress(localOn, false, serverOff, false);
    expect(backToOff.effective?.segmentIndex).toBe(10);
    expect(backToOff.effective?.punctuationMode).toBe(false);
    expect(backToOff.pushToServer).toBe(localOn);
    expect(localProgressToServer(backToOff.pushToServer!).punctuationMode).toBe(true);
    expect(backToOff.completed).toBe(false);
  });
});

describe('hasTypedFrontier — điều kiện modal Học tiếp (B10)', () => {
  it('ca nghe-thuần: seg 0, word 0, timeSpent 126 → KHÔNG có frontier (modal không được sinh)', () => {
    // PracticePage quyết modal bằng đúng hàm này trên bản đã
    // gieo; timeSpent cố ý không thuộc chữ ký/định nghĩa của hàm
    // nên buổi 126 giây không gõ không thể lọt qua nhánh thời
    // gian như bản cũ (timeSpent >= 30).
    const parsedLike = { segmentIndex: 0, wordIndex: 0, timeSpent: 126 };
    expect(hasTypedFrontier(parsedLike)).toBe(false);
  });

  it('đã qua ít nhất 1 câu → có frontier', () => {
    expect(hasTypedFrontier({ segmentIndex: 1, wordIndex: 0 })).toBe(true);
  });

  it('vẫn ở câu đầu nhưng đã gõ ít nhất 1 từ → có frontier', () => {
    expect(hasTypedFrontier({ segmentIndex: 0, wordIndex: 1 })).toBe(true);
  });

  it('wordIndex vắng (bản cũ) được hiểu là 0', () => {
    expect(hasTypedFrontier({ segmentIndex: 0 })).toBe(false);
    expect(hasTypedFrontier({ segmentIndex: 2 })).toBe(true);
  });
});

describe('URL theo mode — fetch/delete progress (B2)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('fetchServerProgress gắn ?punctuationMode= đúng mode được hỏi', async () => {
    const fetchMock = vi.fn(async (_url: string) => ({
      ok: true,
      status: 200,
      json: async () => ({ progress: null }),
    }));
    vi.stubGlobal('fetch', fetchMock);
    await fetchServerProgress('art-1', true);
    await fetchServerProgress('art-1', false);
    expect(String(fetchMock.mock.calls[0][0])).toContain('/progress?punctuationMode=true');
    expect(String(fetchMock.mock.calls[1][0])).toContain('/progress?punctuationMode=false');
  });

  it('deleteServerProgress: có mode → gắn query; không mode → không query (xoá cả hai)', async () => {
    const fetchMock = vi.fn(async (_url: string) => ({ ok: true, status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await deleteServerProgress('art-1', true);
    await deleteServerProgress('art-1');
    expect(String(fetchMock.mock.calls[0][0])).toContain('/progress?punctuationMode=true');
    expect(String(fetchMock.mock.calls[1][0])).not.toContain('punctuationMode');
  });
});
