import { createScoreAccumulator, replayAccuracy } from './replayScore';
import { firstSample, gameNoteTime } from './replay';
import { bindHoldEffects } from './holdMotion.js';

export const channels = {
  answer: 'Answer',
  judge: 'Judge',
  tap_good: 'Judge',
  tap_great: 'Judge',
  tap_miss: 'Judge',
  judge_break: 'Judge',
  judge_ex: 'EX',
  break: 'Break',
  slide: 'Slide',
  slide_break_start: 'Slide',
  slide_break_slide: 'Break',
  touch: 'Touch',
  touchHold_riser: 'Touch',
  hanabi: 'Hanabi',
  clock: 'Clock',
};

// AnswerSoundSchedule merges beats within 1/60 s. Judgment sounds are
// requested once per Game update, which can run at a different rate.
const FRAME = 1 / 60;

const CLOCK_COUNT = 4;
export const judgementTime = (n) => n.judgement?.time ?? n.end;
// A recording with no known frame rate must stay on its exact input times.
export const gameFrameRate = (chart) => chart?.replay ? chart.replay.frameRate : chart?.autoplayFrameRate;
const hit = (grade = 7) => grade > 0 && grade < 14;

// NoteLoader creates ordinary notes first, followed by a block of stars
// per folded track. Input queues, EachLine bindings and depth share this order.
const headGroup = (n) => n.kind === 'star' || n.slideHead ? 1 + (n.slideOrder ?? 0) : 0;
export const noteLoadOrder = (a, b) => a.time - b.time || headGroup(a) - headGroup(b);

// Leave room for the longest Break and Hanabi clips, even on a late replay judgement.
const EFFECT_DURATION = 48 / 60;
export function chartDuration(chart) {
  const lastInput = chart.replay?.events.at(-1);
  const inputEnd = lastInput ? lastInput.time + (lastInput.state ? 21 / 60 : 0) : 0;
  return chart.notes.reduce((end, n) =>
    Math.max(end, Math.max(n.end, judgementTime(n)) + (n.firework ? 1.4 : EFFECT_DURATION)), Math.max(0, inputEnd));
}

// 和 Play 的 AnswerSoundSchedule 一样：谱面开头按第一个 BPM 响四下 clock。
// 前四拍内就有 note 时，四下放在 0 之前（-4 拍到 -1 拍），否则从 0 开始。
export function clockTimes(chart) {
  if (!(chart.firstBpm > 0) || !chart.notes.length) return [];
  const interval = 60 / chart.firstBpm;
  const early = chart.notes.some((n) => n.time < CLOCK_COUNT * interval);
  return Array.from({ length: CLOCK_COUNT }, (_, i) => (early ? -(CLOCK_COUNT - i) : i) * interval);
}

/** 保留音乐起点前的预备拍、回放输入和首个自动判定。 */
export function chartStart(chart) {
  const start = Math.min(0, chart.replay?.events[0]?.time ?? 0, ...clockTimes(chart));
  if (!chart.autoplayFrameRate) return start;
  // An editor fragment can begin directly on a beat without a count-in.
  // Include early head sounds in the transport's first scheduling window.
  return chart.notes.reduce((begin, n) => Math.min(begin, n.judgement?.headTime ?? judgementTime(n)), start);
}

