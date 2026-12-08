// The 3D view: one three.js scene with potree-core streaming the point clouds, tracepoint's own navigation,
// and room for the CAD overlay in the same scene.
//
// Precision: national-grid coordinates (S-JTSK: ~-487000, -1212000) don't fit 32-bit GPU floats, so the scene is
// rendered relative to the project origin. Poses, picks and everything the rest of the app sees stay in real
// (float64) coordinates; only this module subtracts/adds the origin.
import {
  Box3, CanvasTexture, Color, DataTexture, RGBAFormat, EquirectangularReflectionMapping, FloatType, HalfFloatType, InstancedMesh, LinearFilter, Matrix4, MeshBasicMaterial, NearestFilter,
  type Object3D, PerspectiveCamera, Quaternion, Raycaster, RedFormat, Scene, Sphere, SphereGeometry, SRGBColorSpace, Vector2, Vector3, Vector4,
  WebGLRenderer,
} from 'three';
import {
  ClipMode, PointColorType, PointShape, PointSizeType, Potree, PotreeRenderer, SPECTRAL, type IClipBox, type PointCloudOctree,
} from 'potree-core';
import type { Scan } from '../api';
import type { Box } from './boxmath';
import {
  attributeRange, availableColorModes, brightnessToShader, DEFAULT_DISPLAY, detailToNodePixels, effectiveColorMode, hasNormals, scanClassMask, scanColor, type AttrInfo, type ColorMode, type DisplaySettings,
} from './display';
import { blendPose, depthOf, direction, easeInOut, lookAt, orbit, pan, TOP_PITCH, topDown, worldPerPixel, zoom, type Pose, type V3 } from './navmath';
import { pickNearest, type PickSource } from './pick';
import { patchMaterial } from './shaderfix';
import { deletionKeeps, encodeDeletions, planKeep, type Deletion } from './deletions';
import { Densifier } from './densifier';
import { plainSky, skyCanvas, skyColorAt, skyFor } from './skies';
import { groundHeightFrom, groundSamplesNear, pickOnScreen, type Station } from './photocam';
import { DEFAULT_GROUND_H, disposePhotoSphere, makePhotoSphere, setSphereGround, sphereTextures, setSphereOpacity, type SpotPhoto } from './photosphere';
import { exitPose, photoFades, transitionMs } from './phototransition';
import { groundZAt, type GroundGrid } from './groundlookup';
import { classPalette } from './classes';
import { MotionBudget } from './motionbudget';
import { oncePerFrame } from '../perframe';
import { RedrawGate, SETTLE_MS } from './redraw';
import { createWorkerDecoder, installBrotliDecoder, loadingLimits, type Attr, type Decoder, type PoolLike, type WorkerLike } from './brotlipool';

// potree-core's RequestManager interface isn't re-exported from its index.
interface RequestManager {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
  getUrl(url: string): Promise<string>;
}

export interface Pick { position: V3; scanId: number | null }

/** One set of Brotli decoder workers for all clouds of the page (see brotlipool.ts). */
let brotliDecoder: Decoder | null = null;
const LIMITS = loadingLimits(navigator.hardwareConcurrency);
/**
 * A Brotli cloud gets our decoder in its worker pool. Called right when loadPointCloud resolves: potree-core asks
 * for the first decoder only after two more requests (root hierarchy and node), so none goes past us.
 */
function useOwnBrotliDecoder(pco: PointCloudOctree) {
  const loader = (pco.pcoGeometry as unknown as {
    loader?: { workerPool?: PoolLike; metadata?: { encoding?: string; attributes?: Attr[] } };
  }).loader;
  (pco.pcoGeometry as unknown as { maxNumNodesLoading: number }).maxNumNodesLoading = LIMITS.nodes;
  if (loader?.metadata?.encoding !== 'BROTLI' || !loader.workerPool || !loader.metadata.attributes) return;
  brotliDecoder ??= createWorkerDecoder(
    () => new Worker(new URL('./brotliworker.ts', import.meta.url), { type: 'module' }) as unknown as WorkerLike,
    LIMITS.decoders);
  installBrotliDecoder(loader.workerPool, loader.metadata.attributes.map((a) => ({ name: a.name, size: a.size })), brotliDecoder);
}

export interface ViewerOptions {
  /** Project origin (real coordinates); defaults to the first scan's minimum, rounded down to whole metres. */
  origin?: V3 | null;
  onCursor?: (pick: Pick | null) => void;
  /** Multisampling (smooth edges of lines and points); fixed for the view's lifetime (display.ts smoothEdges). */
  smoothEdges?: boolean;
}

/** Samples for the multisampled EDL buffer (where the graphics card can multisample its format). */
const EDL_SAMPLES = 4;

const FOV = 60;
/** Photo spot balls (metres). */
const MARKER_RADIUS = 0.22;
const MARKER_COLOR = 0xffb020, MARKER_HOVER = 0x4fc3ff;
/** Field of view while standing at a photo spot, until zoomed. */
const PHOTO_FOV = 75;
/** Leaving a spot (Esc): the photos fade out while the view pulls back over this long. */
const PHOTO_EXIT_MS = 700;
type PhotoSphere = Awaited<ReturnType<typeof makePhotoSphere>>;

/** Same-origin fetch, so the session cookie goes with every octree request and the server can check access. */
const requests: RequestManager = {
  fetch: (input, init) => fetch(input, { ...init, credentials: 'same-origin' }),
  getUrl: async (url) => url,
};

export class PointView {
  readonly element: HTMLElement;
  /** The three.js scene; CAD geometry goes here, positioned relative to `origin`. */
  readonly scene = new Scene();
  /** Drawn right after the cloud, against its depth: things that cut through the cloud (Q-Lock's plane). */
  readonly cut = new Scene();
  /** Drawn after the clouds and their Eye-Dome Lighting pass, which would otherwise paint over it (CAD drawing). */
  readonly overlay = new Scene();
  origin: V3 | null;
  private renderer: WebGLRenderer;
  private camera = new PerspectiveCamera(FOV, 1, 0.05, 100_000);
  private potree = Object.assign(new Potree(), { maxNumNodesLoading: LIMITS.nodes });
  private pointRenderer = new PotreeRenderer({ edl: { enabled: true, strength: 0.4, radius: 1.4 } });
  private clouds = new Map<number, PointCloudOctree>();
  private extents = new Map<number, { min: V3; max: V3 }>();
  private pending = new Set<number>();
  private pose: Pose = { position: [0, -100, 100], yaw: 0, pitch: -Math.PI / 4 };
  private topLock = false;
  private theme: 'dark' | 'light' = 'dark';
  private skyShown: string | null = null;
  private skyTexture: CanvasTexture | null = null;
  private densifier = new Densifier();
  /** Scans a master chose to show densified. */
  private denseScans = new Set<number>();
  private lockListeners = new Set<(on: boolean) => void>();
  /** A camera flight in progress (double-click); any mouse input stops it. */
  private flight: { from: Pose; to: Pose; start: number; ms: number } | null = null;
  private radius = 100;
  private pointerPx: { x: number; y: number } | null = null;
  private cursorQueued = false;
  private disposed = false;
  private options: ViewerOptions;
  private display: DisplaySettings = { ...DEFAULT_DISPLAY };
  private displayListeners = new Set<(d: DisplaySettings) => void>();
  /** Something besides the height colouring needs the ground surfaces (the cadastre parcels). */
  private groundsWanted = false;
  private attrs = new Map<number, AttrInfo[]>();
  private names = new Map<number, string>();
  /** Ground surfaces (height above ground), per scan: loading, ready as a texture, or not available. */
  private grounds = new Map<number, GroundState>();
  private scanListeners = new Set<() => void>();
  /** Clipping box (real coordinates): points outside are hidden and can't be picked. */
  private clip: Box | null = null;
  private clipShader: IClipBox | null = null;
  /** Pending deletions per scan (hidden on the GPU, skipped by picking) and each cloud's data texture. */
  private deletions = new Map<number, Deletion[]>();
  private deletionTextures = new Map<number, DataTexture>();
  /** The open work area's plan polygon: everything outside it is hidden in every scan (null: whole project). */
  private areaPolygon: [number, number][] | null = null;
  /** In an area view, Reset view frames the area instead of every loaded scan. */
  private home: { min: V3; max: V3 } | null = null;
  /** The selection being drawn for cleaning (red), shared by every cloud. */
  private selection: { tex: DataTexture; rows: number } | null = null;
  /** Called first on mouse events; return true to take the event (e.g. the clip box tool). */
  private interceptors: ((e: MouseEvent) => boolean)[] = [];
  private clickHandlers: ((e: MouseEvent, pick: Pick | null) => boolean)[] = [];
  private frameHandlers = new Set<() => void>();
  /** Whether a frame needs drawing (redraw.ts); `viewKey`: what fixes the camera's picture, compared each frame. */
  private redraw = new RedrawGate();
  private listeners = new AbortController();
  private viewKey = new Float64Array(34);
  /** potree-core could not send every loaded node to the GPU last frame (more follow on the next ones). */
  private gpuBacklog = false;
  /** The view's size in px, kept by the ResizeObserver: reading clientWidth in the frame loop forced the browser to
   *  lay the page out again after every label move (1.2 s of a 3 s orbit with a large drawing). */
  private vw = 0;
  private vh = 0;
  /** Changes whenever the camera's picture changes (screenStamp). */
  private stamp = 0;
  /** The point budget set in Display, and the share of it drawn while the view moves (motionbudget.ts). */
  private budget = 0;
  private motion = new MotionBudget();
  private budgetScale = 1;
  /** Points shown at full detail (the last still frame): the share while moving is of these, not of the budget. */
  private fullShown = 0;
  /**
   * Standing at a photo spot: the camera stays at the spot and only turns (and zooms); the spot's photos are drawn
   * all round it (the photo sphere), half see-through over the cloud and under the drawing. Turning in place keeps
   * them on the points (no parallax). move: the glide there (from the 3D view, or from the previous spot, whose
   * sphere `old` gives way meanwhile).
   */
  private photo: {
    center: V3; yaw: number; pitch: number; fov: number; sphere: PhotoSphere; old: PhotoSphere | null;
    move: { from: Pose; fromFov: number; start: number; ms: number } | null;
  } | null = null;
  /** When the photo spot's height above the ground was last measured, and whether points arrived since. */
  private groundMeasured = -Infinity;
  private groundStale = false;
  /** The sphere of the spot just left, fading out while the view pulls back. */
  private leaving: { sphere: PhotoSphere; start: number; fov: number } | null = null;
  private photoScene = new Scene();
  private photoOpacity = 0.6;
  private photoToken = 0;
  private photoListeners = new Set<(shown: boolean) => void>();
  /** Photo spots as balls (drawn against the cloud's depth, over the photos); a click on one calls markerPick. */
  private markerScene = new Scene();
  private markers: { list: Station[]; mesh: InstancedMesh } | null = null;
  private markerPick: ((s: Station) => void) | null = null;
  /** Whether a click may go to a ball (not while a drawing command wants the click). */
  markerClicks: () => boolean = () => true;
  /** The ball under the mouse (highlighted), or -1. */
  private markerHover = -1;
  /** A press on a ball: it is entered on release, unless the mouse moved away. */
  private markerPress: { index: number; x: number; y: number } | null = null;
  /** At a photo spot, a click on the picture (not on a ball): walk towards that point. */
  photoClick: ((pick: Pick) => void) | null = null;

