// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import { isChunkLoadError, reloadOnceForNewVersion } from '../../utils/chunkReload';

describe('chunkReload — hồi phục lệch phiên bản sau deploy', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
  });

  it('nhận diện đúng họ lỗi nạp chunk của tab cũ', () => {
    expect(
      isChunkLoadError(
        new Error('Failed to fetch dynamically imported module: https://x/assets/Page-abc.js')
      )
    ).toBe(true);
    expect(isChunkLoadError(new Error('Importing a module script failed.'))).toBe(true);
    expect(isChunkLoadError('ChunkLoadError: Loading chunk 12 failed.')).toBe(true);
  });

  it('không nhận nhầm lỗi thường thành lỗi chunk', () => {
    expect(isChunkLoadError(new Error('Network request failed'))).toBe(false);
    expect(isChunkLoadError(new Error('Cannot read properties of undefined'))).toBe(false);
    expect(isChunkLoadError(null)).toBe(false);
    expect(isChunkLoadError(undefined)).toBe(false);
    expect(isChunkLoadError({ status: 500 })).toBe(false);
  });

  it('chỉ tải lại một lần trong cửa sổ chặn 15 giây', () => {
    // jsdom không điều hướng thật khi reload() — chỉ kiểm tra hợp
    // đồng trả về: lần đầu true (có tải lại), lần ngay sau false.
    expect(reloadOnceForNewVersion()).toBe(true);
    expect(reloadOnceForNewVersion()).toBe(false);
  });
});
