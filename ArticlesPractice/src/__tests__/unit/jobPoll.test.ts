/**
 * Test chính sách chịu lỗi của vòng poll trạng thái job (utils/jobPoll):
 *
 *  1. Phân loại lỗi: TypeError (mất mạng) và HTTP 5xx là TẠM THỜI;
 *     HTTP 4xx là CỐ ĐỊNH; lỗi lạ mặc định tạm thời.
 *  2. Ngưỡng bỏ cuộc: nhóm tạm thời chịu đúng 30 lần (≈90 giây ở nhịp
 *     poll 3 giây — đủ cho một vòng server khởi động lại 15–40 giây),
 *     nhóm cố định bỏ cuộc ở lần thứ 3 như hành vi cũ.
 *  3. Hai bộ đếm độc lập: lỗi chen ngang của nhóm kia không đặt lại
 *     bộ đếm của nhóm này.
 *  4. Thông điệp bỏ cuộc vì lỗi tạm thời: tiếng Việt rõ nghĩa, mã lỗi
 *     (nếu có) chỉ là thông tin phụ kèm giải thích — không bao giờ là
 *     một mã số đứng một mình kiểu "(503)".
 */
import { describe, it, expect } from 'vitest';
import {
  classifyPollError,
  JobPollHttpError,
  nextPollFailureState,
  shouldGiveUpPolling,
  transientPollGiveUpMessage,
  INITIAL_POLL_FAILURE_STATE,
  MAX_TRANSIENT_POLL_FAILURES,
  MAX_PERMANENT_POLL_FAILURES,
  type PollFailureState,
} from '../../utils/jobPoll';

/** Gấp state qua n lần lỗi thuộc một nhóm. */
function failTimes(kind: 'transient' | 'permanent', times: number): PollFailureState {
  let state: PollFailureState = { ...INITIAL_POLL_FAILURE_STATE };
  for (let i = 0; i < times; i++) state = nextPollFailureState(state, kind);
  return state;
}

describe('classifyPollError', () => {
  it('TypeError (fetch mất mạng) là lỗi tạm thời', () => {
    expect(classifyPollError(new TypeError('Failed to fetch'))).toBe('transient');
  });

  it('HTTP 5xx là lỗi tạm thời (500/502/503/504)', () => {
    for (const status of [500, 502, 503, 504]) {
      expect(classifyPollError(new JobPollHttpError(status, 'x'))).toBe('transient');
    }
  });

  it('HTTP 4xx là lỗi cố định (400/401/403/404/422/429)', () => {
    for (const status of [400, 401, 403, 404, 422, 429]) {
      expect(classifyPollError(new JobPollHttpError(status, 'x'))).toBe('permanent');
    }
  });

  it('lỗi lạ không rõ nguồn gốc mặc định là tạm thời', () => {
    expect(classifyPollError(new Error('Unexpected token'))).toBe('transient');
    expect(classifyPollError('chuỗi lạ')).toBe('transient');
    expect(classifyPollError(undefined)).toBe('transient');
  });

  it('JobPollHttpError giữ được status và message', () => {
    const err = new JobPollHttpError(503, 'Máy chủ bận');
    expect(err.status).toBe(503);
    expect(err.message).toBe('Máy chủ bận');
    expect(err).toBeInstanceOf(Error);
  });
});

describe('ngưỡng bỏ cuộc của vòng poll', () => {
  it('hằng số khớp thiết kế: 30 lần tạm thời (~90 giây), 3 lần cố định', () => {
    expect(MAX_TRANSIENT_POLL_FAILURES).toBe(30);
    expect(MAX_PERMANENT_POLL_FAILURES).toBe(3);
  });

  it('lỗi tạm thời: 29 lần chưa bỏ cuộc, lần thứ 30 bỏ cuộc', () => {
    expect(shouldGiveUpPolling(failTimes('transient', 29))).toBe(false);
    expect(shouldGiveUpPolling(failTimes('transient', 30))).toBe(true);
  });

  it('lỗi cố định: 2 lần chưa bỏ cuộc, lần thứ 3 bỏ cuộc (như hành vi cũ)', () => {
    expect(shouldGiveUpPolling(failTimes('permanent', 2))).toBe(false);
    expect(shouldGiveUpPolling(failTimes('permanent', 3))).toBe(true);
  });

  it('hai bộ đếm độc lập: lỗi chen ngang không đặt lại bộ đếm của nhóm kia', () => {
    // 29 lỗi tạm thời + 2 lỗi cố định chen giữa → chưa nhóm nào tới ngưỡng.
    let state = failTimes('transient', 29);
    state = nextPollFailureState(state, 'permanent');
    state = nextPollFailureState(state, 'permanent');
    expect(state).toEqual({ transient: 29, permanent: 2 });
    expect(shouldGiveUpPolling(state)).toBe(false);
    // Thêm 1 lỗi tạm thời nữa → chạm ngưỡng tạm thời dù mới có 2 lỗi cố định.
    state = nextPollFailureState(state, 'transient');
    expect(shouldGiveUpPolling(state)).toBe(true);
  });

  it('nextPollFailureState không sửa state cũ (bất biến)', () => {
    const before: PollFailureState = { transient: 1, permanent: 1 };
    const after = nextPollFailureState(before, 'transient');
    expect(before).toEqual({ transient: 1, permanent: 1 });
    expect(after).toEqual({ transient: 2, permanent: 1 });
  });

  it('trạng thái khởi tạo không bỏ cuộc', () => {
    expect(shouldGiveUpPolling({ ...INITIAL_POLL_FAILURE_STATE })).toBe(false);
  });
});

describe('transientPollGiveUpMessage', () => {
  it('có mã lỗi: câu tiếng Việt giải thích đi trước, mã chỉ là thông tin phụ', () => {
    const msg = transientPollGiveUpMessage(503);
    expect(msg).toContain('Không kết nối lại được với máy chủ');
    expect(msg).toContain('mã lỗi 503');
    expect(msg).toContain('thư viện');
    // Không được là một mã số đứng một mình như thông điệp cũ "(503)".
    expect(msg).not.toMatch(/^\(?\d+\)?$/);
    expect(msg.length).toBeGreaterThan(60);
  });

  it('không có mã lỗi (mất mạng thuần): không nhắc mã, vẫn mở đường thư viện', () => {
    const msg = transientPollGiveUpMessage(undefined);
    expect(msg).not.toContain('mã lỗi');
    expect(msg).toContain('thư viện');
  });
});
