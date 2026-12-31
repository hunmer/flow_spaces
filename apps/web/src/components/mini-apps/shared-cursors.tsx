import { createRoot } from 'react-dom/client';
import { motion } from 'motion/react';
import type { Member } from '@/lib/user-messages';

type Point = { x: number; y: number };
const colors = ['#2563eb', '#be185d', '#047857', '#7c3aed', '#c2410c'];

function Pointer({ user, point }: { user: Member; point: Point }) {
  const hue = Array.from(user.id).reduce((sum, ch) => sum + ch.charCodeAt(0), 0);
  const color = colors[hue % colors.length];
  return (
    <motion.div aria-hidden className="absolute"
      initial={false} animate={{ left: point.x * 100 + '%', top: point.y * 100 + '%' }}
      transition={{ type: 'spring', stiffness: 600, damping: 38 }}>
      <svg className="size-6 drop-shadow" viewBox="0 0 40 40" fill={color} stroke="white" strokeWidth="2">
        <path d="M1.8 4.4 7 36.2c.3 1.8 2.6 2.3 3.6.8l3.9-5.7c1.7-2.5 4.5-4.1 7.5-4.3l6.9-.5c1.8-.1 2.5-2.4 1.1-3.5L5 2.5c-1.4-1.1-3.5 0-3.3 1.9Z" />
      </svg>
      <bdi className="absolute left-4 top-4 max-w-36 truncate rounded-lg px-2 py-1 text-caption-1-medium text-text-white shadow"
        style={{ background: color }}>{user.name}</bdi>
    </motion.div>
  );
}

export function shareCursors(element: HTMLElement, send: (point: Point | null) => void) {
  const overlay = document.createElement('div');
  overlay.className = 'pointer-events-none absolute inset-0 z-30 overflow-hidden';
  const position = element.style.position;
  const adjust = getComputedStyle(element).position === 'static';
  if (adjust) element.style.position = 'relative';
  element.append(overlay);
  const root = createRoot(overlay);
  const pointers = new Map<string, { user: Member; point: Point; timer: number }>();
  const render = () => root.render([...pointers.values()].map(({ user, point }) =>
    <Pointer key={user.id} user={user} point={point} />));
  let previous = -Infinity;
  function move(event: PointerEvent) {
    if (event.pointerType === 'touch' || event.timeStamp - previous < 40) return;
    const rect = overlay.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    previous = event.timeStamp;
    send({ x: (event.clientX - rect.left) / rect.width, y: (event.clientY - rect.top) / rect.height });
  }
  function hide() { send(null); }
  element.addEventListener('pointermove', move);
  element.addEventListener('pointerleave', hide);
  window.addEventListener('blur', hide);
  function clear() {
    for (const entry of pointers.values()) clearTimeout(entry.timer);
    pointers.clear();
    render();
  }
  return {
    clear,
    receive(user: Member, point: Point | null) {
      clearTimeout(pointers.get(user.id)?.timer);
      if (point) {
        const timer = window.setTimeout(() => { pointers.delete(user.id); render(); }, 8000);
        pointers.set(user.id, { user, point, timer });
      } else pointers.delete(user.id);
      render();
    },
    dispose() {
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
