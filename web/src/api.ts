// Small fetch wrapper for the tracepoint API. Changing requests carry X-TP: 1 (the server's CSRF guard).
import type { Deletion } from './viewer/deletions';
import type { ScanPhotos } from './viewer/photocam';
import { getLang } from './i18n';
import { localizeServerMessage } from './servermsg';
import { traffic } from './traffic';
import type { Change } from './history/describe';

export interface User { id: number; username: string; displayName: string; role: 'master' | 'worker'; active?: boolean; createdAt?: string }
export interface Project {
  id: number; name: string; description: string; createdAt: string;
  origin: [number, number, number] | null; scanCount: number; pointCount: number;
  /** The start page's top view of the clouds (versioned address), or null without converted scans. */
  thumbnail: string | null;
  /** Masters only: scans not cleaned of noise since they were uploaded, and a running cleaning. */
  /** Scans shown densified (denser display). */
  denseScanIds: number[];
  noise?: { notCleaned: number; running: NoiseRun | null; preview: NoiseRun | null; auto: NoiseLevel | null };
}
export type NoiseCounts = Record<NoiseLevel, number>;
export interface NoiseState {
  scans: NoiseScan[]; notCleaned: number; running: NoiseRun | null; auto: NoiseLevel | null;
  /** The preview sweep: running, or done (every ready scan swept) with the totals. */
  preview: { running: NoiseRun | null; done: boolean; total: number; removed: NoiseCounts };
}
export interface NoiseRun { percent: number; done: number; total: number }
export interface NoiseScan {
  id: number; name: string; status: string; pointCount: number | null;
  denoiseLevel: NoiseLevel | null; denoisedAt: string | null; canUndo: boolean;
  state: { phase: 'waiting' | 'filtering' | 'converting'; percent: number } | null;
  preview: { total: number; removed: NoiseCounts } | null;
  previewState: { phase: 'waiting' | 'sweeping'; percent: number } | null;
}
export type ScanKind = 'drone' | 'slam' | 'terrestrial' | 'other';
/** Noise cleaning strengths (server/lib/denoise.js). */
export const NOISE_LEVELS = ['mild', 'medium', 'strong'] as const;
export type NoiseLevel = typeof NOISE_LEVELS[number];
/** What happened in a work area (masters). */
export interface AreaActivity { byWorker: number; changes7d: number; lastAt: string | null; lastBy: string | null; days: number[] }
/** A work area: a polygon in plan (real coordinates) for one worker. No cloud of its own: an area view shows the
 *  project's scans with the outside hidden. minZ / maxZ: the height range of the scans it touches (null: none). */
export interface Area {
  id: number; projectId: number; name: string; polygon: [number, number][]; color: string;
  workerId: number | null; workerName: string | null; minZ: number | null; maxZ: number | null; objectCount: number;
  /** Masters only: what happened in the area (see server/routes/areas.js). */
  activity?: AreaActivity;
}

/** The area this page works in (an area view): every request says so, the server files new drawing there. */
let areaContext: number | null = null;
export const setAreaContext = (id: number | null) => { areaContext = id; };
const areaHeader = (): Record<string, string> => (areaContext == null ? {} : { 'X-TP-Area': String(areaContext) });
export type ScanStatus = 'queued' | 'converting' | 'ready' | 'failed';
/** A scan in the classify dialog. */
export interface PointExportJob {
  id: string; name: string; format: 'las' | 'laz'; state: 'waiting' | 'running' | 'ready' | 'failed';
  percent: number; points: number | null; size: number | null; error: string | null;
}

export interface ClassifyScan {
  id: number; name: string; status: ScanStatus; pointCount: number | null;
  classifyMethod: string | null; classifiedAt: string | null;
  state: { phase: 'waiting' | 'classifying' | 'converting'; percent: number } | null;
}

export interface Scan {
  id: number; projectId: number; name: string; kind: ScanKind; status: ScanStatus; error: string | null;
  sourceBytes: number; pointCount: number | null; min: number[] | null; max: number[] | null;
  addedAt: string; convertedAt: string | null; url: string | null; log?: string[];
  /** When the ground was classified (null: never). */
  classifiedAt?: string | null;
  sourceFiles?: { name: string; bytes: number }[];
  /** Shown densified (denser display), chosen by a master. */
  densify?: boolean;
  /** Masters: normals being added to the ready scan in the background (shading), or queued for that. */
  background?: { phase: 'waiting' | 'export' | 'normals' | 'rebuild'; percent: number } | null;
}

