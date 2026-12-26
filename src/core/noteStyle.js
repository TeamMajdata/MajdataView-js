// Play 默认的 NoteAppearRate：音符从判定盘中心出现后放大到原尺寸的速度
export const NOTE_APPEAR_RATE = 0.265;

// Game applies brightness first, then mixes with half-grey. Use chart time
// as the shared shader clock so a seek reproduces the same light pulse.
export function drawShine(layer, key, x, y, angle, sx, sy, alpha, brightness, contrast = 1) {
  layer.draw(key, x, y, angle, sx, sy, alpha, 0xffffff, 'normal', brightness * contrast, (1 - contrast) * 0.5);
}

export function drawBreak(layer, key, x, y, angle, sx, sy, alpha, time) {
  const wave = Math.max(0, Math.sin(time * 12.5));
  drawShine(layer, key, x, y, angle, sx, sy, alpha, 0.95 + 0.65 * wave, 1 - 0.55 * wave);
}

export function exTint(n) {
  return n.each || n.brk ? 0xfffe77 : n.kind === 'star' || n.star ? 0xffffff : 0xfface1;
}

export function variant(note) {
  if (note.mine && note.brk) return '_break_mine';
  if (note.mine) return '_mine';
  if (note.brk) return '_break';
  return note.each ? '_each' : '';
}

export function shine(time) {
  return 0.15 * (1 - Math.cos((time * 2 * Math.PI) / 0.26667));
}
