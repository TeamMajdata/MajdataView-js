import { Container } from 'pixi.js';
import { drawHoldEffect, drawJudgement, heldAt } from './effects.js';
import { clamp, sensorPoint } from './geometry.js';
import { drawBreak, variant } from './noteStyle.js';
import { firstSample, sensorId } from './replay';
import { createSpriteMesh, setSpriteFrame } from './spriteMaterial.js';
import { gameFrameRate, judgementTime, touchDuration, upperBound } from './timeline.js';

const f32 = Math.fround;
const headIgnore = f32(15 * f32(1 / 60));
const tailIgnore = f32(12 * f32(1 / 60));

// TouchDrop and TouchHoldDrop start with stationary translucent fans. Only the
// fans fade in. The central point and multiple-touch borders start fully opaque.
export function touchPose(elapsed, speed) {
  const duration = touchDuration(Math.abs(speed));
  if (elapsed <= -duration) return null;
  const move = f32(f32(0.8) * duration);
  if (elapsed <= -move) return { radius: 52.6, alpha: clamp((duration + elapsed) / f32(f32(0.2) * duration)) };
  if (elapsed >= 0) return { radius: 22.6, alpha: 1 };
  const t = f32(f32(elapsed * f32(0.43)) / move);
  const distance = (f32(0.42) - f32(Math.exp(f32(8 * t - f32(0.85))))) * 0.75;
  return { radius: 22.6 + 100 * clamp(distance, 0, 0.3), alpha: 1 };
}

function fanKey(skin, note, style, i) {
  if (note.kind === 'touch') {
    if (style === '_each') return 'toucheach_01';
    return style ? 'touch' + style : 'touch_01';
  }
  if (note.mine) {
    if (note.brk && skin['touchhold_break_mine_' + i]) return 'touchhold_break_mine_' + i;
    if (skin['touchhold_mine_' + i]) return 'touchhold_mine_' + i;
  }
  if (note.brk && skin['touchhold_break_' + i]) return 'touchhold_break_' + i;
  if (skin['touchhold_' + i]) return 'touchhold_' + i;
  // Older View skins number the four fans in prefab child order.
  return 'touchhold_0' + (note.brk ? i + 1 : 4 - i);
}

function pointKey(note) {
  if (note.mine) return note.brk ? 'touch_break_point_mine' : 'touch_point_mine';
  if (note.brk) return 'touch_break_point';
  return note.each ? 'toucheachpoint' : 'touchpoint';
}

function holdBorderKey(skin, note, released) {
  if (released && skin.touchhold_off) return 'touchhold_off';
  if (note.mine) {
    if (note.brk && skin.touchhold_break_mine_border) return 'touchhold_break_mine_border';
    if (skin.touchhold_mine_border) return 'touchhold_mine_border';
    if (skin.touchhold_break_mine) return 'touchhold_break_mine';
  }
  if (note.brk && skin.touchhold_break_border) return 'touchhold_break_border';
  return skin.touchhold_border ? 'touchhold_border' : 'touchholdborder';
}

function stackKey(note, number) {
  if (note.brk) return 'touch_break_border_' + number;
  return (note.each ? 'toucheachborder_0' : 'touchborder_0') + number;
}

// TouchBorder.Remove always removes the first registration, even when a
// faster note overtakes a long hold. Reconstruct that FIFO once per chart.
// Unregister runs in OnPreUpdate, before either pool registers new fans.
export function buildTouchStacks(entries) {
  const bySensor = new Map();
  for (const { n, index, registered } of entries) {
    if (registered == null) continue;
    const id = sensorId(n.area, n.lane);
    if (!bySensor.has(id)) bySensor.set(id, []);
    const changes = bySensor.get(id);
    const end = judgementTime(n);
    changes.push({ time: end, phase: 0, index });
    if (registered < end)
      changes.push({ time: registered, phase: n.kind === 'touch' ? 1 : 2, index, n });
  }
  const stacks = new Map();
  for (const [id, changes] of bySensor) {
    changes.sort((a, b) => a.time - b.time || a.phase - b.phase || a.index - b.index);
    const queue = [], states = [];
    let head = 0;
    for (const { time, n } of changes) {
      if (n) queue.push(n);
      else if (head < queue.length) head++;
      const second = queue[head + 1] && stackKey(queue[head + 1], 2);
      const third = queue[head + 2] && stackKey(queue[head + 2], 3);
      const previous = states.at(-1);
      if (previous?.second !== second || previous?.third !== third) states.push({ time, second, third });
    }
    if (states.length) stacks.set(id, states);
  }
  return stacks;
}

const changeTime = (change) => change.time;
export function drawTouchBorders(board, slots, time) {
  const scale = board.settings.TouchScale ?? 1;
  for (const [id, { point, start, headGrade }] of slots) {
    const states = board.touchStacks.get(id);
    if (states) {
      const state = states[upperBound(states, time, changeTime) - 1];
      if (state?.second) board.touchBorders.draw(state.second, point.x, point.y, 0, scale);
      if (state?.third) board.touchBorders.draw(state.third, point.x, point.y, 0, scale);
    }
    if (start != null) drawHoldEffect(board.effects, point, time, headGrade);
  }
}

// The body switches the fans to the default material and chooses the on/off
// border at the first checked frame. A short hold never enters this phase.
function bodyStarted(note, time, fps) {
  if (!fps) return note.end > note.time + 27 / 60 && time >= note.time + 15 / 60;
  const target = f32(note.time), length = f32(note.end - note.time);
  if (length <= f32(headIgnore + tailIgnore)) return false;
  const start = f32(target + headIgnore);
  const first = firstSample(start, fps, (at) => at >= start);
  return time >= first && f32(first) <= f32(f32(target + length) - tailIgnore);
}