export interface Layer {
  id: number; projectId: number; ownerId: number | null; ownerName: string | null; name: string;
  color: number; trueColor: number | null; linetype: string; lineweight: number; description: string; count: number;
}
export type LayerFields = Partial<Pick<Layer, 'name' | 'color' | 'trueColor' | 'linetype' | 'lineweight' | 'description'>>;
export interface LayerSet { id: number; name: string; sourceName: string; layers: { name: string }[]; createdAt: string }

export type V3 = [number, number, number];
export type EntityType = 'point' | 'line' | 'polyline' | 'circle';
export interface Entity {
  id: number; projectId: number; layerId: number; authorId: number | null; authorName: string | null; type: EntityType;
  geometry: { p?: V3; a?: V3; b?: V3; v?: V3[]; closed?: boolean; c?: V3; r?: number };
  props: { number?: number; code?: string }; version: number; updatedAt: string;
  /** The work area it was drawn in (null: the whole project). */
  areaId?: number | null;
  /** When it was drawn, and who changed it last and when (its latest change not undone). */
  createdAt?: string; changedAt?: string | null; changedByName?: string | null;
}
export interface EntityHistory { entity: Entity; deleted: boolean; version: number; changes: Change[] }
export type RecentChange = Change & { type: EntityType; number: number | null; code: string | null; deletedNow: boolean };
/** An undo/redo step; objects made together come back or go together (entities / removedIds). */
export interface StepResult {
  entity: Entity | null; entityId: number; kind: 'create' | 'update' | 'delete'; entities: Entity[]; removedIds: number[];
}

export interface TrashItem {
  id: number; kind: 'project' | 'scan' | 'scan-before-clean'; projectId: number; projectName: string | null;
  scanId: number | null; label: string; bytes: number; deletedBy: string | null; deletedAt: string; expiresAt: string;
}

/** What an import file holds (the server's preview). */
export interface ImportPreview {
  kind: 'dxf' | 'txt'; name: string; count: number; counts: Record<string, number>; flat: boolean; max: number;
  extent: { min: [number, number, number]; max: [number, number, number] } | null; farKm: number | null;
  skipped?: Record<string, number>; layers?: { name: string; count: number; exists: boolean }[];
  separator?: string; header?: boolean; errors?: { line: number; text: string }[]; errorCount?: number;
  duplicates?: number; unnumbered?: number; sample?: { line: number; number: number | null; p: [number, number, number]; code: string }[];
}

export class ApiError extends Error {
  /** The message is shown to people, so it is put into the interface language here. */
  constructor(public status: number, message: string, public code?: string) { super(localizeServerMessage(message, getLang())); }
}

/** Upload progress: fraction done, bytes sent, bytes in total. */
export type UploadProgress = (f: number, loaded: number, total: number) => void;

async function request<T>(method: string, url: string, body?: unknown, onProgress?: UploadProgress, signal?: AbortSignal): Promise<T> {
  if (body instanceof FormData && onProgress) return upload<T>(url, body, onProgress, signal);
  const headers: Record<string, string> = { ...areaHeader() };
  if (method !== 'GET') headers['X-TP'] = '1';
  let payload: BodyInit | undefined;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); traffic.addUp(payload.length); }
  const res = await fetch(url, { method, headers, body: payload, credentials: 'same-origin' });
  const data = (res.headers.get('content-type') || '').includes('json') ? await res.json() : null;
  // What came back may change the 3D view, which draws only when told (viewer/redraw.ts).
  dispatchEvent(new Event('tp-redraw'));
  if (res.status === 401 && !url.startsWith('/api/login') && !url.startsWith('/api/setup') && url !== '/api/session') {
    location.href = '/login';
  }
  if (!res.ok) throw new ApiError(res.status, data?.error || `Request failed (${res.status}).`, data?.code);
  return data as T;
}

