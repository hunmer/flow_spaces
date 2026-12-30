// Workflow webhook hook handler — SSE streaming of execution results

import { Router } from 'express';
import { streamWorkflows } from './workflow-stream.js';
import type { ExecutionManager } from '../services/execution-manager.js';
import type { WorkflowTriggerService } from '../services/workflow-trigger-service.js';

export function createWorkflowHookRouter(
  triggerService: WorkflowTriggerService,
  executionManager: ExecutionManager,
): Router {
  const router = Router();

  router.post('/hook/:hookName', (req, res) => {
    const hookName = req.params.hookName as string;
    console.log(`[workflow-hook] Incoming hook request: hook="${hookName}"`);

    const bindings = triggerService.getHookBindings(hookName);
    if (bindings.length === 0) {
      console.warn(`[workflow-hook] No bindings found for hook "${hookName}"`);
      res.status(404).json({ error: `No workflows bound to hook "${hookName}"` });
      return;
    }

    const body: {
      workflowId?: string;
      input?: Record<string, unknown>;
      pluginConfigs?: Record<string, string | Record<string, unknown>>;
      plugin_configs?: Record<string, string | Record<string, unknown>>;
    } = req.body || {};
    console.log(`[workflow-hook] Bound workflow count for hook "${hookName}": ${bindings.length}`);
    let targets = bindings;
    if (body.workflowId) {
      targets = bindings.filter(b => b.workflowId === body.workflowId);
      if (targets.length === 0) {
        console.warn(`[workflow-hook] Workflow ${body.workflowId} is not bound to hook "${hookName}"`);
        res.status(404).json({ error: `Workflow ${body.workflowId} not bound to hook "${hookName}"` });
        return;
      }
    }
    console.log(`[workflow-hook] Dispatching hook "${hookName}" to ${targets.length} workflow(s); requested workflowId=${body.workflowId || 'ALL'}; inputKeys=${Object.keys(body.input || {}).join(',') || '(none)'}`);

    streamWorkflows(res, executionManager, '__hook__', targets.map(({ workflowId }) => ({
      workflowId,
      input: body.input || {},
      pluginConfigs: body.pluginConfigs || body.plugin_configs,
    })));
  });

  return router;
}
