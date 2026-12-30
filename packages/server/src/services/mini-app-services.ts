import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Identity } from './accounts.js';
import chokidar from 'chokidar';
import { getWorkflow } from '../storage/workflow-store.js';
import { executeDb } from '../storage/mini-app-db.js';
import { getProjectDir } from '../storage/mini-app-store.js';
import * as miniAppStore from '../storage/mini-app-store.js';
import { getMiniAppsDir } from '../storage/json-store.js';
import { broadcastToWorkspace } from '../ws/connection-manager.js';
import { failTask, finishTask, listTasks, startTask } from './mini-app-tasks.js';
import { BUILTIN_PLUGIN_ID, executeWorkflowSyncForMiniApp, type MiniAppWorkflowControl } from './builtin-tools/mini-app-tools.js';

export type ServiceHandler = (payload: any, ctx: MiniAppServiceContext) => unknown | Promise<unknown>;

export interface MiniAppServiceContext {
  readonly user?: Readonly<Identity>;
  projectId: string;
  /** 当前 mini-app 根目录，供服务读取随应用分发的程序文件。 */
  readonly projectDir: string;
  db(name: string): Record<'all' | 'get' | 'run' | 'exec', (sql: string, params?: unknown[]) => unknown>;
  invokeService(name: string, payload: unknown): Promise<unknown>;
  /** 读取 configs/<path>（不广播，读无副作用） */
  readConfig(path: string): unknown | null;
  /** 写 configs/<path>，随后广播 miniApp.configChanged 给该频道所有客户端 */
  writeConfig(path: string, value: unknown): void;
  /** 原子读-改-写：updater(prev) => next；写回后广播 configChanged；返回新值 */
  updateConfig(path: string, updater: (prev: unknown) => unknown): unknown;
  /** 当前正在进行的任务（含 executorId），供客户端按发起者过滤显示队列 */
  listRunningTasks(): unknown[];
  /** 只读取该应用声明的工作流的下拉选项。 */
  getWorkflowParameterOptions(workflowId: string, key: string): string[];
  /** 仅可执行应用声明的工作流，使用该应用保存的插件配置。 */
  runWorkflow(taskId: string, workflowId: string, input: Record<string, unknown>, onPaused?: () => void,
    onProgress?: MiniAppWorkflowControl['onProgress'], onEvent?: MiniAppWorkflowControl['onEvent']): Promise<unknown>;
  /** 仅控制当前应用服务发起的任务，不接受外部工作流执行 ID。 */
  controlWorkflow(taskId: string, action: 'pause' | 'resume' | 'cancel'): boolean;
  /** 向该 projectId 频道广播任意事件 */
  broadcast(event: string, data: unknown): void;
}

const registries = new Map<string, Map<string, ServiceHandler>>();
const workflowControls = new Map<string, MiniAppWorkflowControl>();

function servicesDir(projectId: string): string {
  return join(getProjectDir(projectId), 'src', 'services');
}

/**
 * 编译单个 service 文件：剥离 import 行（services 不依赖外部模块），
 * 把 ESM `export default` 转为 CJS `module.exports =`，在沙箱里求值。
 * 默认导出应为 { eventName: handler }。
 */
function compileService(code: string): Record<string, ServiceHandler> {
  const stripped = code
    .replace(/^\s*import\s+.*$/gm, '')
    .replace(/\bexport\s+default\s+/, 'module.exports = ');
  const moduleObj = { exports: {} as Record<string, unknown> };
  const fn = new Function('module', 'exports', stripped);
  fn(moduleObj, moduleObj.exports);
  const exported = moduleObj.exports;
  if (!exported || typeof exported !== 'object') return {};
  const handlers: Record<string, ServiceHandler> = {};
  for (const [name, h] of Object.entries(exported)) {
    if (typeof h === 'function') handlers[name] = h as ServiceHandler;
  }
  return handlers;
}

function loadRegistry(projectId: string): Map<string, ServiceHandler> {
  const cached = registries.get(projectId);
  if (cached) return cached;

  const registry = new Map<string, ServiceHandler>();
  const dir = servicesDir(projectId);
  if (existsSync(dir)) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory() || !/\.(js|mjs|cjs)$/.test(entry.name)) continue;
      try {
        const code = readFileSync(join(dir, entry.name), 'utf-8');
        const handlers = compileService(code);
        for (const [name, h] of Object.entries(handlers)) registry.set(name, h);
      } catch (err) {
        console.error(`[mini-app-services] failed to load ${entry.name}:`, err instanceof Error ? err.message : err);
      }
    }
  }
  registries.set(projectId, registry);
  return registry;
}

