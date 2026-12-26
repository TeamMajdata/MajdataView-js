import animations from './generated/effects.json' with { type: 'json' };
import { sampleEffectSprite, sampleHold, sampleJudge } from './effectSampling.js';
import { drawShine } from './noteStyle.js';
import { judgementTime, upperBound } from './timeline.js';

// Game/JudgeGrade is symmetric around 7. JudgeTextDisplayer shows PERFECT for
// all three perfect grades by default, but prints the actual points for breaks.
const BREAK_POINTS = [2600, 2550, 2500, 2000, 1500, 1250, 1000, 0];
const GRADES = ['perfect', 'perfect', 'perfect', 'great', 'great', 'great', 'good', 'miss'];
const HOLD_COLORS = { perfect: 0xffe300, great: 0xffb3f0, good: 0x8fff96, miss: 0xffffff };
const rankOf = (grade = 7) => Math.abs(grade - 7);

export function heldAt(note, time) {
  const result = note.judgement;
  if (!result?.held && note.mine) {
    // MineHeadCheck starts the hold ring once the head has been safely avoided.
    const start = result?.headTime ?? note.time + (note.kind === 'hold' ? 3 / 60 : 0);
    return (result?.headGrade ?? 7) === 7 && time >= start;
  }
  if (!result?.held) return time >= note.time;
  return inSpan(result.held, time);
}

function inSpan(spans, time) {
  const i = upperBound(spans, time, (span) => span.start) - 1;
  return i >= 0 && time < spans[i].end;
}

export function hasHoldEffect(entry, time) {
  return !entry?.rings || inSpan(entry.rings, time);
}

export function drawHoldEffect(layer, p, time, headGrade) {
  const { rate, length } = animations.hold;
  const tint = HOLD_COLORS[GRADES[rankOf(headGrade)]];
  // Hold_Effect is prewarmed. Showing it after a re-press reveals the
  // current particles, without restarting the emission clock.
  const interval = animations.fps / rate;
  const phase = (time * animations.fps % interval + interval) % interval;
  const sample = [];
  for (let f = interval - phase < 1e-8 ? 0 : phase; f < length - 1; f += interval) {
    if (!sampleHold(f, sample)) break;
    const [scale, alpha] = sample;
    layer.draw('circlemiss', p.x, p.y, 0, scale, scale, alpha, tint);
  }
}

// Sample local curves before composing transforms so particles follow
// their rotating parents even between authored 60 Hz keys.
export function drawBurst(layer, clip, frame, p, angle = 0, sprite, tint) {
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const sample = [];
  for (let j = 0; j < clip.sprites.length; j++) {
    if (!sampleEffectSprite(clip, frame, j, sample)) break;
    const [key, x, y, turn, sx, sy, alpha, color] = sample;
    if (alpha <= 0 || !sx || !sy) continue;
    const fallback = key === 'feedback_circle' && !layer.skin.feedback_circle;
    const scale = fallback ? 2 : 1;
    layer.draw(sprite ?? (fallback ? 'circle' : key), p.x + x * cos - y * sin, p.y + x * sin + y * cos,
      angle + turn, sx * scale, sy * scale, alpha, tint ?? color);
  }
}

export function drawJudgement(board, note, p, time, entry) {
  const frame = (time - judgementTime(note)) * animations.fps;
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
      drawBurst(board.touchEffects ?? board.effects, animations.touch, frame, p, angle, null, animations.touchTint[grade]);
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
  const clip = note.brk && rank === 0 ? animations.judgeBreak : animations.judge;
  const labelPose = sampleJudge(clip, frame);
  if (!labelPose) return;
  const [scale, alpha, shine] = labelPose;
  const inset = touch ? 66 : 100;
  const x = p.x - Math.sin(angle) * inset, y = p.y + Math.cos(angle) * inset;
  const label = note.brk ? 'judge_text_break_' + BREAK_POINTS[rank] : 'judge_text_' + grade;
  board.judges.draw(label, x, y, angle, scale, scale, alpha);
  // m_Enabled is a stepped curve. Only an exact 2600 flashes, every two frames.
  if (shine) drawShine(board.judges, 'judge_text_break_2600_shine', x, y, angle, scale, scale, shine, 1.3, 0.79);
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