  private constructor(element: HTMLElement, options: ViewerOptions) {
    this.element = element;
    this.options = options;
    this.origin = options.origin ?? null;
    this.renderer = new WebGLRenderer({ antialias: !!options.smoothEdges, alpha: false, preserveDrawingBuffer: false });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.setClearColor(new Color(0x000000));
    this.renderer.domElement.style.display = 'block';
    element.append(this.renderer.domElement);
    this.camera.up.set(0, 0, 1);
    this.setBudget(DEFAULT_DISPLAY.budget * 1_000_000);
    new ResizeObserver(() => this.resize()).observe(element);
    // Anything the user does over the view, a key anywhere, or news from the server (api.ts and live.ts send
    // tp-redraw) may change the picture: draw for a moment after each.
    const poke = () => this.invalidate(SETTLE_MS);
    const signal = this.listeners.signal;
    for (const type of ['pointerdown', 'pointermove', 'wheel']) element.addEventListener(type, poke, { passive: true, signal });
    for (const type of ['pointerup', 'keydown', 'keyup', 'tp-redraw', 'visibilitychange']) addEventListener(type, poke, { signal });
    this.resize();
  }

  /**
   * With smooth edges, potree-core's EDL buffer (points drawn there first) is multisampled like the screen. It may
   * replace that buffer on its first frame, so this runs before every frame; formats the card cannot multisample
   * (asked once) stay as they are.
   */
  private edlSamplesOk: boolean | null = null;
  /** Whether any loaded scan has per-point normals (shading applies to those). */
  anyNormals(): boolean { return [...this.attrs.values()].some((a) => hasNormals(a)); }
  /** Whether this view draws with multisampling (lines use it for their smooth ends too). */
  get smoothEdges(): boolean { return !!this.options.smoothEdges; }
  private multisampleEdl() {
    if (!this.options.smoothEdges) return;
    const rt = (this.pointRenderer as unknown as { edlPass?: { rtEDL?: { samples: number; texture: { type: number }; dispose(): void } } | null }).edlPass?.rtEDL;
    if (!rt || rt.samples === EDL_SAMPLES) return;
    if (this.edlSamplesOk === null) {
      const gl = this.renderer.getContext() as WebGL2RenderingContext;
      const fmt = rt.texture.type === FloatType ? gl.RGBA32F : rt.texture.type === HalfFloatType ? gl.RGBA16F : gl.RGBA8;
      try {
        const n = gl.getInternalformatParameter?.(gl.RENDERBUFFER, fmt, gl.SAMPLES) as Int32Array | null;
        this.edlSamplesOk = !!n && n.length > 0 && Math.max(...n) >= EDL_SAMPLES;
      } catch { this.edlSamplesOk = false; }
    }
    if (!this.edlSamplesOk) return;
    rt.samples = EDL_SAMPLES;
    rt.dispose(); // re-created multisampled on its next use
  }

  static async create(element: HTMLElement, options: ViewerOptions = {}): Promise<PointView> {
    const view = new PointView(element, options);
    view.installNavigation();
    view.loop();
    return view;
  }

