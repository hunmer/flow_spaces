import { LOOP_BODY_SOURCE_HANDLE } from '@flow-spaces/shared';
import type { Edge } from '@xyflow/react';

export function getWorkflowEdgeDashArray(data?: Record<string, unknown>) {
  const composite = data?.composite as { locked?: boolean } | undefined;
  if (composite?.locked && data?.sourceHandle !== LOOP_BODY_SOURCE_HANDLE) return '4 2';
  return data?.preferDashedLine === true || data?.edgeLineStyle === 'dashed' ? '6 4' : 'none';
}

export function isUnselectedPropertyDash(edge: Edge, mode: string, selected: ReadonlySet<string>) {
  return mode === 'properties'
    && getWorkflowEdgeDashArray(edge.data) !== 'none'
    && !selected.has(edge.source)
    && !selected.has(edge.target);
}
