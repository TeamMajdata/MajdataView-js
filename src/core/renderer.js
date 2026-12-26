import { Application, Assets, Container, Graphics, Mesh, MeshGeometry, Rectangle, Sprite, Texture } from 'pixi.js';
import animations from './generated/effects.json' with { type: 'json' };
import { addJudgeFallbacks, drawHoldEffect, drawJudgement, heldAt } from './effects.js';
import { createHanabiRays } from './hanabi.js';
import { drawReplayInputs, replayFeedback } from './replayFeedback.js';
import { clamp, laneAngle, lanePoint, sensorPoint } from './geometry.js';
import { displayIndex, hanabiTimeline, holdSpan, lowerBound, upperBound, touchDuration, scoreTimeline, scoreAt } from './timeline.js';
import {
  guideAlpha, guidePose, hiddenArrows, slideFadeIn, slideProgress,
  slideResultAlpha, slideResultBrightness, slideResultTexture, starSpin,
} from './slideMotion.js';

async function loadSkin(skinBase) {
  const base = new URL(skinBase, document.baseURI);
  const response = await fetch(new URL('atlas.json', base));
  if (!response.ok) throw Error('Could not load the note skin');
  const { pages, sprites, rings } = await response.json();
  const sheets = await Promise.all(
    Array.from({ length: pages }, (_, i) => Assets.load(new URL('atlas-' + i + '.webp', base).href)),
  );
  const skin = Object.fromEntries(
    Object.entries(sprites).map(([key, [i, x, y, w, h, ow, oh, left, top]]) => [
      key,
      new Texture({
        source: sheets[i].source,
        frame: new Rectangle(x, y, w, h),
        orig: new Rectangle(0, 0, ow, oh),
        trim: new Rectangle(left, top, w, h),
      }),
    ]),
  );
  // 星星的引导线（Play 的 NoteGuideSkins/Slide.png）和普通引导线同尺寸同形状，共用一份裁切
  if (skin.starline && !rings.starline) rings.starline = rings.normal;
  skin.rings = Object.fromEntries(Object.entries(rings).map(([key, rects]) => {
    const { width, height } = skin[key].orig;
    const positions = [], uvs = [], indices = [];
    for (const [l, t, r, b] of rects) {
      const i = positions.length / 2;
      for (const [x, y] of [[l, t], [r, t], [r, b], [l, b]]) {
        positions.push(x - width / 2, y - height / 2);
        uvs.push(x / width, y / height);
      }
      indices.push(i, i + 1, i + 2, i, i + 2, i + 3);
    }
    const geometry = new MeshGeometry({
      positions: new Float32Array(positions),
      uvs: new Float32Array(uvs),
      indices: new Uint32Array(indices),
    });
    geometry.batchMode = 'batch';
    return [key, geometry];
  }));
  return skin;
}

// Play 默认的 NoteAppearRate：音符从判定盘中心出现后放大到原尺寸的速度
export const NOTE_APPEAR_RATE = 0.265;

function shine(time) {
  return 0.15 * (1 - Math.cos((time * 2 * Math.PI) / 0.26667));
}
function exTint(n) {
  return n.each || n.brk ? 0xfffe77 : n.kind === 'star' ? 0xacfbff : 0xfface1;
}

function variant(note) {
  if (note.mine && note.brk) return '_break_mine';
  if (note.mine) return '_mine';
  if (note.brk) return '_break';
  return note.each ? '_each' : '';
}