  dispose() {
    this.disposed = true;
    this.listeners.abort();
    for (const id of [...this.clouds.keys()]) this.removeScan(id);
    this.pointRenderer.dispose();
    this.densifier.dispose();
    this.disposePhoto();
    this.dropLeaving();
    this.setMarkers(null);
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  // ---- render loop --------------------------------------------------------------------------
  private resize() {
    this.vw = this.element.clientWidth; this.vh = this.element.clientHeight;
    const w = Math.max(1, this.vw), h = Math.max(1, this.vh);
    this.renderer.setSize(w, h, true);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  private syncCamera() {
    const o = this.origin ?? [0, 0, 0];
    const ph = this.photo;
    const pose = this.currentPose();
    const p = pose.position, d = direction(pose.yaw, pose.pitch);
    this.camera.position.set(p[0] - o[0], p[1] - o[1], p[2] - o[2]);
    this.camera.lookAt(p[0] - o[0] + d[0], p[1] - o[1] + d[1], p[2] - o[2] + d[2]);
    const fov = ph ? (ph.move ? ph.move.fromFov + (ph.fov - ph.move.fromFov) * this.moveT(ph.move) : ph.fov)
      : this.leaving ? this.leaving.fov + (FOV - this.leaving.fov) * this.leaveT() : FOV;
    if (fov !== this.camera.fov) { this.camera.fov = fov; this.camera.updateProjectionMatrix(); }
    // Near plane follows the distance to what we look at: close-up work stays sharp, depth stays precise.
    const near = Math.min(5, Math.max(0.01, this.radius / 2000));
    if (Math.abs(near - this.camera.near) > 1e-6) { this.camera.near = near; this.camera.updateProjectionMatrix(); }
    this.camera.updateMatrixWorld();
  }

  /** Which scans may be densified (the denser display tick shows only when there are some). */
  setDenseScans(ids: number[]) {
    this.invalidate();
    this.denseScans = new Set(ids);
    this.densifier.reset();
  }

  hasDenseScans() { return this.denseScans.size > 0; }

  private loop = () => {
    if (this.disposed) return;
    requestAnimationFrame(this.loop);
    if (this.flight) {
      const f = this.flight, t = Math.min(1, (performance.now() - f.start) / f.ms);
      this.pose = blendPose(f.from, f.to, easeInOut(t));
      if (t >= 1) this.flight = null;
    }
    // Top lock: whatever moved the camera (fit, show object, double-click), it ends up looking straight down.
    if (this.topLock && !this.photo) this.pose = topDown(this.pose, Math.max(1, this.radius));
    if (this.vw < 2 || this.vh < 2) return;
    this.syncCamera();
    const clouds = [...this.clouds.values()];
    const start = performance.now();
    const loading = this.loading(clouds);
    const draw = this.redraw.shouldDraw(start, this.cameraKey(), this.moving(), loading);
    if (this.redraw.cameraMoved) this.stamp++;
    if (!draw) return;
    // potree-core picks the nodes to show (hiding everything else under a cloud); then the filler of the shown nodes
    // (denser display) is shown, and the frame drawn.
    this.gpuBacklog = clouds.length > 0 && this.potree.updatePointClouds(clouds, this.camera, this.renderer).exceededMaxLoadsToGPU;
    this.densifier.tick(this.denseScans.size ? clouds.filter((c) => {
      const id = (c.userData as { scanId?: number }).scanId ?? 0;
      return this.denseScans.has(id);
    }) : []);
    this.multisampleEdl();
    this.pointRenderer.render({ renderer: this.renderer, scene: this.scene, camera: this.camera, pointClouds: clouds });
    if (this.cut.children.length) {
      const auto = this.renderer.autoClear;
      this.renderer.autoClear = false;
      this.renderer.render(this.cut, this.camera);
      this.renderer.autoClear = auto;
    }
    if (this.photo) {
      const ph = this.photo;
      const k = ph.move ? this.moveT(ph.move) : 1;
      const f = photoFades(k, !!ph.old);
      setSphereOpacity(ph.sphere, this.photoOpacity * f.incoming);
      if (ph.old) setSphereOpacity(ph.old, this.photoOpacity * f.outgoing);
      const arrived = !!ph.move && k >= 1;
      if (arrived) {
        ph.move = null;
        if (ph.old) { this.photoScene.remove(ph.old); disposePhotoSphere(ph.old); ph.old = null; }
      }
      // How high the spot is above the ground: on arrival, then again as the points around it load (at most once a
      // second; it used to run on every frame, which on an office PC took longer than drawing the frame).
      if (arrived || ((loading || this.groundStale) && start - this.groundMeasured > 1000)) {
        this.groundStale = loading;
        this.groundMeasured = start;
        setSphereGround(ph.sphere, this.groundBelow(ph.center));
      } else if (loading) this.groundStale = true;
    }
    if (this.leaving) {
      const k = this.leaveT();
      setSphereOpacity(this.leaving.sphere, this.photoOpacity * (1 - k));
      if (k >= 1) { this.photoScene.remove(this.leaving.sphere); disposePhotoSphere(this.leaving.sphere); this.leaving = null; }
    }
    if (this.photo || this.leaving) {
      const auto = this.renderer.autoClear;
      this.renderer.autoClear = false;
      this.renderer.render(this.photoScene, this.camera);
      this.renderer.autoClear = auto;
    }
    if (this.markers?.mesh.visible) {
      const auto = this.renderer.autoClear;
      this.renderer.autoClear = false;
      this.renderer.render(this.markerScene, this.camera);
      this.renderer.autoClear = auto;
    }
    if (this.overlay.children.length) {
      const auto = this.renderer.autoClear;
      this.renderer.autoClear = false;
      this.renderer.clearDepth();
      this.renderer.render(this.overlay, this.camera);
      this.renderer.autoClear = auto;
    }
    // Labels and other page elements follow the view last: written before the drawing, every one of them made the
    // browser lay the page out again when potree-core read the canvas size (a third of a large drawing's orbit).
    for (const fn of this.frameHandlers) fn();
    const cost = performance.now() - start;
    this.redraw.drawCost(cost);
    // On a slow computer a moving view draws fewer points; they all come back once it stops.
    if (this.budgetScale === 1) this.fullShown = clouds.reduce((n, c) => n + c.numVisiblePoints, 0);
    const scale = this.motion.next(start, this.redraw.cameraMoved || this.moving(), cost);
    if (scale !== this.budgetScale) {
      this.budgetScale = scale;
      this.applyBudget();
      if (scale === 1) this.invalidate(); // the full picture once more after stopping
    }
  };

  private setBudget(points: number) {
    this.budget = points;
    this.applyBudget();
  }

  private applyBudget() {
    const full = this.budgetScale === 1 ? this.budget : Math.min(this.budget, this.fullShown || this.budget);
    this.potree.pointBudget = Math.max(1, Math.round(full * this.budgetScale));
  }

  /** What fixes the picture the camera takes: its pose, its lens, the canvas size. */
  private cameraKey(): Float64Array {
    const k = this.viewKey;
    k.set(this.camera.matrixWorld.elements, 0);
    k.set(this.camera.projectionMatrix.elements, 16);
    k[32] = this.vw;
    k[33] = this.vh;
    return k;
  }

  /** Something moves on screen by itself: a glide, a photo fading. */
  private moving(): boolean { return !!(this.flight || this.photo?.move || this.leaving); }

  /** Points are still arriving: a scan opening, nodes loading or on their way to the GPU, filler being worked out. */
  private loading(clouds: PointCloudOctree[]): boolean {
    if (this.gpuBacklog || this.pending.size || this.densifier.working) return true;
    return clouds.some((c) => ((c.pcoGeometry as { numNodesLoading?: number }).numNodesLoading ?? 0) > 0);
  }

  // ---- scans --------------------------------------------------------------------------------
  async addScan(scan: Scan): Promise<void> {
    if (!scan.url || this.clouds.has(scan.id) || this.pending.has(scan.id)) return;
    if (!this.origin && scan.min) this.origin = scan.min.map(Math.floor) as V3;
    this.pending.add(scan.id);
    try {
      const loading = this.potree.loadPointCloud(scan.url, requests).then((pco) => { useOwnBrotliDecoder(pco); return pco; });
      const [pco, attrs] = await Promise.all([loading, readAttributes(scan.url)]);
      if (!this.pending.has(scan.id) || this.disposed) { pco.dispose(); return; } // removed while loading
      const o = this.origin ?? [0, 0, 0];
      pco.position.set(pco.position.x - o[0], pco.position.y - o[1], pco.position.z - o[2]);
      pco.updateMatrix();
      pco.updateMatrixWorld(true);
      // The scan's RGB is already display-ready sRGB. potree-core's default (input sRGB, output linear) runs it
      // through linear → sRGB once more, which washes the colours out; with input = linear it passes unchanged.
      pco.material.inputColorEncoding = 0; // ColorEncoding.LINEAR (enum not exported by potree-core 2.0.17)
      patchMaterial(pco.material); // colour modes for PotreeConverter 2 data, see shaderfix.ts
      pco.userData = { scanId: scan.id };
      this.attrs.set(scan.id, attrs);
      this.names.set(scan.id, scan.name);
      if (scan.min && scan.max) this.extents.set(scan.id, { min: scan.min as V3, max: scan.max as V3 });
      this.scene.add(pco);
      this.clouds.set(scan.id, pco);
      this.applyClip(pco);
      this.applyDeletions(scan.id, pco);
      this.applySelection(pco);
      this.applyMaterials(); // the height ramp spans all scans, so every cloud is updated
      this.emitScans();
      this.invalidate();
    } finally {
      this.pending.delete(scan.id);
    }
  }

  removeScan(scanId: number) {
    this.invalidate();
    this.pending.delete(scanId);
    const pco = this.clouds.get(scanId);
    if (!pco) return;
    this.scene.remove(pco);
    pco.dispose();
    this.clouds.delete(scanId);
    this.deletionTextures.get(scanId)?.dispose();
    this.deletionTextures.delete(scanId);
    this.extents.delete(scanId);
    this.attrs.delete(scanId);
    this.names.delete(scanId);
    const g = this.grounds.get(scanId);
    if (g?.state === 'ready') g.texture.dispose();
    if (g?.state === 'building') clearTimeout(g.timer);
    this.grounds.delete(scanId);
    this.applyMaterials();
    this.emitScans();
  }

  setScanVisible(scanId: number, visible: boolean) {
    this.invalidate();
    const pco = this.clouds.get(scanId);
    if (pco) pco.visible = visible;
  }

  hasScan(scanId: number) { return this.clouds.has(scanId); }

  /** The scans shown now. */
  visibleScanIds(): number[] { return [...this.clouds.entries()].filter(([, pc]) => pc.visible).map(([id]) => id); }

  /** Frame all visible scans by their real extent (the octree's own box is a much larger cube). */
  fitAll() {
    if (this.home) { this.fitExtent(this.home.min, this.home.max); return; }
    const ids = [...this.clouds.entries()].filter(([, pc]) => pc.visible).map(([id]) => id);
    this.fitBox(ids.length ? ids : [...this.clouds.keys()]);
  }

  fitScan(scanId: number) { this.fitBox([scanId]); }

  private fitBox(ids: number[]) {
    const boxes = ids.map((id) => this.extents.get(id)).filter((b): b is { min: V3; max: V3 } => !!b);
    if (!boxes.length) return;
    const min = [0, 1, 2].map((i) => Math.min(...boxes.map((b) => b.min[i]))) as V3;
    const max = [0, 1, 2].map((i) => Math.max(...boxes.map((b) => b.max[i]))) as V3;
    this.fitExtent(min, max);
  }

  /** Look at a box of real coordinates (an import). */
  fitExtent(min: V3, max: V3) {
    const center: V3 = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
    const radius = Math.max(1, Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / 2);
    const fov = (FOV * Math.PI) / 180;
    const aspect = Math.max(0.2, this.vw / Math.max(1, this.vh));
    const halfAngle = Math.min(fov / 2, Math.atan(Math.tan(fov / 2) * aspect));
    const dist = (radius / Math.sin(halfAngle)) * 1.05;
    const yaw = this.pose.yaw, pitch = -Math.PI / 4;
    const d = direction(yaw, pitch);
    this.pose = { position: [center[0] - d[0] * dist, center[1] - d[1] * dist, center[2] - d[2] * dist], yaw, pitch };
    this.radius = dist;
  }

  setTopView() {
    const target = this.pickAt(this.vw / 2, this.vh / 2)?.position ?? this.pivotFallback();
    const dist = Math.max(10, Math.abs(depthOf(this.pose, target)));
    this.pose = { position: [target[0], target[1], target[2] + dist], yaw: 0, pitch: TOP_PITCH };
    this.radius = dist;
  }

  /** Lock the view to straight down, north up (a plan): the left button moves instead of rotating. */
  setTopLock(on: boolean) {
    if (on === this.topLock) return;
    this.topLock = on;
    if (on) { this.flight = null; this.setTopView(); }
    for (const fn of this.lockListeners) fn(on);
  }

  get topLocked() { return this.topLock; }

  onTopLock(fn: (on: boolean) => void) { this.lockListeners.add(fn); return () => this.lockListeners.delete(fn); }

  setBackground(theme: 'dark' | 'light') {
    this.invalidate();
    this.theme = theme;
    this.applySky();
  }

  /** The background (Point cloud → Background): a plain tone, or the gradient all round that turns with the view. */
  private applySky() {
    const sky = skyFor(this.display.sky, this.theme);
    if (sky === this.skyShown) return;
    this.skyShown = sky;
    this.skyTexture?.dispose();
    this.skyTexture = null;
    if (plainSky(sky)) {
      this.scene.background = null;
      const [r, g, b] = skyColorAt(sky, 0);
      this.renderer.setClearColor(new Color(`rgb(${r},${g},${b})`));
      return;
    }
    const tex = new CanvasTexture(skyCanvas(sky));
    tex.mapping = EquirectangularReflectionMapping;
    tex.colorSpace = SRGBColorSpace;
    this.skyTexture = tex;
    this.scene.background = tex;
    // The picture's up is three.js's +Y; the project's up is +Z (checked by rendering: +90° about X).
    this.scene.backgroundRotation.set(Math.PI / 2, 0, 0);
  }

  // ---- display ------------------------------------------------------------------------------
  /** Apply point shape, size, budget, EDL and colour settings (Display panel). */
  applyDisplay(d: DisplaySettings) {
    this.invalidate();
    this.display = { ...d };
    this.setBudget(d.budget * 1_000_000);
    this.pointRenderer.setEDL({ enabled: d.edl, strength: d.edlStrength, radius: d.edlRadius });
    this.densifier.enabled = d.denseView;
    this.applyMaterials();
    this.applySky();
    for (const fn of this.displayListeners) fn(this.display);
  }

  /** The display settings now in use. */
  displaySettings(): DisplaySettings { return { ...this.display }; }

  /** Called with the settings after every change (and not now). */
  onDisplayChanged(fn: (d: DisplaySettings) => void) { this.displayListeners.add(fn); return () => this.displayListeners.delete(fn); }

  /** Load the scans' ground surfaces even without the height colouring (the parcels lie on them). */
  setGroundsWanted(on: boolean) {
    this.groundsWanted = on;
    if (on) this.loadGrounds();
  }

  /** The ground surfaces loaded so far (scene coordinates, relative to the origin). */
  readyGroundGrids(): GroundGrid[] {
    const out: GroundGrid[] = [];
    for (const [id, g] of this.grounds) if (g.state === 'ready' && this.clouds.has(id)) out.push(g.grid);
    return out;
  }

  /** The lowest point of the loaded scans, scene z (null without scans). */
  lowestSceneZ(): number | null {
    const boxes = [...this.extents.values()];
    if (!boxes.length) return null;
    return Math.min(...boxes.map((b) => b.min[2])) - (this.origin ?? [0, 0, 0])[2];
  }

  /** Colour modes the loaded scans can show. */
  colorModes(): ColorMode[] { return availableColorModes([...this.attrs.values()]); }

  /** The colour mode actually shown for the project (falls back when the chosen one is missing). */
  shownColorMode(): ColorMode { return effectiveColorMode(this.display.color, this.colorModes()); }

  /** Scan colours (the scan colour mode), in the order they are given: by scan id. */
  scanLegend(): { id: number; name: string; color: [number, number, number] }[] {
    return this.scanOrder().map((id, i) => ({ id, name: this.names.get(id) ?? `#${id}`, color: scanColor(i) }));
  }

  /** Height above ground: 'ready' when every scan has its ground surface, else 'building' or 'failed'. */
  groundStatus(): 'ready' | 'building' | 'failed' {
    const states = [...this.clouds.keys()].filter((id) => id > 0).map((id) => this.grounds.get(id)?.state ?? 'building');
    if (states.includes('failed')) return 'failed';
    return states.includes('building') ? 'building' : 'ready';
  }

  private scanOrder() { return [...this.clouds.keys()].sort((a, b) => a - b); }

  /** Start loading the ground surfaces of the scans that need one (only while height above ground is shown). */
  private loadGrounds() {
    for (const id of this.clouds.keys()) {
      if (this.grounds.has(id)) continue;
      this.grounds.set(id, { state: 'building', timer: 0 });
      void this.fetchGround(id);
    }
  }

  private async fetchGround(id: number) {
    try {
      const res = await fetch(`/api/scans/${id}/ground`, { credentials: 'same-origin' });
      if (!this.clouds.has(id) || this.disposed) return;
      if (res.status === 202) { // being built on the server: ask again in a moment
        this.grounds.set(id, { state: 'building', timer: window.setTimeout(() => void this.fetchGround(id), 4000) });
        this.emitScans();
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = await res.arrayBuffer();
      const len = new DataView(buf).getUint32(0, true);
      const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, len))) as { x0: number; y0: number; z0: number; cell: number; nx: number; ny: number };
      const o = this.origin ?? [0, 0, 0];
      const heights = new Float32Array(buf.slice(4 + len, 4 + len + head.nx * head.ny * 4));
      for (let i = 0; i < heights.length; i++) heights[i] += head.z0 - o[2]; // relative to the project origin, as the scene
      const texture = new DataTexture(heights, head.nx, head.ny, RedFormat, FloatType);
      const linear = this.renderer.extensions.has('OES_texture_float_linear');
      texture.minFilter = texture.magFilter = linear ? LinearFilter : NearestFilter;
      texture.needsUpdate = true;
      this.grounds.set(id, { state: 'ready', texture, box: [head.x0 - o[0], head.y0 - o[1], head.nx * head.cell, head.ny * head.cell],
        grid: { x0: head.x0 - o[0], y0: head.y0 - o[1], cell: head.cell, nx: head.nx, ny: head.ny, heights } });
    } catch (e) {
      console.warn(`Ground surface of scan ${id} not available:`, e);
      this.grounds.set(id, { state: 'failed' });
    }
    this.applyMaterials();
    this.emitScans();
  }

