// Who drew what, and when: what one change did (for the History dialog and Recent changes) and each person's colour
// for "colour by author". Pure, so the browser and the tests share it.

export interface ChangeState { layerId: number; geometry: unknown; props: { code?: string; number?: number }; deleted: boolean }
export interface Change {
  opId: number; entityId: number; kind: 'create' | 'update' | 'delete'; at: string; userId: number | null; userName: string | null;
  before: ChangeState | null; after: ChangeState | null;
}
export type ChangeKey = 'history.drawn' | 'history.deleted' | 'history.restored' | 'history.shape' | 'history.layer' | 'history.code' | 'history.changed';

/** What a change did, in words (text keys): drawn, deleted, brought back, or which parts changed. */
export function describeChange(c: Pick<Change, 'kind' | 'before' | 'after'>): ChangeKey[] {
  if (c.kind === 'create') return ['history.drawn'];
  if (c.kind === 'delete' || c.after?.deleted) return ['history.deleted'];
  const a = c.after!, b = c.before!;
  if (b.deleted) return ['history.restored'];
  const out: ChangeKey[] = [];
  if (JSON.stringify(a.geometry) !== JSON.stringify(b.geometry)) out.push('history.shape');
  if (a.layerId !== b.layerId) out.push('history.layer');
  if ((a.props.code ?? '') !== (b.props.code ?? '')) out.push('history.code');
  return out.length ? out : ['history.changed'];
}

// Distinct, readable on the dark and the light theme; a person's colour follows their account id.
const PALETTE = ['#3b82f6', '#f97316', '#22c55e', '#ec4899', '#eab308', '#14b8a6', '#a855f7', '#ef4444', '#84cc16', '#06b6d4', '#f43f5e', '#6366f1'];

export function authorColor(userId: number | null): string {
  return userId == null ? '#9aa2b3' : PALETTE[(userId - 1) % PALETTE.length];
}

/** A short local date and time for a server time (2026-11-28T09:41:07Z → 28. 11. 2026 10:41). */
export function fmtWhen(at: string | null | undefined): string {
  if (!at) return '–';
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return at;
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getDate()}. ${d.getMonth() + 1}. ${d.getFullYear()} ${two(d.getHours())}:${two(d.getMinutes())}`;
}
