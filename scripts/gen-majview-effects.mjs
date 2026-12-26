#!/usr/bin/env node
// Sample Game's sprite animations and Hold_Effect particles in 1080px board units.
//   node scripts/gen-majview-effects.mjs ../MajdataPlay/Assets
// Only the generated data is used by the player. The texture names correspond to
// skin/atlas.json and scripts/gen-majview-effect-skin.mjs.
import { readFileSync, writeFileSync } from 'node:fs';
import { deepStrictEqual } from 'node:assert';
import { join, resolve } from 'node:path';

const assets = resolve(process.argv[2] ?? '../MajdataPlay/Assets');
const read = (name) => readFileSync(join(assets, name), 'utf8').replaceAll('\r', '');
const prefab = (name) => read('Prefabs/Game/' + name + '.prefab');
const fps = 60;
const radians = Math.PI / 180;
const round = (value) => Number(value.toFixed(4));
const colorByte = (value) => Math.max(0, Math.min(255, Math.round(value * 255)));

function keys(text) {
  return [...text.matchAll(/time: (\S+)\s+value: (\S+)\s+inSlope: (\S+)\s+outSlope: (\S+)/g)]
    .map(([, t, v, i, o]) => ({ t: Number(t), v: Number(v), i: Number(i), o: Number(o) }));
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
  if (a.o === undefined) return a.v + u * (b.v - a.v);
  if (!Number.isFinite(a.o) || !Number.isFinite(b.i)) return a.v;
  return a.v + u * u * (3 - 2 * u) * (b.v - a.v)
    + u * (1 - u) * duration * ((1 - u) * a.o - u * b.i);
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
  const length = Math.round(Number(clip.match(/m_StopTime: (\S+)/)[1]) * fps);
  const tracks = curves(clip);
  for (const path of tracks.keys()) {
    if (!nodes.some((node) => node.path === path)) throw Error('Unmatched animation path: ' + path);
  }
  // Keep invisible endpoints and stable sprite indices for sub-frame sampling.
  const frames = Array.from({ length: length + 1 }, (_, frame) => {
    const output = [];
    for (const node of nodes) {
      const { path, parent, local } = node;
      const get = (key, fallback = 1) => sample(tracks.get(path)?.[key], frame / fps, local[key] ?? fallback);
      const angle = 2 * Math.atan2(local['m_LocalRotation.z'], local['m_LocalRotation.w']);
      const cos = Math.cos(parent?.angle ?? 0), sin = Math.sin(parent?.angle ?? 0);
      const x = parent ? get('m_LocalPosition.x') * parent.sx : 0;
      const y = parent ? get('m_LocalPosition.y') * parent.sy : 0;
      node.x = (parent?.x ?? 0) + x * cos - y * sin;
      node.y = (parent?.y ?? 0) + x * sin + y * cos;
      node.angle = (parent?.angle ?? 0) + get('localEulerAnglesRaw.z', angle / radians) * radians;
      node.sx = (parent?.sx ?? 1) * get('m_LocalScale.x');
      node.sy = (parent?.sy ?? 1) * get('m_LocalScale.y');
      if (!node.sprite) continue;
      const key = texture(path);
      if (!key) continue;
      const alpha = get('m_Enabled') * get('m_Color.a') * get('material._Alpha');
      const tint = colorByte(get('m_Color.r')) << 16 | colorByte(get('m_Color.g')) << 8 | colorByte(get('m_Color.b'));
      output.push([key, ...[node.x * 100, -node.y * 100, -node.angle, node.sx, node.sy, alpha].map(round), tint]);
    }
    return output;
  });
  const visible = (frame) => frame.some(([, , , , sx, sy, alpha]) => sx && sy && alpha > 0);
  while (frames.length > 1 && !visible(frames.at(-1)) && !visible(frames.at(-2))) frames.pop();
  return frames;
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
  const frames = Array.from({ length: length + 1 }, (_, i) => [
    round(scale * sample(sizes, i / length)),
    round(sample(alpha, i / length)),
  ]);
  return { rate, frames };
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
const label = (name) => animation(effects + name, judge, (p) => p)
  .map(([normal, shine]) => [normal[4], normal[6], shine[6]]);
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
  const frames = animation('TouchEffects/touch' + name, touch, stars);
  const tint = frames[0][0][7];
  deepStrictEqual(frames, result.touch.map((frame) => frame.map((entry) => [...entry.slice(0, 7), tint])));
  result.touchTint[name.toLowerCase()] = tint;
}
writeFileSync(new URL('../src/core/generated/effects.json', import.meta.url), JSON.stringify(result) + '\n');
for (const [name, frames] of Object.entries(result)) {
  if (Array.isArray(frames)) console.log(name, frames.length + ' frames');
}
