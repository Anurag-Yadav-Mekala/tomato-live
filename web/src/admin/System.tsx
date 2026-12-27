import { Check, X } from 'lucide-react';
import { api } from '../shared/api';
import { Stat } from '../shared/stats';
import { Badge, ErrorText, Skeleton, usePolling } from '../shared/ui';
import { wait } from './shared';

type SystemState = {
  api: { requests: number; server_errors: number; p50_ms: number | null; p95_ms: number | null; uptime_seconds: number; memory_mb: number; live_connections: number };
  mysql_ms: number | null; redis_ms: number | null;
  queue: { waiting: number; active: number; delayed: number; failed: number; workers: number };
};
const ms = (n: number | null) => (n === null ? '–' : `${n} ms`);

export function System() {
  const { data: s, error } = usePolling(() => api<SystemState>('GET', '/admin/system'), 5000);
  if (!s) return error ? <ErrorText>{error}</ErrorText> : <Skeleton />;
  const parts: [string, boolean, string][] = [
    ['Database (MySQL)', s.mysql_ms !== null, ms(s.mysql_ms)], ['Cache and locations (Redis)', s.redis_ms !== null, ms(s.redis_ms)],
    ['Dispatch worker', s.queue.workers > 0, `${s.queue.workers} running`],
  ];
  return (
    <>
      <ErrorText>{error}</ErrorText>
      <section className="card stack"><h2>Services</h2>
        <ul className="stack">{parts.map(([name, ok, note]) => <li key={name} className="row"><span>{name}</span><span className="buttons"><span className="muted">{note}</span><Badge icon={ok ? Check : X} tone={ok ? 'good' : 'bad'}>{ok ? 'Working' : 'Not reachable'}</Badge></span></li>)}</ul>
      </section>
      <h2>API, last 5 minutes</h2>
      <div className="tiles">
        <Stat label="Requests" value={s.api.requests.toLocaleString('en-IN')} />
        <Stat label="Typical response" value={ms(s.api.p50_ms)} note="Half are faster" />
        <Stat label="Slow responses" value={ms(s.api.p95_ms)} note="95% are faster" />
        <Stat label="Server errors" value={s.api.server_errors} alert={s.api.server_errors > 0} />
        <Stat label="Live connections" value={s.api.live_connections} note="Open right now" />
        <Stat label="Memory" value={`${s.api.memory_mb} MB`} note={`Running for ${wait(s.api.uptime_seconds)}`} />
      </div>
      <h2>Dispatch queue</h2>
      <div className="tiles">
        <Stat label="Waiting" value={s.queue.waiting} />
        <Stat label="Running" value={s.queue.active} />
        <Stat label="Scheduled" value={s.queue.delayed} note="Retries and offer time limits" />
        <Stat label="Failed" value={s.queue.failed} alert={s.queue.failed > 0} note="Last 24 hours" />
      </div>
    </>
  );
}
