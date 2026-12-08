// Comments and tasks: which ones a filter of the Comments panel shows, and how a pin looks. No imports (node --test).
export type CommentFilter = 'all' | 'open' | 'mine';
interface Item { id: number; task: boolean; doneAt: string | null; assigneeId: number | null }

/** all; open tasks; my open tasks — newest first. */
export function filterComments<T extends Item>(list: readonly T[], filter: CommentFilter, userId: number): T[] {
  const open = (x: T) => x.task && !x.doneAt;
  const keep = filter === 'all' ? () => true : filter === 'open' ? open : (x: T) => open(x) && x.assigneeId === userId;
  return list.filter(keep).sort((a, b) => b.id - a.id);
}

export function pinState(c: Item): 'comment' | 'open' | 'done' {
  return !c.task ? 'comment' : c.doneAt ? 'done' : 'open';
}