function makeContext(projectId: string, user?: Identity): MiniAppServiceContext {
  const controlKey = (taskId: string) => JSON.stringify([projectId, taskId]);
  return {
    projectId,
    user: user && { ...user },
    projectDir: getProjectDir(projectId),
    invokeService: (name, payload) => invokeService(projectId, name, payload, user),
    db(name) {
      const query = (mode: 'all' | 'get' | 'run' | 'exec') =>
        (sql: string, params?: unknown[]) => executeDb(projectId, name, mode, sql, params);
      return { all: query('all'), get: query('get'), run: query('run'), exec: query('exec') };
    },
    readConfig: (path) => miniAppStore.readConfig(projectId, path),
    writeConfig: (path, value) => {
      miniAppStore.writeConfig(projectId, path, value);
      broadcastToWorkspace(projectId, 'miniApp.configChanged', { path, value: miniAppStore.configForClient(projectId, path, value) });
    },
    updateConfig: (path, updater) => {
      const prev = miniAppStore.readConfig(projectId, path);
      const next = updater(prev);
      miniAppStore.writeConfig(projectId, path, next);
      broadcastToWorkspace(projectId, 'miniApp.configChanged', { path, value: miniAppStore.configForClient(projectId, path, next) });
      return next;
    },
    listRunningTasks: () => listTasks(projectId).filter((t) => t.status === 'running'),
    controlWorkflow: (taskId, action) => {
      const control = workflowControls.get(controlKey(taskId));
      if (!control || control.action === 'cancel' || !['pause', 'resume', 'cancel'].includes(action)) return false;
      control.action = action;
      control.wake?.();
      return true;
    },
    getWorkflowParameterOptions(workflowId, key) {
      if (!miniAppStore.getProject(projectId)?.enabledWorkflows?.includes(workflowId)) return [];
      const fields = getWorkflow(workflowId)?.nodes.find(node => node.type === 'start')?.data.inputFields;
      if (!Array.isArray(fields)) return [];
      const options = fields.find(field => field?.key === key && field.type === 'select')?.options;
      return Array.isArray(options) ? options.filter((option): option is string => typeof option === 'string') : [];
    },
    runWorkflow: async (taskId, workflowId, input, onPaused, onProgress, onEvent) => {
      const project = miniAppStore.getProject(projectId);
      if (!project?.enabledPlugins?.includes(BUILTIN_PLUGIN_ID) || !project.enabledWorkflows?.includes(workflowId)) {
        throw new Error(`Workflow "${workflowId}" is not enabled for mini-app "${projectId}"`);
      }
      if (!taskId || listTasks(projectId).some(t => t.taskId === taskId && t.status === 'running')) {
        throw new Error('Missing or already running workflow task ID');
      }
      const saved = miniAppStore.readDataFile(projectId, `workflow-configs/${encodeURIComponent(workflowId)}.json`);
      const pluginConfigs = saved ? JSON.parse(saved.toString('utf8')).pluginConfigs : undefined;
      const toolName = 'execute_workflow_sync';
      startTask({ projectId, taskId, pluginId: BUILTIN_PLUGIN_ID, toolName, executorId: 'service', meta: { workflowId } });
      const control: MiniAppWorkflowControl = { onPaused, onProgress, onEvent };
      workflowControls.set(controlKey(taskId), control);
      try {
        const result = await executeWorkflowSyncForMiniApp({
          workflow_id: workflowId, input, plugin_configs: pluginConfigs, max_wait_ms: 3_600_000,
        }, control, { project, user });
        finishTask(projectId, taskId, undefined);
        return result;
      } catch (error) {
        failTask(projectId, taskId, error instanceof Error ? error.message : String(error));
        throw error;
      } finally {
        workflowControls.delete(controlKey(taskId));
      }
    },
    broadcast: (event, data) => broadcastToWorkspace(projectId, event, data),
  };
}

export function hasService(projectId: string, name: string) {
  return loadRegistry(projectId).has(name);
}

/** 调用某项目的 service handler。handler 不存在则抛错。 */
export async function invokeService(projectId: string, name: string, payload: unknown, user?: Identity): Promise<unknown> {
  const registry = loadRegistry(projectId);
  const handler = registry.get(name);
  if (!handler) throw new Error(`Service handler not found: ${name}`);
  const ctx = makeContext(projectId, user);
  return await handler(payload, ctx);
}

