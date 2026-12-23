/**
 * 背景 PV 跟着谱面时间走。音频是主时钟，从不等视频；视频缓冲不够时由这里决定怎么追。
 *
 * 不能简单地「落后了就 seek 到当前时间」：seek 到没缓冲的位置要重新发请求，画面还没到，
 * 音频又走远了，再 seek 一次就把刚才的请求废掉，视频永远加载不出来。所以：
 * - 一次 seek 没完成之前不发下一次；
 * - 追赶时 seek 到音频前面一点，停在那里缓冲，等音频走到再接着播；
 * - 还是追不上，就把提前量加大再试。
 */

/** 偏差超过这个值才 seek（秒） */
const SEEK_DRIFT = 0.15;
/** 强制对齐（暂停、拖动等）时的阈值（秒） */
const FORCE_DRIFT = 0.015;
/** 偏差超过这个值时用播放速率慢慢追（秒） */
const SLEW_DRIFT = 0.02;
/** 要重新下载的位置，第一次提前多少（现实秒，换算成媒体时间时乘倍速） */
const NETWORK_LEAD = 1;
/** 已缓冲但还是没跟上（解码慢）时的最小提前量 */
const MIN_LEAD = 0.25;
const MAX_LEAD = 8;
/** 距上次追赶不到这么久又落后，说明提前量不够 */
const RETRY_WINDOW_MS = 10_000;
/** seek 迟迟不完成就当它失败了，允许再来一次 */
const SEEK_TIMEOUT_MS = 10_000;

export interface VideoClock {
  /** 谱面的媒体时间（秒），开头预备拍可以是负数 */
  time: number;
  rate: number;
  playing: boolean;
}

interface PendingSeek {
  target: number;
  /** 提前量（媒体秒）；0 表示直接对齐 */
  lead: number;
  at: number;
}

function isBuffered(video: HTMLVideoElement, time: number) {
  const ranges = video.buffered;
  for (let i = 0; i < ranges.length; i += 1) {
    if (time >= ranges.start(i) && time < ranges.end(i)) return true;
  }
  return false;
}

export class VideoSync {
  private video: HTMLVideoElement | null = null;
  private pending: PendingSeek | null = null;
  private lead = 0;
  private lastCatchUp = -Infinity;

  /** 换了视频地址或重新加载后，之前的 seek 和学到的提前量都不算数 */
  reset() {
    this.pending = null;
    this.lead = 0;
    this.lastCatchUp = -Infinity;
  }

  /**
   * 每帧调用一次；暂停、拖动、变速后用 force 立刻对齐。
   * 返回画面是否可用：false 表示正在缓冲或等音频走到，这时应该露出封面。
   */
  sync(video: HTMLVideoElement, clock: VideoClock, force = false, now = performance.now()): boolean {
    if (video !== this.video) {
      this.video = video;
      this.reset();
    }
    // 出过错的元素别再碰：等重挂一次（见 MajView 的 onError）
    if (video.error || video.readyState < 1 || !Number.isFinite(video.duration)) return false;
    // 不要正好 seek 到 duration：Chrome 会把它当成播完，之后再 play() 不一定回得来
    const limit = Math.max(0, video.duration - 0.06);
    const target = Math.max(0, Math.min(clock.time, limit));

    if (!clock.playing || clock.time < 0 || clock.time >= limit) {
      if (!video.paused) video.pause();
      const drift = Math.abs(video.currentTime - target);
      if (drift > (force ? FORCE_DRIFT : SEEK_DRIFT)) this.seek(video, target, 0, now);
      video.playbackRate = clock.rate;
      return video.readyState >= 2;
    }

    const pending = this.pending;
    if (pending) {
      const ahead = pending.target - target;
      if (ahead > 0 && ahead <= pending.lead + SLEW_DRIFT) {
        // 停在前面等音频走到，顺便继续缓冲
        if (!video.paused) video.pause();
        return false;
      }
      const loading = video.seeking && now - pending.at < SEEK_TIMEOUT_MS;
      // 音频已经走过去了，但画面还在路上：再 seek 只会让它从头来过。时间往回跳了则要重新对齐
      if (loading && !force && ahead <= 0) return false;
      if (!loading) this.pending = null;
    }

    const drift = video.currentTime - target; // 正数：视频跑在谱面之前
    const abs = Math.abs(drift);
    if (abs > (force ? FORCE_DRIFT : SEEK_DRIFT)) {
      const lead = this.nextLead(video, target, drift < 0 && !force, now) * clock.rate;
      const destination = Math.min(limit, target + lead);
      this.seek(video, destination, destination - target, now);
      video.playbackRate = clock.rate;
      if (lead > 0) {
        if (!video.paused) video.pause();
        return false;
      }
    } else if (abs > SLEW_DRIFT) {
      // 每帧 ±3%，90ms 的偏差大约三秒内追平，看不出来
      video.playbackRate = drift > 0 ? clock.rate * 0.97 : clock.rate * 1.03;
    } else if (video.playbackRate !== clock.rate) {
      video.playbackRate = clock.rate;
    }
    if (video.paused) video.play().catch(() => { /* 下一帧会再试 */ });
    return video.readyState >= 2 && !video.seeking;
  }

  private seek(video: HTMLVideoElement, target: number, lead: number, now: number) {
    this.pending = { target, lead, at: now };
    video.currentTime = target;
  }

  /** 这次 seek 要提前多少（现实秒） */
  private nextLead(video: HTMLVideoElement, target: number, behind: boolean, now: number) {
    const base = isBuffered(video, target) ? 0 : NETWORK_LEAD;
    // 用户自己跳转：不算追赶失败，但已经知道网慢就沿用学到的提前量
    if (!behind) return base && Math.max(base, this.lead);
    const retry = now - this.lastCatchUp < RETRY_WINDOW_MS + this.lead * 1000;
    this.lead = retry ? Math.min(MAX_LEAD, Math.max(MIN_LEAD, base, this.lead * 2)) : base;
    this.lastCatchUp = now;
    return this.lead;
  }
}
