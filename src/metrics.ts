import type { RequestHandler } from 'express';

// Response times of this API process, kept in memory: the last 2,000 requests, no history.
const SIZE = 2_000;
type Sample = { at: number; ms: number; status: number };
const samples: Sample[] = [];
let next = 0;

/** Times every API request. Event streams stay open for minutes, so they are left out. */
export const measure: RequestHandler = (req, res, done) => {
  const start = performance.now();
  res.on('finish', () => {
    if (!req.originalUrl.startsWith('/api/') || res.getHeader('Content-Type')?.toString().startsWith('text/event-stream')) return;
    samples[next] = { at: Date.now(), ms: performance.now() - start, status: res.statusCode };
    next = (next + 1) % SIZE;
  });
  done();
};

const round = (ms: number) => Math.round(ms * 10) / 10;

/** Requests of the last five minutes, or null times when there were none. */
export function requestMetrics() {
  const recent = samples.filter((s) => s.at > Date.now() - 5 * 60_000);
  const times = recent.map((s) => s.ms).sort((a, b) => a - b);
  const percentile = (p: number) => (times.length ? round(times[Math.min(times.length - 1, Math.floor(times.length * p))]!) : null);
  return {
    requests: recent.length,
    server_errors: recent.filter((s) => s.status >= 500).length,
    p50_ms: percentile(0.5),
    p95_ms: percentile(0.95),
  };
}