/** 项目删除/卸载时清理缓存。 */
export function unloadServices(projectId: string): void {
  const ctx = makeContext(projectId);
  for (const task of listTasks(projectId)) {
    if (task.status === 'running') ctx.controlWorkflow(task.taskId, 'cancel');
  }
  registries.delete(projectId);
}

/** services 文件变更后重载（预留：file watcher 或手动刷新调用）。 */
export function reloadServices(projectId: string): void {
  registries.delete(projectId);
  loadRegistry(projectId);
}

let watcherStarted = false;
const pendingReload = new Map<string, NodeJS.Timeout>();

/**
 * 启动 services 文件监听：任一项目的 `src/services/*.{js,mjs,cjs}` 增删改后，
 * 自动 reload 该项目的 registry，无需重启服务。
 *
 * - 只启动一次（幂等），在 server.listen 回调里调用。
 * - 从相对路径第一段反解 projectId（mini-apps/<projectId>/src/services/...）。
 * - 同一次保存可能触发多次事件，按 projectId debounce 200ms 合并 reload。
 */
export function startServicesWatcher(): void {
  if (watcherStarted) return;
  watcherStarted = true;

  const root = getMiniAppsDir();
  if (!existsSync(root)) return;

  const scheduleReload = (projectId: string) => {
    const existing = pendingReload.get(projectId);
    if (existing) clearTimeout(existing);
    const timer = setTimeout(() => {
      pendingReload.delete(projectId);
      reloadServices(projectId);
      console.log(`[mini-app-services] reloaded services for ${projectId}`);
    }, 200);
    pendingReload.set(projectId, timer);
  };

  chokidar
    .watch(['*.js', '*.mjs', '*.cjs'].map((p) => `*/src/services/${p}`), {
      cwd: root,
      ignoreInitial: true,
      awaitWriteFinish: { stabilityThreshold: 150, pollInterval: 50 },
    })
    .on('all', (_event, changedPath) => {
      if (!changedPath) return;
      // chokidar 返回相对 cwd 的路径，分隔符可能为 \ 或 /，统一兼容
      const projectId = changedPath.split(/[\\/]/)[0];
      if (!projectId) return;
      // 仅对已加载过 registry 的项目重载，避免为未使用的项目空跑
      if (registries.has(projectId)) scheduleReload(projectId);
    });
  console.log('[mini-app-services] services file watcher started');

  // localPath 外置项目（开发仓库直连安装）的 src/services 不在上面的 watch 根下，单独补监听，
  // 让「改 services 文件即热重载」对外置开发模式同样成立。
  try {
    for (const project of miniAppStore.listProjects()) {
      if (!project.localPath) continue; // 目录内的项目已由上面的 watcher 覆盖
      const dir = join(project.localPath, 'src', 'services');
      if (!existsSync(dir)) continue;
      chokidar
        .watch(['*.js', '*.mjs', '*.cjs'], {
          cwd: dir,
          ignoreInitial: true,
          awaitWriteFinish: { stabilityThreshold: 150, pollInterval: 50 },
        })
        .on('all', () => {
          if (registries.has(project.id)) scheduleReload(project.id);
        });
      console.log(`[mini-app-services] watching external services: ${project.id} -> ${dir}`);
    }
  } catch (err) {
    console.error('[mini-app-services] failed to watch localPath services:', err instanceof Error ? err.message : err);
  }
}

/**
 * 服务器启动检查：遍历所有 mini-app 项目，若某项目尚未落地 agents.json，
 * 但其 manifest 声明了 `agents` 种子数组，则把种子写入 agents.json。
 *
 * - 已存在 agents.json 的项目一律跳过 —— 绝不覆盖用户既有配置（哪怕文件损坏）。
 * - 无种子（manifest 未声明 agents 或为空数组）的项目跳过。
 * - 首次落地只写 agents.json（后台初始化，manifest 无任何副作用）。
 *
 * 这样预览页 agent 对话（读 agents.json）在项目首次启用时即可用，
 * 用户无需手动创建 agents.json。
 */
export function ensureAgentsConfigs(): void {
  const projects = miniAppStore.listProjects();
  for (const project of projects) {
    if (miniAppStore.agentsConfigExists(project.id)) continue;
    const agents = project.agents;
    if (!Array.isArray(agents) || agents.length === 0) continue;
    miniAppStore.writeAgentsConfig(project.id, agents);
    console.log(
      `[mini-app-services] initialized agents.json for ${project.id} (${agents.length} agent(s)) from manifest seed`,
    );
  }
}
