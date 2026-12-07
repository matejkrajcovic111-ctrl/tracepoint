// Work-area blocks are rebuilt whenever an area or the scans' heights change (every project open). Disposing their
// materials made three.js throw away the compiled shaders and compile them again: a visible stall when a project
// opens. The materials are kept per colour instead and reused by every rebuild.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { BlockMaterials } from '../src/areas/blockmaterials.ts';

describe('work-area block materials', () => {
  it('one fill and one outline material per colour, the same objects on every rebuild', () => {
    const m = new BlockMaterials();
    const a = m.of('#ff0000');
    assert.equal(m.of('#ff0000').fill, a.fill);
    assert.equal(m.of('#ff0000').outline, a.outline);
    assert.notEqual(m.of('#00ff00').fill, a.fill);
  });

  it('the look of the blocks: see-through fill on both sides, the outline nearly solid', () => {
    const { fill, outline } = new BlockMaterials().of('#3366cc');
    assert.equal(fill.color.getHexString(), '3366cc');
    assert.equal(fill.opacity, 0.16);
    assert.equal(fill.depthWrite, false);
    assert.equal(outline.opacity, 0.9);
  });

  it('dispose releases them all', () => {
    const m = new BlockMaterials();
    const { fill } = m.of('#ff0000');
    let gone = 0;
    fill.addEventListener('dispose', () => gone++);
    m.dispose();
    assert.equal(gone, 1);
    assert.notEqual(m.of('#ff0000').fill, fill);
  });
});
