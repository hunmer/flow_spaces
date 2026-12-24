import type { PropertyModeHandle } from './workflow-node-utils';

export const LEFT_LABEL_MAX_WIDTH = 160;

export function groupPropertyHandles(handles: PropertyModeHandle[], collapsed: Record<string, boolean>) {
  const left: PropertyModeHandle[] = [];
  const right: PropertyModeHandle[] = [];
  const hidden: PropertyModeHandle[] = [];
  const hiddenParents = new Set<string>();
  // 属性和输出均按父项在前的顺序生成，单次遍历即可传递折叠状态。
  for (const handle of handles) {
    const parent = handle.parentCollapsedKey;
    const isHidden = !!parent && (collapsed[parent] === true || hiddenParents.has(parent));
    if (isHidden && handle.collapsedKey) hiddenParents.add(handle.collapsedKey);
    if (isHidden) hidden.push(handle);
    else if (handle.side === 'left') left.push(handle);
    else right.push(handle);
  }
  return { left, right, hidden };
}

type BadgeWheelEvent = Pick<React.WheelEvent, 'ctrlKey' | 'metaKey' | 'shiftKey' | 'deltaX' | 'deltaY' | 'deltaMode' | 'stopPropagation'> & {
  currentTarget: Pick<HTMLSpanElement, 'scrollWidth' | 'clientWidth' | 'scrollLeft'>;
};

export function scrollBadgeLabel(event: BadgeWheelEvent) {
  if (event.ctrlKey || event.metaKey || event.shiftKey || event.deltaX) return;
  const label = event.currentTarget;
  if (label.scrollWidth <= label.clientWidth) return;
  label.scrollLeft += event.deltaY * (event.deltaMode === 1 ? 16 : 1);
  event.stopPropagation();
}
