// Panels draw themselves again after every change (a tick, a slider, a new scan); without this, their lists jump back
// to the top each time. The scroll of every scrolled element is remembered, keyed by its class and how many of that
// class came before it, and put back on the element drawn in its place.
interface ScrollNode { className: string; scrollTop: number; children: ArrayLike<ScrollNode> }

function walk(root: ScrollNode, fn: (node: ScrollNode, key: string) => void) {
  const seen = new Map<string, number>();
  const visit = (node: ScrollNode) => {
    const cls = typeof node.className === 'string' ? node.className : '';
    const i = seen.get(cls) ?? 0;
    seen.set(cls, i + 1);
    fn(node, `${cls}#${i}`);
    for (let k = 0; k < node.children.length; k++) visit(node.children[k]);
  };
  visit(root);
}

export function scrollState(root: ScrollNode): Map<string, number> {
  const out = new Map<string, number>();
  walk(root, (node, key) => { if (node.scrollTop > 0) out.set(key, node.scrollTop); });
  return out;
}

export function restoreScroll(root: ScrollNode, state: Map<string, number>) {
  if (!state.size) return;
  walk(root, (node, key) => { const top = state.get(key); if (top !== undefined) node.scrollTop = top; });
}

/** el.replaceChildren(...), keeping every list inside where it was scrolled to. */
export function replaceKeepingScroll(el: HTMLElement, ...nodes: (Node | string)[]) {
  const state = scrollState(el);
  el.replaceChildren(...nodes);
  restoreScroll(el, state);
}
