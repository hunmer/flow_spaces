export type Point = { x: number; y: number };
type Anchor = Point & { id: string };
type ScrollPoint = Anchor & { view: Point };
export type CursorPoint = Point & { anchor?: Anchor; scroll?: ScrollPoint };
export type Edge = { side: 'left' | 'right' | 'top' | 'bottom'; follow: () => void };
type Projection = { point: Point; edge?: Edge };
const anchorSelector = '[data-cursor-anchor]';

function anchorRect(node: Element) {
  const box = node.getBoundingClientRect();
  // Exclude the letterbox around a centered, aspect-fitted canvas.
  if (node instanceof HTMLCanvasElement && node.width && node.height && getComputedStyle(node).objectFit === 'contain') {
    const scale = Math.min(box.width / node.width, box.height / node.height);
    const width = node.width * scale, height = node.height * scale;
    return new DOMRect(box.left + (box.width - width) / 2, box.top + (box.height - height) / 2, width, height);
  }
  return box;
}

function relative(rect: DOMRect, x: number, y: number) {
  if (!rect.width || !rect.height || x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) return null;
  return { x: (x - rect.left) / rect.width, y: (y - rect.top) / rect.height };
}

// The viewport excludes borders and scrollbars. Coordinates on the wire use
// physical left/top even if the browser represents RTL scrollLeft as negative.
function viewport(node: HTMLElement) {
  const rect = node.getBoundingClientRect();
  const sx = rect.width / (node.offsetWidth || 1), sy = rect.height / (node.offsetHeight || 1);
  const view = new DOMRect(rect.left + node.clientLeft * sx, rect.top + node.clientTop * sy,
    node.clientWidth * sx, node.clientHeight * sy);
  const rtl = getComputedStyle(node).direction === 'rtl';
  const left = node.scrollLeft + (rtl ? node.scrollWidth - node.clientWidth : 0);
  const content = new DOMRect(view.left - left * sx, view.top - node.scrollTop * sy,
    node.scrollWidth * sx, node.scrollHeight * sy);
  return { view, content, sx, sy };
}

export function captureCursor(element: HTMLElement, overlay: HTMLElement, x: number, y: number) {
  const point: CursorPoint | null = relative(overlay.getBoundingClientRect(), x, y);
  if (!point) return null;
  // Re-evaluate the hit after wheel scrolling, even when the mouse hasn't moved.
  const hit = element.ownerDocument.elementsFromPoint(x, y).find(node => element.contains(node) && !overlay.contains(node));
  let target = hit?.closest(anchorSelector);
  while (target && target !== element && element.contains(target)) {
    const id = target.getAttribute('data-cursor-anchor');
    const local = relative(anchorRect(target), x, y);
    if (id && local) {
      point.anchor = { id, ...local };
      break;
    }
    target = target.parentElement?.closest(anchorSelector);
  }
  const scroller = hit?.closest<HTMLElement>('[data-cursor-scroll]');
  if (scroller?.dataset.cursorScroll && element.contains(scroller)) {
    const { view, content } = viewport(scroller);
    const local = relative(content, x, y), visible = relative(view, x, y);
    if (local && visible) point.scroll = { id: scroller.dataset.cursorScroll, ...local, view: visible };
  }
  return point;
}

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

function position(rect: DOMRect, point: Point) {
  return { x: rect.left + point.x * rect.width, y: rect.top + point.y * rect.height };
}

function locate(element: HTMLElement, anchor?: Anchor) {
  if (!anchor) return null;
  const target = element.querySelector('[data-cursor-anchor="' + CSS.escape(anchor.id) + '"]');
  if (!target) return null;
  const rect = anchorRect(target);
  return rect.width && rect.height ? { target, ...position(rect, anchor) } : null;
}

function follow(node: HTMLElement, scroll: ScrollPoint, anchor?: Anchor) {
  function align() {
    const { view, content, sx, sy } = viewport(node);
    if (!view.width || !view.height) return;
    const { x, y } = locate(node, anchor) ?? position(content, scroll);
    node.scrollBy({
      left: (x - view.left - scroll.view.x * view.width) / sx,
      top: (y - view.top - scroll.view.y * view.height) / sy,
      behavior: 'instant',
    });
  }
  align();
  // Measure once more when lazy cards have mounted, unless the user moved on.
  const { scrollLeft, scrollTop } = node;
  window.setTimeout(() => {
    if (node.isConnected && node.scrollLeft === scrollLeft && node.scrollTop === scrollTop) align();
  }, 150);
}

export function projectCursor(element: HTMLElement, surface: DOMRect, cursor: CursorPoint): Projection | null {
  const { anchor, scroll } = cursor;
  if (scroll) {
    const selector = '[data-cursor-scroll="' + CSS.escape(scroll.id) + '"]';
    const node = element.matches(selector) ? element : element.querySelector<HTMLElement>(selector);
    if (!node) return null;
    const { view, content } = viewport(node);
    if (!view.width || !view.height) return null;
    // A virtualized card may not be mounted until we scroll it into view.
    const { x, y } = locate(node, anchor) ?? position(content, scroll);
    const side = y < view.top ? 'top' : y >= view.bottom ? 'bottom'
      : x < view.left ? 'left' : x >= view.right ? 'right' : null;
    if (side) {
      const vertical = side === 'top' || side === 'bottom';
      const insetX = vertical ? Math.min(48, view.width / 2) : 0;
      const insetY = vertical ? 0 : Math.min(12, view.height / 2);
      const point = relative(surface, clamp(x, view.left + insetX, view.right - insetX),
        clamp(y, view.top + insetY, view.bottom - insetY));
      if (!point) return null;
      return { point, edge: { side, follow: () => follow(node, scroll, anchor) } };
    }
    const point = relative(surface, x, y);
    return point && { point };
  }
  const anchored = locate(element, anchor);
  if (!anchored) return { point: cursor };
  const { target, x, y } = anchored;
  if (!target.contains(element.ownerDocument.elementFromPoint(x, y))) return null;
  const point = relative(surface, x, y);
  return point && { point };
}