/** XHR for uploads, because fetch has no upload progress. */
function upload<T>(url: string, body: FormData, onProgress: UploadProgress, signal?: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    signal?.addEventListener('abort', () => xhr.abort());
    xhr.onabort = () => reject(new ApiError(0, 'The upload was cancelled.'));
    xhr.open('POST', url);
    xhr.setRequestHeader('X-TP', '1');
    for (const [k, v] of Object.entries(areaHeader())) xhr.setRequestHeader(k, v);
    let sent = 0;
    xhr.upload.onprogress = (e) => {
      traffic.addUp(e.loaded - sent);
      sent = e.loaded;
      if (e.lengthComputable) onProgress(e.loaded / e.total, e.loaded, e.total);
    };
    xhr.onload = () => {
      let data: any = null;
      try { data = JSON.parse(xhr.responseText); } catch { /* not JSON */ }
      if (xhr.status >= 200 && xhr.status < 300) resolve(data as T);
      else reject(new ApiError(xhr.status, data?.error || `Upload failed (${xhr.status}).`));
    };
    xhr.onerror = () => reject(new ApiError(0, 'The connection to the server was lost during the upload.'));
    xhr.send(body);
  });
}

export const api = {
  session: () => request<{ user: User | null; setupNeeded: boolean }>('GET', '/api/session'),
  setup: (b: { code: string; username: string; displayName: string; password: string }) => request<{ user: User }>('POST', '/api/setup', b),
  login: (username: string, password: string) => request<{ user: User }>('POST', '/api/login', { username, password }),
  logout: () => request('POST', '/api/logout', {}),
  changePassword: (current: string, password: string) => request('POST', '/api/me/password', { current, password }),

  users: () => request<User[]>('GET', '/api/users'),
  createUser: (b: { username: string; displayName: string; password: string; role: string }) => request<User>('POST', '/api/users', b),
  updateUser: (id: number, b: Partial<{ displayName: string; role: string; active: boolean; password: string }>) =>
    request<User>('PATCH', `/api/users/${id}`, b),

  projects: () => request<Project[]>('GET', '/api/projects'),
  project: (id: number) => request<Project>('GET', `/api/projects/${id}`),
  createProject: (name: string, description: string) => request<Project>('POST', '/api/projects', { name, description }),
  updateProject: (id: number, b: Partial<{ name: string; description: string }>) => request<Project>('PATCH', `/api/projects/${id}`, b),
  deleteProject: (id: number, confirmName: string) => request('DELETE', `/api/projects/${id}`, { confirmName }),
  layers: (projectId: number) => request<Layer[]>('GET', `/api/projects/${projectId}/layers`),
  createLayer: (projectId: number, f: LayerFields & { name: string; personal?: boolean }) => request<Layer>('POST', `/api/projects/${projectId}/layers`, f),
  updateLayer: (id: number, f: LayerFields) => request<Layer>('PATCH', `/api/layers/${id}`, f),
  deleteLayer: (id: number) => request('DELETE', `/api/layers/${id}`),
  importLayers: (projectId: number, file: File) => {
    const form = new FormData();
    form.append('file', file, file.name);
    return request<{ added: Layer[]; set: LayerSet }>('POST', `/api/projects/${projectId}/layers/import`, form);
  },
  layerSets: () => request<LayerSet[]>('GET', '/api/layer-sets'),
  applyLayerSet: (projectId: number, setId: number) => request<{ added: Layer[] }>('POST', `/api/projects/${projectId}/layers/apply-set`, { setId }),
  renameLayerSet: (id: number, name: string) => request<LayerSet>('PATCH', `/api/layer-sets/${id}`, { name }),
  deleteLayerSet: (id: number) => request('DELETE', `/api/layer-sets/${id}`),
  entities: (projectId: number) => request<Entity[]>('GET', `/api/projects/${projectId}/entities`),
  history: (id: number) => request<EntityHistory>('GET', `/api/entities/${id}/history`),
  restoreEntity: (id: number, b: { opId: number; version: number; state?: 'before' | 'after' }) => request<Entity>('POST', `/api/entities/${id}/restore`, b),
  changes: (projectId: number, userId?: number | null) =>
    request<RecentChange[]>('GET', `/api/projects/${projectId}/changes${userId != null ? `?userId=${userId}` : ''}`),
  createEntity: (projectId: number, b: { layerId: number; type: EntityType; geometry: unknown; props?: unknown }) =>
    request<Entity>('POST', `/api/projects/${projectId}/entities`, b),
  /** Several objects at once, all or nothing, one undo step. */
  createEntities: (projectId: number, items: { layerId: number; type: EntityType; geometry: unknown; props?: unknown }[]) =>
    request<Entity[]>('POST', `/api/projects/${projectId}/entities/batch`, { items }),
  updateEntity: (id: number, b: { version: number; geometry?: unknown; props?: unknown; layerId?: number }) => request<Entity>('PATCH', `/api/entities/${id}`, b),
  deleteEntity: (id: number) => request('DELETE', `/api/entities/${id}`),
  updateEntities: (projectId: number, items: { id: number; version: number; geometry?: unknown; layerId?: number; props?: unknown }[]) =>
    request<Entity[]>('POST', `/api/projects/${projectId}/entities/update`, { items }),
  /** A modify command's result: new, changed and deleted objects in one step. */
  applyEntities: (projectId: number, b: { create: unknown[]; update: unknown[]; delete: number[] }) =>
    request<{ created: Entity[]; updated: Entity[]; deleted: number[] }>('POST', `/api/projects/${projectId}/entities/apply`, b),
  deleteEntities: (projectId: number, ids: number[]) => request<{ deleted: number[] }>('POST', `/api/projects/${projectId}/entities/delete`, { ids }),
  importPreview: (projectId: number, form: FormData) => request<ImportPreview>('POST', `/api/projects/${projectId}/import/preview`, form),
  importFile: (projectId: number, form: FormData) =>
    request<{ created: number; layers: number; renumbered: number; extent: ImportPreview['extent'] }>('POST', `/api/projects/${projectId}/import`, form),
  /** The export dialog's file: asked for with POST, saved under the server's file name. */
  exportFile: async (projectId: number, body: unknown) => {
    const res = await fetch(`/api/projects/${projectId}/export`, {
      method: 'POST', headers: { ...areaHeader(), 'X-TP': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(body), credentials: 'same-origin',
    });
    if (!res.ok) {
      const data = (res.headers.get('content-type') || '').includes('json') ? await res.json() : null;
      throw new ApiError(res.status, data?.error || `Request failed (${res.status}).`);
    }
    const cd = res.headers.get('content-disposition') ?? '';
    const star = /filename\*=UTF-8''([^;]+)/.exec(cd);
    const name = star ? decodeURIComponent(star[1]) : /filename="([^"]+)"/.exec(cd)?.[1] ?? 'export';
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement('a');
    a.href = url; a.download = name; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  },
  undo: (projectId: number) => request<StepResult>('POST', `/api/projects/${projectId}/undo`, {}),
  redo: (projectId: number) => request<StepResult>('POST', `/api/projects/${projectId}/redo`, {}),
  trash: () => request<{ items: TrashItem[]; days: number; totalBytes: number }>('GET', '/api/trash'),
  setTrashDays: (days: number) => request<{ days: number }>('PUT', '/api/trash/settings', { days }),
  restoreTrash: (id: number, withProject = false) => request<{ restored: number[] }>('POST', `/api/trash/${id}/restore`, { withProject }),
  deleteTrash: (id: number) => request('DELETE', `/api/trash/${id}`),
  emptyTrash: () => request('DELETE', '/api/trash'),
  projectMembers: (id: number) => request<number[]>('GET', `/api/projects/${id}/members`),
  setProjectMembers: (id: number, userIds: number[]) => request<number[]>('PUT', `/api/projects/${id}/members`, { userIds }),

  areas: (projectId: number) => request<Area[]>('GET', `/api/projects/${projectId}/areas`),
  createArea: (projectId: number, b: { name: string; polygon: [number, number][]; color: string; workerId: number | null }) =>
    request<Area>('POST', `/api/projects/${projectId}/areas`, b),
  updateArea: (id: number, b: Partial<{ name: string; color: string; workerId: number | null }>) => request<Area>('PATCH', `/api/areas/${id}`, b),
  /** New outlines for several areas at once (editing; a shared corner changes both). */
  shapeAreas: (projectId: number, areas: { id: number; polygon: [number, number][] }[]) =>
    request<Area[]>('POST', `/api/projects/${projectId}/areas/shape`, { areas }),
  deleteArea: (id: number) => request('DELETE', `/api/areas/${id}`),

  scans: (projectId: number) => request<Scan[]>('GET', `/api/projects/${projectId}/scans`),
  scan: (id: number) => request<Scan>('GET', `/api/scans/${id}`),
  uploadScan: (projectId: number, form: FormData, onProgress: UploadProgress, signal?: AbortSignal) =>
    request<Scan>('POST', `/api/projects/${projectId}/scans`, form, onProgress, signal),
  updateScan: (id: number, b: Partial<{ name: string; kind: ScanKind }>) => request<Scan>('PATCH', `/api/scans/${id}`, b),
  retryScan: (id: number) => request<Scan>('POST', `/api/scans/${id}/retry`, {}),
  deleteScan: (id: number) => request('DELETE', `/api/scans/${id}`),
  /** Scan photos: the index first (cameras.txt, images.txt without observations, map_config.json), then the photos. */
  uploadPhotoIndex: (scanId: number, form: FormData) => request<{ count: number; missing: string[] }>('POST', `/api/scans/${scanId}/photos/index`, form),
  uploadPhotos: (scanId: number, form: FormData, onProgress: UploadProgress, signal?: AbortSignal) =>
    request<{ stored: number; missing: string[] }>('POST', `/api/scans/${scanId}/photos`, form, onProgress, signal),
  photoSummary: (projectId: number) => request<{ scans: { scanId: number; count: number; expected: number }[] }>('GET', `/api/projects/${projectId}/photos/summary`),
  projectPhotos: (projectId: number) => request<{ scans: ScanPhotos[] }>('GET', `/api/projects/${projectId}/photos`),
  projectNoise: (projectId: number) => request<NoiseState>('GET', `/api/projects/${projectId}/denoise`),
  /** Sweep the scans for a noise preview (only those without a current one, or all with again). */
  previewNoise: (projectId: number, again = false) => request<{ scanIds: number[] }>('POST', `/api/projects/${projectId}/denoise/preview`, { again }),
  noisePreviewUrl: (projectId: number, level: NoiseLevel, v: string) => `/api/projects/${projectId}/denoise/preview.png?level=${level}&v=${encodeURIComponent(v)}`,
  projectClassify: (projectId: number) => request<{
    methods: string[]; scans: ClassifyScan[];
    service: { ok: true; gpu: string | null; model: string | null } | { ok: false; error: string };
  }>('GET', `/api/projects/${projectId}/classify`),
  stopClassify: (projectId: number) => request<{ dropped: number; finishing: number }>('POST', `/api/projects/${projectId}/classify/stop`),
  classifyProject: (projectId: number, method: 'ground' | 'ai', scope: 'all' | 'chosen', scanIds?: number[]) =>
    request<{ scanIds: number[] }>('POST', `/api/projects/${projectId}/classify`, { method, scope, scanIds }),
  setDenseScans: (projectId: number, scanIds: number[]) => request<{ scanIds: number[] }>('PUT', `/api/projects/${projectId}/densify`, { scanIds }),
  stopNoise: (projectId: number) => request<{ dropped: number; stopped: number; finishing: number }>('POST', `/api/projects/${projectId}/denoise/stop`),
  undoNoise: (projectId: number) => request<{ undone: number[]; skipped: { id: number; name: string; reason: string }[] }>('POST', `/api/projects/${projectId}/denoise/undo`),
  setAutoNoise: (projectId: number, level: NoiseLevel | null) => request<{ auto: NoiseLevel | null }>('PUT', `/api/projects/${projectId}/denoise/auto`, { level }),
  denoiseProject: (projectId: number, level: NoiseLevel, scope: 'new' | 'all' | 'chosen', scanIds?: number[]) =>
    request<{ scanIds: number[] }>('POST', `/api/projects/${projectId}/denoise`, { level, scope, scanIds }),
  /** Rebuild a scan without its noise (points with too few neighbours); the old version goes to the bin. */
  denoiseScan: (id: number, level: NoiseLevel) => request<{ scanId: number }>('POST', `/api/scans/${id}/denoise`, { level }),
  /** Permanently keep or remove the points inside a box (real coordinates); the scans are rebuilt. */
  /** Volume / Area over the scans shown (temporary, nothing stored). */
  quantity: (projectId: number, b: { outline: [number, number, number][]; scanIds: number[]; classes: number[] | null }) =>
    request<QuantityResult>('POST', `/api/projects/${projectId}/quantity`, b),
  /** Comments and tasks pinned in 3D. */
  comments: (projectId: number) => request<Comment[]>('GET', `/api/projects/${projectId}/comments`),
  addComment: (projectId: number, b: { p: V3; text: string; task: boolean; assigneeId: number | null }) => request<Comment>('POST', `/api/projects/${projectId}/comments`, b),
  updateComment: (id: number, b: { text?: string; task?: boolean; assigneeId?: number | null; done?: boolean }) => request<Comment>('PATCH', `/api/comments/${id}`, b),
  deleteComment: (id: number) => request<void>('DELETE', `/api/comments/${id}`),
  /** Who a task can be assigned to: the project's members and the masters. */
  people: (projectId: number) => request<{ id: number; displayName: string }[]>('GET', `/api/projects/${projectId}/people`),
  /** Contours over the ground of whole scans, saved into the drawing by the server (replacing earlier ones). */
  contours: (projectId: number, b: { scanIds: number[]; interval: number; every: number; layers: { basic: number; index: number } }) =>
    request<{ created: number; removed: number; noGround?: boolean }>('POST', `/api/projects/${projectId}/contours`, b),
  pointExports: (projectId: number) => request<PointExportJob[]>('GET', `/api/projects/${projectId}/points-exports`),
  startPointExport: (projectId: number, b: {
    format: 'las' | 'laz'; source: 'scans' | 'area' | 'box'; scanIds?: number[]; areaId?: number;
    box?: { center: number[]; size: number[]; yaw: number }; classes?: number[];
  }) => request<PointExportJob>('POST', `/api/projects/${projectId}/points-export`, b),
  /** A box, or polygons drawn on the screen (with their camera). */
  cleanScans: (projectId: number, b: { scanIds: number[]; mode: 'keep' | 'remove'; box?: { center: number[]; size: number[]; yaw: number }; polygons?: { m: number[]; poly: [number, number][] }[] }) =>
    request<{ deletion: PendingDeletion }>('POST', `/api/projects/${projectId}/clean`, b),
  /** Instant cleaning: the project's pending deletions (hidden at once, applied to the scans later). */
  getParcels: (projectId: number, range: number) => request<ParcelAnswer>('GET', `/api/projects/${projectId}/parcels?range=${range}`),
  listDeletions: (projectId: number) => request<{ deletions: PendingDeletion[] }>('GET', `/api/projects/${projectId}/deletions`),
  undoDeletion: (projectId: number, id: number) => request<void>('DELETE', `/api/projects/${projectId}/deletions/${id}`),
  applyDeletions: (projectId: number) => request<{ scanIds: number[] }>('POST', `/api/projects/${projectId}/deletions/apply`, {}),
  getAutoApply: () => request<AutoApply>('GET', '/api/cleaning/auto'),
  setAutoApply: (b: AutoApply) => request<AutoApply>('PUT', '/api/cleaning/auto', b),
};