// Layers retain their sprites across frames. Changing the time also reconstructs
// active holds and slides when the user seeks backwards or into a long note.
class Layer {
  constructor(parent, skin, geometries) {
    this.geometries = geometries;
    this.skin = skin;
    this.container = new Container();
    parent.addChild(this.container);
    this.used = 0;
    // 上一帧用了多少个精灵（诊断用）
    this.lastUsed = 0;
  }
  draw(key, x, y, rotation = 0, sx = 1, sy = sx, alpha = 1, tint = 0xffffff, blend = 'normal') {
    const texture = this.skin[key];
    if (!texture || alpha <= 0) return;
    let sprite = this.container.children[this.used++];
    if (!sprite) {
      if (this.geometries) sprite = new Mesh({ geometry: this.geometries[key], texture });
      else {
        sprite = new Sprite();
        sprite.anchor.set(0.5);
      }
      this.container.addChild(sprite);
    }
    if (sprite.mask) {
      sprite.progressMask.visible = false;
      sprite.mask = null;
    }
    sprite.tint = tint;
    sprite.blendMode = blend;
    if (this.geometries) sprite.geometry = this.geometries[key];
    sprite.texture = texture;
    sprite.position.set(x, y);
    sprite.scale.set(sx, sy);
    sprite.rotation = rotation;
    sprite.alpha = alpha;
    sprite.visible = true;
    return sprite;
  }
  finish() {
    for (let i = this.used; i < this.container.children.length; i++)
      this.container.children[i].visible = false;
    this.lastUsed = this.used;
    this.used = 0;
  }
}

// 判定盘设计尺寸是 1080，再高的分辨率看不出区别
const MAX_PIXELS = 1440;

const COUNTER_KINDS = ['Tap', 'Hold', 'Slide', 'Touch', 'Break'];

/**
 * 物量统计：每行一个名称和一个数值。行只在第一次建出来，之后只改数值的文字，
 * 免得每打一个音符都重建 DOM
 */
function writeCounter(element, rows) {
  if (element.childElementCount !== rows.length * 2) {
    element.replaceChildren(...rows.flatMap(([name]) => {
      const label = document.createElement('span');
      label.textContent = name;
      return [label, document.createElement('strong')];
    }));
  }
  rows.forEach(([, value], i) => {
    const cell = element.children[i * 2 + 1];
    if (cell.textContent !== value) cell.textContent = value;
  });
}