  onScansChanged(fn: () => void) { this.scanListeners.add(fn); return () => this.scanListeners.delete(fn); }

  /** Once per frame: scans arrive one by one when a project opens, and each listener redraws (the Display panel). */
  private readonly emitScans = oncePerFrame(() => { if (!this.disposed) for (const fn of this.scanListeners) fn(); });

  private applyMaterials() {
    this.invalidate();
    const d = this.display;
    const o = this.origin ?? [0, 0, 0];
    const boxes = [...this.extents.values()];
    const zMin = boxes.length ? Math.min(...boxes.map((b) => b.min[2])) : 0;
    const zMax = boxes.length ? Math.max(...boxes.map((b) => b.max[2])) : 1;
    const all = [...this.attrs.values()];
    const intensity = attributeRange(all, 'intensity') ?? [0, 65535];
    const order = this.scanOrder();
    const fromGround = d.heightFrom === 'ground' && this.shownColorMode() === 'height';
    if (fromGround || this.groundsWanted) this.loadGrounds();
    for (const [scanId, pco] of this.clouds) {
      const m = pco.material;
      pco.minNodePixelSize = detailToNodePixels(d.detail);
      m.shape = d.shape === 'square' ? PointShape.SQUARE : d.shape === 'round' ? PointShape.CIRCLE : PointShape.PARABOLOID;
      m.pointSizeType = d.sizeMode === 'fixed' ? PointSizeType.FIXED : PointSizeType.ADAPTIVE;
      m.size = d.size;
      m.minSize = d.sizeMode === 'fixed' ? d.size : 1.5;
      const light = brightnessToShader(d.brightness);
      m.rgbGamma = light.gamma;
      m.rgbBrightness = light.offset;
      // Per scan: a scan without the chosen attribute falls back to RGB (or height) instead of showing black.
      const mode = effectiveColorMode(d.color, availableColorModes([this.attrs.get(scanId) ?? []]));
      const u = (m as unknown as { uniforms: Record<string, { value: unknown }> }).uniforms;
      const ground = fromGround ? this.grounds.get(scanId) : undefined;
      // Unticked classes stay hidden in every colour mode, in scans that have classes (a scan without them would
      // be all class 0 and vanish with "never classified").
      // Shading like 3Dsurvey, for scans with normals (others would read zero normals: left as they are).
      u.tpShadeOn.value = d.shading && hasNormals(this.attrs.get(scanId) ?? []) ? 1 : 0;
      u.tpShade.value = d.shadeStrength;
      u.tpClassHide.value = scanClassMask(this.attrs.get(scanId) ?? [], d.hiddenClasses);
      u.tpBand.value = mode === 'height' && d.heightBand > 0 ? 1 : 0;
      u.tpGroundOn.value = ground?.state === 'ready' ? 1 : 0;
      if (ground?.state === 'ready') { u.tpGround.value = ground.texture; u.tpGroundBox.value = new Vector4(...ground.box); }
      if (mode === 'rgb') m.pointColorType = PointColorType.RGB;
      else if (mode === 'height') {
        m.pointColorType = PointColorType.HEIGHT;
        m.gradient = SPECTRAL;
        if (d.heightBand > 0) { // the ramp repeats every band (shader: fract), from the origin's height
          m.heightMin = 0;
          m.heightMax = d.heightBand;
        } else if (ground?.state === 'ready') { // above the ground: 0 to 4 m covers kerbs, walls, cars and people
          m.heightMin = 0;
          m.heightMax = 4;
        } else {
          m.heightMin = zMin - o[2];
          m.heightMax = Math.max(zMin + 0.01, zMax) - o[2];
        }
      } else if (mode === 'scan') {
        m.pointColorType = PointColorType.COLOR;
        m.color = new Color(...scanColor(Math.max(0, order.indexOf(scanId))));
      } else if (mode === 'time') {
        m.pointColorType = PointColorType.SOURCE; // shaderfix.ts: the source colours are the capture time ramp
        m.gradient = SPECTRAL;
      } else if (mode === 'intensity') {
        m.pointColorType = PointColorType.INTENSITY;
        m.intensityRange = [intensity[0], Math.max(intensity[0] + 1, intensity[1])];
      } else {
        m.pointColorType = PointColorType.CLASSIFICATION;
        const pal = classPalette(d.hiddenClasses);
        m.classification = Object.fromEntries(Object.entries(pal).map(([k, v]) => [k, new Vector4(...v)])) as typeof m.classification;
      }
    }
  }