export function drawTouch(board, note, time, slots, entry) {
  const p = sensorPoint(note.area, note.lane);
  if (time >= judgementTime(note)) {
    drawJudgement(board, note, p, time, entry);
    return;
  }
  const hold = note.kind === 'touchHold';
  const held = hold && heldAt(note, time);
  const elapsed = f32(f32(time) - f32(note.time));
  const pose = touchPose(elapsed, f32(f32(board.settings.TouchSpeed / 10) * f32(note.speed)));
  if (!pose && !held) return;
  const id = sensorId(note.area, note.lane);
  let slot = slots.get(id);
  if (!slot) {
    slot = { point: p };
    slots.set(id, slot);
  }
  // One HoldEffectDisplayer per sensor. Later holds don't restart a running
  // ripple. At high HS an early press can precede the appearance of the fans.
  if (held) {
    const start = note.judgement?.headTime ?? note.time;
    if (slot.start == null || start <= slot.start) {
      slot.start = start;
      slot.headGrade = note.judgement?.headGrade;
    }
  }
  if (!pose) return;
  const fps = gameFrameRate(board.chart);
  // A mine skips BodyCheck. Only MineHeadCheck can change its fan material,
  // and autoplay can judge its head before that check ever runs.
  const body = hold && (note.mine ? held : bodyStarted(note, time, fps));
  const scale = board.settings.TouchScale ?? 1;
  const radius = pose.radius * scale;
  const style = variant(note);
  // The prefab assigns progressively smaller sort orders to fans 0..3.
  for (let i = 3; i >= 0; i--) {
    const angle = (hold ? Math.PI / 4 : 0) + i * Math.PI / 2;
    const key = fanKey(board.skin, note, style, i);
    const x = p.x + Math.sin(angle) * radius, y = p.y - Math.cos(angle) * radius;
    if (note.brk && !body) drawBreak(board.touches, key, x, y, angle + Math.PI, scale, scale, pose.alpha, time);
    else board.touches.draw(key, x, y, angle + Math.PI, scale, scale, pose.alpha);
  }
  board.touches.draw(pointKey(note), p.x, p.y, 0, scale);
  if (elapsed < 0) return;
  if (!hold) {
    board.touches.draw('touchjust', p.x, p.y, 0, scale);
  } else {
    const length = f32(note.end - note.time);
    const progress = length > 0 ? clamp(f32(1 - f32(f32(length - elapsed) / length))) : 1;
    board.holdBorders.draw(holdBorderKey(board.skin, note, body && !held), p.x, p.y, progress, scale);
  }
}

// Game's TouchHoldMask.mat uses RadialMask.shader in clockwise mode. The
// angular origin is the untrimmed sprite centre. Pixi's textures use PMA,
// so the mask attenuates both the sample colour and its alpha.
const gl = {
  name: 'touch-hold',
  fragment: {
    header: `
      uniform sampler2D uTexture;
      uniform vec4 uAtlas;
      uniform vec4 uLocal;
      uniform vec4 uShape;
    `,
    main: `
      vec4 texel = texture(uTexture, uAtlas.xy + vUV * uAtlas.zw);
      vec2 p = (uLocal.xy + vUV * uLocal.zw - 0.5) * uShape.xy;
      float angle = fract(atan(p.x, -p.y) / 6.28318530718);
      float end = uShape.z * (1.0 + uShape.w);
      outColor = texel * (1.0 - smoothstep(end - uShape.w, end, angle));
    `,
  },
};
const gpu = {
  name: 'touch-hold',
  fragment: {
    header: `
      struct NoteUniforms { uAtlas: vec4<f32>, uLocal: vec4<f32>, uShape: vec4<f32> }
      @group(2) @binding(0) var uTexture: texture_2d<f32>;
      @group(2) @binding(1) var uSampler: sampler;
      @group(2) @binding(2) var<uniform> noteUniforms: NoteUniforms;
    `,
    main: `
      let atlas = noteUniforms.uAtlas;
      let local = noteUniforms.uLocal;
      let shape = noteUniforms.uShape;
      let texel = textureSample(uTexture, uSampler, atlas.xy + vUV * atlas.zw);
      let p = (local.xy + vUV * local.zw - vec2<f32>(0.5)) * shape.xy;
      let angle = fract(atan2(p.x, -p.y) / 6.28318530718);
      let end = shape.z * (1.0 + shape.w);
      outColor = texel * (1.0 - smoothstep(end - shape.w, end, angle));
    `,
  },
};

export class TouchHoldBorders {
  constructor(parent, skin) {
    this.skin = skin;
    this.container = new Container();
    parent.addChild(this.container);
    this.used = 0;
    this.lastUsed = 0;
  }
  draw(key, x, y, progress, scale = 1) {
    const texture = this.skin[key];
    if (!texture || progress <= 0) return;
    let mesh = this.container.children[this.used++];
    if (!mesh) {
      mesh = createSpriteMesh(texture, gl, gpu, {
        uShape: { type: 'vec4<f32>', value: new Float32Array([0, 0, 0, 0.005]) },
      });
      this.container.addChild(mesh);
    }
    const shape = mesh.shader.resources.noteUniforms.uniforms.uShape;
    shape[0] = texture.orig.width;
    shape[1] = texture.orig.height;
    shape[2] = progress;
    setSpriteFrame(mesh, texture, x, y, 0, scale, scale);
    mesh.visible = true;
  }
  finish() {
    for (let i = this.used; i < this.lastUsed; i++) this.container.children[i].visible = false;
    this.lastUsed = this.used;
    this.used = 0;
  }
}
