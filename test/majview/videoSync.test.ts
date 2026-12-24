import { describe, expect, it } from 'vitest';
import { VideoSync } from '../../src/core/videoSync';

const FRAME = 1 / 60;

/**
 * 假的 `<video>`：seek 到没缓冲的位置要等 latency 秒才有画面，期间再 seek 就从头等；
 * 之后每秒下载 bandwidth 秒的视频。
 */
class FakeVideo {
  readyState = 4;
  error = null;
  duration = 120;
  paused = true;
  seeking = false;
  playbackRate = 1;
  seeks: number[] = [];
  private position = 0;
  private range: [number, number];
  private wait = 0;

  constructor(private latency: number, private bandwidth: number, buffered = 0) {
    this.range = [0, buffered];
  }
  get buffered() {
    const [start, end] = this.range;
    return { length: end > start ? 1 : 0, start: () => start, end: () => end };
  }
  get currentTime() { return this.position; }
  set currentTime(value: number) {
    this.seeks.push(value);
    this.position = value;
    if (value >= this.range[0] && value < this.range[1]) return;
    this.seeking = true;
    this.readyState = 1;
    this.range = [value, value];
    this.wait = this.latency;
  }
  play() { this.paused = false; return Promise.resolve(); }
  pause() { this.paused = true; }
  tick(dt: number) {
    if (this.wait > 0) { this.wait -= dt; return; }
    this.range[1] = Math.min(this.duration, this.range[1] + this.bandwidth * dt);
    this.seeking = false;
    const next = this.position + this.playbackRate * dt;
    if (next < this.range[1]) {
      this.readyState = 4;
      if (!this.paused) this.position = next;
    } else this.readyState = 2;
  }
}

/** 从 from 播 seconds 秒，返回画面可用且对得上音频的帧占比 */
function run(sync: VideoSync, video: FakeVideo, from: number, seconds: number, rate = 1) {
  let shown = 0;
  let frames = 0;
  for (let t = 0; t < seconds; t += FRAME) {
    const time = from + t * rate;
    const ready = sync.sync(video as unknown as HTMLVideoElement, { time, rate, playing: true }, false, (from + t) * 1000);
    if (ready) {
      expect(Math.abs(video.currentTime - time)).toBeLessThanOrEqual(0.2);
      shown += 1;
    }
    frames += 1;
    video.tick(FRAME);
  }
  return shown / frames;
}

const sync = (controller: VideoSync, video: FakeVideo, time: number, playing: boolean, force = false, now = 0) =>
  controller.sync(video as unknown as HTMLVideoElement, { time, rate: 1, playing }, force, now);

describe('VideoSync', () => {
  it('never seeks while the video keeps up', () => {
    const video = new FakeVideo(0, 10, 5);
    expect(run(new VideoSync(), video, 0, 20)).toBeGreaterThan(0.99);
    expect(video.seeks).toEqual([]);
  });

  it.each([1, 1.5, 2])('recovers with one seek from a late start at %s× speed', (rate) => {
    const video = new FakeVideo(0.6, 10);
    expect(run(new VideoSync(), video, 5, 20, rate)).toBeGreaterThan(0.9);
    expect(video.seeks).toHaveLength(1);
  });

  it('grows the lead until a slow seek can finish in time', () => {
    const video = new FakeVideo(3, 10);
    expect(run(new VideoSync(), video, 5, 40)).toBeGreaterThan(0.6);
    expect(video.seeks.length).toBeLessThanOrEqual(3);
  });

  it('keeps showing parts of the video when bandwidth is below real time', () => {
    const video = new FakeVideo(0.4, 0.6);
    expect(run(new VideoSync(), video, 0, 60)).toBeGreaterThan(0.3);
    expect(video.seeks.length).toBeLessThan(15);
  });

  it('realigns exactly when paused and follows a jump back while waiting', () => {
    const video = new FakeVideo(0.5, 10);
    const controller = new VideoSync();
    expect(sync(controller, video, 30, true)).toBe(false);
    expect(video.currentTime).toBe(31);
    // 编辑器每次按键都会强制对齐一次，不能打断正在等的 seek
    expect(sync(controller, video, 30.1, true, true)).toBe(false);
    expect(video.seeks).toHaveLength(1);
    sync(controller, video, 10, true, true);
    expect(video.currentTime).toBe(11);
    sync(controller, video, 10.2, false, true);
    expect(video.currentTime).toBe(10.2);
    expect(video.paused).toBe(true);
  });

  it('retries a seek that never completes', () => {
    const video = new FakeVideo(Infinity, 1);
    const controller = new VideoSync();
    sync(controller, video, 5, true, false, 0);
    sync(controller, video, 14, true, false, 9_000);
    expect(video.seeks).toHaveLength(1);
    sync(controller, video, 16, true, false, 11_000);
    expect(video.seeks).toHaveLength(2);
  });

  it('holds the first frame during the count-in and stops before the end', () => {
    const video = new FakeVideo(0, 10, 120);
    const controller = new VideoSync();
    expect(sync(controller, video, -1, true)).toBe(true);
    expect(video.paused).toBe(true);
    sync(controller, video, 500, true);
    expect(video.currentTime).toBeCloseTo(119.94);
    expect(video.paused).toBe(true);
  });

  it('leaves broken or unloaded videos alone', () => {
    const video = new FakeVideo(0, 1);
    video.readyState = 0;
    expect(sync(new VideoSync(), video, 5, true)).toBe(false);
    expect(video.seeks).toEqual([]);
  });
});