export function soundEvents(chart) {
  const raw = [];
  const add = (time, name, length = 0) => raw.push({ time, name, length });
  for (const time of clockTimes(chart)) add(time, 'clock');
  // Answer follows the chart. The player's feedback follows the recorded inputs,
  // including early hits, interrupted TouchHolds and failed slides.
  const tap = (time, grade, note) => {
    if (!hit(grade)) return;
    if (note?.brk) {
      if (grade === 7) add(time, 'break');
      add(time, 'judge_break');
    } else if (note?.ex) add(time, 'judge_ex');
    else {
      const rank = Math.abs(grade - 7);
      add(time, rank === 6 ? 'tap_good' : rank >= 3 ? 'tap_great' : 'judge');
    }
  };
  for (const n of chart.notes) {
    const result = n.judgement;
    const grade = result?.grade ?? 7;
    const time = judgementTime(n);
    if (n.mine) {
      if (!hit(grade) && n.kind !== 'slide') add(time, 'tap_miss');
      continue;
    }
    if (n.kind === 'slide') {
      const start = result ? result.slideStart : n.travel;
      if (start != null) add(start, n.brk ? 'slide_break_start' : 'slide');
      if (n.brk && grade === 7) {
        add(time, 'slide_break_slide');
        add(time, 'break');
      }
      continue;
    }
    add(n.time, 'answer');
    // 和 Play 一样：不到一帧的 hold 不算长条，结束时不再响 answer
    const long = (n.kind === 'hold' || n.kind === 'touchHold') && n.end - n.time >= FRAME;
    if (long) add(n.end, 'answer');
    if (n.kind === 'touchHold') {
      if (chart.autoplayFrameRate && result) {
        // Enable autoplay plays a separate head sound. The visual firework
        // still belongs to End, and the riser starts on the next body check.
        tap(result.headTime, result.headGrade, n);
        if (n.firework && hit(result.headGrade)) add(result.headTime, 'hanabi');
        const start = result.riserStart;
        if (start != null && start < time) add(start, 'touchHold_riser', time - start);
      } else {
        // TouchHoldDrop.BodyCheck keeps requesting the riser after a successful
        // head until End(). Only a recovered miss depends on the held spans.
        if ((!result && long) || (result?.headGrade != null && hit(result.headGrade))) {
          const start = result?.headTime ?? n.time;
          if (time > start) add(start, 'touchHold_riser', time - start);
        } else if (result) {
          for (const span of result.held ?? []) {
            if (span.end > span.start) add(span.start, 'touchHold_riser', span.end - span.start);
          }
        }
      }
      tap(time, grade);
    } else if (n.kind === 'touch' && !n.brk) {
      if (hit(grade)) add(time, 'touch');
    } else if (n.kind === 'hold') {
      tap(result?.headTime ?? n.time, result?.headGrade ?? grade, n);
      // Even a sub-frame Hold can end on a later update than its head.
      if (long || result) tap(time, grade);
    } else tap(time, grade, n);
    if (n.firework && hit(grade) && n.kind.startsWith('touch')) add(time, 'hanabi');
  }
  raw.sort((a, b) => a.time - b.time);
  const events = [];
  const last = new Map();
  const fps = gameFrameRate(chart);
  for (const e of raw) {
    const previous = last.get(e.name);
    const sampled = fps && e.name !== 'answer' && e.name !== 'clock';
    const sameUpdate = previous && (sampled
      ? Math.round(e.time * fps) === Math.round(previous.time * fps)
      : e.time - previous.time < FRAME);
    if (sameUpdate || (previous?.length > 0 && e.time < previous.time + previous.length)) {
      // 只有持续音（touchhold 的 riser）要把长度延到后一个的结尾；一次性的音效 length 是 0（播完为止），
      // 不能改：以前这里把相隔几毫秒的两个 tap 合并后的 judge / answer 设成了几毫秒长，响一下就被掐断
      if (previous.length > 0) previous.length = Math.max(previous.length, e.time + e.length - previous.time);
      continue;
    }
    const event = { ...e };
    events.push(event);
    last.set(e.name, event);
  }
  return events;
}

/**
 * 两份音效时间表是不是一样。编辑器里每敲一下都会重编译谱面，Transport 拿这个判断
 * 需不需要按新时间表重新排音（只有真的变了才重启，避免每次按键都掐断正在放的声音）。
 */
export function sameEvents(a, b) {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].time !== b[i].time || a[i].name !== b[i].name || a[i].length !== b[i].length) return false;
  }
  return true;
}

