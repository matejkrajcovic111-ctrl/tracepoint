// Comments and tasks pinned in 3D (KOM): a pin at the point in the 3D view (blue comment, orange open task, green
// done task), a box with the text when clicked, and the Comments panel listing them (click: fly there). Everyone in
// the project sees them at once (live messages 'comment' / 'comment-deleted').
import { api, type Comment, type V3 } from './api';
import { filterComments, pinState, type CommentFilter } from './commentlist';
import { ask, h, toast } from './dom';
import { t } from './i18n';
import { getPref, setPref } from './prefs';
import type { PointView } from './viewer/pointview';

const when = (iso: string) => new Date(iso).toLocaleString();

export class Comments {
  readonly element: HTMLElement;
  private readonly list = new Map<number, Comment>();
  private readonly pins = new Map<number, HTMLElement>();
  private readonly host: HTMLElement;
  private readonly pop: HTMLElement;
  private openId: number | null = null;
  /** The new comment being written: its point. */
  private draft: V3 | null = null;
  private people: { id: number; displayName: string }[] | null = null;
  private filter: CommentFilter = 'all';
  /** Saves the open writing box (Ctrl+Enter anywhere in it); null when none is open. */
  private submit: (() => void) | null = null;
  private shown = getPref<boolean>('comments-shown') ?? true;
  private readonly listEl: HTMLElement;
  private readonly filterEl: HTMLSelectElement;
  private readonly showEl: HTMLInputElement;