/** A pending deletion: points of these scans inside (remove) or outside (keep) the shape, not yet applied. */
/** A cadastre parcel (C-KN): corners exactly as the cadastre gives them (national grid, metres). */
export interface Parcel { ref: string; label: string; area: number | null; rings: [number, number][][]; point: [number, number]; box: [number, number, number, number] }
export interface ParcelAnswer { status: 'off' | 'loading' | 'ready'; parcels: Parcel[]; pending: number; error: string | null }
export interface PendingDeletion extends Deletion { projectId: number; scanIds: number[]; userId: number | null; createdAt: string }
/** The automatic Apply: on or off, and the time of day (server time, HH:MM). */
export interface AutoApply { on: boolean; time: string }

/** A Volume / Area calculation (server/lib/volume.js): m³, m², m; highlight: heights above the base per cell. */
export interface QuantityResult {
  points: number; above?: number; below?: number; area?: number; surface?: number; maxHeight?: number; maxDepth?: number;
  cell?: number; emptyShare?: number; plane?: { cx: number; cy: number; cz: number; a: number; b: number };
  highlight?: { nx: number; ny: number; minX: number; minY: number; cell: number; h: string; mask: string };
}

/** A comment or task pinned at a point in 3D. */
export interface Comment {
  id: number; projectId: number; p: V3; text: string; authorId: number | null; authorName: string | null;
  task: boolean; assigneeId: number | null; assigneeName: string | null; doneAt: string | null; doneByName: string | null;
  createdAt: string; updatedAt: string;
}
