import type { Db, Row } from './db.ts';
import { now, parseJson } from './util.ts';

export interface EventInput {
  type: string;
  /** 누가 했는지. 프로세스 환경변수가 아니라 호출 경로가 정한다(P-09): user:cli, user:web, engine, worker:<프로필>, reviewer:<프로필> */
  actor: string;
  message: string;
  task_id?: string | null;
  project_id?: string | null;
  data?: Row;
}

export function emit(db: Db, e: EventInput): number {
  const r = db.run(
    'INSERT INTO events (ts, type, actor, task_id, project_id, message, data) VALUES (?,?,?,?,?,?,?)',
    now(), e.type, e.actor, e.task_id ?? null, e.project_id ?? null, e.message, JSON.stringify(e.data ?? {}),
  );
  return r.lastInsertRowid;
}

export function listEvents(db: Db, opts: { after?: number; task_id?: string; limit?: number; newestFirst?: boolean } = {}): Row[] {
  const where: string[] = [];
  const params: any[] = [];
  if (opts.after !== undefined) {
    where.push('id > ?');
    params.push(opts.after);
  }
  if (opts.task_id) {
    where.push('task_id = ?');
    params.push(opts.task_id);
  }
  const limit = Math.min(Math.max(opts.limit ?? 200, 1), 1000);
  const rows = db.all(
    `SELECT * FROM events ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY id ${opts.newestFirst ? 'DESC' : 'ASC'} LIMIT ?`,
    ...params, limit,
  );
  return rows.map((r) => ({ ...r, data: parseJson<Row>(r.data, {}) }));
}

export function lastEventId(db: Db): number {
  return db.get<{ id: number | null }>('SELECT max(id) AS id FROM events')?.id ?? 0;
}