  constructor(private readonly view: PointView, private readonly projectId: number, private readonly user: { id: number; role: string }) {
    this.host = h('div', { class: 'comment-pins' });
    this.pop = h('div', { class: 'comment-pop', hidden: true });
    view.element.append(this.host, this.pop);
    view.onFrame(() => this.place());
    // The panel.
    this.filterEl = h('select', { class: 'input', onchange: () => { this.filter = this.filterEl.value as CommentFilter; this.renderList(); } },
      ...(['all', 'open', 'mine'] as const).map((f) => h('option', { value: f }, t(`comment.filter.${f}`)))) as HTMLSelectElement;
    this.showEl = h('input', { type: 'checkbox', checked: this.shown, onchange: () => {
      this.shown = this.showEl.checked; setPref('comments-shown', this.shown); this.host.hidden = !this.shown; if (!this.shown) this.close(); view.invalidate();
    } }) as HTMLInputElement;
    this.host.hidden = !this.shown;
    this.listEl = h('div', { class: 'comment-list' });
    this.element = h('div', { class: 'panel comments-panel' },
      h('div', { class: 'comment-bar' }, this.filterEl, h('label', { class: 'check' }, this.showEl, t('comment.show'))), this.listEl);
    // Keys typed in a comment box stay there (not the command line, not the CAD shortcuts).
    this.pop.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') this.close();
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && this.submit) { e.preventDefault(); this.submit(); }
    });
    // Esc in the 3D view closes an open box (not while drawing: there Esc ends the command).
    window.addEventListener('keydown', (e) => {
      const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement;
      if (e.key === 'Escape' && !typing && !this.pop.hidden && !view.element.classList.contains('drawing')) this.close();
    });
    this.renderList();
  }

  async load() {
    try {
      for (const c of await api.comments(this.projectId)) this.list.set(c.id, c);
    } catch (e) { toast((e as Error).message, 'error'); }
    this.sync();
  }

  upsert(c: Comment) { this.list.set(c.id, c); this.sync(); if (this.openId === c.id) this.showComment(c.id); }
  remove(id: number) { this.list.delete(id); if (this.openId === id) this.close(); this.sync(); }

  /** Fly to a comment and open it. */
  focus(id: number) {
    const c = this.list.get(id);
    if (!c) return;
    const [x, y, z] = c.p;
    this.view.fitExtent([x - 6, y - 6, z - 3], [x + 6, y + 6, z + 3]);
    if (!this.shown) { this.showEl.checked = this.shown = true; setPref('comments-shown', true); this.host.hidden = false; }
    this.showComment(id);
  }

  /** A new comment at p: the writing box opens there. */
  async write(p: V3) {
    this.close();
    this.draft = p;
    if (!this.shown) { this.showEl.checked = this.shown = true; setPref('comments-shown', true); this.host.hidden = false; }
    this.form(null);
  }

  private close() {
    this.submit = null;
    this.pop.hidden = true;
    this.pop.replaceChildren();
    this.openId = null;
    this.draft = null;
    this.view.invalidate();
  }

  private sync() {
    for (const [id, el] of this.pins) if (!this.list.has(id)) { el.remove(); this.pins.delete(id); }
    for (const c of this.list.values()) {
      let el = this.pins.get(c.id);
      if (!el) {
        el = h('button', { class: 'comment-pin', type: 'button', onclick: (e: Event) => { e.stopPropagation(); this.showComment(c.id); } });
        this.pins.set(c.id, el);
        this.host.append(el);
      }
      el.dataset.state = pinState(c);
      el.title = c.text.split('\n')[0].slice(0, 80);
    }
    this.renderList();
    this.view.invalidate();
  }

  private place() {
    if (!this.shown) return;
    const project = this.view.screenProjector();
    for (const [id, el] of this.pins) {
      const s = project(this.list.get(id)!.p);
      el.hidden = !s;
      if (s) el.style.transform = `translate(${Math.round(s.x)}px, ${Math.round(s.y)}px)`;
    }
    const at = this.draft ?? (this.openId != null ? this.list.get(this.openId)?.p : null);
    if (at && !this.pop.hidden) {
      const s = project(at);
      this.pop.style.visibility = s ? '' : 'hidden';
      if (s) this.pop.style.transform = `translate(${Math.round(s.x + 16)}px, ${Math.round(s.y - 12)}px)`;
    }
  }

  private mine(c: Comment) { return this.user.role === 'master' || c.authorId === this.user.id; }

  private showComment(id: number) {
    const c = this.list.get(id);
    if (!c) return;
    this.submit = null;
    this.draft = null;
    this.openId = id;
    const done = h('input', { type: 'checkbox', checked: !!c.doneAt, onchange: async () => {
      try { this.upsert(await api.updateComment(c.id, { done: done.checked })); } catch (e) { toast((e as Error).message, 'error'); done.checked = !done.checked; }
    } }) as HTMLInputElement;
    this.pop.replaceChildren(
      h('button', { class: 'comment-x', type: 'button', title: t('comment.close'), onclick: () => this.close() }, '×'),
      h('div', { class: 'comment-text' }, c.text),
      h('div', { class: 'comment-meta' }, `${c.authorName ?? '–'} · ${when(c.createdAt)}`),
      ...(c.task ? [h('div', { class: 'comment-task' },
        h('label', { class: 'check' }, done, t('comment.done')),
        h('span', { class: 'comment-meta' }, c.doneAt ? t('comment.doneBy').replace('{who}', c.doneByName ?? '–').replace('{when}', when(c.doneAt))
          : `${t('comment.assignee')}: ${c.assigneeName ?? t('comment.nobody')}`))] : []),
      ...(this.mine(c) ? [h('div', { class: 'comment-actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => this.form(c) }, t('comment.edit')),
        h('button', { class: 'btn danger', type: 'button', onclick: async () => {
          if (!(await ask(t('comment.deleteAsk'), { ok: t('comment.delete'), danger: true }))) return;
          try { await api.deleteComment(c.id); this.remove(c.id); } catch (e) { toast((e as Error).message, 'error'); }
        } }, t('comment.delete')))] : []));
    this.pop.hidden = false;
    this.view.invalidate();
  }

  /** Writing a new comment (c null, at the draft point) or changing one. */
  private async form(c: Comment | null) {
    if (!this.people) { try { this.people = await api.people(this.projectId); } catch { this.people = []; } }
    const text = h('textarea', { class: 'input', rows: 4, placeholder: t('comment.placeholder'), value: c?.text ?? '' }) as HTMLTextAreaElement;
    text.value = c?.text ?? '';
    const task = h('input', { type: 'checkbox', checked: c?.task ?? false }) as HTMLInputElement;
    const who = h('select', { class: 'input' }, h('option', { value: '' }, t('comment.nobody')),
      ...this.people.map((u) => h('option', { value: String(u.id) }, u.displayName))) as HTMLSelectElement;
    who.value = c?.assigneeId != null ? String(c.assigneeId) : '';
    const whoRow = h('label', { class: 'comment-who' }, `${t('comment.assignee')}: `, who);
    const sync = () => { whoRow.hidden = !task.checked; };
    task.addEventListener('change', sync);
    sync();
    const save = async () => {
      const body = { text: text.value, task: task.checked, assigneeId: task.checked && who.value ? Number(who.value) : null };
      try {
        const saved = c ? await api.updateComment(c.id, body) : await api.addComment(this.projectId, { p: this.draft!, ...body });
        this.draft = null;
        this.upsert(saved);
        this.showComment(saved.id);
      } catch (e) { toast((e as Error).message, 'error'); }
    };
    this.submit = () => void save();
    this.pop.replaceChildren(text, h('label', { class: 'check' }, task, t('comment.task')), whoRow,
      h('div', { class: 'comment-actions' },
        h('button', { class: 'btn primary', type: 'button', onclick: () => void save() }, t('comment.save')),
        h('button', { class: 'btn', type: 'button', onclick: () => (c ? this.showComment(c.id) : this.close()) }, t('comment.cancel')),
        h('span', { class: 'comment-meta' }, t('comment.saveHint'))));
    this.pop.hidden = false;
    this.place();
    text.focus();
  }

  private renderList() {
    const items = filterComments([...this.list.values()], this.filter, this.user.id);
    if (!items.length) { this.listEl.replaceChildren(h('div', { class: 'empty' }, t('comment.empty'))); return; }
    this.listEl.replaceChildren(...items.map((c) => h('button', { class: 'comment-item', type: 'button', 'data-state': pinState(c), onclick: () => this.focus(c.id) },
      h('span', { class: 'comment-dot' }),
      h('span', { class: 'comment-body' },
        h('span', { class: 'comment-line' }, c.text.split('\n')[0]),
        h('span', { class: 'comment-meta' }, [c.authorName ?? '–', when(c.createdAt), c.task ? (c.doneAt ? t('comment.done') : `${t('comment.task')} → ${c.assigneeName ?? t('comment.nobody')}`) : ''].filter(Boolean).join(' · '))))));
  }
}
