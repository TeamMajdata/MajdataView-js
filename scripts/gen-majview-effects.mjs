#!/usr/bin/env node
// Extract Game's sprite animations and Hold_Effect curves in 1080px board units.
//   node scripts/gen-majview-effects.mjs ../MajdataPlay/Assets
// Only the generated data is used by the player. The texture names correspond to
// skin/atlas.json and scripts/gen-majview-effect-skin.mjs.
import { readFileSync, writeFileSync } from 'node:fs';
import { deepStrictEqual } from 'node:assert';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

const assets = resolve(process.argv[2] ?? '../MajdataPlay/Assets');
const read = (name) => readFileSync(join(assets, name), 'utf8').replaceAll('\r', '');
const prefab = (name) => read('Prefabs/Game/' + name + '.prefab');
const fps = 60;
const radians = Math.PI / 180;
const round = (value) => Number(value.toFixed(9));
const colorByte = (value) => Math.max(0, Math.min(255, Math.round(value * 255)));

function keys(text) {
  const pattern = /time: (\S+)\s+value: (\S+)\s+inSlope: (\S+)\s+outSlope: (\S+)\s+tangentMode: \d+\s+weightedMode: (\d+)\s+inWeight: (\S+)\s+outWeight: (\S+)/g;
  const matches = [...text.matchAll(pattern)];
  if (!matches.length) throw Error('Missing animation keys');
  return matches.map(([, t, v, i, o, mode, wi, wo]) => {
    if (((mode & 1) && Math.abs(wi - 1 / 3) > 1e-6) || ((mode & 2) && Math.abs(wo - 1 / 3) > 1e-6)) {
      throw Error('Unsupported non-default tangent weight at ' + t);
    }
    return { t: Number(t), v: Number(v), i: Number(i), o: Number(o), mode: Number(mode) };
  });
}

// The current clips use cubic Hermite curves with default weights and stepped
// keys for renderer enablement. Snap the serialized float times near a frame.
function sample(points, time, fallback) {
  if (!points?.length) return fallback;
  const index = points.findIndex(({ t }) => t > time + 1e-7);
  if (index === 0) return points[0].v;
  if (index < 0) return points.at(-1).v;
  const a = points[index - 1], b = points[index];
  const duration = b.t - a.t, u = (time - a.t) / duration;
  if (!Number.isFinite(a.o) || !Number.isFinite(b.i)) return a.v;
  return a.v + u * u * (3 - 2 * u) * (b.v - a.v)
    + u * (1 - u) * duration * ((1 - u) * a.o - u * b.i);
}

// Unity's Animator bakes weighted segments at the clip sample rate, even
// with default 1/3 weights. Other segments retain their Hermite tangents.
function channel(points, fallback = 1, unit = 1, rate = fps) {
  if (!points?.length) return round(fallback * unit);
  if (points.every((p) => p.v === points[0].v && !p.i && !p.o)) return round(points[0].v * unit);
  const slope = (s) => Number.isFinite(s) ? round(s * unit / rate) : null;
  const result = [];
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[i + 1];
    const time = a.t * rate;
    const frame = Math.abs(Math.round(time) - time) < 1e-5 ? Math.round(time) : round(time);
    if (b && ((a.mode & 2) || (b.mode & 1))) {
      for (let f = frame; f < Math.round(b.t * rate); f++) {
        const key = [f, round(sample(points, f / rate) * unit)];
        if (f === frame && a.i) key.push(slope(a.i));
        result.push(key);
      }
    } else {
      result.push([frame, round(a.v * unit), slope(a.i), slope(a.o)]);
    }
  }
  return result;
}

function curves(clip) {
  // Unity's editor curves include each scalar component separately. Keep paths
  // literal: some children have a '#' and spaces in their names.
  const section = clip.split('  m_EditorCurves:\n')[1].split('  m_EulerEditorCurves:')[0];
  const paths = new Map();
  for (const chunk of section.split(/^    curve:\n|^  - curve:\n/m).slice(1)) {
    const [, property, path] = chunk.match(/    attribute: (.*)\n    path: (.*)\n/);
    const channels = paths.get(path) ?? {};
    channels[property] = keys(chunk);
    paths.set(path, channels);
  }
  return paths;
}

function vector(text, name) {
  const line = text.match(new RegExp(name + ': \\{([^}]+)\\}'))[1];
  return Object.fromEntries(line.split(', ').map((part) => {
    const [key, value] = part.split(': ');
    return [key, Number(value)];
  }));
}

