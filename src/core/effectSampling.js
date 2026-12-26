import animations from './generated/effects.json' with { type: 'json' };

// All key times use the clip's native 60 Hz frame units. Snap only the tiny
// subtraction errors introduced by converting an absolute song time to a frame.
function snap(frame) {
  if (frame < 0) return frame;
  const nearest = Math.round(frame);
  return Math.abs(nearest - frame) < 1e-8 ? nearest : frame;
}

// A channel is a constant or a short list of [frame, value, inSlope, outSlope].
// Linear segments omit slopes. A null out-slope holds until the next key.
function sample(channel, frame) {
  if (typeof channel === 'number') return channel;
  let left = channel[0];
  if (frame <= left[0]) return left[1];
  for (let i = 1; i < channel.length; i++) {
    const right = channel[i];
    if (frame < right[0]) {
      if (left[3] === null) return left[1];
      const duration = right[0] - left[0], u = (frame - left[0]) / duration;
      const change = right[1] - left[1];
      if (left.length < 4) return left[1] + u * change;
      return left[1] + u * u * (3 - 2 * u) * change
        + u * (1 - u) * duration * ((1 - u) * left[3] - u * (right[2] ?? 0));
    }
    left = right;
  }
  return left[1];
}

const colorByte = (value) => Math.max(0, Math.min(255, Math.round(value * 255)));

// Evaluate each local transform before composing it with its parent. The
// rotating hexagons follow arcs, even when their own world angle is constant.
// Returns [key, x, y, angle, sx, sy, alpha, tint] in 1080px board coordinates.
export function sampleEffectSprite(clip, frame, index, out = []) {
  frame = snap(frame);
  if (!(frame >= 0 && frame < clip.length - 1)) return null;
  const sprite = clip.sprites[index];
  if (!sprite) return null;
  let x = 0, y = 0, angle = 0, scale = 1;
  for (let i = sprite.node; i >= 0; i = clip.nodes[i].parent) {
    const node = clip.nodes[i];
    const turn = sample(node.angle, frame), size = sample(node.scale, frame);
    if (turn && (x || y)) {
      const cos = Math.cos(turn), sin = Math.sin(turn);
      const oldX = x;
      x = oldX * cos - y * sin;
      y = oldX * sin + y * cos;
    }
    x = sample(node.x, frame) + x * size;
    y = sample(node.y, frame) + y * size;
    angle += turn;
    scale *= size;
  }
  const tint = sprite.tint;
  out[0] = sprite.key;
  out[1] = x;
  out[2] = y;
  out[3] = angle;
  out[4] = out[5] = scale;
  out[6] = sample(sprite.alpha ?? clip.alpha, frame);
  if (sprite.enabled != null) out[6] *= sample(sprite.enabled, frame);
  out[7] = typeof tint === 'number' ? tint
    : colorByte(sample(tint[0], frame)) << 16 | colorByte(sample(tint[1], frame)) << 8 | colorByte(sample(tint[2], frame));
  return out;
}

// JudgeCPBreak shares the text fade but steps its renderer on and off.
export function sampleJudge(clip, frame, out = []) {
  frame = snap(frame);
  if (!(frame >= 0 && frame < clip.length - 1)) return null;
  out[0] = sample(clip.scale, frame);
  out[1] = sample(clip.alpha, frame);
  out[2] = sample(clip.shine, frame) * out[1];
  if (out.length > 3) out.length = 3;
  return out;
}

// ParticleSystem.GetCurrentColor returns a Color32, after gradient sampling.
export function sampleHold(frame, out = []) {
  const clip = animations.hold;
  frame = snap(frame);
  if (!(frame >= 0 && frame < clip.length - 1)) return null;
  out[0] = sample(clip.scale, frame);
  out[1] = colorByte(sample(clip.alpha, frame)) / 255;
  if (out.length > 2) out.length = 2;
  return out;
}
