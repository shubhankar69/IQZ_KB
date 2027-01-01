/**
 * The arithmetic of a chart.
 *
 * A chart is a picture of numbers, and the picture is wrong in a way
 * that is hard to see when the arithmetic is written out again in every
 * component: a scale that ends at 37 in one chart and at 40 in the
 * next says two different things about the same number.
 *
 * So the scale lives here, once. A component asks where a value goes
 * and what the axis is marked at, and it does not work out either for
 * itself.
 */

/**
 * A step a person would write.
 *
 * The step of an axis is one of these times a power of ten, so the
 * marks read as ten, twenty, thirty rather than as nine and a bit.
 */
const NICE_STEPS = [1, 2, 2.5, 5, 10];

/**
 * The smallest of those steps that covers the one asked for.
 */
export function niceStep(raw: number): number {
  if (!Number.isFinite(raw) || raw <= 0) return 1;

  const magnitude = Math.pow(10, Math.floor(Math.log10(raw)));
  const normalized = raw / magnitude;

  const step = NICE_STEPS.find((candidate) => normalized <= candidate) ?? 10;

  return step * magnitude;
}

/**
 * The scale an axis is drawn on.
 */
interface Scale {
  /** The distance between two marks. */
  step: number;
  /** The top of the axis. */
  top: number;
  /** How many divisions there are. */
  count: number;
}

/**
 * The scale for a set of values.
 *
 * The number of divisions is chosen rather than fixed, because a fixed
 * one gives an axis marked at two and a half articles, which is a
 * strange thing to write next to a count. Three, four or five
 * divisions are tried, and the one whose top is closest to the largest
 * value wins, with a whole number of articles between the marks
 * preferred over a fraction of one.
 */
function chooseScale(max: number): Scale {
  const candidates: Scale[] = [3, 4, 5].map((count) => {
    const step = niceStep(max / count);

    return { step, top: step * count, count };
  });

  const whole = candidates.filter((candidate) => Number.isInteger(candidate.step));
  const pool = whole.length > 0 ? whole : candidates;

  return pool.reduce((best, candidate) => (candidate.top < best.top ? candidate : best));
}

/**
 * The top of a scale, rounded to a number a person would write.
 *
 * A scale that ends at 37 says "37 articles were written" and leaves
 * the reader to work out what that means. A scale that ends at 40 says
 * the same thing at a glance.
 */
export function niceCeiling(max: number): number {
  if (!Number.isFinite(max) || max <= 0) return 1;

  return chooseScale(max).top;
}

/**
 * The values an axis is marked at.
 *
 * The top is a round number and the marks divide it evenly, so a reader
 * can read a value off the axis without doing arithmetic.
 */
export function axisTicks(max: number): number[] {
  if (!Number.isFinite(max) || max <= 0) return [0, 1];

  const scale = chooseScale(max);
  const ticks: number[] = [];

  for (let index = 0; index <= scale.count; index += 1) {
    ticks.push(scale.step * index);
  }

  return ticks;
}

/**
 * Where a value sits on the axis.
 *
 * The distance from the left, in the same units as the size the caller
 * passes. A scale with nothing on it has nothing to place, so it puts
 * everything at the left rather than dividing by zero.
 */
export function position(value: number, max: number, size: number): number {
  if (max <= 0) return 0;

  return (value / max) * size;
}

/**
 * The largest of a set of numbers, or zero when the set is empty.
 */
export function largest(values: number[]): number {
  return values.reduce((highest, value) => (value > highest ? value : highest), 0);
}