function hierarchy(name, owner, rootName) {
  const source = prefab(name);
  const objects = new Map(), transforms = new Map(), sprites = new Set();
  for (const block of source.split(/^--- !u!\d+ &/m).slice(1)) {
    const [id, type] = block.split('\n');
    if (type === 'GameObject:') objects.set(id, block.match(/  m_Name: (.*)/)[1]);
    if (type === 'Transform:') transforms.set(id, block);
    if (type === 'SpriteRenderer:') sprites.add(block.match(/m_GameObject: \{fileID: (-?\d+)/)[1]);
  }
  const result = [];
  function visit(id, parent) {
    const block = transforms.get(id);
    const object = block.match(/m_GameObject: \{fileID: (-?\d+)/)[1];
    const path = parent ? [parent.path, objects.get(object)].filter(Boolean).join('/') : '';
    const local = {};
    for (const key of ['m_LocalPosition', 'm_LocalRotation', 'm_LocalScale']) {
      for (const [component, value] of Object.entries(vector(block, key))) local[key + '.' + component] = value;
    }
    // Nested overrides include the 90-degree rotation of PerfectEffect and
    // the zeroed JudgeObject position. The component sets the root origin.
    if (owner) {
      for (const [, target, prop, value] of owner.matchAll(
        /target: \{fileID: (-?\d+), [^\n]+\n +propertyPath: (m_Local[^\n]+)\n +value: (\S+)/g,
      )) {
        if (id === target) local[prop] = Number(value);
      }
    }
    const node = { path, parent, local, sprite: sprites.has(object) };
    result.push(node);
    const children = block.split('  m_Children:')[1].split('  m_Father:')[0];
    for (const [, child] of children.matchAll(/fileID: (-?\d+)/g)) visit(child, node);
  }
  const root = [...transforms].find(([, block]) => rootName
    ? objects.get(block.match(/m_GameObject: \{fileID: (-?\d+)/)[1]) === rootName
    : block.includes('m_Father: {fileID: 0}'));
  visit(root[0], null);
  return result;
}

function animation(clipName, nodes, texture) {
  const clip = read('Animation/' + clipName + '.anim');
  deepStrictEqual(Number(clip.match(/m_SampleRate: (\S+)/)[1]), fps);
  const length = Math.round(Number(clip.match(/m_StopTime: (\S+)/)[1]) * fps);
  const tracks = curves(clip);
  for (const path of tracks.keys()) {
    if (!nodes.some((node) => node.path === path)) throw Error('Unmatched animation path: ' + path);
  }
  const transforms = [], sprites = [];
  for (const { path, parent, local, sprite } of nodes) {
    const props = tracks.get(path) ?? {};
    const get = (key, fallback, unit) => channel(props[key], local[key] ?? fallback, unit);
    const angle = 2 * Math.atan2(local['m_LocalRotation.z'], local['m_LocalRotation.w']);
    // These effects use uniform XY scales. The runtime combines vector keys,
    // including any weight flag present on only one component.
    const sx = props['m_LocalScale.x'], sy = props['m_LocalScale.y'];
    const unweighted = (points) => points?.map(({ t, v, i, o }) => [t, v, i, o]);
    deepStrictEqual(unweighted(sx), unweighted(sy));
    if (!sx) deepStrictEqual(local['m_LocalScale.x'], local['m_LocalScale.y']);
    const scale = sx?.map((p, i) => ({ ...p, mode: p.mode | sy[i].mode }));
    const node = transforms.length;
    transforms.push({
      parent: nodes.indexOf(parent),
      x: parent ? get('m_LocalPosition.x', 0, 100) : 0,
      y: parent ? get('m_LocalPosition.y', 0, -100) : 0,
      angle: get('localEulerAnglesRaw.z', angle / radians, -radians),
      scale: channel(scale, local['m_LocalScale.x']),
    });
    const key = sprite && texture(path);
    if (!key) continue;
    const rgb = ['r', 'g', 'b'].map((c) => get('m_Color.' + c, 1));
    const tint = rgb.every(Number.isFinite)
      ? colorByte(rgb[0]) << 16 | colorByte(rgb[1]) << 8 | colorByte(rgb[2]) : rgb;
    const color = get('m_Color.a', 1), material = get('material._Alpha', 1);
    if (color !== 1 && material !== 1) throw Error('Combined alpha curves at ' + path);
    const entry = { node, key, tint, alpha: color === 1 ? material : color };
    if (props.m_Enabled) entry.enabled = get('m_Enabled', 1);
    sprites.push(entry);
  }

  // Retain one terminal invisible frame. Some source clips run on well
  // after their last sprite has faded or shrunk to zero.
  function visible(frame) {
    return sprites.some(({ node }) => {
      const props = tracks.get(nodes[node].path);
      const get = (k) => sample(props?.[k], frame / fps, 1);
      if (get('m_Enabled') * get('m_Color.a') * get('material._Alpha') <= 0) return false;
      for (let n = nodes[node]; n; n = n.parent) {
        const scale = tracks.get(n.path)?.['m_LocalScale.x'];
        if (!sample(scale, frame / fps, n.local['m_LocalScale.x'])) return false;
      }
      return true;
    });
  }
  let last = length;
  while (last > 0 && !visible(last) && !visible(last - 1)) last--;
  const clipData = { length: last + 1, nodes: transforms, sprites };
  // Tap and Touch reuse the same alpha curve on every sprite.
  const alpha = sprites[0].alpha;
  if (sprites.every((s) => isDeepStrictEqual(s.alpha, alpha))) {
    clipData.alpha = alpha;
    for (const sprite of sprites) delete sprite.alpha;
  }
  return clipData;
}

function holdParticles() {
  const source = prefab('Hold_Effect');
  const scalar = (text, name) => Number(text.split(name + ':')[1].match(/scalar: (\S+)/)[1]);
  const rate = scalar(source, 'rateOverTime');
  const length = Math.round(scalar(source, 'startLifetime') * fps);
  const size = source.split('  SizeModule:')[1];
  const scale = vector(source, 'm_LocalScale').x * scalar(size, 'curve') * 100 / 256;
  const sizes = keys(size.split('maxCurve:')[1].split('minCurve:')[0]);
  const color = source.split('  ColorModule:')[1].split('maxGradient:')[1].split('minGradient:')[0];
  const alpha = Array.from({ length: Number(color.match(/m_NumAlphaKeys: (\d+)/)[1]) }, (_, i) => ({
    t: Number(color.match(new RegExp('atime' + i + ': (\\d+)'))[1]) / 65535,
    v: vector(color, 'key' + i).a,
  }));
  return {
    rate, length: length + 1,
    scale: channel(sizes, 1, scale, length),
    alpha: alpha.map(({ t, v }) => [round(t * length), v]),
  };
}

const tap = prefab('Effects/TapEffect').split('PrefabInstance:');
const instance = (name) => tap.find((block) => block.includes('value: ' + name + '\n'));
const perfect = hierarchy('Effects/PerfectEffect', instance('PerfectEffect'));
const judge = hierarchy('Effects/JudgeText', instance('JudgeText'));
const touch = hierarchy('Effects/TouchJudgeEffect');
// The feedback animator lives under the root, which NoteEffectPool scales by 0.5.
const feedback = hierarchy('../UI/TouchFeedback', null, 'Object');
feedback[0].local['m_LocalScale.x'] = feedback[0].local['m_LocalScale.y'] = 0.5;
const stars = (path) => {
  if (path === 'TouchCircle') return 'toucheff';
  return path.includes('OuterStar2') ? 'toucheffparts_01' : 'toucheffparts_02';
};
const effects = 'NoteEffects/JudgeEffectAnims/';
function label(name) {
  const clip = animation(effects + name, judge, (p) => p);
  const [normal, shine] = clip.sprites;
  const scale = clip.nodes[clip.nodes[normal.node].parent].scale;
  if (name === 'JudgeBreak') deepStrictEqual(normal.alpha, shine.alpha);
  return { length: clip.length, scale, alpha: normal.alpha ?? clip.alpha, shine: shine.enabled };
}

const result = {
  fps,
  hold: holdParticles(),
  tap: animation(effects + 'tapEffect', perfect, () => 'hex'),
  great: animation(effects + 'greatEffect', hierarchy('Effects/GreatEffect', instance('GreatEffect')), (p) => p && 'hex_great'),
  good: animation(effects + 'goodEffect', hierarchy('Effects/GoodEffect', instance('GoodEffect')), (p) => p && 'hex_good'),
  judge: label('JudgePerfect'),
  judgeBreak: label('JudgeBreak'),
  touch: animation('TouchEffects/touchPerfect', touch, stars),
  touchTint: {},
  feedback: animation('UI/TouchFeedbackAnim', feedback, () => 'feedback_circle'),
  fire: animation('NoteEffects/FireworkAnims/fire', hierarchy('Firework'), (p) => p === 'Firework' ? 'firework_new' : 'colorball'),
};

// Break only changes the sprite and Touch grades only change the tint. Avoid
// shipping duplicate curves and fail on regeneration if the source diverges.
for (const name of ['breakEffect', 'breakGrEffect', 'breakGdEffect']) {
  deepStrictEqual(animation(effects + name, perfect, () => 'hex'), result.tap);
}
for (const name of ['Great', 'Good']) {
  const clip = animation('TouchEffects/touch' + name, touch, stars);
  const tint = clip.sprites[0].tint;
  deepStrictEqual(clip, { ...result.touch, sprites: result.touch.sprites.map((s) => ({ ...s, tint })) });
  result.touchTint[name.toLowerCase()] = tint;
}
writeFileSync(new URL('../src/core/generated/effects.json', import.meta.url), JSON.stringify(result) + '\n');
for (const [name, clip] of Object.entries(result)) {
  if (clip.length) console.log(name, clip.length + ' frames');
}
