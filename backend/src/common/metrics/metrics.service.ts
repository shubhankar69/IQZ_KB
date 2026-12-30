import { Injectable } from '@nestjs/common';

/**
 * The counters.
 *
 * The application has no metrics library and does not need one: what it
 * has to say is how many requests it has answered, how long they took,
 * and how many of each kind of security event it has seen. That is a
 * handful of numbers, they are counted in this process, and they are
 * written in the Prometheus text format so that whatever is watching
 * can read them without an agent being installed.
 *
 * The counters are per process, which is what a counter is. A
 * deployment with more than one process behind a load balancer sums
 * them, which is what a collector does with the format anyway.
 */
@Injectable()
export class MetricsService {
  private readonly counters = new Map<string, number>();
  private readonly startedAt = Date.now();

  /**
   * One more of something.
   */
  increment(name: string, labels: Record<string, string> = {}, by = 1): void {
    const key = renderKey(name, labels);
    this.counters.set(key, (this.counters.get(key) ?? 0) + by);
  }

  /**
   * How long something took, as a sum and a count.
   *
   * The two are what a quantile is computed from, and they are the two
   * that can be computed without keeping every measurement.
   */
  observeDuration(name: string, milliseconds: number): void {
    this.increment(`${name}_sum`, {}, milliseconds);
    this.increment(`${name}_count`);
  }

  /**
   * The counters, in the Prometheus text format.
   */
  render(): string {
    const lines: string[] = [];

    for (const [key, value] of this.counters) {
      lines.push(`${key} ${value}`);
    }

    lines.push(`iqz_process_uptime_seconds ${Math.floor((Date.now() - this.startedAt) / 1000)}`);

    return `${lines.join('\n')}\n`;
  }
}

/**
 * A metric name with its labels.
 */
function renderKey(name: string, labels: Record<string, string>): string {
  const entries = Object.entries(labels).filter(([, value]) => value !== undefined && value !== null);

  if (entries.length === 0) return name;

  const rendered = entries
    .map(([key, value]) => `${key}="${escapeLabel(value)}"`)
    .join(',');

  return `${name}{${rendered}}`;
}

/**
 * A label value, with the characters that would break the format
 * escaped.
 */
function escapeLabel(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, ' ');
}
