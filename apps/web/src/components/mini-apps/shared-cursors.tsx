import { createRoot } from 'react-dom/client';
import { motion } from 'motion/react';
import type { Member } from '@/lib/user-messages';

type Point = { x: number; y: number };
export type CursorPoint = Point & { anchor?: Point & { id: string } };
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

// A fixed-height toolbar can move independently of the shared surface.
// Keep the surface coordinates as a fallback for peers without the same anchor.
function project(element: HTMLElement, surface: DOMRect, point: CursorPoint) {
  const { anchor } = point;
  if (!anchor) return point;
  const target = element.querySelector('[data-cursor-anchor="' + CSS.escape(anchor.id) + '"]');
  if (!target) return point;
  const rect = anchorRect(target);
  if (!rect.width || !rect.height) return null;
  const x = rect.left + anchor.x * rect.width;
  const y = rect.top + anchor.y * rect.height;
  // Don't draw a scrolled-out item on top of a different panel.
  if (!target.contains(element.ownerDocument.elementFromPoint(x, y))) return null;
  return relative(surface, x, y);
}

const colors = ['#2563eb', '#be185d', '#047857', '#7c3aed', '#c2410c'];

function Pointer({ user, point }: { user: Member; point: Point }) {
  const hue = Array.from(user.id).reduce((sum, ch) => sum + ch.charCodeAt(0), 0);
  const color = colors[hue % colors.length];
  return (
    <motion.div aria-hidden className="absolute"
      initial={false} animate={{ left: point.x * 100 + '%', top: point.y * 100 + '%' }}
      transition={{ type: 'spring', stiffness: 600, damping: 38 }}>
      <svg className="size-6 -translate-x-0.5 -translate-y-0.5 drop-shadow" viewBox="0 0 40 40" fill={color} stroke="white" strokeWidth="2">
        <path d="M1.8 4.4 7 36.2c.3 1.8 2.6 2.3 3.6.8l3.9-5.7c1.7-2.5 4.5-4.1 7.5-4.3l6.9-.5c1.8-.1 2.5-2.4 1.1-3.5L5 2.5c-1.4-1.1-3.5 0-3.3 1.9Z" />
      </svg>
      <bdi className="absolute left-4 top-4 max-w-36 truncate rounded-lg px-2 py-1 text-caption-1-medium text-text-white shadow"
        style={{ background: color }}>{user.name}</bdi>
    </motion.div>
  );
}

export function shareCursors(element: HTMLElement, send: (point: CursorPoint | null) => void) {
  const overlay = document.createElement('div');
  overlay.className = 'pointer-events-none absolute inset-0 z-30 overflow-hidden';
  const position = element.style.position;
  const adjust = getComputedStyle(element).position === 'static';
  if (adjust) element.style.position = 'relative';
  element.append(overlay);
  const root = createRoot(overlay);
  const pointers = new Map<string, { user: Member; point: CursorPoint; timer: number }>();
  function render() {
    const surface = overlay.getBoundingClientRect();
    root.render([...pointers.values()].map(({ user, point }) => {
      const local = project(element, surface, point);
      return local && <Pointer key={user.id} user={user} point={local} />;
    }));
  }
  const redraw = () => { if (pointers.size) render(); };
  const resize = new ResizeObserver(redraw);
  resize.observe(overlay);
  element.querySelectorAll(anchorSelector).forEach(node => resize.observe(node));
  element.addEventListener('scroll', redraw, true);

  let previous = -Infinity;
  let trailing: number | undefined;
  function publish(event: PointerEvent) {
    previous = performance.now();
    const { clientX, clientY } = event;
    const point: CursorPoint | null = relative(overlay.getBoundingClientRect(), clientX, clientY);
    if (point && event.target instanceof Element) {
      let target = event.target.closest(anchorSelector);
      while (target && target !== element && element.contains(target)) {
        const id = target.getAttribute('data-cursor-anchor');
        const local = relative(anchorRect(target), clientX, clientY);
        if (id && local) {
          point.anchor = { id, ...local };
          break;
        }
        target = target.parentElement?.closest(anchorSelector) ?? null;
      }
    }
    send(point);
  }
  function move(event: PointerEvent) {
    if (event.pointerType === 'touch') return;
    clearTimeout(trailing);
    const wait = previous + 40 - performance.now();
    if (wait <= 0) publish(event);
    else trailing = window.setTimeout(() => publish(event), wait);
  }
  function hide() {
    clearTimeout(trailing);
    previous = -Infinity;
    send(null);
  }
  element.addEventListener('pointermove', move);
  element.addEventListener('pointerleave', hide);
  window.addEventListener('blur', hide);
  function clear() {
    clearTimeout(trailing);
    for (const entry of pointers.values()) clearTimeout(entry.timer);
    pointers.clear();
    render();
  }
  return {
    clear,
    receive(user: Member, point: CursorPoint | null) {
      clearTimeout(pointers.get(user.id)?.timer);
      if (point) {
        const timer = window.setTimeout(() => { pointers.delete(user.id); render(); }, 8000);
        pointers.set(user.id, { user, point, timer });
      } else pointers.delete(user.id);
      render();
    },
    dispose() {
      resize.disconnect();
      element.removeEventListener('scroll', redraw, true);
      element.removeEventListener('pointermove', move);
      element.removeEventListener('pointerleave', hide);
      window.removeEventListener('blur', hide);
      clear();
      overlay.remove();
      if (adjust) element.style.position = position;
      queueMicrotask(() => root.unmount());
    },
  };
}