function bound(items, value, key, inclusive) {
  let lo = 0,
    hi = items.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    const current = key(items[mid]);
    if (current < value || (inclusive && current === value)) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
export function lowerBound(items, value, key) {
  return bound(items, value, key, false);
}
// Number of events already delivered on this frame, including simultaneous events.
export function upperBound(items, value, key) {
  return bound(items, value, key, true);
}

const f32 = Math.fround;
// GamePlayManager.LoadNotes uses Mathf.Pow on Single operands, then a
// double division and a final cast before multiplying by the chart HS.
export function noteSpeed(setting) {
  const base = f32(f32(Math.abs(setting)) + f32(0.9975));
  const speed = f32(107.25 / (71.4184491 * f32(base ** f32(-0.985558604))));
  return setting < 0 ? -speed : speed;
}
export const touchDuration = (speed) =>
  f32(f32(3.209385682) * f32(f32(speed) ** f32(-0.9549621752)));

// The replay contains no scroll settings. Use NoteLoader's desktop defaults
// for admission and ordering, independent of the current display speed.
const appearRate = f32(0.265);
const scaledDistance = f32(f32(1 - f32(appearRate * f32(1.225))) + f32(f32(4.8) * appearRate));
const defaultScroll = noteSpeed(7.5);
export function replayAppearance(n) {
  const speed = Math.abs(f32(n.speed ?? 1));
  const lead = n.kind.startsWith('touch') ? touchDuration(7.5 * speed)
    : f32(scaledDistance / f32(f32(defaultScroll * speed) * appearRate));
  // Only pooled notes use the 150 ms minimum. At the default fade offset
  // AddSlideToQueue's appearance always precedes its fade-in.
  return f32(gameNoteTime(n) - (n.kind === 'slide' ? lead : Math.max(lead, f32(0.15))));
}

// HoldDrop.OnUpdate keeps the body between two distances, in 1080px disc units where the
// judgment ring is at 480 and a note appears from 122.5:
//   - the tail stays at 122.5 until it reaches the ring-ward end of its travel, and the end
//     point (the small cap) is shown only once it has left there;
//   - the head stops at the judgment ring once it has passed it, so the body never runs
//     outside the ring.
// A hold with a negative HS is drawn as if the HS were positive: the body scrolls in from the
// center like any other hold instead of coming from outside the ring.
export function holdSpan(time, note, speed,
  head = 480 + (time - note.time) * Math.abs(speed) * 100,
  tail = 480 + (time - note.end) * Math.abs(speed) * 100,
) {
  const endVisible = tail >= 122.5;
  const clampedHead = Math.min(480, Math.max(122.5, head));
  const clampedTail = Math.max(122.5, tail);
  return {
    head: clampedHead,
    tail: clampedTail,
    endVisible,
    size: clampedHead - clampedTail + 140,
  };
}

// Overlapping long notes survive a seek. The prefix maximum allows skipping
// completed intervals even when their end times differ from their start order.
export function displayIndex(notes, settings, fps, autoplay = false) {
  const scroll = noteSpeed(settings.NoteSpeed / 10);
  const entries = notes.map((n, index) => {
    const speed = f32(scroll * f32(n.speed));
    // A negative HS scrolls the note backwards: it comes from outside the judgment
    // ring, so the lead is measured with the magnitude of the speed either way.
    const absSpeed = Math.abs(speed);
    // Reverse taps are already at full scale on the pool's first update.
    // Include the pre-spawn interval even on a seek directly into that frame.
    let lead = (4.8 + 1 / 0.265 - 1.225) / absSpeed;
    let registered;
    if (n.kind.startsWith('touch')) {
      lead = touchDuration(f32(settings.TouchSpeed / 10) * f32(Math.abs(n.speed)));
      // TouchDrop registers only after the first positive opacity update.
      // An early head press can start its feedback before the fans appear.
      registered = fps && Number.isFinite(lead)
        ? firstSample(n.time - lead, fps, (at) => f32(at - gameNoteTime(n)) > -lead)
        : n.time - lead;
    } else if (speed < 0 && (n.kind === 'tap' || n.kind === 'star'))
      lead = Math.max(lead, 0.15) + 0.15;
    const time = judgementTime(n);
    const from = Math.min(n.time - lead, registered ?? time, n.judgement?.headTime ?? time, time);
    const to = time + EFFECT_DURATION;
    return { n, index, speed, from, to, registered, effectUntil: to, textUntil: to };
  });
  bindHoldEffects(entries, fps);
  // Game keeps separate hit and text animators per lane, Touch and TouchHold sensor.
  // Replaying a miss replaces the text, but an earlier burst can keep expanding.
  const resets = [];
  for (const entry of entries) {
    const { n } = entry;
    if (n.kind === 'slide') continue;
    const slot = n.kind.startsWith('touch')
      ? n.kind + n.area + (n.area === 'C' ? '' : n.lane)
      : n.lane;
    const pool = updateOrder[n.kind], order = n.judgement?.order ?? entry.index;
    if (n.kind === 'hold') {
      // HeadCheck and MineHeadCheck reset the previous burst immediately.
      // Autoplay follows BodyCheck, which sees the new head one update later.
      const head = n.judgement?.headTime ?? n.time + (n.mine ? 3 / 60 : 0);
      const time = autoplay && fps && !n.mine ? (Math.round(head * fps) + 1) / fps : head;
      if (time <= judgementTime(n))
        resets.push({ time, slot, pool, order, until: n.mine ? time : judgementTime(n) });
    }
    resets.push({ time: judgementTime(n), slot, pool, order, entry });
  }
  const effects = new Map(), texts = new Map(), holdUntil = new Map();
  for (const { time, slot, entry, until } of resets.sort(reportOrder)) {
    if (entry) {
      const previous = texts.get(slot);
      if (previous) previous.textUntil = Math.min(previous.textUntil, time);
      texts.set(slot, entry);
      if (entry.n.mine || !hit(entry.n.judgement?.grade)) continue;
      // HoldDrop clears lane bursts every body update, even after a missed
      // head. Its own tail burst starts after the final reset on this frame.
      const activeUntil = holdUntil.get(slot);
      if (activeUntil > time || (activeUntil === time && entry.n.kind !== 'hold'))
        entry.effectUntil = time;
    } else {
      holdUntil.set(slot, Math.max(holdUntil.get(slot) ?? -Infinity, until));
    }
    const previous = effects.get(slot);
    if (previous) previous.effectUntil = Math.min(previous.effectUntil, time);
    effects.set(slot, entry);
  }
  for (const e of entries) e.to = Math.max(e.effectUntil, e.textUntil);
  entries.sort((a, b) => a.from - b.from);
  let latest = -Infinity;
  for (const entry of entries) entry.latest = latest = Math.max(latest, entry.to);
  return entries;
}

// All firework notes trigger the same scene object, including simultaneous hits.
export function hanabiTimeline(notes) {
  return notes.filter((n) => n.firework && hit(n.judgement?.grade) && (n.kind === 'touch' || n.kind === 'touchHold'))
    .map((n, i) => ({ n, time: judgementTime(n), pool: updateOrder[n.kind], order: n.judgement?.order ?? i }))
    .sort(reportOrder)
    .map(({ n, time }) => ({ time, area: n.area, lane: n.lane }));
}

// NoteManager.OnPreUpdate visits pools in this order. In particular a break star
// uses the tap pool and TouchHold resolves after Touch despite counting as Hold.
const updateOrder = { tap: 0, star: 0, hold: 1, slide: 2, touch: 3, touchHold: 4 };
const reportOrder = (a, b) => a.time - b.time || a.pool - b.pool
  || (a.appear ?? 0) - (b.appear ?? 0) || a.order - b.order;

// Each entry stores a prefix count, so backwards seeks cost only a binary search.
export function scoreTimeline(notes) {
  const counts = [0, 0, 0, 0, 0];
  const add = createScoreAccumulator();
  return notes
    .map((n, index) => ({
      index,
      time: judgementTime(n),
      pool: updateOrder[n.kind],
      // SlideUpdater keeps a stable sort by the unquantized appearance
      // time. A folded path reports Multiple copies in one call.
      appear: n.kind === 'slide' ? replayAppearance(n) : 0,
      order: n.judgement?.order ?? n.slideOrder ?? index,
      grade: n.judgement?.grade ?? 7,
      category: n.brk
        ? 4
        : n.kind === 'hold' || n.kind === 'touchHold'
          ? 1
          : n.kind === 'slide'
            ? 2
            : n.kind === 'touch'
              ? 3
              : 0,
    }))
    .sort(reportOrder)
    .map((entry) => {
      counts[entry.category]++;
      return { index: entry.index, time: entry.time, counts: [...counts], score: add(entry.category, entry.grade) };
    });
}
export function scoreAt(entries, index) {
  const zero = [0, 0, 0, 0, 0];
  const { counts = zero, score } = entries[index - 1] ?? {};
  const totals = entries.at(-1)?.counts ?? zero;
  return {
    counts,
    totals,
    combo: score?.combo ?? 0,
    maxCombo: score?.maxCombo ?? 0,
    comboState: score?.comboState ?? 0,
    dxScore: score?.dxScore ?? 0,
    ...replayAccuracy(score, totals),
  };
}
