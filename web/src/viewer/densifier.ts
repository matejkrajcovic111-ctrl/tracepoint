// The denser display in the 3D view: filler points (densify.ts) for the finest octree nodes on screen, each set in a
// child object of its node, drawn with the node's own material and per-node settings. Picking reads only the node's
// own geometry, so the filler is never snapped to. Switched off, every filler object is removed and freed.
import { BufferAttribute, BufferGeometry, Points } from 'three';
import type { PointCloudOctree } from 'potree-core';
import { fillerAttribute, fillKind, type Typed } from './densify';

/** Nodes bigger than this are left alone (memory). */
const MAX_POINTS = 250_000;
/** Nodes worked on at the same time. */
const PARALLEL = 2;

type SceneNode = Points & { geometry: BufferGeometry };

export class Densifier {
  private on = false;
  private done = new Map<SceneNode, Points | null>(); // null: being worked on, or nothing to add
  private worker: Worker | null = null;
  private ids = 0;
  private waiting = new Map<number, (pairs: Uint32Array) => void>();
  private busy = 0;

  set enabled(on: boolean) {
    if (on === this.on) return;
    this.on = on;
    if (!on) this.clear();
  }

  get enabled() { return this.on; }

  /** Once a frame, after potree-core chose the nodes: show the filler of shown nodes, start work on new finest nodes,
   *  drop the filler of nodes potree-core has unloaded. */
  tick(clouds: PointCloudOctree[]) {
    if (!this.on) return;
    for (const [node, child] of this.done) {
      if (!node.parent) { this.free(child); this.done.delete(node); } else if (child) {
        child.layers.mask = node.layers.mask;
        child.visible = node.visible;
        child.matrixWorld.copy(node.matrixWorld);
      }
    }
    for (const pco of clouds) {
      for (const n of pco.visibleNodes) {
        if (this.busy >= PARALLEL) return;
        const node = n.sceneNode as SceneNode | null;
        // Only the scanner's full-resolution data (leaf nodes): coarser levels are sparse samples, and filler there
        // bridged wide gaps and made the picture uneven.
        if (!node || this.done.has(node) || !n.isLeafNode) continue;
        this.done.set(node, null);
        const pos = node.geometry?.attributes.position;
        if (!pos || pos.count < 3 || pos.count > MAX_POINTS) continue;
        this.busy++;
        void this.pairs(Float32Array.from(pos.array as ArrayLike<number>)).then((pairs) => {
          this.busy--;
          if (!this.on || !node.parent || !this.done.has(node) || this.done.get(node) !== null || !pairs.length) return;
          this.done.set(node, this.attach(node, pairs));
        });
      }
    }
  }

  /** Drop every filler (e.g. the densified scans changed); it is made again for what still qualifies. */
  /** Filler is being worked out for some nodes (it shows when it arrives). */
  get working() { return this.busy > 0; }

  reset() { this.clear(); }

  dispose() { this.clear(); this.worker?.terminate(); this.worker = null; }

  private pairs(positions: Float32Array): Promise<Uint32Array> {
    this.worker ??= (() => {
      const w = new Worker(new URL('./densifyworker.ts', import.meta.url), { type: 'module' });
      w.onmessage = (e: MessageEvent<{ id: number; pairs: Uint32Array }>) => {
        const done = this.waiting.get(e.data.id);
        this.waiting.delete(e.data.id);
        done?.(e.data.pairs);
      };
      return w;
    })();
    const id = ++this.ids;
    return new Promise((resolve) => {
      this.waiting.set(id, resolve);
      this.worker!.postMessage({ id, positions }, [positions.buffer]);
    });
  }

  private attach(node: SceneNode, pairs: Uint32Array): Points {
    const geom = new BufferGeometry();
    for (const [name, attr] of Object.entries(node.geometry.attributes)) {
      const a = attr as BufferAttribute;
      geom.setAttribute(name, new BufferAttribute(fillerAttribute(a.array as Typed, a.itemSize, pairs, fillKind(name)), a.itemSize, a.normalized));
    }
    const child = new Points(geom, node.material);
    child.name = 'tp-filler';
    child.frustumCulled = false;
    // potree-core places its nodes once and does not update the world matrices under them: the filler copies its node's.
    child.matrixAutoUpdate = false;
    child.matrixWorldAutoUpdate = false;
    child.matrixWorld.copy(node.matrixWorld);
    child.layers.mask = node.layers.mask;
    // potree-core sets the node's level and place in its node texture before drawing: the filler is drawn alike.
    child.onBeforeRender = node.onBeforeRender;
    child.userData.tpFiller = true;
    node.add(child);
    return child;
  }

  private free(child: Points | null) {
    if (!child) return;
    child.removeFromParent();
    child.geometry.dispose();
  }

  private clear() {
    for (const child of this.done.values()) this.free(child);
    this.done.clear();
  }
}