export class Board {
  static async create(host, preference, skinBase, ui = {}) {
    const options = {
      backgroundAlpha: 0,
      // 画的全是贴图，边缘靠贴图自带的透明过渡，不需要 MSAA；手机上省不少填充开销
      antialias: false,
      autoStart: false,
      width: 540,
      height: 540,
      resolution: Math.min(devicePixelRatio, 2),
      autoDensity: true,
    };
    const app = new Application();
    try {
      await app.init({ ...options, preference: preference === 'webgpu' ? ['webgpu', 'webgl'] : ['webgl'] });
    } catch (error) {
      if (preference !== 'webgpu') throw error;
      // A browser may expose an adapter but fail to initialize the WebGPU device.
      await app.init({ ...options, preference: ['webgl'] });
    }
    try {
      return new Board(app, host, addHoldSlices(await loadSkin(skinBase)), ui);
    } catch (error) {
      app.destroy(true, { children: true });
      throw error;
    }
  }
  constructor(app, host, skin, ui = {}) {
    this.app = app;
    host.append(app.canvas);
    this.root = new Container();
    app.stage.addChild(this.root);
    // 层级和 Play 的 NoteHelper.Sorting.NoteLayer 一致（从后往前）：
    // Slide 轨道 → Slide 星星 → Slide 完成特效 → Tap 引导线 → Tap/Hold → TouchHold 边框 → Touch
    this.base = new Layer(this.root, skin, skin.rings);
    this.trails = new Layer(this.root, skin);
    this.stars = new Layer(this.root, skin);
    this.slideOk = new Layer(this.root, skin);
    this.lines = new Layer(this.root, skin, skin.rings);
    this.notes = new Layer(this.root, skin);
    this.holdBorders = new Layer(this.root, skin);
    this.touches = new Layer(this.root, skin);
    this.effects = new Layer(this.root, skin);
    this.judges = new Layer(this.root, skin);
    addJudgeFallbacks(skin, (canvas) => {
      const { source } = Texture.from(canvas, true);
      return (y, height) => new Texture({ source, frame: new Rectangle(0, y, canvas.width, height) });
    });
    this.layers = [this.base, this.trails, this.stars, this.slideOk, this.lines, this.notes, this.holdBorders, this.touches, this.effects, this.judges];
    this.visible = [];
    this.fireLayer = new Container();
    this.root.addChildAt(this.fireLayer, 1);
    this.rays = createHanabiRays(skin.firework_new);
    this.fireLayer.addChild(this.rays);
    this.glows = new Layer(this.fireLayer, skin);
    this.skin = skin;
    // 连击数和物量统计显示在页面上（可选）
    this.combo = ui.combo ?? null;
    this.comboValue = ui.comboValue ?? null;
    this.counter = ui.counter ?? null;
    this.summary = ui.summary ?? null;
    this.maskLayer = new Container();
    this.root.addChild(this.maskLayer);
    this.chart = null;
    this.lastTime = 0;
    // 帧率诊断（由 MajView 在开发期打开）：打开后每帧记录分段耗时与精灵数
    this.profile = false;
    this.stats = null;
    this.resize = new ResizeObserver(() => {
      const width = Math.max(1, Math.round(host.clientWidth));
      const height = Math.max(1, Math.round(host.clientHeight));
      // 判定盘永远是正方形：取短边，居中放进宿主。
      // 全屏时宿主是整块屏幕（不是正方形），画布要自己定位。
      const size = Math.min(width, height);
      // 画布实际像素不超过 MAX_PIXELS：大屏 + 高分屏时贴图（最大 1080）再放大也没有更多细节
      app.renderer.resize(size, size, Math.min(devicePixelRatio, 2, Math.max(1, MAX_PIXELS / size)));
      app.canvas.style.width = size + 'px';
      app.canvas.style.height = size + 'px';
      app.canvas.style.left = Math.round((width - size) / 2) + 'px';
      app.canvas.style.top = Math.round((height - size) / 2) + 'px';
      this.root.position.set(size / 2);
      this.root.scale.set(size / 1080);
      this.render(this.lastTime);
    });
    this.resize.observe(host);
    host.dataset.renderer = app.renderer.name;
    /** 隐藏所有音符（编辑器里的开关 / 按住 Alt） */
    this.hideNotes = false;
  }
  setChart(chart, settings) {
    this.chart = chart;
    this.settings = settings;
    this.index = displayIndex(chart.notes, settings);
    this.fires = hanabiTimeline(chart.notes);
    this.scores = scoreTimeline(chart.notes);
    this.feedback = chart.replay ? replayFeedback(chart.replay, chart.notes) : null;
    this.lastCount = -1;
  }
  /** 打开/关闭逐帧诊断（开发期用） */
  setProfiling(on) {
    this.profile = Boolean(on);
    this.stats = null;
  }
  render(time) {
    this.lastTime = time;
    const profile = this.profile;
    const t0 = profile ? performance.now() : 0;
    this.base.draw('outline', 0, 0);
    this.drawHanabi(time);
    let visibleNotes = 0;
    if (this.chart) {
      const slots = new Map();
      const visible = this.visible;
      visible.length = 0;
      // 隐藏音符：只跳过绘制，连击数/物量照常更新
      if (!this.hideNotes) {
        for (let i = lowerBound(this.index, time, (e) => e.latest); i < this.index.length; i++) {
          const e = this.index[i];
          if (e.from > time) break;
          if (e.to >= time) visible.push(e);
        }
      }
      visibleNotes = visible.length;
      // Play 里同一层先出现的 note 在前面（SortOrder 递减），所以从后出现的开始画。
      // Slide 跟着 Play 的 SlideSortOrder：Modern（默认）同样是旧的在上；Classic 是新的在上，单独按出现顺序画
      const classic = this.settings.SlideClassic;
      for (let i = visible.length - 1; i >= 0; i--) {
        const e = visible[i];
        const n = e.n;
        if (n.kind === 'slide') {
          if (!classic) this.slide(n, time, e.speed);
        } else if (n.kind.startsWith('touch')) this.touch(n, time, slots, e);
        else this.laneNote(n, time, e.speed, e);
      }
      if (classic) for (const e of visible) if (e.n.kind === 'slide') this.slide(e.n, time, e.speed);
      if (this.feedback && !this.hideNotes) drawReplayInputs(this.effects, this.feedback, time);
      const count = upperBound(this.scores, time, (entry) => entry.time);
      const combo = this.scores[count - 1]?.score.combo ?? 0;
      if (this.combo) this.combo.hidden = !this.settings.Combo || combo === 0;
      if (count !== this.lastCount) {
        const { counts, totals, classic, deluxe, dxScore } = scoreAt(this.scores, count);
        if (this.comboValue) this.comboValue.textContent = combo ? String(combo) : '';
        if (this.counter) writeCounter(this.counter, COUNTER_KINDS.map((name, i) => [name, counts[i] + '/' + totals[i]]));
        if (this.summary) writeCounter(this.summary, [
          ['All', count + '/' + this.scores.length],
          ['FiNALE', (Math.floor(classic * 100) / 100).toFixed(2) + '%'],
          ['DELUXE', (Math.floor(deluxe * 10000) / 10000).toFixed(4) + '%'],
          ...(this.chart.replay ? [['DX Score', String(dxScore)]] : []),
        ]);
        this.lastCount = count;
      }
    }
    const t1 = profile ? performance.now() : 0;
    for (const layer of this.layers) layer.finish();
    this.app.render();
    if (profile) {
      const t2 = performance.now();
      let sprites = this.glows.lastUsed;
      for (const layer of this.layers) sprites += layer.lastUsed;
      this.stats = {
        notes: visibleNotes,
        sprites,
        scene: t1 - t0,
        present: t2 - t1,
        total: t2 - t0,
      };
    }
  }
  laneNote(n, time, speed, entry) {
    const elapsed = time - n.time,
      angle = laneAngle(n.lane);
    if (time >= (n.judgement?.time ?? n.end)) {
      drawJudgement(this, n, lanePoint(n.lane), time, entry);
      return;
    }
    // Play TapDrop / HoldDrop：destScale = 距离 × NoteAppearRate + (1 − NoteAppearRate × 1.225)，距离以 100px 为 1 个单位
    // A hold with a negative HS is drawn forwards, so it fades in from the center with |speed|;
    // a tap keeps the signed speed and comes from outside the ring.
    const scroll = n.kind === 'hold' ? Math.abs(speed) : speed;
    const dist = 480 + elapsed * scroll * 100,
      scale = clamp((dist / 100) * NOTE_APPEAR_RATE + 1 - NOTE_APPEAR_RATE * 1.225);
    if (!scale) return;
    // HoldDrop.OnUpdate keeps the body between the head and the tail distance, with the head
    // stopped at the judgment ring; a tap keeps running (a negative HS brings it from outside).
    const span = n.kind === 'hold' ? holdSpan(time, n, speed) : null;
    if (span && time > n.end) {
      // A short hold can still be waiting for its head judgment after the tail arrives.
      span.head = span.tail;
      span.size = 140;
    }
    const r = span ? span.head : Math.max(122.5, dist),
      p = lanePoint(n.lane, r),
      style = variant(n);
    if (scale > 0.3) {
      // Play SkinManager：星星的引导线是蓝色的 Slide 线，each / break 和 tap 一样
      const line = n.mine ? 'mine' : n.brk ? 'break' : n.each ? 'each' : n.kind === 'star' ? 'starline' : 'normal';
      this.lines.draw(line, 0, 0, angle, r / 480);
      if (n.link)
        this.lines.draw('eachline' + n.link.length, 0, 0, ((n.link.lane - 1) * Math.PI) / 4, r / 480);
    }
    if (n.kind === 'hold') {
      const t = span.tail;
      const mid = lanePoint(n.lane, (r + t) / 2),
        // HoldDrop sizes the sliced body as `distance - holdDistance + 1.4`; a hold with a
        // negative HS is drawn forwards, so the size is always positive here.
        length = span.size;
      const held = heldAt(n, time);
      const body = !n.mine && time >= n.time + 6 / 60 && n.end > n.time + 18 / 60;
      const base = 'hold' + style;
      const state = held ? base + '_on' : 'hold_off';
      const key = body && this.skin.holdSlices[state] ? state : base;
      const drawBody = (key, tint = 0xffffff, alpha = 1, blend = 'normal') => {
        // Keep end caps round while the distance between head and tail changes.
        const parts = this.skin.holdSlices[key];
        if (!parts) return;
        const cap = Math.min(58, length / 2),
          middle = (length - 2 * cap) * scale;
        const point = (offset) => lanePoint(n.lane, (r + t) / 2 + offset);
        const headPoint = point((middle + cap * scale) / 2),
          footPoint = point(-(middle + cap * scale) / 2);
        this.notes.draw(key + 'Top', headPoint.x, headPoint.y, angle, scale, (scale * cap) / 58, alpha, tint, blend);
        this.notes.draw(key + 'Middle', mid.x, mid.y, angle, scale, middle / parts.middle, alpha, tint, blend);
        this.notes.draw(key + 'Bottom', footPoint.x, footPoint.y, angle, scale, (scale * cap) / 58, alpha, tint, blend);
      };
      // HoldShineShader uses _Time.x (seconds / 20) and the absolute sine,
      // whereas an unpressed break keeps its regular shine.
      const brightness = body && held ? 0.95 + Math.abs(Math.sin(time * 12.5)) * 0.5 : 1;
      drawBody(key, Math.round(Math.min(1, brightness) * 255) * 0x010101);
      if (brightness > 1) drawBody(key, 0xffffff, brightness - 1, 'add');
      else if (!body && n.brk) drawBody(key, 0xffffff, shine(elapsed), 'add');
      if (n.ex) drawBody('hold_ex', exTint(n));
      if (span.endVisible) {
        const end = lanePoint(n.lane, t - 1.75);
        this.notes.draw(
          n.mine ? 'hold_mine_end' : n.brk ? 'hold_break_end' : n.each ? 'hold_each_end' : 'hold_end',
          end.x,
          end.y,
          angle,
          scale,
        );
      }
      if (held) drawHoldEffect(this.effects, p, elapsed, n.judgement?.headGrade);
      return;
    }
    const star = n.kind === 'star' || n.star;
    const key = star ? 'star' : 'tap';
    const suffix = n.double
      ? style === '_break_mine'
        ? '_break_double_mine'
        : style === '_mine'
          ? '_double_mine'
          : style + '_double'
      : style;
    const rotation = angle + (n.kind === 'star' || n.rotate ? starSpin(n, elapsed, speed, NOTE_APPEAR_RATE) : 0);
    this.notes.draw(key + suffix, p.x, p.y, rotation, scale);
    if (n.brk)
      this.notes.draw(key + suffix, p.x, p.y, rotation, scale, scale, shine(elapsed), 0xffffff, 'add');
    if (n.ex)
      this.notes.draw(
        key + (n.double ? '_ex_double' : '_ex'),
        p.x,
        p.y,
        rotation,
        scale,
        scale,
        1,
        exTint(n),
      );
  }
  touch(n, time, slots, entry) {
    const p = sensorPoint(n.area, n.lane),
      elapsed = time - n.time;
    if (time >= (n.judgement?.time ?? n.end)) {
      drawJudgement(this, n, p, time, entry);
      return;
    }
    const duration = touchDuration((this.settings.TouchSpeed / 10) * Math.abs(n.speed));
    const alpha = Number.isFinite(duration) ? clamp((duration + elapsed) / (0.2 * duration)) : 1;
    if (!alpha) return;
    // Play TouchDrop：扇叶距离 0.226 + clamp((0.42 − e^(8·0.43·t/移动时长 − 0.85)) × 0.75, 0, 0.30)，移动时长 = 0.8 × 总时长
    const gap = 22.6 + 100 * clamp((0.42 - Math.exp((8 * 0.43 * elapsed) / (0.8 * duration) - 0.85)) * 0.75, 0, 0.3);
    const hold = n.kind === 'touchHold';
    const style = variant(n);
    for (let i = 0; i < 4; i++) {
      const angle = (hold ? Math.PI / 4 : 0) + (i * Math.PI) / 2;
      let fan;
      if (hold) {
        const key = (n.brk ? 'touchhold_break_' : 'touchhold_') + i;
        if (n.mine) fan = 'touchhold_mine_' + i;
        else if (this.skin[key]) fan = key;
        else fan = 'touchhold_0' + (n.brk ? i + 1 : 4 - i);
      } else {
        fan = style === '_each' ? 'toucheach_01' : style ? 'touch' + style : 'touch_01';
      }
      this.touches.draw(
        fan,
        p.x + Math.sin(angle) * gap,
        p.y - Math.cos(angle) * gap,
        angle + Math.PI,
        1,
        1,
        alpha,
      );
    }
    const point = n.mine
      ? n.brk
        ? 'touch_break_point_mine'
        : 'touch_point_mine'
      : n.brk
        ? 'touch_break_point'
        : n.each
          ? 'toucheachpoint'
          : 'touchpoint';
    // 中心点不跟着淡入（Play 只给扇叶设透明度）
    this.touches.draw(point, p.x, p.y);
    if (!hold && elapsed >= 0) this.touches.draw('touchjust', p.x, p.y);
    if (hold) {
      const held = heldAt(n, time);
      if (held) drawHoldEffect(this.effects, p, time - (n.judgement?.headTime ?? n.time), n.judgement?.headGrade);
      const progress = n.end === n.time ? 1 : clamp(elapsed / (n.end - n.time));
      if (progress > 0) {
        const released = !held && time >= n.time + 15 / 60 && n.end > n.time + 27 / 60;
        let key = n.brk ? 'touchhold_break_border' : 'touchhold_border';
        if (n.mine) key = 'touchhold_break_mine';
        else if (released && this.skin.touchhold_off) key = 'touchhold_off';
        const border = this.holdBorders.draw(this.skin[key] ? key : 'touchholdborder', p.x, p.y, 0, 1, 1, alpha);
        if (!border) return;
        let mask = border.progressMask;
        if (!mask) {
          mask = border.progressMask = new Graphics();
          this.maskLayer.addChild(mask);
        }
        mask
          .clear()
          .moveTo(0, 0)
          .arc(0, 0, 160, -Math.PI / 2, -Math.PI / 2 + progress * 2 * Math.PI)
          .closePath()
          .fill(0xffffff);
        mask.visible = true;
        mask.position.set(p.x, p.y);
        border.mask = mask;
      }
    } else {
      const id = n.area + n.lane,
        overlap = slots.get(id) ?? 0;
      slots.set(id, overlap + 1);
      if (overlap === 1 || overlap === 2) {
        const border =
          style === '_each' ? 'toucheachborder_0' : style ? 'touch' + style + '_border_' : 'touchborder_0';
        this.touches.draw(border + Math.min(3, 1 + overlap), p.x, p.y, 0, 1, 1, alpha);
      }
    }
  }
  slide(n, time, speed) {
    const path = n.slidePath;
    const tail = time - (n.judgement?.time ?? n.end);
    if (tail >= 0) {
      const alpha = slideResultAlpha(tail);
      if (!alpha) return;
      const grade = n.judgement?.grade ?? 7;
      const p = path.just;
      const key = slideResultTexture(path.justStyle, grade, this.skin);
      const brightness = n.brk && grade === 7 ? slideResultBrightness(tail) : 1;
      const tint = Math.round(Math.min(1, brightness) * 255) * 0x010101;
      this.slideOk.draw(key, p.x, p.y, p.angle, 1, 1, alpha, tint);
      if (brightness > 1)
        this.slideOk.draw(key, p.x, p.y, p.angle, 1, 1, alpha * (brightness - 1), 0xffffff, 'add');
      return;
    }

    const alpha = slideFadeIn(n, time, speed);
    if (!alpha) return;
    const style = variant(n);
    // Legacy atlases provide only one set of WiFi mine bars.
    const trackStyle = path.wifi && n.mine && n.brk && !this.skin.wifi_break_mine_0 ? '_mine' : style;
    const progress = slideProgress(n, time);
    const first = hiddenArrows(n, time, progress);
    const glow = n.brk && time > n.time - 0.05 ? shine(time) : 0;
    // Draw backwards so the first pass of a loop covers the second one.
    for (let j = path.bars.length - 1; j >= first; j--) {
      const b = path.bars[j];
      const key = path.wifi ? 'wifi' + trackStyle + '_' + j : 'slide' + style;
      this.trails.draw(key, b.x, b.y, b.angle, b.sx, b.sy, alpha);
      if (glow) this.trails.draw(key, b.x, b.y, b.angle, b.sx, b.sy, glow, 0xffffff, 'add');
    }
    const opacity = guideAlpha(n, time);
    if (!opacity) return;
    const scale = opacity + 0.5;
    for (let i = 0; i < (path.wifi ? 3 : 1); i++) {
      const p = guidePose(path, progress, i);
      this.stars.draw('star' + style, p.x, p.y, p.angle, scale, scale, opacity);
      if (glow) this.stars.draw('star' + style, p.x, p.y, p.angle, scale, scale, glow * opacity, 0xffffff, 'add');
    }
  }
  drawHanabi(time) {
    const i = this.chart && !this.hideNotes ? upperBound(this.fires, time, (e) => e.time) - 1 : -1;
    const event = this.fires?.[i];
    const age = event ? (time - event.time) * animations.fps : -1;
    const index = Math.floor(age), t = age - index;
    const frame = animations.fire[index], next = animations.fire[index + 1];
    this.rays.visible = false;
    if (frame && next) {
      const p = sensorPoint(event.area, event.lane);
      for (let j = 0; j < frame.length; j++) {
        const a = frame[j], b = next[j];
        const [key, x, y] = a;
        const angle = a[3] + (b[3] - a[3]) * t;
        const sx = a[4] + (b[4] - a[4]) * t, sy = a[5] + (b[5] - a[5]) * t;
        const alpha = a[6] + (b[6] - a[6]) * t;
        if (key === 'firework_new') {
          this.rays.visible = sx > 0 && sy > 0 && alpha > 0;
          this.rays.position.set(p.x + x, p.y + y);
          this.rays.scale.set(sx, sy);
          this.rays.rotation = angle;
          const uniforms = this.rays.shader.resources.fireUniforms;
          uniforms.uniforms.uFire[0] = alpha;
          uniforms.uniforms.uFire[1] = (Math.ceil(time * 2.5) % 5) / 5;
          uniforms.update();
        } else {
          this.glows.draw(key, p.x + x, p.y + y, angle, sx, sy, alpha, a[7]);
        }
      }
    }
    this.glows.finish();
  }
  destroy() {
    this.rays.shader.destroy();
    this.rays.geometry.destroy();
    for (const geometry of Object.values(this.skin.rings)) geometry.destroy();
    this.resize.disconnect();
    this.app.destroy(true, { children: true });
  }
}

// Slice untrimmed cap coordinates against the trimmed region of an atlas frame.
function addHoldSlices(skin) {
  skin.holdSlices = {};
  for (const key of Object.keys(skin).filter((k) =>
    /^hold(?:_(?:each|break))?(?:_on|_mine)?$|^hold_(?:ex|off)$/.test(k),
  )) {
    const tex = skin[key],
      trim = tex.trim,
      middle = tex.orig.height - 116;
    skin.holdSlices[key] = { middle };
    for (const [name, origin, height] of [
      ['Top', 0, 58],
      ['Middle', 58, middle],
      ['Bottom', 58 + middle, 58],
    ]) {
      const top = Math.max(origin, trim.y),
        bottom = Math.min(origin + height, trim.y + trim.height);
      // The default EX overlay has an entirely transparent bottom cap.
      if (bottom <= top) continue;
      skin[key + name] = new Texture({
        source: tex.source,
        frame: new Rectangle(tex.frame.x, tex.frame.y + top - trim.y, trim.width, bottom - top),
        orig: new Rectangle(0, 0, tex.orig.width, height),
        trim: new Rectangle(trim.x, top - origin, trim.width, bottom - top),
      });
    }
  }
  return skin;
}
