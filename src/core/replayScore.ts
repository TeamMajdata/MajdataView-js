/** 一次判定后的成绩快照。前缀保留整数分，跳转时再按整张谱面的总分计算达成率。 */
export type ReplayScore = Readonly<{
  combo: number;
  maxCombo: number;
  /** GameResult.ComboState as stored by mmfcapi: None, FC, FC+, AP or AP+. */
  comboState: 0 | 1 | 2 | 3 | 4;
  dxScore: number;
  base: number;
  classicBonus: number;
  deluxeBonus: number;
}>;

// 对应 scoreTimeline 的 Tap、Hold、Slide、Touch、Break。TouchHold 计作 Hold。
const WEIGHTS = [1, 2, 3, 1, 5];
const BREAK = 4;

// Game 的 JudgeGrade 以 7 (Critical Perfect) 为中心，Fast 和 Late 同档同分。
// 每行依次为普通音符每单位分、绝赞基础分、绝赞 FiNALE 加分、绝赞 DX 加分、DX 分数。
const POINTS = [
  [500, 2500, 100, 100, 3], // Critical Perfect
  [500, 2500,  50,  75, 2], // Perfect 2
  [500, 2500,   0,  50, 2], // Perfect 3
  [400, 2000,   0,  40, 1], // Great
  [400, 1500,   0,  40, 1], // Great 2
  [400, 1250,   0,  40, 1], // Great 3
  [250, 1000,   0,  30, 0], // Good
  [  0,    0,   0,   0, 0], // Miss / TooFast
];

/** 按结算顺序每个音符调用一次。地雷躲开或踩中也按最终等级计分。 */
export function createScoreAccumulator() {
  let combo = 0, dxScore = 0, base = 0, classicBonus = 0, deluxeBonus = 0;
  let maxCombo = 0, worstBand = 0, breaks = 0;
  return (category: number, grade: number): ReplayScore => {
    const band = Math.abs(grade - 7);
    const [normal, brk, classic, deluxe, dx] = POINTS[band];
    combo = band === 7 ? 0 : combo + 1;
    maxCombo = Math.max(combo, maxCombo);
    worstBand = Math.max(band, worstBand);
    dxScore += dx;
    if (category === BREAK) {
      breaks++;
      base += brk;
      classicBonus += classic;
      deluxeBonus += deluxe;
    } else {
      base += normal * WEIGHTS[category];
    }
    // ObjectCounter.GetPlayRecord tests IsTheoretical on the Break subset.
    // This requires at least one Break. Ordinary Perfect 2/3 still allow AP+.
    const comboState = worstBand === 7 ? 0 : worstBand === 6 ? 1 : worstBand >= 3 ? 2
      : breaks > 0 && classicBonus === 100 * breaks ? 4 : 3;
    return { combo, maxCombo, comboState, dxScore, base, classicBonus, deluxeBonus };
  };
}

const maxBaseScore = (totals: readonly number[]) =>
  totals.reduce((sum, count, i) => sum + count * WEIGHTS[i] * 500, 0);

/** Game ObjectCounter 的两种累加达成率。绝赞额外分在 DX 制下共占一个百分点。 */
export function replayAccuracy(score: ReplayScore | undefined, totals: readonly number[]) {
  const maxBase = maxBaseScore(totals);
  if (!score || !maxBase) return { classic: 0, deluxe: 0 };
  const maxBonus = totals[BREAK] * 100 || 1;
  return {
    classic: (100 * (score.base + score.classicBonus)) / maxBase,
    // 先通分再除，保留对外的数值精度。显示时再按 Game 的规则截断。
    deluxe: (100 * score.base * maxBonus + score.deluxeBonus * maxBase) / (maxBase * maxBonus),
  };
}

/** Ten-thousandths of a percentage point as displayed by Game's ObjectCounter. */
export function displayedDeluxe(rate: number, score: ReplayScore | undefined, totals: readonly number[]) {
  const scaled = rate * 10000;
  if (!score?.deluxeBonus || !totals[BREAK] || Math.abs(scaled - Math.round(scaled)) > 2 * Number.EPSILON * scaled)
    return Math.floor(scaled);

  // Near a truncation boundary, reproduce the two Decimal divisions at
  // 28 places. Addition keeps the greater of the two fractional scales.
  const maxBase = BigInt(maxBaseScore(totals)), maxBonus = 10000n * BigInt(totals[BREAK]);
  let scale = 10n ** 28n;
  let base = (BigInt(score.base) * scale + maxBase / 2n) / maxBase;
  let bonus = (BigInt(score.deluxeBonus) * scale + maxBonus / 2n) / maxBonus;
  while (scale > 1n && base % 10n === 0n && bonus % 10n === 0n) {
    base /= 10n;
    bonus /= 10n;
    scale /= 10n;
  }
  // Fit the percentage into Decimal's 96-bit coefficient before ToDouble.
  let percent = (base + bonus) * 100n;
  while (percent >= (1n << 96n)) {
    percent /= 10n;
    scale /= 10n;
  }
  return Math.floor(Number(percent) / Number(scale) * 10000);
}
