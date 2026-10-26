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
 */
import { describe, it, expect } from 'vitest';
import {
  reconcileProgress,
  serverProgressToLocal,
  localProgressToServer,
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
    const r = reconcileProgress(null, false, makeServer({ segmentIndex: 9 }));
    expect(r.completed).toBe(false);
    expect(r.effective?.segmentIndex).toBe(9);
    expect(r.pushToServer).toBeNull();
    expect(r.pushReset).toBe(false);
  });

  it('chỉ local có → giữ local + đẩy lên server (di trú)', () => {
    const local = makeLocal({ segmentIndex: 6 });
    const r = reconcileProgress(local, false, null);
    expect(r.completed).toBe(false);
    expect(r.effective).toBe(local);
    expect(r.pushToServer).toBe(local);
    expect(r.pushReset).toBe(false);
  });

  it('không bên nào có → không gì cả', () => {
    const r = reconcileProgress(null, false, null);
    expect(r.effective).toBeNull();
    expect(r.pushToServer).toBeNull();
    expect(r.completed).toBe(false);
  });

  it('cả hai có: server ở vị trí xa hơn → server thắng dù local mới hơn', () => {
    const local = makeLocal({ segmentIndex: 4, savedAt: '2026-10-26T05:00:00.000Z' });
    const server = makeServer({ segmentIndex: 11, updatedAt: '2026-10-26T01:00:00.000Z' });
    const r = reconcileProgress(local, false, server);
    expect(r.effective?.segmentIndex).toBe(11);
    expect(r.pushToServer).toBeNull();
  });

  it('cả hai có: local ở vị trí xa hơn → local thắng + đẩy lên server', () => {
    const local = makeLocal({ segmentIndex: 15, wordIndex: 0 });
    const server = makeServer({ segmentIndex: 8 });
    const r = reconcileProgress(local, false, server);
    expect(r.effective).toBe(local);
    expect(r.pushToServer).toBe(local);
  });

  it('cả hai có: cùng vị trí, local mới hơn → local thắng + đẩy lên', () => {
    const local = makeLocal({ segmentIndex: 5, wordIndex: 2, savedAt: '2026-10-26T06:00:00.000Z', timeSpent: 400 });
    const server = makeServer({ segmentIndex: 5, wordIndex: 2, updatedAt: '2026-10-26T01:00:00.000Z', timeSpentSeconds: 90 });
    const r = reconcileProgress(local, false, server);
    expect(r.effective).toBe(local);
    expect(r.pushToServer).toBe(local);
  });

  it('cả hai có: cùng vị trí, server mới hơn → server thắng', () => {
    const local = makeLocal({ segmentIndex: 5, wordIndex: 2, savedAt: '2026-10-26T01:00:00.000Z' });
    const server = makeServer({ segmentIndex: 5, wordIndex: 2, updatedAt: '2026-10-26T06:00:00.000Z' });
    const r = reconcileProgress(local, false, server);
    expect(r.effective?.savedAt).toBe('2026-10-26T06:00:00.000Z');
    expect(r.pushToServer).toBeNull();
  });

  it('server đã completed + local cũ hơn mốc hoàn thành → completed, không gieo tiến trình dở, lần lưu sau phải reset', () => {
    const local = makeLocal({ segmentIndex: 10, savedAt: '2026-10-25T01:00:00.000Z' });
    const server = makeServer({ segmentIndex: 37, completedAt: '2026-10-26T01:00:00.000Z', updatedAt: '2026-10-26T01:00:00.000Z' });
    const r = reconcileProgress(local, false, server);
    expect(r.completed).toBe(true);
    expect(r.effective).toBeNull();
    expect(r.pendingReset).toBe(true);
  });

  it('server đã completed + local MỚI hơn mốc hoàn thành (đang học lại) → giữ local + đẩy kèm reset', () => {
    const local = makeLocal({ segmentIndex: 2, savedAt: '2026-10-26T08:00:00.000Z' });
    const server = makeServer({ segmentIndex: 37, completedAt: '2026-10-26T01:00:00.000Z', updatedAt: '2026-10-26T01:00:00.000Z' });
    const r = reconcileProgress(local, false, server);
    expect(r.completed).toBe(false);
    expect(r.effective).toBe(local);
    expect(r.pushToServer).toBe(local);
    expect(r.pushReset).toBe(true);
  });

  it('chỉ dấu completed local (chưa từng có bản ghi server) → completed + yêu cầu đẩy bản completed lên server', () => {
    const r = reconcileProgress(null, true, null);
    expect(r.completed).toBe(true);
    expect(r.effective).toBeNull();
    expect(r.pushCompletedOnly).toBe(true);
  });

  it('server completed + local cũng đã completed → completed, không đẩy gì thêm', () => {
    const server = makeServer({ segmentIndex: 37, completedAt: '2026-10-26T01:00:00.000Z' });
    const r = reconcileProgress(null, true, server);
    expect(r.completed).toBe(true);
    expect(r.pushCompletedOnly).toBe(false);
    expect(r.pushToServer).toBeNull();
  });
});
