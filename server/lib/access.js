// Who may see which project, area and drawing. Shared by app.js and the routers.
import { entityInside, entityTouches, extentTouches } from './areas.js';
import { ENTITY_SELECT } from './entities.js';
import { fail, needUser } from './http.js';

export function createAccess(db) {
  const projectRow = (id) => db.prepare(`
    SELECT p.*, (SELECT COUNT(*) FROM scans s WHERE s.project_id = p.id AND s.deleted_at IS NULL) AS scan_count,
      (SELECT COALESCE(SUM(point_count), 0) FROM scans s WHERE s.project_id = p.id AND s.deleted_at IS NULL) AS point_count,
      (SELECT json_group_array(json_object('id', s.id, 'converted_at', s.converted_at)) FROM scans s
        WHERE s.project_id = p.id AND s.deleted_at IS NULL AND s.status = 'ready') AS ready_scans,
      (SELECT json_group_array(s.id) FROM scans s
        WHERE s.project_id = p.id AND s.deleted_at IS NULL AND s.densify = 1) AS dense_ids
    FROM projects p WHERE p.id = ? AND p.deleted_at IS NULL`).get(id);

  // Workers see a project they are a member of, and read the scans touching their own areas (the viewer hides the
  // outside of the area; the server keeps their drawing to it).
  const isMember = (userId, projectId) => !!db.prepare('SELECT 1 FROM project_members WHERE project_id = ? AND user_id = ?').get(projectId, userId);
  const canSeeProject = (user, projectId) => !!projectRow(projectId) && (user.role === 'master' || isMember(user.id, projectId));
  const visibleProject = (req, id) => {
    const user = needUser(req);
    const row = projectRow(Number(id));
    if (!row || !canSeeProject(user, row.id)) fail(404, 'No such project.');
    return row;
  };

  // ---- work areas ---------------------------------------------------------------------------
  const areaRow = (id) => db.prepare('SELECT * FROM areas WHERE id = ?').get(id);
  const projectAreas = (projectId) => db.prepare('SELECT * FROM areas WHERE project_id = ? ORDER BY id').all(projectId)
    .map((a) => ({ ...a, poly: JSON.parse(a.polygon) }));
  /** May this person read this scan's points: masters any scan of a project they see; a worker a ready scan whose
   *  extent touches one of their own areas in the scan's project. */
  const canReadScan = (user, s) => {
    if (!s || !canSeeProject(user, s.project_id)) return false;
    if (user.role === 'master') return true;
    if (s.status !== 'ready' || s.min_x == null) return false;
    return projectAreas(s.project_id).some((a) => a.worker_id === user.id && extentTouches(a.poly, [s.min_x, s.min_y], [s.max_x, s.max_y]));
  };
  /** A master may open any area of a project they see; a worker only the areas assigned to them. */
  const canUseArea = (user, a) => !!a && canSeeProject(user, a.project_id) && (user.role === 'master' || a.worker_id === user.id);

  /** The area a request works in (header X-TP-Area), or null for the whole project. 404 if not theirs. */
  const areaOf = (req, projectId) => {
    const raw = req.get('x-tp-area');
    if (raw == null || raw === '') return null;
    const a = areaRow(Number(raw));
    if (!a || a.project_id !== projectId || !canUseArea(needUser(req), a)) fail(404, 'No such area.');
    return { ...a, poly: JSON.parse(a.polygon) };
  };

  /** The area a read of the drawing works in. Workers work only in their own areas: the whole project is master-only. */
  const viewArea = (req, projectId) => {
    const area = areaOf(req, projectId);
    if (!area && needUser(req).role !== 'master') fail(403, 'Open your work area to see the drawing.');
    return area;
  };

  /**
   * Where this person may put drawing: masters anywhere; a worker only entirely inside the work area they work in
   * (none open: nowhere). Returns a check (type, geometry) that fails with 403 outside.
   */
  const drawCheck = (req, projectId) => {
    const user = needUser(req);
    if (user.role === 'master') return () => {};
    const area = areaOf(req, projectId);
    const poly = area ? JSON.parse(area.polygon) : null;
    return (type, geometry) => {
      if (!poly || !entityInside(poly, { type, geometry })) fail(403, 'Draw only inside your work area.');
    };
  };

  /** Does an entity row show in an area: drawn in it, or drawn in the whole project and touching it. */
  const inArea = (area, e) => e.area_id === area.id
    || (e.area_id == null && entityTouches(area.poly, { type: e.type, geometry: JSON.parse(e.geometry) }));

  /** May this person change an object: masters always; drawing in an area belongs to the area's current worker
   *  (also what an earlier worker drew there); whole-project drawing to its author. */
  const canChangeEntity = (user, e) => {
    if (user.role === 'master') return true;
    if (e.area_id != null) return areaRow(e.area_id)?.worker_id === user.id;
    return e.author_id === user.id;
  };

  /** The entity rows a person sees in a project: whole view (master: all; worker: what they may change), or one area. */
  const visibleEntities = (user, projectId, area) => {
    const rows = db.prepare(`${ENTITY_SELECT}
      WHERE e.project_id = ? AND e.deleted_at IS NULL ORDER BY e.id`).all(projectId);
    if (area) return rows.filter((e) => inArea(area, e));
    return user.role === 'master' ? rows : rows.filter((e) => canChangeEntity(user, e));
  };

  /** Live-message filter for an object: masters, its author, and the workers of the areas it shows in. */
  const entityAudience = (e) => {
    const workers = new Set(projectAreas(e.project_id).filter((a) => a.worker_id != null && inArea(a, e)).map((a) => a.worker_id));
    return (u) => u.role === 'master' || u.id === e.author_id || workers.has(u.id);
  };
  /** Everyone working in a project: masters, members (a "reload the drawing" message). */
  const projectAudience = (projectId) => (u) => u.role === 'master' || isMember(u.id, projectId);

  return { projectRow, isMember, canSeeProject, visibleProject, areaRow, projectAreas, canReadScan, canUseArea, areaOf, viewArea, drawCheck, inArea, canChangeEntity, visibleEntities, entityAudience, projectAudience };
}
