/**
 * Test PIPELINE VĂN BẢN (đợt tích hợp TTS, 2026-10-27) —
 * pipeline/documentPipeline.ts chạy THẬT toàn trình trên file
 * .txt, chỉ giả lập các biên ngoài:
 *   - translator: translateBatch giả trả 'VI: ' + text gốc;
 *   - uploader: uploadFile trả URL giả, cache TTS luôn miss
 *     (objectExists=false) để mọi câu đều đi đường tổng hợp;
 *   - Fish API: fetch bị stub trả bytes của MỘT MP3 HỢP LỆ THẬT
 *     (tiếng bíp 0,25s sinh bằng ffmpeg trong beforeAll) — bước
 *     giải mã MP3 → PCM + lắp ráp WAV của pipeline chạy bằng
 *     ffmpeg thật, không giả lập.
 *   - DB: pool giả tối thiểu cho services/ttsUsage (ghi số câu).
 *
 * Khẳng định chính: đủ 6 giai đoạn theo DOC_STAGE_ORDER (mốc
 * 'saving' do runner báo — pipeline báo 5 mốc đầu), segment ẩn
 * tag cảm xúc khỏi chữ phải gõ, mốc thời gian tăng đơn điệu,
 * khoảng nghỉ giữa câu ≈ 0,35s và giữa đoạn ≈ 0,8s (sai số
 * 0,05s), audioUrl là URL bản MP3, assembled.wav tồn tại trong
 * thư mục job.
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { promisify } from 'util';

vi.mock('../../db', () => ({
  pool: {
    query: vi.fn().mockResolvedValue({ rows: [] }),
    connect: vi.fn(),
  },
}));

vi.mock('../../pipeline/uploader', () => ({
  ensureBucket: vi.fn().mockResolvedValue(undefined),
  uploadFile: vi.fn(async (_localPath: string, objectName: string) => `mock://storage/${objectName}`),
  objectExists: vi.fn().mockResolvedValue(false),
  downloadBuffer: vi.fn(),
  uploadBuffer: vi.fn().mockResolvedValue('mock://storage/tts-cache/x.mp3'),
  deleteArticleFiles: vi.fn().mockResolvedValue(undefined),
  getMinioClient: vi.fn(),
}));

vi.mock('../../pipeline/translator', () => ({
  translateBatch: vi.fn(async (texts: string[]) => texts.map((t) => `VI: ${t}`)),
  translateSegments: vi.fn(async (texts: string[]) => texts.map((t) => `VI: ${t}`)),
}));

import { runDocumentPipeline } from '../../pipeline/documentPipeline';
import { uploadFile } from '../../pipeline/uploader';
import type { JobContext, StageCode } from '../../types/pipeline';

const execFileAsync = promisify(execFile);

let fixtureMp3: Buffer;
let savedKey: string | undefined;

beforeAll(async () => {
  // Fixture MP3 hợp lệ: tiếng bíp sin 440Hz dài 0,25s, mã hoá
  // bằng đúng thông số bản MP3 phát của hệ thống (16kHz mono 64k).
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'doc-pipeline-fixture-'));
  const fixturePath = path.join(dir, 'beep.mp3');
  await execFileAsync('ffmpeg', [
    '-y', '-v', 'error',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=0.25',
    '-ar', '16000', '-ac', '1', '-codec:a', 'libmp3lame', '-b:a', '64k',
    fixturePath,
  ]);
  fixtureMp3 = fs.readFileSync(fixturePath);
  fs.rmSync(dir, { recursive: true, force: true });
});

beforeEach(() => {
  savedKey = process.env.FISH_API_KEY;
  process.env.FISH_API_KEY = 'test-fish-key-khong-phai-key-that';
  // Mọi lượt gọi Fish đều trả cùng bytes MP3 fixture.
  vi.stubGlobal('fetch', vi.fn(async () => ({
    ok: true,
    status: 200,
    arrayBuffer: async () => {
      const copy = new Uint8Array(fixtureMp3);
      return copy.buffer;
    },
  })));
  vi.mocked(uploadFile).mockClear();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  if (savedKey === undefined) delete process.env.FISH_API_KEY;
  else process.env.FISH_API_KEY = savedKey;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('runDocumentPipeline — toàn trình trên file .txt', () => {
  it('đủ giai đoạn, segment ẩn tag, mốc thời gian + khoảng lặng đúng luật', async () => {
    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'doc-pipeline-job-'));
    const inputPath = path.join(workDir, 'original.txt');
    // Đoạn 1: câu có tag [laughing] + câu chứa viết tắt Dr. và giờ
    // thập phân 7.45 a.m. (bẫy tách câu). Đoạn 2: hai câu ngắn —
    // ranh giới đoạn phải cho khoảng lặng 0,8s thay vì 0,35s.
    fs.writeFileSync(
      inputPath,
      '[laughing] That was hilarious. Dr. Evans agreed at 7.45 a.m. sharp.\n\n' +
        'The room went quiet. Nobody moved.\n',
      'utf8',
    );

    const stageCalls: StageCode[] = [];
    const diagnostics: Record<string, unknown> = {};
    const ctx: JobContext = {
      jobId: 'job-doc-test',
      tempDir: workDir,
      title: 'Bài văn bản mẫu',
      originalFilePath: inputPath,
      profileId: 'profile-doc-test',
      onStage: async (stage) => { stageCalls.push(stage); },
      onDiagnostics: async (patch) => { Object.assign(diagnostics, patch); },
    };

    const data = await runDocumentPipeline(ctx);

    // 5 mốc đầu của DOC_STAGE_ORDER do pipeline báo theo đúng thứ
    // tự ('saving' là việc của runner — xem documentPipeline.ts).
    const stageOrder = [...new Set(stageCalls)];
    expect(stageOrder).toEqual(['reading', 'splitting', 'translating', 'synthesizing', 'uploading']);

    expect(data.id).toBe('job-doc-test');
    expect(data.title).toBe('Bài văn bản mẫu');
    expect(data.audioUrl).toBe('mock://storage/job-doc-test/audio.mp3');
    expect(vi.mocked(uploadFile).mock.calls.map((c) => c[1])).toEqual([
      'job-doc-test/audio.wav',
      'job-doc-test/audio.mp3',
    ]);

    // 4 câu: tag bị ẩn khỏi chữ phải gõ, viết tắt/giờ thập phân
    // không làm vỡ câu, bản dịch đi theo displayText.
    expect(data.segments).toHaveLength(4);
    expect(data.segments[0].text).toBe('That was hilarious.');
    expect(data.segments[0].translation).toBe('VI: That was hilarious.');
    expect(data.segments[1].text).toBe('Dr. Evans agreed at 7.45 a.m. sharp.');
    expect(data.segments[2].text).toBe('The room went quiet.');
    expect(data.segments[3].text).toBe('Nobody moved.');

    // Mốc thời gian: tăng đơn điệu, mỗi câu dài xấp xỉ clip 0,25s.
    for (let i = 0; i < data.segments.length; i++) {
      const seg = data.segments[i];
      expect(seg.endTime).toBeGreaterThan(seg.startTime);
      expect(seg.endTime - seg.startTime).toBeGreaterThan(0.15);
      expect(seg.endTime - seg.startTime).toBeLessThan(0.5);
      if (i > 0) expect(seg.startTime).toBeGreaterThan(data.segments[i - 1].startTime);
    }
    // Khoảng lặng: trong đoạn 0,35s; qua đoạn mới 0,8s (±0,05s).
    const gap = (i: number) => data.segments[i + 1].startTime - data.segments[i].endTime;
    expect(Math.abs(gap(0) - 0.35)).toBeLessThan(0.05);
    expect(Math.abs(gap(1) - 0.8)).toBeLessThan(0.05);
    expect(Math.abs(gap(2) - 0.35)).toBeLessThan(0.05);

    // Chẩn đoán TTS: 4 câu đều tổng hợp thật bằng Fish, 0 cache.
    expect(diagnostics.ttsProvider).toBe('fish');
    expect(diagnostics.ttsSynthesized).toBe(4);
    expect(diagnostics.ttsCacheHits).toBe(0);

    // Bản WAV lắp ráp tồn tại trong thư mục job (runner dọn sau).
    const wavPath = path.join(workDir, 'assembled.wav');
    expect(fs.existsSync(wavPath)).toBe(true);
    expect(fs.readFileSync(wavPath).subarray(0, 4).toString()).toBe('RIFF');

    fs.rmSync(workDir, { recursive: true, force: true });
  });

  it('văn bản tiếng Việt → DocumentExtractError DOCUMENT_NOT_ENGLISH, không gọi upload', async () => {
    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'doc-pipeline-job-'));
    const inputPath = path.join(workDir, 'original.txt');
    fs.writeFileSync(
      inputPath,
      'Hôm nay trời đẹp quá. Chúng tôi đi học tiếng Việt ở trường mỗi ngày. Mọi người đều vui vẻ và chăm chỉ.',
      'utf8',
    );
    const ctx: JobContext = {
      jobId: 'job-doc-viet',
      tempDir: workDir,
      title: 'Bài tiếng Việt',
      originalFilePath: inputPath,
      profileId: 'profile-doc-test',
    };
    await expect(runDocumentPipeline(ctx)).rejects.toMatchObject({
      name: 'DocumentExtractError',
      code: 'DOCUMENT_NOT_ENGLISH',
    });
    expect(uploadFile).not.toHaveBeenCalled();
    fs.rmSync(workDir, { recursive: true, force: true });
  });
});
