import { describe, it, expect, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { runCommandWithGroupTimeout } from '../../pipeline/downloader';

// Chứng minh cơ chế chống job treo của vá tải YouTube đợt 2
// (2026-10-26): runCommandWithGroupTimeout spawn tiến trình con theo
// nhóm riêng (detached) và khi vượt thời hạn thì SIGKILL CẢ NHÓM.
// Ca khó nhất là mô phỏng đúng sự cố live: tiến trình cháu giữ pipe
// stdout — với execFile+timeout cũ, promise không bao giờ settle dù
// tiến trình cha đã chết. Test này KHÔNG mock child_process: chạy
// tiến trình node thật ở thang mili-giây (timeout tiêm qua tham số).

// Tiến trình con giả lập: đẻ một tiến trình cháu THỪA HƯỞNG stdout
// (giữ pipe mở), ghi pid cháu ra file để test kiểm chứng cháu chết
// thật, rồi cả hai cùng ngủ vô hạn — không tự thoát, không phản hồi.
const UNRESPONSIVE_PARENT_SCRIPT = `
const { spawn } = require('child_process');
const fs = require('fs');
const grandchild = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
  stdio: ['ignore', 'inherit', 'inherit'],
});
fs.writeFileSync(process.argv[1], String(grandchild.pid));
setInterval(() => {}, 1000);
`;

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitForDeath(pid: number, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!isAlive(pid)) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return !isAlive(pid);
}

describe('downloader — runCommandWithGroupTimeout (chống job treo)', () => {
  let tempDir: string;

  afterEach(() => {
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('lệnh chạy xong bình thường → resolve kèm stdout', async () => {
    const { stdout } = await runCommandWithGroupTimeout(
      process.execPath,
      ['-e', "console.log('hello-group')"],
      { timeoutMs: 5000 },
    );
    expect(stdout).toContain('hello-group');
  });

  it('lệnh thoát mã khác 0 → reject, lỗi mang stderr thật', async () => {
    await expect(
      runCommandWithGroupTimeout(
        process.execPath,
        ['-e', "console.error('boom-err'); process.exit(3)"],
        { timeoutMs: 5000 },
      ),
    ).rejects.toMatchObject({ stderr: expect.stringContaining('boom-err') });
  });

  it(
    'tiến trình con không phản hồi + cháu giữ pipe → reject đúng hạn và CHÁU BỊ GIẾT THẬT',
    async () => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'downloader-group-timeout-'));
      const pidFile = path.join(tempDir, 'grandchild.pid');

      const startedAt = Date.now();
      await expect(
        runCommandWithGroupTimeout(
          process.execPath,
          ['-e', UNRESPONSIVE_PARENT_SCRIPT, pidFile],
          { timeoutMs: 300 },
        ),
      ).rejects.toThrow(/vượt quá thời hạn 300ms/);
      const elapsed = Date.now() - startedAt;
      // Timeout 300ms + tối đa ~1 giây dự phòng ép settle — phải thấp
      // hơn hẳn thang 10 phút của sự cố thật, và không được treo.
      expect(elapsed).toBeLessThan(4000);

      const grandchildPid = Number(fs.readFileSync(pidFile, 'utf8').trim());
      expect(Number.isInteger(grandchildPid)).toBe(true);
      expect(grandchildPid).toBeGreaterThan(0);
      // SIGKILL theo nhóm: cháu nằm trong cùng nhóm tiến trình nên
      // phải chết theo — đây là điểm execFile timeout cũ làm không được.
      expect(await waitForDeath(grandchildPid, 3000)).toBe(true);
    },
    15000,
  );
});
