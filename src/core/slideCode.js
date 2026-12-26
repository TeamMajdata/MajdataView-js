// SimaiSlideTranslator maps traditional shapes and shorthand to the same
// command stream for the geometry and the Game judge table lookup.
const wrap = (lane) => (lane + 7) % 8 + 1;
export function slideCode(start, mark, end, via) {
  const diff = (end - start + 8) % 8;
  const finish = 'K' + end;
  if (mark.endsWith('K')) {
    // K terminates the segment. Each extra digit repeats the last A/B/P/Q.
    if (start < 1 || start > 8 || end < 1 || end > 8 || !/^(?:[AB][1-8]+|[PQ]\d+|C)*K$/.test(mark))
      throw Error('Invalid Slide Code ' + start + mark + end);
    const expanded = mark.replace(/([ABPQ])(\d+)/g, (_, command, digits) => command + [...digits].join(command));
    return start + expanded + end;
  }
  switch (mark) {
    case '-':
      if (diff >= 2 && diff <= 6) return start + finish;
      break;
    case 'v':
      if (diff !== 4) return start + 'C' + finish;
      break;
    case 'V': {
      const turn = (via - start + 8) % 8;
      if ((turn === 2 && diff >= 4) || (turn === 6 && diff >= 1 && diff <= 4)) return start + 'A' + via + finish;
      break;
    }
    case 's':
    case 'z': {
      if (diff !== 4) break;
      const delta = mark === 's' ? -2 : 2;
      return start + 'B' + wrap(start + delta) + 'B' + wrap(start - delta) + finish;
    }
    case 'p':
    case 'q':
    case 'pp':
    case 'qq': {
      const ccw = mark[0] === 'p';
      const side = mark.length === 2;
      const circle = side ? wrap(start + (ccw ? 2 : -1)) : 0;
      const extra = side && (ccw ? [3, 4] : [4, 5]).includes(diff);
      return start + ((ccw ? 'P' : 'Q') + circle).repeat(extra ? 2 : 1) + finish;
    }
    case '<':
    case '>':
    case '^': {
      if (mark === '^' && (diff === 0 || diff === 4)) break;
      const cw = mark === '^' ? diff < 4 : (mark === '>') === [7, 8, 1, 2].includes(start);
      return start + (cw ? 'Q9' : 'P9') + finish;
    }
  }
  throw Error('Invalid slide ' + start + mark + (via ?? '') + end);
}
