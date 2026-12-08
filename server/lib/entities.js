// Drawn objects (entities) and the operation log behind per-user undo/redo. Every change runs in one transaction:
// the entity row changes and an operation row records the state before and after.
//
// Point numbers belong to people (decision 30): each person gets a block (1, 2, 3…) on their first point, and
// numbers their points block·10000 + 1 … block·10000 + 9999, counted per project. The next number is the person's
// highest live number + 1, so undoing the latest point gives its number back; a deleted middle point leaves a gap.
import { tx } from './db.js';
import { fail } from './http.js';

const TYPES = ['point', 'line', 'polyline', 'circle'];
const MAX_COORD = 1e8;
const MAX_VERTICES = 100_000;
const BLOCK = 10_000;

function vec(v, what) {
  if (!Array.isArray(v) || v.length !== 3 || !v.every((c) => typeof c === 'number' && Number.isFinite(c) && Math.abs(c) <= MAX_COORD)) {
    fail(400, `${what} must be three finite coordinates.`);
  }
  return [v[0], v[1], v[2]];
}

/** Checked, cleaned geometry and props for a type (props.number is set by the server, never taken from a request). */
export function validateEntity(type, geometry, props = {}) {
  if (!TYPES.includes(type)) fail(400, `Unknown object type "${type}".`);
  if (!geometry || typeof geometry !== 'object') fail(400, 'Geometry is missing.');
  if (props === null || typeof props !== 'object') fail(400, 'Props must be an object.');
  switch (type) {
    case 'point': {
      const code = props.code ?? '';
      if (typeof code !== 'string' || code.trim().length > 16) fail(400, 'A point code is text of at most 16 characters.');
      // The TXT export separates columns with spaces: a code is one word.
      if (/[\s\p{Cc}]/u.test(code.trim())) fail(400, 'A point code cannot contain spaces or line breaks.');
      return { geometry: { p: vec(geometry.p, 'The point') }, props: { code: code.trim() } };
    }
    case 'line':
      return { geometry: { a: vec(geometry.a, 'The start'), b: vec(geometry.b, 'The end') }, props: {} };
    case 'polyline': {
      const v = geometry.v;
      if (!Array.isArray(v) || v.length < 2 || v.length > MAX_VERTICES) fail(400, `A polyline needs 2 to ${MAX_VERTICES} vertices.`);
      // props.measure: a measurement drawn with DI (its values are shown and exported beside it).
      // props.contour: a contour line's height (index: every 5th, labelled in the DXF).
      const kept = props.measure === true ? { measure: true }
        : typeof props.contour === 'number' && Number.isFinite(props.contour) && Math.abs(props.contour) < 1e5
          ? { contour: props.contour, ...(props.index === true ? { index: true } : {}) } : {};
      return { geometry: { v: v.map((p, i) => vec(p, `Vertex ${i + 1}`)), closed: geometry.closed === true }, props: kept };
    }
    default: {
      const r = geometry.r;
      if (typeof r !== 'number' || !Number.isFinite(r) || r <= 0 || r > MAX_COORD) fail(400, 'The radius must be a positive number.');
      return { geometry: { c: vec(geometry.c, 'The centre'), r }, props: {} };
    }
  }
}

/** An entity row with its author's name and its last change (the latest operation not undone): who and when. */
export const ENTITY_SELECT = `SELECT e.*, u.display_name AS author_name, lo.at AS changed_at, lu.display_name AS changed_by_name
  FROM entities e LEFT JOIN users u ON u.id = e.author_id
  LEFT JOIN operations lo ON lo.id = (SELECT MAX(o.id) FROM operations o WHERE o.entity_id = e.id AND o.undone = 0)
  LEFT JOIN users lu ON lu.id = lo.user_id`;

export const toEntity = (r) => ({
  id: r.id, projectId: r.project_id, layerId: r.layer_id, authorId: r.author_id, authorName: r.author_name ?? null,
  type: r.type, geometry: JSON.parse(r.geometry), props: JSON.parse(r.props), version: r.version, updatedAt: r.updated_at,
  areaId: r.area_id ?? null, createdAt: r.created_at, changedAt: r.changed_at ?? null, changedByName: r.changed_by_name ?? null,
});

const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";

