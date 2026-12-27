// Undo and redo. Every setting lives on one small flat object, so history stores whole snapshots of
// it, which is far simpler than threading undo through every control.
const LIMIT = 60;
const copy = (v) => Array.isArray(v) ? v.slice() : v;
const snapshot = (S) => Object.fromEntries(Object.keys(S).map(k => [k, copy(S[k])]));
const same = (a, b) => Object.keys(a).every(k => Array.isArray(a[k]) ? String(a[k]) === String(b[k]) : a[k] === b[k]);

// restore(snapshot) applies a snapshot; changed(canUndo, canRedo) updates the buttons.
export function createHistory(S, { restore, changed, delay = 450 }) {
  let stack = [snapshot(S)], at = 0, timer = 0, source = '';
  const notify = () => changed(at > 0, at < stack.length - 1);
  function push() {
    clearTimeout(timer); timer = 0; source = '';
    const now = snapshot(S);
    if (same(stack[at], now)) return;
    stack.length = at + 1;                  // a fresh edit discards the redo branch
    stack.push(now);
    if (stack.length > LIMIT) stack.shift();
    at = stack.length - 1;
    notify();
  }
  // A slider drag fires a stream of input events; collapse each burst into one entry. Called in the
  // capture phase, so when the user moves to a different control the entry still open is committed
  // at its own final value before the new control's handler changes anything.
  function markChange(src) {
    const id = src && src.target ? (src.target.id || src.target.tagName) : String(src || 'viewport');
    if (timer && id !== source) push();
    source = id;
    clearTimeout(timer);
    timer = setTimeout(push, delay);
  }
  // A new model re-frames and re-poses the scene, so earlier entries no longer describe it.
  function reset() {
    clearTimeout(timer); timer = 0; source = '';
    stack = [snapshot(S)]; at = 0;
    notify();
  }
  // Something the snapshots refer to was renumbered; edit(snapshot) puts each of them right.
  // Steps that no longer differ are dropped, so undo never seems to do nothing.
  function revise(edit) {
    push(); stack.forEach(edit);
    let kept = -1, now = 0;
    stack = stack.filter((s, i) => { const keep = !i || !same(stack[i - 1], s); if (keep) kept++; if (i === at) now = kept; return keep; });
    at = now; notify();
  }
  function travel(step) {
    push();                                 // commit any pending edit before moving
    const next = at + step;
    if (next < 0 || next >= stack.length) return false;
    at = next;
    restore(stack[at]);
    notify();
    return true;
  }
  notify();
  return { push, markChange, reset, revise, travel };
}
