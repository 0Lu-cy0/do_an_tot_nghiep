import { describe, it, expect, afterEach } from 'vitest';

import { PipelineGate, pipelineMaxConcurrent } from '../../pipeline/pipelineGate';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('pipelineGate — PipelineGate', () => {
  it('(a) limit 1: hai tác vụ chạy tuần tự, không chồng lấp, đúng thứ tự FIFO', async () => {
    const gate = new PipelineGate(1);
    const events: string[] = [];
    let inFlight = 0;
    let maxInFlight = 0;

    const task = (name: string, ms: number) => async () => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      events.push(`start:${name}`);
      await sleep(ms);
      events.push(`end:${name}`);
      inFlight--;
      return name;
    };

    const [r1, r2] = await Promise.all([gate.run(task('first', 30)), gate.run(task('second', 10))]);

    expect([r1, r2]).toEqual(['first', 'second']);
    expect(maxInFlight).toBe(1);
    // Tác vụ sau CHỈ bắt đầu sau khi tác vụ đầu đã kết thúc hẳn.
    expect(events).toEqual(['start:first', 'end:first', 'start:second', 'end:second']);
    expect(gate.activeCount).toBe(0);
    expect(gate.queuedCount).toBe(0);
  });

  it('(b) limit 2: tối đa 2 tác vụ đồng thời, tác vụ thứ ba chờ', async () => {
    const gate = new PipelineGate(2);
    let inFlight = 0;
    let maxInFlight = 0;

    const task = async () => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await sleep(20);
      inFlight--;
    };

    await Promise.all([gate.run(task), gate.run(task), gate.run(task), gate.run(task)]);

    expect(maxInFlight).toBe(2);
    expect(gate.activeCount).toBe(0);
    expect(gate.queuedCount).toBe(0);
  });

  it('(c) tác vụ đầu ném lỗi: lỗi truyền ra ngoài và tác vụ sau vẫn được chạy', async () => {
    const gate = new PipelineGate(1);
    const boom = new Error('pipeline hỏng');

    await expect(
      gate.run(async () => {
        await sleep(5);
        throw boom;
      }),
    ).rejects.toBe(boom);

    // Hàng đợi không kẹt: tác vụ nộp sau vẫn chạy tới nơi.
    let secondRan = false;
    await gate.run(async () => {
      secondRan = true;
    });
    expect(secondRan).toBe(true);
    expect(gate.activeCount).toBe(0);
    expect(gate.queuedCount).toBe(0);
  });

  it('wouldWait phản ánh đúng trạng thái bão hoà', async () => {
    const gate = new PipelineGate(1);
    expect(gate.wouldWait()).toBe(false);
    let release!: () => void;
    const blocker = gate.run(() => new Promise<void>((resolve) => { release = resolve; }));
    await sleep(0); // chờ tác vụ bên trong gate thực sự bắt đầu giữ slot
    expect(gate.wouldWait()).toBe(true);
    release();
    await blocker;
    expect(gate.wouldWait()).toBe(false);
  });
});

describe('pipelineGate — pipelineMaxConcurrent (đọc env)', () => {
  const ORIGINAL = process.env.PIPELINE_MAX_CONCURRENT;

  afterEach(() => {
    if (ORIGINAL === undefined) delete process.env.PIPELINE_MAX_CONCURRENT;
    else process.env.PIPELINE_MAX_CONCURRENT = ORIGINAL;
  });

  it('(d) env không hợp lệ rơi về mặc định 1', () => {
    process.env.PIPELINE_MAX_CONCURRENT = 'abc';
    expect(pipelineMaxConcurrent()).toBe(1);
    process.env.PIPELINE_MAX_CONCURRENT = '0';
    expect(pipelineMaxConcurrent()).toBe(1);
    process.env.PIPELINE_MAX_CONCURRENT = '-3';
    expect(pipelineMaxConcurrent()).toBe(1);
    delete process.env.PIPELINE_MAX_CONCURRENT;
    expect(pipelineMaxConcurrent()).toBe(1);
  });

  it('env hợp lệ được dùng, làm tròn xuống và kẹp trần 4', () => {
    process.env.PIPELINE_MAX_CONCURRENT = '2';
    expect(pipelineMaxConcurrent()).toBe(2);
    process.env.PIPELINE_MAX_CONCURRENT = '3.9';
    expect(pipelineMaxConcurrent()).toBe(3);
    process.env.PIPELINE_MAX_CONCURRENT = '99';
    expect(pipelineMaxConcurrent()).toBe(4);
  });
});