  // ---- picking ------------------------------------------------------------------------------
  /** The cloud point under a screen position (CSS pixels from the element's top-left), or null. */
  pickAt(x: number, y: number, tolerancePx = 6): Pick | null {
    const clouds = [...this.clouds.entries()].filter(([, pc]) => pc.visible);
    if (!clouds.length) return null;
    const org = this.origin ?? [0, 0, 0];
    this.syncCamera();
    const w = Math.max(1, this.vw), h = Math.max(1, this.vh);
    const ndc = new Vector2((x / w) * 2 - 1, -(y / h) * 2 + 1);
    const ray = new Raycaster();
    ray.setFromCamera(ndc, this.camera);
    const viewProj = new Matrix4().multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
    const angle = (tolerancePx * 2 * (this.camera.fov * Math.PI / 180)) / h; // generous: widen node spheres by ~2x the tolerance
    const sources: (PickSource & { node: Object3D; scanId: number })[] = [];
    const sphere = new Sphere();
    for (const [scanId, pco] of clouds) {
      // Unticked classes are hidden by the shader (tpClassHide): never picked either.
      const classHide = scanClassMask(this.attrs.get(scanId) ?? [], this.display.hiddenClasses);
      for (const node of pco.visibleNodes) {
        const sceneNode = node.sceneNode as Object3D & { geometry?: { attributes: { position?: { array: ArrayLike<number> }; classification?: { array: ArrayLike<number> } } } };
        const positions = sceneNode?.geometry?.attributes.position?.array;
        if (!positions) continue;
        sphere.copy(node.boundingSphere).applyMatrix4(pco.matrixWorld);
        sphere.radius += sphere.center.distanceTo(this.camera.position) * angle;
        if (!ray.ray.intersectsSphere(sphere)) continue;
        const matrix = new Matrix4().multiplyMatrices(viewProj, sceneNode.matrixWorld).elements;
        const clip = this.clipShader ? new Matrix4().multiplyMatrices(this.clipShader.inverse, sceneNode.matrixWorld).elements : undefined;
        const keeps = this.deletionKeepsFor(scanId);
        const world = sceneNode.matrixWorld.elements;
        const hidden = keeps ? (k: number) => {
          const x = positions[k * 3], y = positions[k * 3 + 1], z = positions[k * 3 + 2], e = world;
          return !keeps(e[0] * x + e[4] * y + e[8] * z + e[12] + org[0], e[1] * x + e[5] * y + e[9] * z + e[13] + org[1], e[2] * x + e[6] * y + e[10] * z + e[14] + org[2]);
        } : undefined;
        const classes = classHide ? sceneNode.geometry?.attributes.classification?.array : undefined;
        sources.push({ id: sources.length, positions, matrix, clip, hidden, classes, classHide, node: sceneNode, scanId });
      }
    }
    const hit = pickNearest(sources, [ndc.x, ndc.y], [(tolerancePx * 2) / w, (tolerancePx * 2) / h]);
    if (!hit) return null;
    const src = hit.source as (typeof sources)[number];
    const i = hit.index * 3;
    const local = new Vector3(src.positions[i], src.positions[i + 1], src.positions[i + 2]).applyMatrix4(src.node.matrixWorld);
    const o = this.origin ?? [0, 0, 0];
    return { position: [local.x + o[0], local.y + o[1], local.z + o[2]], scanId: src.scanId };
  }

  // ---- pending deletions -------------------------------------------------------------------
  /** The pending deletions of each scan (masters' cleaning not yet applied): hidden at once, never picked. */
  setDeletions(byScan: Map<number, Deletion[]>) {
    this.invalidate();
    this.deletions = new Map([...byScan].filter(([, l]) => l.length));
    for (const [scanId, pco] of this.clouds) this.applyDeletions(scanId, pco);
  }

  /** A work area's plan polygon (real coordinates): everything outside it is hidden and never picked; null: none. */
  setAreaFilter(polygon: [number, number][] | null) {
    this.invalidate();
    this.areaPolygon = polygon;
    for (const [scanId, pco] of this.clouds) this.applyDeletions(scanId, pco);
  }

  /** What Reset view frames (null: every loaded scan). */
  setHome(min: V3 | null, max?: V3) { this.home = min && max ? { min, max } : null; }

  /** What hides points of a scan: its pending deletions and the work area. */
  private deletionsOf(scanId: number): Deletion[] {
    const list = this.deletions.get(scanId) ?? [];
    // Encoded against the current origin, which the first scan sets when the project had none yet.
    return this.areaPolygon ? [...list, planKeep(this.areaPolygon, this.origin ?? [0, 0, 0])] : list;
  }

  /** Polygons drawn for cleaning, not deleted yet: their points show red (null: none). */
  setSelection(polygons: { m: number[]; poly: [number, number][] }[] | null) {
    this.invalidate();
    this.selection?.tex.dispose();
    this.selection = null;
    if (polygons?.length) {
      const e = encodeDeletions([{ id: 0, mode: 'remove', shape: { polygons } }], this.origin ?? [0, 0, 0]);
      const tex = new DataTexture(e.data, e.width, e.rows, RGBAFormat, FloatType);
      tex.minFilter = tex.magFilter = NearestFilter;
      tex.needsUpdate = true;
      this.selection = { tex, rows: e.rows };
    }
    for (const pco of this.clouds.values()) this.applySelection(pco);
  }

  private applySelection(pco: PointCloudOctree) {
    const u = (pco.material as unknown as { uniforms: Record<string, { value: unknown }> }).uniforms;
    u.tpSel.value = this.selection?.tex ?? null;
    u.tpSelRows.value = this.selection?.rows ?? 0;
    u.tpSelOn.value = this.selection ? 1 : 0;
  }

  private deletionKeepsFor(scanId: number) {
    const list = this.deletionsOf(scanId);
    return list.length ? deletionKeeps(list, this.origin ?? [0, 0, 0]) : null;
  }

  private applyDeletions(scanId: number, pco: PointCloudOctree) {
    const u = (pco.material as unknown as { uniforms: Record<string, { value: unknown }> }).uniforms;
    this.deletionTextures.get(scanId)?.dispose();
    this.deletionTextures.delete(scanId);
    const list = this.deletionsOf(scanId);
    const e = encodeDeletions(list, this.origin ?? [0, 0, 0]);
    if (!e.rows) { u.tpDelOn.value = 0; u.tpDelRows.value = 0; return; }
    const tex = new DataTexture(e.data, e.width, e.rows, RGBAFormat, FloatType);
    tex.minFilter = tex.magFilter = NearestFilter;
    tex.needsUpdate = true;
    this.deletionTextures.set(scanId, tex);
    u.tpDel.value = tex;
    u.tpDelRows.value = e.rows;
    u.tpDelOn.value = 1;
  }

