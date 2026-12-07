// The materials of the work-area blocks, one fill and one outline per colour, kept for the life of the view. The
// blocks are rebuilt on every area change and when a project opens; disposing their materials each time made three.js
// drop the compiled shaders and compile them again (a stall of tens of ms, more on a slow GPU).
import { DoubleSide, LineBasicMaterial, MeshBasicMaterial } from 'three';

export class BlockMaterials {
  private readonly byColor = new Map<string, { fill: MeshBasicMaterial; outline: LineBasicMaterial }>();

  of(color: string) {
    let m = this.byColor.get(color);
    if (!m) {
      m = {
        fill: new MeshBasicMaterial({ color, transparent: true, opacity: 0.16, side: DoubleSide, depthWrite: false }),
        outline: new LineBasicMaterial({ color, transparent: true, opacity: 0.9 }),
      };
      this.byColor.set(color, m);
    }
    return m;
  }

  dispose() {
    for (const m of this.byColor.values()) { m.fill.dispose(); m.outline.dispose(); }
    this.byColor.clear();
  }
}
