import animations from './generated/effects.json' with { type: 'json' };
import { drawShine } from './noteStyle.js';
import { upperBound } from './timeline.js';

// Game/JudgeGrade is symmetric around 7. JudgeTextDisplayer shows PERFECT for
// all three perfect grades by default, but prints the actual points for breaks.
const BREAK_POINTS = [2600, 2550, 2500, 2000, 1500, 1250, 1000, 0];
const GRADES = ['perfect', 'perfect', 'perfect', 'great', 'great', 'great', 'good', 'miss'];
const HOLD_COLORS = { perfect: 0xffe300, great: 0xffb3f0, good: 0x8fff96, miss: 0xffffff };
const mix = (a, b, t) => a + (b - a) * t;
const rankOf = (grade = 7) => Math.abs(grade - 7);

export function heldAt(note, time) {
  const result = note.judgement;
  if (!result?.held && note.mine) {
    // MineHeadCheck starts the hold ring once the head has been safely avoided.
    const start = result?.headTime ?? note.time + (note.kind === 'hold' ? 3 / 60 : 0);
    return (result?.headGrade ?? 7) === 7 && time >= start;
  }
  if (!result?.held) return time >= note.time;
  const i = upperBound(result.held, time, (span) => span.start) - 1;
  return i >= 0 && time < result.held[i].end;
}

export function drawHoldEffect(layer, p, age, headGrade) {
  const { rate, frames } = animations.hold;
  const tint = HOLD_COLORS[GRADES[rankOf(headGrade)]];
  // Hold_Effect is a looping prewarmed particle system. Showing its layer
  // reveals all living rings, including on a re-press or a seek into the hold.
  const interval = animations.fps / rate;
  const phase = (Math.max(0, age) * animations.fps) % interval;
  for (let frame = phase; frame < frames.length - 1; frame += interval) {
    const i = Math.floor(frame), t = frame - i;
    const scale = mix(frames[i][0], frames[i + 1][0], t);
    const alpha = mix(frames[i][1], frames[i + 1][1], t);
    layer.draw('circlemiss', p.x, p.y, 0, scale, scale, alpha, tint);
  }
}

// Evaluate by absolute chart time, interpolating adjacent 60 Hz samples on
// fast displays. No animator state needs to be reset on a backwards seek.
export function drawBurst(layer, frames, frame, p, angle = 0, sprite, tint) {
  const i = Math.floor(frame), a = frames[i], b = frames[i + 1];
  if (!a || !b) return;
  const t = frame - i, cos = Math.cos(angle), sin = Math.sin(angle);
  for (let j = 0; j < a.length; j++) {
    const left = a[j], right = b[j];
    const alpha = mix(left[6], right[6], t);
    const fallback = left[0] === 'feedback_circle' && !layer.skin.feedback_circle;
    const scale = fallback ? 2 : 1;
    const sx = mix(left[4], right[4], t) * scale, sy = mix(left[5], right[5], t) * scale;
    if (alpha <= 0 || !sx || !sy) continue;
    const x = mix(left[1], right[1], t), y = mix(left[2], right[2], t);
    layer.draw(sprite ?? (fallback ? 'circle' : left[0]), p.x + x * cos - y * sin, p.y + x * sin + y * cos,
      angle + mix(left[3], right[3], t), sx, sy, alpha, tint ?? left[7]);
  }
}

export function drawJudgement(board, note, p, time, entry) {
  const frame = (time - (note.judgement?.time ?? note.end)) * animations.fps;
  if (frame < 0) return;
  const rank = rankOf(note.judgement?.grade);
  const grade = GRADES[rank];
  const miss = grade === 'miss';
  if (note.mine && !miss) return;
  const touch = note.kind === 'touch';
  // NoteEffectPool rotates the whole effect parent around its lane / sensor.
  // Sensor C has no direction and uses the unrotated local axis.
  const angle = p.x || p.y ? Math.atan2(p.x, -p.y) : 0;
  if (!miss && time < entry.effectUntil) {
    if (touch) {
      drawBurst(board.effects, animations.touch, frame, p, angle, null, animations.touchTint[grade]);
    } else {
      // TouchHoldEffectDisplayer inherits TapEffectDisplayer, including break stars.
      const clip = note.brk || grade === 'perfect' ? animations.tap : animations[grade];
      const base = note.brk ? 'stareffect' : 'hex';
      const key = grade === 'perfect' ? base : base + '_' + grade;
      // Old custom atlases have only the two perfect textures.
      drawBurst(board.effects, clip, frame, p, angle, board.skin[key] ? key : base,
        board.skin[key] ? null : HOLD_COLORS[grade]);
    }
  }
  if (time >= entry.textUntil) return;
  const frames = note.brk && rank === 0 ? animations.judgeBreak : animations.judge;
  const index = Math.floor(frame + 1e-8);
  if (index >= frames.length - 1) return;
  const a = frames[index], b = frames[index + 1], t = Math.max(0, frame - index);
  const scale = mix(a[0], b[0], t), alpha = mix(a[1], b[1], t);
  const inset = touch ? 66 : 100;
  const x = p.x - Math.sin(angle) * inset, y = p.y + Math.cos(angle) * inset;
  const label = note.brk ? 'judge_text_break_' + BREAK_POINTS[rank] : 'judge_text_' + grade;
  board.judges.draw(label, x, y, angle, scale, scale, alpha);
  // m_Enabled is a stepped curve. Only an exact 2600 flashes, every two frames.
  if (a[2]) drawShine(board.judges, 'judge_text_break_2600_shine', x, y, angle, scale, scale, alpha, 1.3, 0.79);
}

// Older custom atlases don't contain judgment text. Use one lazily built,
// fixed-size sheet shared across boards, just like the other cached sheets.
const colors = { perfect: '#ffe555', great: '#ff87d7', good: '#8fff96', miss: '#aaa8ba' };
const labels = [
  ...Object.entries(colors).map(([grade, color]) => ['judge_text_' + grade, grade.toUpperCase(), color]),
  ...BREAK_POINTS.map((points, i) => ['judge_text_break_' + points, points ? String(points) : 'MISS', colors[GRADES[i]]]),
  ['judge_text_break_2600_shine', '2600', '#ffffff'],
];
let fallbackLabels;
export function addJudgeFallbacks(skin, createSheet) {
  if (labels.every(([key]) => skin[key])) return;
  if (!fallbackLabels) {
    const rowHeight = 82;
    const canvas = document.createElement('canvas');
    canvas.width = 224;
    canvas.height = labels.length * rowHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.font = 'italic 900 38px Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 6;
    ctx.strokeStyle = '#271938';
    labels.forEach(([, text, color], i) => {
      const y = i * rowHeight + 36;
      ctx.strokeText(text, 112, y, 208);
      ctx.fillStyle = color;
      ctx.fillText(text, 112, y, 208);
    });
    const frame = createSheet(canvas);
    fallbackLabels = labels.map((_, i) => frame(i * rowHeight, rowHeight));
  }
  labels.forEach(([key], i) => { skin[key] ??= fallbackLabels[i]; });
}