  // ---- clipping -----------------------------------------------------------------------------
  /** Hide everything outside the box (or show all with null). */
  setClip(box: Box | null) {
    this.invalidate();
    this.clip = box ? { center: [...box.center], size: [...box.size], yaw: box.yaw } : null;
    this.clipShader = null;
    if (this.clip) {
      const o = this.origin ?? [0, 0, 0];
      const position = new Vector3(this.clip.center[0] - o[0], this.clip.center[1] - o[1], this.clip.center[2] - o[2]);
      const matrix = new Matrix4().compose(position, new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), this.clip.yaw),
        new Vector3(...this.clip.size));
      this.clipShader = {
        box: new Box3(new Vector3(-0.5, -0.5, -0.5), new Vector3(0.5, 0.5, 0.5)),
        matrix, inverse: matrix.clone().invert(), position,
      };
    }
    for (const pco of this.clouds.values()) this.applyClip(pco);
  }

  getClip(): Box | null { return this.clip; }

  private applyClip(pco: PointCloudOctree) {
    const m = pco.material;
    m.clipMode = this.clipShader ? ClipMode.CLIP_OUTSIDE : ClipMode.DISABLED;
    m.setClipBoxes(this.clipShader ? [this.clipShader] : []);
  }

  // ---- helpers for tools (real coordinates, CSS pixels relative to the element) ----------------
  /** Extents of the visible scans. */
  visibleExtents(): { min: V3; max: V3 }[] {
    return [...this.extents.entries()].filter(([id]) => this.clouds.get(id)?.visible !== false).map(([, e]) => e);
  }

  /** Scans currently in the view, with their extents. */
  loadedScans(): { scanId: number; visible: boolean; min: V3; max: V3 }[] {
    return [...this.extents.entries()].map(([scanId, e]) => ({ scanId, visible: this.clouds.get(scanId)?.visible !== false, ...e }));
  }

  /** The view ray through a pixel: origin (camera, real coordinates) and unit direction. */
  rayAt(x: number, y: number): { origin: V3; dir: V3 } {
    this.syncCamera();
    const w = Math.max(1, this.vw), h = Math.max(1, this.vh);
    const ray = new Raycaster();
    ray.setFromCamera(new Vector2((x / w) * 2 - 1, -(y / h) * 2 + 1), this.camera);
    const o = this.origin ?? [0, 0, 0], r = ray.ray;
    return { origin: [r.origin.x + o[0], r.origin.y + o[1], r.origin.z + o[2]], dir: [r.direction.x, r.direction.y, r.direction.z] };
  }

  /** Pixel position of a real point, or null when it is behind the camera. */
  toScreen(p: V3): { x: number; y: number } | null {
    this.syncCamera();
    const o = this.origin ?? [0, 0, 0];
    const v = new Vector3(p[0] - o[0], p[1] - o[1], p[2] - o[2]).applyMatrix4(this.camera.matrixWorldInverse);
    if (v.z >= 0) return null;
    v.applyMatrix4(this.camera.projectionMatrix);
    return { x: (v.x + 1) / 2 * this.vw, y: (1 - v.y) / 2 * this.vh };
  }

  /** A projector for many points at once (camera as of the current frame; call from onFrame). */
  screenProjector(): (p: V3) => { x: number; y: number } | null {
    const o = this.origin ?? [0, 0, 0];
    const m = this.camera.projectionMatrix.clone().multiply(this.camera.matrixWorldInverse);
    const w = this.vw, hgt = this.vh;
    const v = new Vector3();
    return (p) => {
      v.set(p[0] - o[0], p[1] - o[1], p[2] - o[2]).applyMatrix4(this.camera.matrixWorldInverse);
      if (v.z >= 0) return null;
      v.set(p[0] - o[0], p[1] - o[1], p[2] - o[2]).applyMatrix4(m);
      return { x: (v.x + 1) / 2 * w, y: (1 - v.y) / 2 * hgt };
    };
  }

  /**
   * How high the camera is above the surface (metres), for Street View: from a scan's ground surface when one is
   * loaded (height above ground colouring), else above the cloud point in the middle of the view; null if unknown.
   */
  heightAboveSurface(): number | null {
    const c = this.currentPose().position, o = this.origin ?? [0, 0, 0];
    for (const g of this.grounds.values()) {
      if (g.state !== 'ready') continue;
      const z = groundZAt(g.grid, c[0] - o[0], c[1] - o[1]);
      if (z !== null) return c[2] - o[2] - z;
    }
    const hit = this.pickAt(this.vw / 2, this.vh / 2, 30);
    return hit ? c[2] - hit.position[2] : null;
  }

  /**
   * How high `p` (a photo spot) is above the ground: from the cloud's loaded points around it (groundHeightFrom), else
   * a loaded ground surface, else the usual height of the hand-held scanner. The photos are laid on that ground.
   */
  private groundBelow(p: V3): number {
    const o = this.origin ?? [0, 0, 0];
    const x = p[0] - o[0], y = p[1] - o[1], z = p[2] - o[2];
    const R = 2.5;
    const pieces: { offset: ArrayLike<number>; positions: ArrayLike<number> }[] = [];
    const box = new Box3();
    for (const pco of this.clouds.values()) {
      if (!pco.visible) continue;
      for (const node of pco.visibleNodes) {
        const sceneNode = node.sceneNode as Object3D & { geometry?: { attributes: { position?: { array: ArrayLike<number> } } } };
        const pos = sceneNode?.geometry?.attributes.position?.array;
        if (!pos) continue;
        box.copy(node.boundingBox).applyMatrix4(pco.matrixWorld);
        if (x < box.min.x - R || x > box.max.x + R || y < box.min.y - R || y > box.max.y + R) continue;
        const e = sceneNode.matrixWorld.elements;
        // Octree pieces are only ever moved (never turned or scaled): their points are relative to e[12..14].
        const moved = e[0] === 1 && e[1] === 0 && e[2] === 0 && e[4] === 0 && e[5] === 1 && e[6] === 0 && e[8] === 0 && e[9] === 0 && e[10] === 1;
        if (moved) { pieces.push({ offset: [e[12], e[13], e[14]], positions: pos }); continue; }
        const v = new Vector3(), world = new Float32Array(pos.length);
        for (let i = 0; i < pos.length; i += 3) {
          v.set(pos[i], pos[i + 1], pos[i + 2]).applyMatrix4(sceneNode.matrixWorld);
          world[i] = v.x; world[i + 1] = v.y; world[i + 2] = v.z;
        }
        pieces.push({ offset: [0, 0, 0], positions: world });
      }
    }
    const samples = groundSamplesNear(pieces, [x, y, z], R);
    const fromPoints = groundHeightFrom(samples);
    if (fromPoints !== null) return fromPoints;
    for (const g of this.grounds.values()) {
      if (g.state !== 'ready') continue;
      const gz = groundZAt(g.grid, x, y);
      if (gz !== null) return Math.min(30, Math.max(0.3, z - gz));
    }
    return DEFAULT_GROUND_H;
  }

  // ---- scan photos --------------------------------------------------------------------------
  /**
   * Stand at a photo spot and look around in its photos (all of that moment: the fisheyes or the perspective views).
   * look: where to look first; null keeps the current direction (walking on along the street). Resolves when the
   * photos have loaded; the previous spot stays on screen until then.
   */
  async showPanorama(center: V3, photos: SpotPhoto[], look: { yaw: number; pitch: number } | null): Promise<void> {
    const token = ++this.photoToken;
    const o = this.origin ?? [0, 0, 0];
    const sphere = await makePhotoSphere([center[0] - o[0], center[1] - o[1], center[2] - o[2]], center, photos, 0, this.groundBelow(center));
    if (token !== this.photoToken || this.disposed) { disposePhotoSphere(sphere); return; }
    // Send the photos to the GPU one per frame (two full-size photos at once held the page for about 100 ms).
    for (const tex of sphereTextures(sphere)) {
      this.renderer.initTexture(tex);
      await new Promise((r) => requestAnimationFrame(r));
      if (token !== this.photoToken || this.disposed) { disposePhotoSphere(sphere); return; }
    }
    const prev = this.photo;
    // Glide from what is on screen now (the 3D view, or the spot we stand at, even mid-glide).
    const from = this.currentPose();
    const fromFov = this.camera.fov;
    // From the 3D view: look level along the way we faced (looking down from high up would stay looking down).
    const yaw = look?.yaw ?? (prev ? prev.yaw : from.yaw), pitch = look?.pitch ?? (prev ? prev.pitch : 0);
    if (prev?.old) { this.photoScene.remove(prev.old); disposePhotoSphere(prev.old); }
    this.dropLeaving();
    const old = prev ? prev.sphere : null;
    if (old) old.renderOrder = 0;
    sphere.renderOrder = 1;
    this.photoScene.add(sphere);
    this.flight = null;
    const dist = Math.hypot(center[0] - from.position[0], center[1] - from.position[1], center[2] - from.position[2]);
    this.photo = {
      center: [...center] as V3, yaw, pitch, fov: prev?.fov ?? PHOTO_FOV, sphere, old,
      move: { from: { ...from, position: [...from.position] as V3 }, fromFov, start: performance.now(), ms: transitionMs(dist) },
    };
    this.radius = 10;
    for (const fn of this.photoListeners) fn(true);
  }

  /** How far the glide to a spot has got (0…1, eased). */
  private moveT(m: { start: number; ms: number }) {
    return easeInOut(Math.min(1, (performance.now() - m.start) / m.ms));
  }

  private leaveT() {
    return this.leaving ? easeInOut(Math.min(1, (performance.now() - this.leaving.start) / PHOTO_EXIT_MS)) : 1;
  }

  private dropLeaving() {
    if (!this.leaving) return;
    this.photoScene.remove(this.leaving.sphere);
    disposePhotoSphere(this.leaving.sphere);
    this.leaving = null;
  }

  setPhotoOpacity(opacity: number) {
    this.invalidate();
    this.photoOpacity = opacity;
  }

  get photoShown() { return !!this.photo; }

  /**
   * Leave the photo spot. popOut (Esc, ✕): the view pulls back out of the ball, above and behind it, while the photos
   * fade. Otherwise carry on from the spot, looking the same way (when navigation takes over).
   */
  closePhoto(popOut: boolean) {
    this.invalidate();
    const ph = this.photo;
    this.photoToken++;
    if (!ph) return;
    const here = this.currentPose();
    const fov = this.camera.fov;
    this.pose = here;
    if (popOut) {
      // The sphere stays to fade out; the rest of the spot goes now.
      if (ph.old) { this.photoScene.remove(ph.old); disposePhotoSphere(ph.old); }
      this.dropLeaving();
      this.leaving = { sphere: ph.sphere, start: performance.now(), fov };
      this.photo = null;
      const to = exitPose(ph.center, ph.yaw, ph.pitch);
      this.flight = { from: { ...here, position: [...here.position] as V3 }, to, start: performance.now(), ms: PHOTO_EXIT_MS };
      this.radius = Math.hypot(7, 5);
    } else {
      this.disposePhoto();
    }
    for (const fn of this.photoListeners) fn(false);
  }

  /** The navigation pose of what is on screen (the photo spot's, while at one). */
  private currentPose(): Pose {
    const ph = this.photo;
    if (ph?.move) return blendPose(ph.move.from, { position: ph.center, yaw: ph.yaw, pitch: ph.pitch }, this.moveT(ph.move));
    return ph ? { position: [...ph.center] as V3, yaw: ph.yaw, pitch: ph.pitch } : this.pose;
  }

  onPhotoChange(fn: (shown: boolean) => void) { this.photoListeners.add(fn); return () => this.photoListeners.delete(fn); }

  private disposePhoto() {
    const ph = this.photo;
    if (!ph) return;
    for (const m of [ph.sphere, ph.old]) {
      if (!m) continue;
      this.photoScene.remove(m);
      disposePhotoSphere(m);
    }
    this.photo = null;
  }

  /** The photo spots as balls (null: none); onPick runs when one is clicked. */
  setMarkers(list: Station[] | null, onPick?: (s: Station) => void) {
    this.invalidate();
    const visible = this.markers?.mesh.visible ?? true;
    if (this.markers) {
      this.markerScene.remove(this.markers.mesh);
      this.markers.mesh.geometry.dispose();
      (this.markers.mesh.material as MeshBasicMaterial).dispose();
      this.markers = null;
    }
    this.markerPick = onPick ?? null;
    if (!list?.length) return;
    const o = this.origin ?? [0, 0, 0];
    const mesh = new InstancedMesh(new SphereGeometry(MARKER_RADIUS, 16, 10), new MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9 }), list.length);
    const m = new Matrix4();
    const c = new Color(MARKER_COLOR);
    list.forEach((st, i) => { mesh.setMatrixAt(i, m.makeTranslation(st.p[0] - o[0], st.p[1] - o[1], st.p[2] - o[2])); mesh.setColorAt(i, c); });
    mesh.instanceMatrix.needsUpdate = true;
    this.markerHover = -1;
    mesh.computeBoundingSphere();
    mesh.visible = visible;
    this.markerScene.add(mesh);
    this.markers = { list, mesh };
  }

  setMarkersVisible(on: boolean) { this.invalidate(); if (this.markers) this.markers.mesh.visible = on; this.hoverMarker(-1); }

  /**
   * The ball under a pixel (its index), if balls are shown and clicks may go to them: picked on screen, so a ball far
   * off is as easy to hit as one close by; a ball hidden behind the cloud does not count (outside a photo spot).
   */
  private markerAt(x: number, y: number): number {
    const mk = this.markers;
    if (!mk?.mesh.visible || !this.markerPick || !this.markerClicks()) return -1;
    const o = this.origin ?? [0, 0, 0];
    const w = this.vw, h = this.vh;
    const pxPerRad = h / 2 / Math.tan((this.camera.fov * Math.PI) / 360);
    const v = new Vector3();
    const balls = mk.list.map((st) => {
      v.set(st.p[0] - o[0], st.p[1] - o[1], st.p[2] - o[2]);
      const depth = -v.clone().applyMatrix4(this.camera.matrixWorldInverse).z;
      v.project(this.camera);
      return { x: (v.x + 1) / 2 * w, y: (1 - v.y) / 2 * h, depth, r: depth > 0 ? (MARKER_RADIUS * pxPerRad) / depth : 0 };
    });
    const i = pickOnScreen(balls, x, y, 7);
    if (i === null) return -1;
    if (!this.photo) {
      // Behind the cloud (a wall, the ground): not this ball.
      const hit = this.pickAt(x, y, 3);
      if (hit) {
        const c = this.currentPose().position;
        const st = mk.list[i].p;
        const dBall = Math.hypot(st[0] - c[0], st[1] - c[1], st[2] - c[2]);
        const dHit = Math.hypot(hit.position[0] - c[0], hit.position[1] - c[1], hit.position[2] - c[2]);
        if (dHit < dBall - 1.5) return -1;
      }
    }
    return i;
  }

  private hoverMarker(i: number) {
    const mk = this.markers;
    if (i === this.markerHover) return;
    this.invalidate();
    if (mk && this.markerHover >= 0 && this.markerHover < mk.list.length) {
      mk.mesh.setColorAt(this.markerHover, new Color(MARKER_COLOR));
      mk.mesh.setMatrixAt(this.markerHover, this.markerMatrix(this.markerHover, 1));
    }
    this.markerHover = mk ? i : -1;
    if (mk && i >= 0) {
      mk.mesh.setColorAt(i, new Color(MARKER_HOVER));
      mk.mesh.setMatrixAt(i, this.markerMatrix(i, 1.5));
    }
    if (mk) { mk.mesh.instanceMatrix.needsUpdate = true; if (mk.mesh.instanceColor) mk.mesh.instanceColor.needsUpdate = true; }
    // A hand instead of the drawing cross while over a ball (styles: .viewport.over-ball).
    this.element.classList.toggle('over-ball', i >= 0);
  }

  private markerMatrix(i: number, scale: number) {
    const o = this.origin ?? [0, 0, 0];
    const p = this.markers!.list[i].p;
    return new Matrix4().makeScale(scale, scale, scale).setPosition(p[0] - o[0], p[1] - o[1], p[2] - o[2]);
  }

  /**
   * The spot the user is looking at, for opening a map there: the cloud point under the mouse (atPointer: keys, not
   * buttons, where the mouse is on the button), else the one in the middle of the view, else the spot ahead. heading: where the camera looks, degrees clockwise from grid north.
   */
  lookTarget({ atPointer = true } = {}): { position: V3; heading: number } {
    const w = this.vw, h = this.vh;
    const hit = (atPointer && this.pointerPx && this.pickAt(this.pointerPx.x, this.pointerPx.y)) || this.pickAt(w / 2, h / 2, 30);
    const pose = this.currentPose();
    const heading = ((-pose.yaw * 180) / Math.PI % 360 + 360) % 360;
    // Nothing picked: the spot ahead that the view turns around, not the camera (high up, that can be far off the street).
    const d = direction(pose.yaw, pose.pitch), r = this.radius, c = pose.position;
    return { position: hit ? hit.position : [c[0] + d[0] * r, c[1] + d[1] * r, c[2] + d[2] * r], heading };
  }

  /**
   * Where north (+Y) points on screen, in degrees clockwise from up (for the north arrow). Looking level, "into the
   * screen" counts as up, so the arrow still points the right way when the camera is not looking down.
   */
  northAngle(): number {
    const n = new Vector3(0, 1, 0).transformDirection(this.camera.matrixWorldInverse);
    return (Math.atan2(n.x, n.y - n.z) * 180) / Math.PI;
  }

  /** Real coordinates → scene coordinates (for objects added to `scene`). */
  toScene(p: V3): Vector3 {
    const o = this.origin ?? [0, 0, 0];
    return new Vector3(p[0] - o[0], p[1] - o[1], p[2] - o[2]);
  }

  /** Let a tool see mouse events before navigation does (first: before the tools added earlier). */
  addInterceptor(fn: (e: MouseEvent) => boolean, first = false) { if (first) this.interceptors.unshift(fn); else this.interceptors.push(fn); }

  /** The camera's view-projection matrix (column-major) for coordinates relative to the project origin. */
  viewProjection(): number[] {
    this.camera.updateMatrixWorld();
    return this.camera.projectionMatrix.clone().multiply(this.camera.matrixWorldInverse).elements.slice();
  }

  /** The camera's position in scene coordinates (relative to the project origin). */
  cameraScenePosition(): Vector3 { return this.camera.position.clone(); }

  /** A left click without dragging, with the cloud point under the cursor. A handler returning true takes it. */
  onClick(fn: (e: MouseEvent, pick: Pick | null) => boolean, first = false) { if (first) this.clickHandlers.unshift(fn); else this.clickHandlers.push(fn); }

  /** The real point under a screen position: the cloud point there, else on the view ray at the orbit distance. */
  pointAtScreen(x: number, y: number, pick?: Pick | null): V3 {
    const hit = pick === undefined ? this.pickAt(x, y) : pick;
    if (hit) return hit.position as V3;
    this.syncCamera();
    const ray = new Raycaster();
    ray.setFromCamera(new Vector2((x / Math.max(1, this.vw)) * 2 - 1, -(y / Math.max(1, this.vh)) * 2 + 1), this.camera);
    const q = ray.ray.at(this.radius, new Vector3());
    const o = this.origin ?? [0, 0, 0];
    return [q.x + o[0], q.y + o[1], q.z + o[2]];
  }

  /** Called before every frame is drawn (camera already updated). Returns a remover. */
  /** A number that changes whenever the camera's picture does: what was projected to the screen is still valid while
   *  it stays the same (the drawing tools keep their objects' screen positions). */
  screenStamp() { return this.stamp; }

  /** The picture changed (something drawn, a setting): draw the next frame, and keep drawing for ms after it. */
  invalidate(ms = 0) { this.redraw.invalidate(performance.now(), ms); }

  onFrame(fn: () => void) { this.frameHandlers.add(fn); return () => this.frameHandlers.delete(fn); }

  /** Real coordinates of the camera. */
  cameraPosition(): V3 { return [...this.currentPose().position]; }

  /** The drawing buffer size in CSS pixels (for screen-sized lines). */
  viewportSize(): { width: number; height: number } { return { width: this.vw, height: this.vh }; }

  // ---- navigation ---------------------------------------------------------------------------
  /** A point in front of the camera when nothing is under the cursor. */
  private pivotFallback(): V3 {
    const p = this.pose.position, d = direction(this.pose.yaw, this.pose.pitch);
    return [p[0] + d[0] * this.radius, p[1] + d[1] * this.radius, p[2] + d[2] * this.radius];
  }

  private setRadiusTo(target: V3) {
    const p = this.pose.position;
    this.radius = Math.max(0.1, Math.hypot(target[0] - p[0], target[1] - p[1], target[2] - p[2]));
  }

  private installNavigation() {
    const el = this.element;
    let drag: { button: number; x: number; y: number; pivot: V3; depth: number; moved: boolean } | null = null;
    const local = (e: MouseEvent) => {
      const r = el.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };

    el.addEventListener('contextmenu', (e) => e.preventDefault());
    // Tools first (capture phase): a tool that takes the event stops navigation from seeing it.
    // Presses on what sits over the view (the photo bar, the map buttons, the clipping box controls) are theirs.
    const onCanvas = (e: Event) => e.target === this.renderer.domElement;
    for (const type of ['mousedown', 'dblclick'] as const) {
      el.addEventListener(type, (e) => {
        if (!onCanvas(e)) return;
        // A ball under the mouse goes before the tools (entered on release, see mouseup).
        if (type === 'mousedown' && e.button === 0) {
          const p = local(e);
          const i = this.markerAt(p.x, p.y);
          if (i >= 0) { this.markerPress = { index: i, x: e.clientX, y: e.clientY }; e.preventDefault(); e.stopPropagation(); return; }
        }
        if (type === 'dblclick' && this.markerPress) { e.stopPropagation(); return; }
        if (this.interceptors.some((fn) => fn(e))) { e.preventDefault(); e.stopPropagation(); }
      }, true);
    }
    // Double-click: fly to the point under the cursor (3Dsurvey / Potree habit).
    el.addEventListener('dblclick', (e) => {
      if (e.button !== 0 || !onCanvas(e)) return;
      const p = local(e);
      const target = this.pickAt(p.x, p.y)?.position;
      if (!target) return;
      this.closePhoto(false);
      const from = this.pose.position;
      const dist = Math.max(1, Math.hypot(target[0] - from[0], target[1] - from[1], target[2] - from[2]) * 0.25);
      this.flight = { from: { ...this.pose, position: [...from] }, to: lookAt(from, target, dist), start: performance.now(), ms: 550 };
      this.radius = dist;
    });
    el.addEventListener('mousedown', (e) => {
      if ((e.button !== 0 && e.button !== 1) || !onCanvas(e)) return;
      if (e.button === 1) e.preventDefault(); // no autoscroll
      if (e.detail < 2) this.flight = null; // a new drag takes over from a flight (not the double-click's own 2nd press)
      const p = local(e);
      const pivot = this.pickAt(p.x, p.y)?.position ?? this.pivotFallback();
      drag = { button: e.button, x: e.clientX, y: e.clientY, pivot, depth: Math.max(0.5, depthOf(this.currentPose(), pivot)), moved: false };
    });
    addEventListener('mousemove', (e) => {
      if (!drag) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) < 3) return;
      if (this.photo && drag.button === 0) {
        // At a photo spot: turn the head, the picture follows the mouse.
        drag.moved = true;
        drag.x = e.clientX; drag.y = e.clientY;
        const k = (this.photo.fov * Math.PI) / 180 / Math.max(200, el.clientHeight);
        this.photo.yaw += dx * k;
        this.photo.pitch = Math.max(-1.5, Math.min(1.5, this.photo.pitch + dy * k));
        return;
      }
      if (!drag.moved) this.closePhoto(false);
      drag.moved = true;
      drag.x = e.clientX; drag.y = e.clientY;
      if (drag.button === 0 && !this.topLock) {
        const k = (2 * Math.PI) / Math.max(400, el.clientWidth);
        this.pose = orbit(this.pose, drag.pivot, -dx * k, -dy * k);
      } else {
        this.pose = pan(this.pose, dx, dy, worldPerPixel(drag.depth, FOV, el.clientHeight));
      }
      this.setRadiusTo(drag.pivot);
    });
    addEventListener('mouseup', (e) => {
      const press = this.markerPress;
      this.markerPress = null;
      if (press && e.button === 0) {
        const st = this.markers?.list[press.index];
        if (st && Math.hypot(e.clientX - press.x, e.clientY - press.y) < 6) this.markerPick?.(st);
        return;
      }
      const d = drag;
      drag = null;
      if (!d || d.moved || d.button !== 0 || e.button !== 0) return;
      const p = local(e);
      const pick = this.pickAt(p.x, p.y);
      // At a photo spot with no drawing command waiting for the click: walk that way.
      if (this.photo && this.photoClick && this.markerClicks()) { if (pick) this.photoClick(pick); return; }
      if (!this.clickHandlers.length) return;
      this.clickHandlers.some((fn) => fn(e, pick));
    });

    el.addEventListener('wheel', (e) => {
      if (!onCanvas(e)) return;
      e.preventDefault();
      this.flight = null;
      if (this.photo) { // at a photo spot the wheel zooms the picture (the camera stays at the spot)
        this.photo.fov = Math.max(12, Math.min(100, this.photo.fov * Math.pow(0.88, -Math.sign(e.deltaY))));
        return;
      }
      const p = local(e);
      const target = this.pickAt(p.x, p.y)?.position ?? this.pivotFallback();
      const steps = -Math.sign(e.deltaY) * Math.min(3, Math.max(1, Math.abs(e.deltaY) / 100));
      this.pose = zoom(this.pose, target, steps);
      this.setRadiusTo(target);
    }, { passive: false });

    el.addEventListener('mousemove', (e) => {
      this.pointerPx = local(e);
      if (!drag && !this.markerPress) this.hoverMarker(onCanvas(e) ? this.markerAt(this.pointerPx.x, this.pointerPx.y) : -1);
      // Not while dragging the view round: the pick redraws the cloud, which cost a slow computer a third of each frame.
      if (this.cursorQueued || !this.options.onCursor || e.buttons) return;
      this.cursorQueued = true;
      requestAnimationFrame(() => {
        this.cursorQueued = false;
        if (this.pointerPx) this.options.onCursor?.(this.pickAt(this.pointerPx.x, this.pointerPx.y));
      });
    });
    el.addEventListener('mouseleave', () => { this.pointerPx = null; this.hoverMarker(-1); this.options.onCursor?.(null); });
  }
}

type GroundState =
  | { state: 'building'; timer: number }
  | { state: 'ready'; texture: DataTexture; box: [number, number, number, number]; grid: GroundGrid }
  | { state: 'failed' };

/** Attribute names and value ranges from a scan's metadata.json (PotreeConverter 2). */
async function readAttributes(url: string): Promise<AttrInfo[]> {
  try {
    const res = await fetch(url, { credentials: 'same-origin' });
    const meta = await res.json() as { attributes?: { name: string; min?: number[]; max?: number[] }[] };
    return (meta.attributes ?? []).filter((a) => a.name !== 'position' && Array.isArray(a.min) && Array.isArray(a.max))
      .map((a) => ({ name: a.name, min: a.min!, max: a.max! }));
  } catch {
    return [];
  }
}
