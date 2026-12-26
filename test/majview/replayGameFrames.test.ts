import { describe, expect, it, vi } from 'vitest';
import game from '../fixtures/replay/game-suite.json';
import { Board } from '../../src/core/renderer.js';
import { compileChart, readMaidata } from '../../src/core/simai.js';
import { decodeReplay, indexReplay, sensorId } from '../../src/core/replay';
import { withReplay } from '../../src/core/replayChart';
import { hiddenArrows } from '../../src/core/slideMotion.js';
import { scoreTimeline } from '../../src/core/timeline.js';

vi.mock('pixi.js', () => ({}));

// Unity 6000.3.17f1, MajdataPlay 72f365c26. GameplayRig.Step runs the
// NoteLoader pools, SlideUpdater and ObjectCounter on the same v1 events.
// The fixture stores transitions only. Walk every update, including pauses
// between inputs and the empty tail following the final slide timeout.
const { fps, start, stop } = game;
const records = game.inputs.map(([timestampMs, inputId, state]) => ({ version: 1, timestampMs, inputId, state }));
const chart = withReplay(compileChart(readMaidata(game.chartText), 0), indexReplay(decodeReplay(records), fps));
const frameAt = (time: number) => Math.round(time * fps);

describe('full synthetic Game replay at 120 Hz', () => {
  it('matches every report in order, including hold heads and folded copies', () => {
    expect(chart.warnings).toEqual([]);
    const reports = scoreTimeline(chart.notes).map(({ time, index }: { time: number; index: number }) => {
      const n = chart.notes[index];
      const { grade, headTime, headGrade } = n.judgement;
      const lane = n.kind.startsWith('touch') ? sensorId(n.area, n.lane) : n.lane;
      const row = [frameAt(time), n.kind, lane, grade];
      if (headTime !== undefined) row.push(frameAt(headTime), headGrade);
      return row;
    });
    expect(reports).toEqual(game.results);
  });

  it('matches visible arrows, deletion cursors and the score panel on every frame', () => {
    const paths = chart.notes.filter((n) => n.kind === 'slide' && !n.folded);
    const shown = new Uint32Array(paths.length);
    const changes = paths.map((): number[][] => []);
    const counters: number[][] = [];
    const summary = document.createElement('div');
    const comboValue = document.createElement('span');
    const noop = () => {};
    const layer = { draw: noop, skin: {} };
    let track = 0;
    const board = Object.assign(Object.create(Board.prototype), {
      visible: [], slideResults: [], layers: [], skin: {}, app: { render: noop },
      summary, comboValue, base: layer, effects: layer, stars: layer, slideOk: layer,
      drawHanabi: noop, laneNote: noop, touch: noop,
      trails: { draw: () => { shown[track]++; } },
      slide(n: { slideOrder: number }, time: number, speed: number) {
        track = n.slideOrder;
        Board.prototype.slide.call(this, n, time, speed);
      },
    });
    board.setChart(chart, { NoteSpeed: 75, TouchSpeed: 75, Combo: true });
    const cell = (i: number) => summary.children[i].textContent!;
    const percent = (i: number, scale: number) => Math.round(Number.parseFloat(cell(i)) * scale);

    for (let frame = start; frame <= stop; frame++) {
      const time = frame / fps;
      shown.fill(0);
      board.render(time);
      // Game reports all results within an update before drawing the HUD.
      const count = Number.parseInt(cell(1), 10);
      const row = [count, Number(comboValue.textContent), board.scores[count - 1]?.score.maxCombo ?? 0,
        Number(cell(7)), percent(3, 100), percent(5, 10000)];
      const previous = counters.at(-1);
      if (row.some((value, i) => value !== previous?.[i + 1])) counters.push([frame, ...row]);
      for (let i = 0; i < paths.length; i++) {
        const note = paths[i];
        // End removes the track even if no sensors were touched.
        const hidden = time >= note.judgement.time ? -1 : hiddenArrows(note, time, 0);
        const last = changes[i].at(-1);
        if (hidden !== (last?.[1] ?? 0) || shown[i] !== (last?.[2] ?? 0))
          changes[i].push([frame, hidden, shown[i]]);
      }
    }
    expect(counters).toEqual(game.counters);
    expect(changes).toEqual(game.slides);
  });
});