export function createEntityStore(db) {
  const row = (id) => db.prepare(ENTITY_SELECT + ' WHERE e.id = ?').get(id);
  const snap = (r) => JSON.stringify({ layer_id: r.layer_id, geometry: r.geometry, props: r.props, deleted: r.deleted_at != null });

  /** Log an operation; returns its id. */
  function record(projectId, userId, entityId, kind, before, after, version, beforeVersion = null) {
    // A new operation ends what this person could redo in this project (index operations_redo).
    db.prepare('DELETE FROM operations WHERE project_id = ? AND user_id = ? AND undone = 1').run(projectId, userId);
    return Number(db.prepare(`INSERT INTO operations (project_id, user_id, entity_id, kind, before, after, entity_version, before_version)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(projectId, userId, entityId, kind, before, after, version, beforeVersion).lastInsertRowid);
  }

  function pointBlock(userId) {
    const u = db.prepare('SELECT point_block FROM users WHERE id = ?').get(userId);
    if (u.point_block != null) return u.point_block;
    const next = (db.prepare('SELECT MAX(point_block) AS m FROM users').get().m ?? 0) + 1;
    db.prepare('UPDATE users SET point_block = ? WHERE id = ?').run(next, userId);
    return next;
  }

  /** Live point numbers of an author in a project within their block. */
  const highestNumber = (projectId, authorId, block) => db.prepare(`SELECT MAX(json_extract(props, '$.number')) AS m FROM entities
    WHERE project_id = ? AND author_id = ? AND type = 'point' AND deleted_at IS NULL
      AND json_extract(props, '$.number') BETWEEN ? AND ?`).get(projectId, authorId, block * BLOCK + 1, block * BLOCK + BLOCK - 1).m;

  const numberTaken = (r) => {
    if (r.type !== 'point') return false;
    const n = JSON.parse(r.props).number;
    return !!db.prepare(`SELECT 1 FROM entities WHERE project_id = ? AND type = 'point' AND deleted_at IS NULL AND id <> ?
      AND json_extract(props, '$.number') = ?`).get(r.project_id, r.id, n);
  };

  /** The next free point number of an author in a project (their block). */
  const nextNumber = (projectId, userId) => {
    const block = pointBlock(userId);
    return { block, n: (highestNumber(projectId, userId, block) ?? block * BLOCK) + 1 };
  };

  /**
   * Create inside a running transaction; returns the entity and its operation id. numbers: the next point number to
   * use and advance (createMany looks it up once, not for each point).
   */
  function createNow({ projectId, userId, layerId, type, geometry, props, number = null, areaId = null }, numbers = null) {
    const p = { ...props };
    // An imported point keeps the number from its file (TXT import); drawn points get the next one of the block.
    if (type === 'point' && Number.isInteger(number) && number > 0) {
      p.number = number;
      // A number from the file ahead of the counter: the next drawn number goes past it (as a fresh lookup would).
      if (numbers && number >= numbers.n && number < numbers.block * BLOCK + BLOCK) numbers.n = number + 1;
    } else if (type === 'point') {
      const next = numbers ?? nextNumber(projectId, userId);
      const { block, n } = next;
      if (numbers) numbers.n++;
      if (n >= block * BLOCK + BLOCK) fail(409, `Your point numbers ${block * BLOCK + 1}–${block * BLOCK + BLOCK - 1} are used up in this project.`);
      p.number = n;
    }
    const id = Number(db.prepare(`INSERT INTO entities (project_id, layer_id, author_id, type, geometry, props, area_id, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ${NOW})`).run(projectId, layerId, userId, type, JSON.stringify(geometry), JSON.stringify(p), areaId).lastInsertRowid);
    const r = row(id);
    const opId = record(projectId, userId, id, 'create', null, snap(r), r.version);
    return { entity: row(id), opId }; // read again: its last change is this one
  }

  const create = (item) => tx(db, () => createNow(item).entity);

  /** Create several inside a running transaction, looking up the next point number once. */
  function createBatch(projectId, userId, items) {
    let numbers = null;
    return items.map((it) => {
      if (it.type === 'point' && !(Number.isInteger(it.number) && it.number > 0)) numbers ??= nextNumber(projectId, userId);
      return createNow({ ...it, projectId, userId }, numbers);
    });
  }

  /** Several objects in one transaction and one undo step (all or nothing). */
  function createMany(projectId, userId, items) {
    return tx(db, () => {
      const made = createBatch(projectId, userId, items);
      db.prepare('UPDATE operations SET group_id = ? WHERE id BETWEEN ? AND ?').run(made[0].opId, made[0].opId, made.at(-1).opId);
      return made.map((m) => m.entity);
    });
  }

  /** Change inside a running transaction; returns the new row and its operation id. */
  function updateNow(r, userId, { layerId, geometry, props }) {
    const before = snap(r);
    const nextProps = props === undefined ? r.props : JSON.stringify({ ...props, ...(r.type === 'point' ? { number: JSON.parse(r.props).number } : {}) });
    db.prepare(`UPDATE entities SET layer_id = ?, geometry = ?, props = ?, version = version + 1, updated_at = ${NOW} WHERE id = ?`)
      .run(layerId ?? r.layer_id, geometry === undefined ? r.geometry : JSON.stringify(geometry), nextProps, r.id);
    const n = row(r.id);
    const opId = record(r.project_id, userId, r.id, 'update', before, snap(n), n.version, r.version);
    return { entity: row(r.id), opId };
  }

  const update = (r, userId, change) => tx(db, () => updateNow(r, userId, change).entity);

  /** Several objects changed in one transaction and one undo step: [{ row, change }]. */
  function updateMany(list, userId) {
    return tx(db, () => {
      const done = list.map(({ row: r, change }) => updateNow(r, userId, change));
      db.prepare('UPDATE operations SET group_id = ? WHERE id BETWEEN ? AND ?').run(done[0].opId, done[0].opId, done.at(-1).opId);
      return done.map((d) => d.entity);
    });
  }

  /** Delete inside a running transaction; returns the deleted row and its operation id. */
  function removeNow(r, userId) {
    const before = snap(r);
    db.prepare(`UPDATE entities SET deleted_at = ${NOW}, version = version + 1, updated_at = ${NOW} WHERE id = ?`).run(r.id);
    const n = row(r.id);
    const opId = record(r.project_id, userId, r.id, 'delete', before, snap(n), n.version, r.version);
    return { entity: row(r.id), opId };
  }

  const remove = (r, userId) => tx(db, () => removeNow(r, userId).entity);

  /** Several objects deleted in one transaction and one undo step. */
  function removeMany(rows, userId) {
    return tx(db, () => {
      const gone = rows.map((r) => removeNow(r, userId));
      db.prepare('UPDATE operations SET group_id = ? WHERE id BETWEEN ? AND ?').run(gone[0].opId, gone[0].opId, gone.at(-1).opId);
      return gone.map((g) => g.entity);
    });
  }

  /** Put an entity into a snapshot's state (a new version). */
  function applySnap(id, s) {
    const state = JSON.parse(s);
    db.prepare(`UPDATE entities SET layer_id = ?, geometry = ?, props = ?, deleted_at = ${state.deleted ? NOW : 'NULL'},
      version = version + 1, updated_at = ${NOW} WHERE id = ?`).run(state.layer_id, state.geometry, state.props, id);
    return row(id);
  }

  /**
   * Undo (dir = 'undo') the person's latest operation in a project, or redo the one they undid last. Returns the
   * entity after it. An operation applies only while the object is still at the version it left it at; after an
   * undo, the person's previous operation on the same object (if it led straight to this one) takes over that
   * version, so a chain of one's own changes steps back one by one while someone else's change still blocks it.
   */
  function step(projectId, userId, dir, mayChange = () => true) {
    return tx(db, () => {
      // Undone operations are a suffix of the log (a new operation clears them), so the last undone is the oldest.
      const first = dir === 'undo'
        ? db.prepare('SELECT * FROM operations WHERE project_id = ? AND user_id = ? AND undone = 0 ORDER BY id DESC').get(projectId, userId)
        : db.prepare('SELECT * FROM operations WHERE project_id = ? AND user_id = ? AND undone = 1 ORDER BY id ASC').get(projectId, userId);
      if (!first) fail(409, dir === 'undo' ? 'Nothing to undo.' : 'Nothing to redo.');
      // Objects made together go back and forth together: undo newest first, redo oldest first.
      const ops = first.group_id == null ? [first]
        : db.prepare(`SELECT * FROM operations WHERE group_id = ? AND user_id = ? AND undone = ?
            ORDER BY id ${dir === 'undo' ? 'DESC' : 'ASC'}`).all(first.group_id, userId, first.undone);
      // Check every member before changing any.
      const plan = ops.map((op) => {
        const r = row(op.entity_id);
        if (r.version !== op.entity_version) fail(409, 'This object was changed by someone else since; it cannot be undone.');
        if (!mayChange(r)) fail(409, "This object is in someone else's area now; it cannot be undone.");
        // Going back to "before" of a create means: gone.
        const target = dir === 'undo'
          ? op.before ?? JSON.stringify({ ...JSON.parse(op.after), deleted: true })
          : op.after;
        if (!JSON.parse(target).deleted && r.deleted_at != null && numberTaken(r)) {
          fail(409, `Point number ${JSON.parse(r.props).number} has been used again since; this point cannot be brought back.`);
        }
        if (!db.prepare('SELECT 1 FROM layers WHERE id = ?').get(JSON.parse(target).layer_id)) {
          fail(409, 'The layer this object was on has been deleted since; it cannot be put back there.');
        }
        return { op, r, target };
      });
      return { entities: plan.map(({ op, r, target }) => apply(projectId, userId, dir, op, r, target)), kind: first.kind };
    });
  }

  function apply(projectId, userId, dir, op, r, target) {
    const n = applySnap(r.id, target);
    // Hand the object's new version on to the neighbour in the chain: after an undo the person's previous live
    // operation on this object, after a redo their next undone one — if that one led straight to this one.
    if (op.before_version != null) {
      const neighbour = dir === 'undo' ? 'undone = 0 AND id < ? ORDER BY id DESC' : 'undone = 1 AND id > ? ORDER BY id ASC';
      db.prepare(`UPDATE operations SET entity_version = ? WHERE id = (SELECT id FROM operations WHERE project_id = ?
        AND user_id = ? AND entity_id = ? AND ${neighbour} LIMIT 1) AND entity_version = ?`)
        .run(n.version, projectId, userId, op.entity_id, op.id, op.before_version);
    }
    db.prepare('UPDATE operations SET undone = ?, entity_version = ?, before_version = ? WHERE id = ?')
      .run(dir === 'undo' ? 1 : 0, n.version, r.version, op.id);
    return row(r.id); // read again: its last change moved with the undo or redo
  }

  /** Put an object back into an earlier state from its history, as a new change by this person (their undo takes it
   *  back). Refused like an undo when its point number is used again or its layer is gone. */
  function restore(r, userId, target) {
    return tx(db, () => {
      const state = JSON.parse(target);
      if (r.deleted_at != null && numberTaken(r)) {
        fail(409, `Point number ${JSON.parse(r.props).number} has been used again since; this point cannot be brought back.`);
      }
      if (!db.prepare('SELECT 1 FROM layers WHERE id = ?').get(state.layer_id)) {
        fail(409, 'The layer this object was on has been deleted since; it cannot be put back there.');
      }
      const before = snap(r);
      const n = applySnap(r.id, JSON.stringify({ ...state, deleted: false }));
      record(r.project_id, userId, r.id, 'update', before, snap(n), n.version, r.version);
      return row(r.id);
    });
  }

  /** A modify command's result: new, changed and deleted objects in one transaction and one undo step. */
  function applyMany(projectId, userId, { create = [], update = [], remove = [] }) {
    return tx(db, () => {
      const made = createBatch(projectId, userId, create);
      const changed = update.map(({ row: r, change }) => updateNow(r, userId, change));
      const gone = remove.map((r) => removeNow(r, userId));
      const ops = [...made, ...changed, ...gone].map((x) => x.opId);
      db.prepare('UPDATE operations SET group_id = ? WHERE id BETWEEN ? AND ?').run(Math.min(...ops), Math.min(...ops), Math.max(...ops));
      return { created: made.map((m) => m.entity), updated: changed.map((c) => c.entity), deleted: gone.map((g) => g.entity) };
    });
  }

  return { row, restore, create, createMany, update, updateMany, remove, removeMany, applyMany, undo: (p, u, may) => step(p, u, 'undo', may), redo: (p, u, may) => step(p, u, 'redo', may) };
}
