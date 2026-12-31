import { createRoot } from 'react-dom/client';
import { AnimatePresence, motion, useIsPresent } from 'motion/react';
import { Button } from '@/components/ui/button';
import { captureCursor, projectCursor, type CursorPoint, type Edge, type Point } from './cursor-position';
import type { Member } from '@/lib/user-messages';
export type { CursorPoint } from './cursor-position';

const colors = ['#2563eb', '#be185d', '#047857', '#7c3aed', '#c2410c'];

const edges = {
  left: { direction: '左', translate: '0 -50%', flow: 'row' },
  right: { direction: '右', translate: '-100% -50%', flow: 'row-reverse' },
  top: { direction: '上', translate: '-50% 0', flow: 'column' },
  bottom: { direction: '下', translate: '-50% -100%', flow: 'column-reverse' },
} as const;
const fade = { duration: 0.16 };

function Pointer({ user, point, edge }: { user: Member; point: Point; edge?: Edge }) {
  const present = useIsPresent();
  const position = { left: point.x * 100 + '%', top: point.y * 100 + '%' };
  const hue = Array.from(user.id).reduce((sum, ch) => sum + ch.charCodeAt(0), 0);
  const color = colors[hue % colors.length];
  if (edge) {
    const { direction, translate, flow } = edges[edge.side];
    const vertical = edge.side === 'top' || edge.side === 'bottom';
    const label = '向' + direction + '滚动到 ' + user.name + ' 的位置';
    return <motion.div className="absolute" style={{ ...position, translate }}
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={fade}>
      <Button variant="ghost" size="sm" title={label} aria-label={label} disabled={!present}
        style={{ pointerEvents: present ? 'auto' : 'none', height: 'auto', padding: 0, background: 'transparent' }}
        onPointerDown={event => event.stopPropagation()} onClick={event => {
          event.stopPropagation();
          edge.follow();
        }}>
        <span dir="ltr" className="flex items-center drop-shadow" style={{ flexDirection: flow }}>
          <span className={vertical ? 'h-6 w-1' : 'h-1 w-6'} style={{ backgroundColor: color }} />
          <bdi className="max-w-24 truncate rounded-md px-2 py-1 text-caption-1-medium text-text-white"
            style={{ backgroundColor: color }}>{user.name}</bdi>
        </span>
      </Button>
    </motion.div>;
  }
  return (
    <motion.div aria-hidden className="absolute"
      initial={{ ...position, opacity: 0 }} animate={{ ...position, opacity: 1 }} exit={{ opacity: 0 }}
      transition={{ type: 'spring', stiffness: 600, damping: 38, opacity: fade }}>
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
  const pointers = new Map<string, { user: Member; point: CursorPoint; timer: number; hiding: boolean }>();
  function render() {
    const surface = overlay.getBoundingClientRect();
    root.render(<AnimatePresence>{[...pointers.values()].map(({ user, point }) => {
      const local = projectCursor(element, surface, point);
      return local && <Pointer key={user.id + ':' + (local.edge?.side ?? 'cursor')} user={user} {...local} />;
    })}</AnimatePresence>);
  }
  const redraw = () => { if (pointers.size) render(); };
  const resize = new ResizeObserver(redraw);
  resize.observe(overlay);
  element.querySelectorAll('[data-cursor-anchor],[data-cursor-scroll]').forEach(node => resize.observe(node));

  let previous = -Infinity;
  let trailing: number | undefined;
  let mouse: Point | undefined;
  let settled: number | undefined;
  function publish() {
    if (!mouse) return;
    previous = performance.now();
    send(captureCursor(element, overlay, mouse.x, mouse.y));
  }
  function schedule() {
    clearTimeout(trailing);
    const wait = previous + 40 - performance.now();
    if (wait <= 0) publish();
    else trailing = window.setTimeout(publish, wait);
  }
  function move(event: PointerEvent) {
    if (event.pointerType === 'touch') return;
    mouse = { x: event.clientX, y: event.clientY };
    schedule();
  }
  function scroll(event: Event) {
    if (event.target === element) alignOverlay();
    const node = event.target;
    if (!(node instanceof Element)) return;
    const update = () => {
      redraw();
      if (!mouse) return;
      const box = node.getBoundingClientRect();
      if (mouse.x >= box.left && mouse.x <= box.right && mouse.y >= box.top && mouse.y <= box.bottom) schedule();
    };
    update();
    // Virtualized items can mount and change height after the last scroll event.
    clearTimeout(settled);
    settled = window.setTimeout(update, 120);
  }
  function alignOverlay() {
    overlay.style.translate = element.scrollLeft + 'px ' + element.scrollTop + 'px';
  }
  function hide() {
    if (!mouse) return;
    mouse = undefined;
    clearTimeout(trailing);
    previous = -Infinity;
    send(null);
  }
  alignOverlay();
  element.addEventListener('scroll', scroll, true);
  element.addEventListener('pointermove', move);
  element.addEventListener('pointerleave', hide);
  window.addEventListener('blur', hide);
  function clear() {
    clearTimeout(settled);
    clearTimeout(trailing);
    mouse = undefined;
    for (const entry of pointers.values()) clearTimeout(entry.timer);
    pointers.clear();
    render();
  }
  return {
    clear,
    receive(user: Member, point: CursorPoint | null) {
      const old = pointers.get(user.id);
      if (!point && (!old || old.hiding)) return;
      clearTimeout(old?.timer);
      const expire = () => { pointers.delete(user.id); render(); };
      if (point) {
        pointers.set(user.id, { user, point, timer: window.setTimeout(expire, 8000), hiding: false });
        render();
      } else if (old) {
        // A brief leave/re-entry should not restart the fade.
        old.hiding = true;
        old.timer = window.setTimeout(expire, 160);
      }
    },
    dispose() {
      resize.disconnect();
      element.removeEventListener('scroll', scroll, true);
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
