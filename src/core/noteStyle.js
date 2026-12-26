// Play 默认的 NoteAppearRate：音符从判定盘中心出现后放大到原尺寸的速度
export const NOTE_APPEAR_RATE = 0.265;

export function shine(time) {
  return 0.15 * (1 - Math.cos((time * 2 * Math.PI) / 0.26667));
}
export function exTint(n) {
  return n.each || n.brk ? 0xfffe77 : n.kind === 'star' ? 0xacfbff : 0xfface1;
}

export function variant(note) {
  if (note.mine && note.brk) return '_break_mine';
  if (note.mine) return '_mine';
  if (note.brk) return '_break';
  return note.each ? '_each' : '';
}
