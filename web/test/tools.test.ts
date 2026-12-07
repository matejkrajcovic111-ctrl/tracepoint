import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { codeFor, DrawTool, snapToVertices, TOOL_NAMES, type V3 } from '../src/cad/tools.ts';

const A: V3 = [0, 0, 5]; const B: V3 = [3, 4, 9]; const C: V3 = [6, 0, 7];

describe('drawing tools', () => {
  it('point: every click is a point', () => {
    const t = new DrawTool('point');
    assert.equal(t.prompt(), 'cad.prompt.point');
    assert.deepEqual(t.click(A), [{ type: 'point', geometry: { p: A } }]);
    assert.deepEqual(t.click(B), [{ type: 'point', geometry: { p: B } }]);
    assert.equal(t.cancel(), 'exit');
  });

  it('there is no Line tool (Polyline draws lines)', () => {
    assert.deepEqual([...TOOL_NAMES], ['point', 'polyline', 'circle', 'vertexpoints', 'intersection']);
  });

  it('the code goes only to single points: Point and Intersection', () => {
    assert.equal(codeFor('point', '618'), '618');
    assert.equal(codeFor('intersection', '618'), '618');
    assert.equal(codeFor('polyline', '618'), undefined);
    assert.equal(codeFor('vertexpoints', '618'), undefined);
    assert.equal(codeFor('point', ''), undefined);
  });

  it('polyline: collects vertices, Backspace drops the last, finish commits', () => {
    const t = new DrawTool('polyline');
    t.click(A); t.click(B); t.click(C);
    t.backspace();
    assert.deepEqual(t.preview(null).lines, [[A, B]]);
    assert.deepEqual(t.finish(), [{ type: 'polyline', geometry: { v: [A, B], closed: false } }]);
    assert.deepEqual(t.finish(), []);
  });

  it('polyline with one vertex commits nothing', () => {
    const t = new DrawTool('polyline');
    t.click(A);
    assert.deepEqual(t.finish(), []);
  });

  it('polyline can be closed', () => {
    const t = new DrawTool('polyline');
    t.click(A); t.click(B); t.click(C);
    assert.deepEqual(t.close(), [{ type: 'polyline', geometry: { v: [A, B, C], closed: true } }]);
  });

  it('circle: centre, then radius from the horizontal distance; z of the centre kept', () => {
    const t = new DrawTool('circle');
    assert.equal(t.prompt(), 'cad.prompt.center');
    t.click(A);
    assert.equal(t.prompt(), 'cad.prompt.radius');
    assert.deepEqual(t.preview(B).circle, { c: A, r: 5 });
    assert.deepEqual(t.click(B), [{ type: 'circle', geometry: { c: A, r: 5 } }]);
    assert.equal(t.prompt(), 'cad.prompt.center');
  });

  it('a zero radius or a repeated point commits nothing', () => {
    const c = new DrawTool('circle');
    c.click(A);
    assert.deepEqual(c.click([0, 0, 99]), []);
    const l = new DrawTool('polyline');
    l.click(A); l.click(A);
    assert.deepEqual(l.pending, [A]);
  });

  it('intersection: keeps the first line, shows it, Esc drops it before leaving', () => {
    const t = new DrawTool('intersection');
    assert.equal(t.prompt(), 'cad.intersectFirst');
    assert.equal(t.first, null);
    t.setFirst([A, B]);
    assert.deepEqual(t.first, [A, B]);
    assert.equal(t.prompt(), 'cad.intersectSecond');
    assert.deepEqual(t.preview(C).lines, [[A, B]], 'the first line only, no rubber band to the cursor');
    assert.equal(t.cancel(), 'cancelled');
    assert.equal(t.first, null);
    assert.equal(t.cancel(), 'exit');
  });

  it('Esc drops what is pending first, then leaves the tool', () => {
    const t = new DrawTool('polyline');
    t.click(A);
    assert.equal(t.cancel(), 'cancelled');
    assert.deepEqual(t.preview(B).lines, []);
    assert.equal(t.cancel(), 'exit');
  });
});

describe('vertex snap', () => {
  const cands = [{ p: A, px: { x: 100, y: 100 } }, { p: B, px: { x: 105, y: 100 } }, { p: C, px: { x: 300, y: 300 } }];
  it('takes the nearest vertex within the tolerance', () => {
    assert.deepEqual(snapToVertices({ x: 104, y: 101 }, cands), B);
    assert.deepEqual(snapToVertices({ x: 99, y: 99 }, cands), A);
  });
  it('gives null when nothing is close', () => {
    assert.equal(snapToVertices({ x: 200, y: 200 }, cands), null);
    assert.equal(snapToVertices({ x: 100, y: 112 }, cands, 8), null);
  });
});
