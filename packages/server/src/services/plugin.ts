import type { NodeTypeDefinition, PluginConfigField, PluginMeta } from '@flow-spaces/shared';
import { ensureDir, getPluginsDir, readJsonFile, writeJsonFile } from '../storage/json-store.js';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { builtinModules } from 'node:module';
import { spawnSync } from 'node:child_process';
import vm from 'node:vm';
import AdmZip from 'adm-zip';
import { ProxyAgent, fetch as proxyFetch } from 'undici';
import { createBuiltinPluginApi, runWithPluginSource } from './plugin-runtime-api.js';
import { getNpmSettings } from '../storage/npm-settings-store.js';
import {
  ensurePluginSidecar,
  stopPluginSidecar,
  type PluginStartupConfig,
  type PluginStartupTrigger,
} from './plugin-sidecar.js';

const require = createRequire(import.meta.url);

type PluginManifest = Partial<Omit<PluginMeta, 'enabled' | 'tags' | 'hasView'>> & {
  id?: string;
  name?: string;
  version?: string;
  description?: string;
  tags?: string[];
  name_zh?: string;
  name_en?: string;
  description_zh?: string;
  description_en?: string;
  tags_zh?: string[];
  tags_en?: string[];
  hasView?: boolean;
  hasWorkflow?: boolean;
  enabled?: boolean;
  startup?: PluginStartupConfig;
  config?: PluginConfigField[];
  workflowNodes?: NodeTypeDefinition[];
  entries?: { server?: string; workflow?: string; tools?: string | string[] };
};

type WorkflowNodeHandler = (ctx: any, args: Record<string, any>) => Promise<any>;
type StoreFile = { path: string; downloadUrl: string };
type PluginTranslator = (key: string, fallback?: string) => string;

type PluginState = {
  enabled: Record<string, boolean>;
  config: Record<string, Record<string, string>>;
  configSchemes?: Record<string, Record<string, Record<string, string>>>;
  installedMd5?: Record<string, string>;
  installedAt?: Record<string, number>;
};

type ExecutablePlugin = {
  plugin: PluginMeta;
  handler: WorkflowNodeHandler;
  api: Record<string, any>;
};

type PluginView = {
  html: string;
  actions: Record<string, (params: unknown) => unknown>;
};

type PluginRuntimeState = {
  view?: PluginView;
  activated: boolean;
  registeredActions: RegisteredPluginActions | null;
  localizedActions: Map<string, PluginActionDefinition[]>;
  configSnapshot?: string;
  failureReason?: string;
};

type RegisteredPluginActions = PluginActionDefinition[] | ((t: PluginTranslator) => PluginActionDefinition[]);

type PluginActionProperty = Record<string, any> & {
  key: string;
  label?: string;
  type?: string;
  dataType?: string;
  required?: boolean;
  toolRequired?: boolean;
  tooltip?: string;
  description?: string;
  schemaType?: string;
  items?: Record<string, unknown>;
  enum?: unknown[];
  options?: unknown[];
  default?: unknown;
};

type PluginActionDefinition = Record<string, any> & {
  name: string;
  label: string;
  category: string;
  icon: string;
  description: string;
  properties?: PluginActionProperty[];
  toolProperties?: PluginActionProperty[];
  configProperties?: PluginActionProperty[];
  outputs?: unknown[];
  tool?: false | { name?: string; description?: string };
  run: WorkflowNodeHandler;
};

export type PluginToolDefinition = {
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
  outputs: unknown[];
};

const STATE_FILE = () => path.join(pluginsDir(), 'state.json');
const pluginRuntimeState = new Map<string, PluginRuntimeState>();

function clearPluginModuleCache(entryPath: string, visited = new Set<string>()): void {
  let resolved: string;
  try {
    resolved = require.resolve(entryPath);
  } catch {
    return;
  }
  if (visited.has(resolved)) return;
  visited.add(resolved);

  const cached = require.cache[resolved];
  if (!cached) return;
  for (const child of cached.children || []) {
    clearPluginModuleCache(child.id, visited);
  }
  delete require.cache[resolved];
}

function resetPluginRuntime(pluginId: string): void {
  stopPluginSidecar(pluginId);
  pluginRuntimeState.delete(pluginId);

  const manifest = getManifest(pluginId);
  const dir = resolvePluginDir(pluginId);
  if (!manifest || !dir) return;

  const serverEntry = manifest.entries?.server || 'main.js';
  const workflowEntry = manifest.entries?.workflow;
  const toolEntries = manifest.entries?.tools;
  const candidates = [
    serverEntry,
    workflowEntry,
    ...(Array.isArray(toolEntries) ? toolEntries : toolEntries ? [toolEntries] : []),
    'actions.js',
    'shared.js',
    'workflow.js',
    'tools.js',
    'main.js',
  ];

  for (const entry of candidates) {
    if (!entry || typeof entry !== 'string') continue;
    clearPluginModuleCache(path.join(dir, entry));
  }
}

function templatesPluginsDir(): string {
  const candidates = [
    path.resolve(process.cwd(), 'packages/templates/plugins'),
    path.resolve(process.cwd(), '../templates/plugins'),
    path.resolve(process.cwd(), 'templates/plugins'),
  ];
  return candidates.find(candidate => existsSync(candidate)) || candidates[0];
}

function pluginsDir(): string {
  return getPluginsDir();
}

function pluginDir(pluginId: string): string {
  return path.join(pluginsDir(), pluginId);
}

function resolvePluginDir(pluginId: string): string | null {
  const direct = pluginDir(pluginId);
  if (existsSync(direct)) return direct;

  const root = pluginsDir();
  if (!existsSync(root)) return null;
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const dir = path.join(root, entry.name);
    const manifest = readManifestFromDir(dir);
    if ((manifest?.id || entry.name) === pluginId) return dir;
  }
  return null;
}

function readState(): PluginState {
  return readJsonFile<PluginState>(STATE_FILE()) ?? { enabled: {}, config: {} };
}

function writeState(state: PluginState): void {
  writeJsonFile(STATE_FILE(), state);
}

function readManifestFromDir(dir: string): PluginManifest | null {
  const candidates = ['plugin.json', 'manifest.json', 'info.json', 'web-plugin.json', 'package.json'];
  for (const filename of candidates) {
    const manifest = readJsonFile<PluginManifest>(path.join(dir, filename));
    if (manifest?.id || manifest?.name) return manifest;
  }
  return null;
}

function normalizeLocale(locale?: string): string {
  const value = String(locale || '').toLowerCase();
  if (value.startsWith('en')) return 'en';
  return 'zh';
}

function readPluginLang(dir: string): Record<string, Record<string, string>> {
  const lang = readJsonFile<Record<string, Record<string, string>>>(path.join(dir, 'lang.json'));
  return lang && typeof lang === 'object' ? lang : {};
}

function createPluginTranslator(dir: string, locale?: string): PluginTranslator {
  const lang = readPluginLang(dir);
  const currentLocale = normalizeLocale(locale);
  const current = lang[currentLocale] || {};
  const fallbackLocale = currentLocale === 'en' ? 'zh' : 'en';
  const fallbackLang = lang[fallbackLocale] || {};

  return (key: string, fallback?: string) => {
    if (typeof key !== 'string' || !key) return fallback ?? '';
    return current[key] || fallbackLang[key] || fallback || key;
  };
}

function installPluginDependencies(dir: string): boolean {
  const pkg = readJsonFile<{ dependencies?: Record<string, string> }>(path.join(dir, 'package.json'));
  const dependencies = Object.keys(pkg?.dependencies ?? {});
  const isInstalled = (name: string) => existsSync(path.join(dir, 'node_modules', name, 'package.json'));
  if (dependencies.every(isInstalled)) return false;

  const npmSettings = getNpmSettings();
  const npmCommand = 'npm';
  const npmArgs = ['install', '--omit=dev'];
  const windows = process.platform === 'win32';
  const command = `${npmCommand} ${npmArgs.join(' ')}`;
  const result = spawnSync(windows ? command : npmCommand, windows ? [] : npmArgs, {
    cwd: dir,
    encoding: 'utf-8',
    env: {
      ...process.env,
      NPM_CONFIG_REGISTRY: npmSettings.registry,
      ...(npmSettings.proxy ? {
        NPM_CONFIG_PROXY: npmSettings.proxy,
        NPM_CONFIG_HTTPS_PROXY: npmSettings.proxy,
      } : {}),
    },
    shell: windows,
    stdio: 'pipe',
  });

  if (result.error || result.status !== 0) {
    const detail = (result.error?.message || result.stderr || result.stdout || '').trim()
      .replace(/(https?:\/\/)[^\s/]+@/gi, '$1***@');
    console.error('[plugin] failed to install dependencies', {
      dir,
      command,
      registry: npmSettings.registry,
      proxy: npmSettings.proxy ? 'configured' : 'none',
      status: result.status,
      signal: result.signal,
      detail,
    });
    throw new Error(`Failed to install plugin dependencies in ${dir}${detail ? `: ${detail}` : ''}`);
  }
  const missing = dependencies.filter(name => !isInstalled(name));
  if (missing.length) throw new Error(`Missing plugin dependencies in ${dir}: ${missing.join(', ')}`);
  return true;
}

const ICON_FILENAMES = ['icon.svg', 'icon.png', 'icon.jpg', 'icon.jpeg', 'icon.webp'];

function detectIconFile(dirName: string): string | null {
  const dir = resolvePluginDir(dirName);
  if (!dir) return null;
  for (const name of ICON_FILENAMES) {
    if (existsSync(path.join(dir, name))) return name;
  }
  return null;
}

function localizedManifestString(manifest: PluginManifest, field: 'name' | 'description', locale?: string): string | undefined {
  const normalizedLocale = normalizeLocale(locale);
  const localized = (manifest as Record<string, unknown>)[`${field}_${normalizedLocale}`];
  if (typeof localized === 'string' && localized.trim()) return localized;
  const fallback = manifest[field];
  return typeof fallback === 'string' ? fallback : undefined;
}

function localizedManifestTags(manifest: PluginManifest, locale?: string): string[] {
  const normalizedLocale = normalizeLocale(locale);
  const localized = (manifest as Record<string, unknown>)[`tags_${normalizedLocale}`];
  if (Array.isArray(localized)) return localized.map(String);
  return Array.isArray(manifest.tags) ? manifest.tags : [];
}

function normalizePlugin(dirName: string, manifest: PluginManifest, state: PluginState, locale?: string): PluginMeta {
  const id = String(manifest.id || dirName);
  return {
    id,
    name: String(localizedManifestString(manifest, 'name', locale) || id),
    version: String(manifest.version || '0.0.0'),
    description: String(localizedManifestString(manifest, 'description', locale) || ''),
    author: manifest.author || { name: 'Unknown' },
    tags: localizedManifestTags(manifest, locale),
    hasView: Boolean(manifest.hasView),
    hasWorkflow: Boolean(manifest.hasWorkflow || manifest.workflowNodes?.length || manifest.entries?.workflow),
    type: manifest.type,
    enabled: state.enabled[id] ?? Boolean(manifest.enabled),
    config: Array.isArray(manifest.config) ? manifest.config : [],
    iconPath: manifest.iconPath || (manifest as any).icon || detectIconFile(dirName) || '',
    md5: state.installedMd5?.[id],
    installedAt: state.installedAt?.[id],
  };
}

function getManifest(pluginId: string): PluginManifest | null {
  const dir = resolvePluginDir(pluginId);
  return dir ? readManifestFromDir(dir) : null;
}

export function getPluginIconPath(pluginId: string): string | null {
  const dir = resolvePluginDir(pluginId);
  if (!dir) return null;
  const manifest = readManifestFromDir(dir);
  const iconRel = manifest?.iconPath || (manifest as any)?.icon || detectIconFile(pluginId);
  if (!iconRel || typeof iconRel !== 'string') return null;
  const iconAbs = path.resolve(dir, iconRel);
  if (!existsSync(iconAbs)) return null;
  return iconAbs;
}

const README_FILENAMES = ['README.md', 'readme.md', 'README.zh.md', 'README.cn.md', 'README.en.md', 'README.MD'];

/** 读取插件目录下的 README.md（本地插件）。未找到返回 null。 */
export function getPluginReadme(pluginId: string): string | null {
  const dir = resolvePluginDir(pluginId);
  if (!dir) return null;
  for (const filename of README_FILENAMES) {
    const file = path.join(dir, filename);
    if (existsSync(file)) {
      try {
        return readFileSync(file, 'utf-8');
      } catch {
        /* 尝试下一个候选文件名 */
      }
    }
  }
  return null;
}

function createRequireStub(): object {
  const target = () => createRequireStub();
  return new Proxy(target, {
    get: (_target, prop) => {
      if (prop === 'then') return undefined;
      if (prop === Symbol.toPrimitive) return () => '';
      return createRequireStub();
    },
    apply: () => createRequireStub(),
    construct: () => createRequireStub(),
  });
}

export function coerceByDataType(value: unknown, dataType: string | undefined): unknown {
  if (!dataType) return value;
  if (value === undefined || value === null || value === '') return value;
  switch (dataType) {
    case 'number': {
      if (typeof value === 'number') return value;
      const num = Number(value);
      return Number.isFinite(num) ? num : value;
    }
    case 'boolean': {
      if (typeof value === 'boolean') return value;
      if (value === 'true' || value === '1') return true;
      if (value === 'false' || value === '0') return false;
      return value;
    }
    case 'string[]': {
      if (Array.isArray(value)) return value;
      if (typeof value === 'string') {
        try { const parsed = JSON.parse(value); return Array.isArray(parsed) ? parsed : [value]; }
        catch { return [value]; }
      }
      return value;
    }
    case 'number[]': {
      if (Array.isArray(value)) return value;
      if (typeof value === 'string') {
        try { const parsed = JSON.parse(value); return Array.isArray(parsed) ? parsed : value; }
        catch { return value; }
      }
      return value;
    }
    case 'object[]': {
      if (Array.isArray(value)) return value;
      if (typeof value === 'string') {
        try { const parsed = JSON.parse(value); return Array.isArray(parsed) ? parsed : value; }
        catch { return value; }
      }
      return value;
    }
    case 'object': {
      if (typeof value === 'object' && value !== null) return value;
      if (typeof value === 'string') {
        try { return JSON.parse(value); }
        catch { return value; }
      }
      return value;
    }
    default:
      return value;
  }
}

function toJsonSchemaType(type: unknown, dataType?: string): string {
  if (dataType) {
    switch (dataType) {
      case 'string': return 'string';
      case 'number': return 'number';
      case 'boolean': return 'boolean';
      case 'string[]':
      case 'number[]':
      case 'object[]': return 'array';
      case 'object': return 'object';
      case 'any': return 'string';
      default: break;
    }
  }
  switch (type) {
    case 'textarea':
    case 'select':
    case 'text':
      return 'string';
    case 'number':
      return 'number';
    case 'boolean':
    case 'checkbox':
      return 'boolean';
    case 'array':
    case 'output_fields':
    case 'conditions':
      return 'array';
    default:
      return 'string';
  }
}

function propertyToSchema(property: PluginActionProperty): Record<string, unknown> {
  const schema: Record<string, unknown> = {
    type: property.schemaType || toJsonSchemaType(property.type, property.dataType),
  };

  const description = property.description || property.tooltip || property.label;
  if (property.label) schema.title = property.label;
  if (description) schema.description = description;
  if (property.items) schema.items = property.items;
  if (property.enum) schema.enum = property.enum;
  if (property.options) {
    schema.options = property.options;
    if (!schema.enum) {
      schema.enum = property.options.map(option => {
        if (option && typeof option === 'object' && 'value' in option) {
          return (option as { value: unknown }).value;
        }
        return option;
      });
    }
  }
  if (property.default !== undefined) {
    schema.default = property.default;
  }

  // Auto-derive items for known array dataTypes
  if (!property.items && property.dataType) {
    if (property.dataType === 'string[]') {
      schema.items = { type: 'string' };
    } else if (property.dataType === 'number[]') {
      schema.items = { type: 'number' };
    }
  }

  return schema;
}

function applyUiPropertyDefaults(
  toolProperties: PluginActionProperty[],
  uiProperties?: PluginActionProperty[],
): PluginActionProperty[] {
  if (!uiProperties?.length) return [...toolProperties];

  const defaultByKey = new Map(
    uiProperties
      .filter(property => property.default !== undefined)
      .map(property => [property.key, property.default]),
  );

  return toolProperties.map((property) => {
    if (property.default !== undefined || !defaultByKey.has(property.key)) return property;
    return { ...property, default: defaultByKey.get(property.key) };
  });
}

function actionPropertiesToToolInputSchema(
  action: PluginActionDefinition,
): { properties: PluginActionProperty[]; inputSchema?: Record<string, unknown> } {
  const baseProperties = action.toolProperties || action.properties || [];
  if (Array.isArray(baseProperties)) {
    const toolProperties = action.toolProperties
      ? applyUiPropertyDefaults(baseProperties, action.properties)
      : [...baseProperties];
    return { properties: [...toolProperties, ...(action.configProperties || [])] };
  }

  if (typeof baseProperties === 'object') {
    const schema = baseProperties as Record<string, unknown>;
    const configProperties = action.configProperties || [];
    if (configProperties.length === 0) return { properties: [], inputSchema: schema };

    return {
      properties: [],
      inputSchema: {
        ...schema,
        type: schema.type || 'object',
        properties: {
          ...((schema.properties && typeof schema.properties === 'object') ? schema.properties : {}),
          ...Object.fromEntries(configProperties.map(property => [property.key, propertyToSchema(property)])),
        },
        required: [
          ...((Array.isArray(schema.required) ? schema.required : []) as string[]),
          ...configProperties
            .filter(property => property.required && property.toolRequired !== false)
            .map(property => property.key),
        ],
      },
    };
  }

  return { properties: [] };
}

function createPluginActions(actions: PluginActionDefinition[]) {
  const workflowNodes = actions.map(({ run, tool: _tool, ...action }) => {
    const properties = [...(action.properties || []), ...(action.configProperties || [])];
    return {
      type: action.name,
      label: action.label,
      category: action.category,
      icon: action.icon,
      description: action.description,
      properties,
      outputs: action.outputs || [],
      customView: action.customView,
      customViewMinSize: action.customViewMinSize,
      handler: run,
    };
  });

  const tools = actions
    .filter(action => action.tool !== false)
    .map((action) => {
      const tool = action.tool || {};
      const { properties, inputSchema } = actionPropertiesToToolInputSchema(action);
      const outputs = action.outputs || [];
      const required = properties
        .filter(property => property.required && property.toolRequired !== false)
        .map(property => property.key);

      return {
        name: tool.name || action.name,
        description: tool.description || action.description,
        input_schema: inputSchema || {
          type: 'object',
          properties: Object.fromEntries(properties.map(property => [property.key, propertyToSchema(property)])),
          required,
        },
        outputs,
      };
    });

  const handlers = new Map<string, WorkflowNodeHandler>();
  for (const action of actions) {
    handlers.set(action.name, action.run);
    if (action.tool && action.tool.name) handlers.set(action.tool.name, action.run);
  }

  return {
    workflow: () => ({ nodes: workflowNodes }),
    tools: () => ({
      tools,
      handler: async (name: string, args: Record<string, any>, api: Record<string, any>) => {
        const run = handlers.get(name);
        if (!run) return { success: false, message: `Unknown tool: ${name}` };
        return run({ api, config: api?.config || {}, logger: api?.logger || console }, args);
      },
    }),
  };
}

function createPluginRequire(entryPath: string) {
  const relativeRequire = createRequire(entryPath);
  return (request: string) => {
    const normalized = request.replace(/^node:/, '');
    if (builtinModules.includes(normalized)) return require(request);
    if (request.startsWith('./') || request.startsWith('../') || path.isAbsolute(request)) {
      return relativeRequire(request);
    }
    return createRequireStub();
  };
}

function createPluginContext(plugin: PluginMeta, dir: string, config?: Record<string, string>) {
  const t = createPluginTranslator(dir);
  return {
    plugin,
    config: config ?? getPluginConfig(plugin.id),
    t,
    logger: {
      info: (message: string) => console.info(`[plugin:${plugin.id}] ${message}`),
      warning: (message: string) => console.warn(`[plugin:${plugin.id}] ${message}`),
      error: (message: string) => console.error(`[plugin:${plugin.id}] ${message}`),
    },
    registerView: (view: PluginView) => {
      const state = pluginRuntimeState.get(plugin.id);
      if (state) state.view = view;
    },
    registerActions: (actions: RegisteredPluginActions) => {
      const state = pluginRuntimeState.get(plugin.id) ?? {
        activated: false,
        registeredActions: null,
        localizedActions: new Map<string, PluginActionDefinition[]>(),
      };
      state.registeredActions = Array.isArray(actions) || typeof actions === 'function' ? actions : [];
      state.localizedActions.clear();
      pluginRuntimeState.set(plugin.id, state);
    },
  };
}

function runPluginServerEntry(
  plugin: PluginMeta,
  dir: string,
  serverPath: string,
  config?: Record<string, string>,
): void {
  const source = readFileSync(serverPath, 'utf-8');
  const module = { exports: {} as { activate?: (context: ReturnType<typeof createPluginContext>) => unknown } };
  const script = new vm.Script(`(function(require, module, exports, __filename, __dirname) {\n${source}\n})`, { filename: serverPath });
  const runner = script.runInNewContext({ console, Buffer, URL, URLSearchParams, fetch, setTimeout, clearTimeout });
  runner(createPluginRequire(serverPath), module, module.exports, serverPath, path.dirname(serverPath));

  if (typeof module.exports.activate === 'function') {
    module.exports.activate(createPluginContext(plugin, dir, config));
  }
}

function activatePlugin(plugin: PluginMeta): void {
  const current = pluginRuntimeState.get(plugin.id);
  if (current?.activated) return;

  const nextState = current ?? {
    activated: false,
    registeredActions: null,
    localizedActions: new Map<string, PluginActionDefinition[]>(),
  };
  pluginRuntimeState.set(plugin.id, nextState);

  const manifest = getManifest(plugin.id);
  const dir = resolvePluginDir(plugin.id);
  if (!manifest || !dir) {
    nextState.activated = true;
    return;
  }

  const serverEntry = manifest.entries?.server || 'main.js';
  const serverPath = path.join(dir, serverEntry);
  if (!existsSync(serverPath) || (!serverPath.endsWith('.js') && !serverPath.endsWith('.cjs'))) {
    nextState.activated = true;
    return;
  }

  try {
    runPluginServerEntry(plugin, dir, serverPath);
    nextState.failureReason = undefined;
    nextState.activated = true;
  } catch (error) {
    // 单个插件激活失败只记录原因，不中断其他插件/工作流节点的加载。
    // 失败不置 activated=true，让后续查询可以重试（例如缺失依赖装好后无需重启即可自动恢复）。
    nextState.failureReason = error instanceof Error ? error.message : String(error);
    console.error(`[plugin:${plugin.id}] activate failed:`, error);
    return;
  }
  nextState.configSnapshot = JSON.stringify(getPluginConfig(plugin.id));
}

function refreshPluginRuntimeConfig(plugin: PluginMeta, config: Record<string, string>): void {
  const configSnapshot = JSON.stringify(config);
  const state = pluginRuntimeState.get(plugin.id);
  if (state?.configSnapshot === configSnapshot) return;

  const manifest = getManifest(plugin.id);
  const dir = resolvePluginDir(plugin.id);
  if (!manifest || !dir) {
    if (state) state.configSnapshot = configSnapshot;
    return;
  }

  const serverEntry = manifest.entries?.server || 'main.js';
  const serverPath = path.join(dir, serverEntry);
  if (!existsSync(serverPath) || (!serverPath.endsWith('.js') && !serverPath.endsWith('.cjs'))) {
    if (state) state.configSnapshot = configSnapshot;
    return;
  }

  try {
    runPluginServerEntry(plugin, dir, serverPath, config);
  } catch (error) {
    console.error(`[plugin:${plugin.id}] reload on config change failed:`, error);
    return;
  }
  const nextState = pluginRuntimeState.get(plugin.id);
  if (nextState) {
    nextState.activated = true;
    nextState.configSnapshot = configSnapshot;
  }
}

function getRegisteredPluginActions(plugin: PluginMeta, locale?: string): PluginActionDefinition[] {
  activatePlugin(plugin);
  const state = pluginRuntimeState.get(plugin.id);
  if (!state?.registeredActions) return [];

  const normalizedLocale = normalizeLocale(locale);
  const cached = state.localizedActions.get(normalizedLocale);
  if (cached) return cached;

  const dir = resolvePluginDir(plugin.id);
  const t = dir ? createPluginTranslator(dir, normalizedLocale) : ((key: string, fallback?: string) => fallback || key);
  const actions = typeof state.registeredActions === 'function'
    ? state.registeredActions(t)
    : state.registeredActions;
  const normalizedActions = Array.isArray(actions) ? actions : [];
  state.localizedActions.set(normalizedLocale, normalizedActions);
  return normalizedActions;
}

function loadCommonJsWorkflowNodes(workflowPath: string): NodeTypeDefinition[] {
  const source = readFileSync(workflowPath, 'utf-8');
  const module = { exports: {} as { nodes?: NodeTypeDefinition[] } | NodeTypeDefinition[] };
  const localRequire = createPluginRequire(workflowPath);
  const script = new vm.Script(`(function(require, module, exports, __filename, __dirname) {\n${source}\n})`, { filename: workflowPath });
  const runner = script.runInNewContext({ console, Buffer, URL, URLSearchParams, fetch, setTimeout, clearTimeout });
  runner(localRequire, module, module.exports, workflowPath, path.dirname(workflowPath));
  const payload = module.exports;
  if (Array.isArray(payload)) return payload;
  return Array.isArray(payload?.nodes) ? payload.nodes : [];
}

function loadCommonJsWorkflowModule(workflowPath: string): { nodes: NodeTypeDefinition[]; handlers: Map<string, WorkflowNodeHandler> } {
  const source = readFileSync(workflowPath, 'utf-8');
  const module = { exports: {} as { nodes?: Array<NodeTypeDefinition & { handler?: WorkflowNodeHandler }> } };
  const localRequire = createPluginRequire(workflowPath);
  const script = new vm.Script(`(function(require, module, exports, __filename, __dirname) {\n${source}\n})`, { filename: workflowPath });
  const runner = script.runInNewContext({ console, Buffer, URL, URLSearchParams, fetch, setTimeout, clearTimeout });
  runner(localRequire, module, module.exports, workflowPath, path.dirname(workflowPath));

  const payload = module.exports;
  const rawNodes = Array.isArray(payload) ? payload : Array.isArray(payload?.nodes) ? payload.nodes : [];
  const handlers = new Map<string, WorkflowNodeHandler>();
  const nodes = rawNodes.map((node) => {
    const { handler, ...serializable } = node;
    if (typeof handler === 'function' && typeof serializable.type === 'string') {
      handlers.set(serializable.type, handler);
    }
    return serializable as NodeTypeDefinition;
  });
  return { nodes, handlers };
}

export function listPlugins(locale?: string): PluginMeta[] {
  const root = pluginsDir();
  ensureDir(root);
  const state = readState();
  return readdirSync(root, { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map((entry) => {
      const manifest = readManifestFromDir(path.join(root, entry.name));
      return manifest ? normalizePlugin(entry.name, manifest, state, locale) : null;
    })
    .filter((plugin): plugin is PluginMeta => Boolean(plugin));
}

export function listWorkflowPlugins(locale?: string): PluginMeta[] {
  return listPlugins(locale).filter(plugin => plugin.hasWorkflow);
}

export function uninstallPlugin(pluginId: string): void {
  const dir = resolvePluginDir(pluginId);
  if (!dir) throw new Error('Plugin not found');

  resetPluginRuntime(pluginId);

  // remove plugin directory from disk
  rmSync(dir, { recursive: true, force: true });

  // clean state.json
  const state = readState();
  delete state.enabled[pluginId];
  // delete state.config[pluginId];
  if (state.installedMd5) delete state.installedMd5[pluginId];
  if (state.installedAt) delete state.installedAt[pluginId];
  writeState(state);
}

export function setPluginEnabled(pluginId: string, enabled: boolean): PluginMeta {
  const plugin = listPlugins().find(item => item.id === pluginId);
  if (!plugin) throw new Error('Plugin not found');
  if (enabled) {
    const dir = resolvePluginDir(pluginId);
    if (!dir) throw new Error('Plugin not found');
    const repairedDependencies = installPluginDependencies(dir);
    if (repairedDependencies || pluginRuntimeState.get(pluginId)?.failureReason) resetPluginRuntime(pluginId);
  }

  const state = readState();
  state.enabled[pluginId] = enabled;
  writeState(state);
  if (enabled) {
    void ensurePluginStartupForTrigger(pluginId, 'server-load').catch(error => {
      console.error(`[plugin:${pluginId}] startup failed`, error);
    });
  } else {
    stopPluginSidecar(pluginId);
  }
  return { ...plugin, enabled };
}

async function ensurePluginStartupForTrigger(pluginId: string, trigger: PluginStartupTrigger): Promise<void> {
  const manifest = getManifest(pluginId);
  const dir = resolvePluginDir(pluginId);
  if (!manifest || !dir) return;
  await ensurePluginSidecar(pluginId, dir, manifest.startup, trigger);
}

export async function startServerLoadPluginScripts(): Promise<void> {
  const plugins = listPlugins().filter(plugin => plugin.enabled);
  const results = await Promise.allSettled(
    plugins.map(plugin => ensurePluginStartupForTrigger(plugin.id, 'server-load')),
  );
  results.forEach((result, index) => {
    if (result.status === 'rejected') {
      console.error(`[plugin:${plugins[index].id}] startup failed`, result.reason);
    }
  });
}

function findTemplatePluginDir(pluginId: string): string | null {
  const root = templatesPluginsDir();
  if (!existsSync(root)) return null;
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const dir = path.join(root, entry.name);
    const manifest = readManifestFromDir(dir);
    if ((manifest?.id || entry.name) === pluginId) return dir;
  }
  return null;
}

function sanitizeStorePluginPath(sourceUrl: string): string {
  const pathname = new URL(sourceUrl).pathname.replace(/\/+$/, '');
  return path.basename(decodeURIComponent(pathname)).replace(/[<>:"/\\|?*\x00-\x1F]/g, '_') || 'plugin';
}

function inferStoreZipUrl(sourceUrl: string): string {
  return sourceUrl.endsWith('.zip') ? sourceUrl : `${sourceUrl.replace(/\/+$/, '')}.zip`;
}

function unwrapGithubProxyUrl(sourceUrl: string): string {
  const match = sourceUrl.match(/https:\/\/(?:raw\.githubusercontent\.com|github\.com)\/.+/i);
  return match?.[0] || sourceUrl;
}

function getGithubStoreParts(sourceUrl: string): { owner: string; repo: string; ref: string; dirPath: string } | null {
  const unwrapped = unwrapGithubProxyUrl(sourceUrl);
  const rawMatch = unwrapped.match(/^https:\/\/raw\.githubusercontent\.com\/([^/]+)\/([^/]+)\/([^/]+)\/(.+)$/i);
  if (rawMatch) {
    return {
      owner: rawMatch[1],
      repo: rawMatch[2],
      ref: rawMatch[3],
      dirPath: rawMatch[4].replace(/\/+$/, ''),
    };
  }

  const githubMatch = unwrapped.match(/^https:\/\/github\.com\/([^/]+)\/([^/]+)\/raw\/refs\/heads\/([^/]+)\/(.+)$/i);
  if (githubMatch) {
    return {
      owner: githubMatch[1],
      repo: githubMatch[2],
      ref: githubMatch[3],
      dirPath: githubMatch[4].replace(/\/+$/, ''),
    };
  }

  return null;
}

async function fetchBuffer(url: string): Promise<Buffer> {
  const { proxy } = getNpmSettings();
  const dispatcher = proxy ? new ProxyAgent(proxy) : undefined;
  try {
    const res = dispatcher ? await proxyFetch(url, { dispatcher }) : await fetch(url);
    if (!res.ok) {
      await res.body?.cancel();
      throw new Error(`HTTP ${res.status} (${new URL(url).host})`);
    }
    return Buffer.from(await res.arrayBuffer());
  } finally {
    await dispatcher?.close();
  }
}

async function fetchJson<T>(url: string): Promise<T> {
  return JSON.parse(new TextDecoder().decode(await fetchBuffer(url))) as T;
}

async function tryInstallStoreZip(sourceUrl: string, targetDir: string): Promise<boolean> {
  const zip = new AdmZip(await fetchBuffer(inferStoreZipUrl(sourceUrl)));
  zip.extractAllTo(targetDir, true);
  const entries = readdirSync(targetDir, { withFileTypes: true });
  if (!readManifestFromDir(targetDir) && entries.length === 1 && entries[0].isDirectory()) {
    const nestedDir = path.join(targetDir, entries[0].name);
    if (readManifestFromDir(nestedDir)) {
      const unpacked = path.join(path.dirname(targetDir), 'unpacked');
      renameSync(nestedDir, unpacked);
      rmSync(targetDir, { recursive: true });
      renameSync(unpacked, targetDir);
    }
  }
  return true;
}

function validateStorePlugin(pluginId: string, targetDir: string) {
  const manifest = readManifestFromDir(targetDir);
  if (!manifest) throw new Error('Store plugin manifest not found');
  if ((manifest.id || pluginId) !== pluginId) throw new Error(`Store plugin id mismatch: ${manifest.id || ''}`);
}

function githubRawUrl(file: StoreFile): string {
  return file.downloadUrl;
}

async function listGithubStoreFiles(sourceUrl: string): Promise<StoreFile[] | null> {
  const parts = getGithubStoreParts(sourceUrl);
  if (!parts) return null;
  const githubParts = parts;

  const apiUrl = `https://api.github.com/repos/${githubParts.owner}/${githubParts.repo}/contents/${encodeURIComponent(githubParts.dirPath).replace(/%2F/g, '/')}?ref=${encodeURIComponent(githubParts.ref)}`;
  const items = await fetchJson<Array<{ type: string; path: string; download_url?: string; url?: string }>>(apiUrl);
  const files: StoreFile[] = [];

  async function visit(entries: typeof items): Promise<void> {
    for (const item of entries) {
      if (item.type === 'file' && item.download_url) {
        files.push({ path: item.path.slice(githubParts.dirPath.length).replace(/^\/+/, ''), downloadUrl: item.download_url });
      } else if (item.type === 'dir' && item.url) {
        await visit(await fetchJson<typeof items>(`${item.url}&ref=${encodeURIComponent(githubParts.ref)}`));
      }
    }
  }

  await visit(items);
  return files;
}

async function tryInstallGithubStoreDir(sourceUrl: string, targetDir: string): Promise<boolean> {
  const files = await listGithubStoreFiles(sourceUrl);
  if (!files?.length) return false;


  for (const file of files) {
    if (file.path.split('/').includes('node_modules')) continue;
    const targetPath = path.join(targetDir, file.path);
    mkdirSync(path.dirname(targetPath), { recursive: true });
    writeFileSync(targetPath, await fetchBuffer(githubRawUrl(file)));
  }

  return true;
}

async function tryInstallStoreCommonFiles(pluginId: string, sourceUrl: string, targetDir: string, fileList?: string[]): Promise<boolean> {
  const base = sourceUrl.replace(/\/+$/, '');
  const manifestNames = ['plugin.json', 'manifest.json', 'info.json', 'web-plugin.json', 'package.json'];
  let manifestName = '';
  let manifest: PluginManifest | null = null;

  const errors: string[] = [];
  const declared = manifestNames.filter(name => fileList?.includes(name));
  for (const name of declared.length ? declared : manifestNames) {
    try {
      manifest = await fetchJson<PluginManifest>(`${base}/${name}`);
      if (manifest?.id || manifest?.name) {
        manifestName = name;
        break;
      }
      errors.push(name + ': missing id or name');
    } catch (error) {
      errors.push(name + ': ' + (error instanceof Error ? error.message : String(error)));
    }
  }
  if (!manifest || !manifestName) {
    throw new Error(errors.join(', '));
  }

  if ((manifest.id || pluginId) !== pluginId) throw new Error(`Store plugin id mismatch: ${manifest.id || ''}`);

  // 优先使用 index.json 提供的实际文件清单；回退到硬编码白名单（兼容旧索引/未带 files 的安装请求）
  let files: Set<string>;
  const hasFileList = Array.isArray(fileList) && fileList.length > 0;
  if (hasFileList) {
    files = new Set(fileList);
    if (manifestName) files.add(manifestName);
  } else {
    files = new Set([
      manifestName,
      'package.json',
      'package-lock.json',
      'main.js',
      'workflow.js',
      'tools.js',
      'actions.js',
      'lang.json',
      'shared.js',
    ]);

    const iconRel = manifest.iconPath || (manifest as any)?.icon;
    if (typeof iconRel === 'string' && iconRel) files.add(iconRel);

    const entries = manifest.entries || {};
    for (const entry of [entries.server, entries.workflow, entries.tools]) {
      for (const file of Array.isArray(entry) ? entry : [entry]) {
        if (file) files.add(file);
      }
    }

    // README 文档（插件详情对话框展示用）—— 不存在的候选项在下载时会被自动跳过
    for (const readme of README_FILENAMES) files.add(readme);
  }

  ensureDir(targetDir);

  for (const file of files) {
    if (path.isAbsolute(file) || file.split(/[\\/]/).includes('..')) throw new Error('Invalid plugin file: ' + file);
    try {
      const buffer = await fetchBuffer(`${base}/${file}`);
      const targetPath = path.join(targetDir, file);
      mkdirSync(path.dirname(targetPath), { recursive: true });
      writeFileSync(targetPath, buffer);
    } catch (error) {
      if (file === manifestName || hasFileList) {
        throw new Error(file + ': ' + (error instanceof Error ? error.message : String(error)));
      }
    }
  }

  return true;
}

async function installStorePlugin(pluginId: string, sourceUrl: string, files?: string[]): Promise<boolean> {
  const root = pluginsDir();
  const target = path.join(root, sanitizeStorePluginPath(sourceUrl));
  if (path.dirname(target) !== root) throw new Error('Invalid store plugin directory');
  ensureDir(root);
  const temp = mkdtempSync(path.join(root, '.install-'));
  const incoming = path.join(temp, 'incoming');
  const previous = path.join(temp, 'previous');
  const errors: string[] = [];
  try {
    for (const [label, download] of [
      ['GitHub', () => tryInstallGithubStoreDir(sourceUrl, incoming)],
      ['ZIP', () => tryInstallStoreZip(sourceUrl, incoming)],
      ['Files', () => tryInstallStoreCommonFiles(pluginId, sourceUrl, incoming, files)],
    ] as const) {
      try {
        if (!await download()) continue;
        validateStorePlugin(pluginId, incoming);
      } catch (error) {
        errors.push(label + ': ' + (error instanceof Error ? error.message : String(error)));
        rmSync(incoming, { recursive: true, force: true });
        continue;
      }
      if (existsSync(target)) renameSync(target, previous);
      try {
        renameSync(incoming, target);
      } catch (error) {
        if (existsSync(previous)) renameSync(previous, target);
        throw error;
      }
      rmSync(previous, { recursive: true, force: true });
      return true;
    }
    if (findTemplatePluginDir(pluginId)) return false;
    throw new Error(errors.reverse().join(' | '));
  } finally {
    if (!existsSync(previous)) rmSync(temp, { recursive: true, force: true });
  }
}

function recordPluginInstallation(plugin: PluginMeta, storeMd5?: string | null): PluginMeta {
  const state = readState();
  if (storeMd5) {
    state.installedMd5 ??= {};
    state.installedMd5[plugin.id] = storeMd5;
  } else if (storeMd5 === null && state.installedMd5) {
    delete state.installedMd5[plugin.id];
  }
  const installedAt = Date.now();
  state.installedAt ??= {};
  state.installedAt[plugin.id] = installedAt;
  writeState(state);
  return { ...plugin, installedAt, md5: state.installedMd5?.[plugin.id] };
}

export async function installTemplatePlugin(pluginId: string, sourceUrl?: string, md5?: string, files?: string[]): Promise<PluginMeta> {
  resetPluginRuntime(pluginId);
  if (sourceUrl && await installStorePlugin(pluginId, sourceUrl, files)) {
    return recordPluginInstallation(setPluginEnabled(pluginId, true), md5 || null);
  }

  const sourceDir = findTemplatePluginDir(pluginId);
  if (!sourceDir) throw new Error('Template plugin not found');

  const manifest = readManifestFromDir(sourceDir);
  const id = String(manifest?.id || path.basename(sourceDir));
  const targetDir = path.join(pluginsDir(), path.basename(sourceDir));
  ensureDir(pluginsDir());
  if (!existsSync(targetDir)) {
    cpSync(sourceDir, targetDir, {
      recursive: true,
      filter: (src) => !src.split(path.sep).includes('node_modules'),
    });
  }
  return recordPluginInstallation(setPluginEnabled(id, true));
}

export function getPluginConfigFields(pluginId: string): PluginConfigField[] {
  return getManifest(pluginId)?.config ?? [];
}

export function getPluginConfig(pluginId: string): Record<string, string> {
  const state = readState();
  const defaults: Record<string, string> = {};
  for (const field of getPluginConfigFields(pluginId)) {
    defaults[field.key] = field.value ?? '';
  }
  return { ...defaults, ...(state.config[pluginId] || {}) };
}

export function savePluginConfig(pluginId: string, data: Record<string, string>) {
  const state = readState();
  state.config[pluginId] = data;
  writeState(state);
  return { success: true };
}

export function listPluginConfigSchemes(pluginId: string): string[] {
  return Object.keys(readState().configSchemes?.[pluginId] || {}).sort();
}

export function readPluginConfigScheme(pluginId: string, schemeName: string): Record<string, string> {
  const scheme = readState().configSchemes?.[pluginId]?.[schemeName];
  if (!scheme) throw new Error(`Plugin config scheme ${schemeName} not found`);
  return scheme;
}

export function getPluginConfigForScheme(pluginId: string, schemeName?: string): Record<string, string> {
  if (!schemeName) return getPluginConfig(pluginId);
  try {
    return readPluginConfigScheme(pluginId, schemeName);
  } catch {
    return getPluginConfig(pluginId);
  }
}

export function createPluginConfigScheme(pluginId: string, schemeName: string): void {
  const state = readState();
  state.configSchemes ||= {};
  state.configSchemes[pluginId] ||= {};
  if (state.configSchemes[pluginId][schemeName]) {
    throw new Error(`Plugin config scheme ${schemeName} already exists`);
  }
  state.configSchemes[pluginId][schemeName] = getPluginConfig(pluginId);
  writeState(state);
}

export function savePluginConfigScheme(pluginId: string, schemeName: string, data: Record<string, string>): void {
  const state = readState();
  state.configSchemes ||= {};
  state.configSchemes[pluginId] ||= {};
  state.configSchemes[pluginId][schemeName] = data;
  writeState(state);
}

export function deletePluginConfigScheme(pluginId: string, schemeName: string): void {
  const state = readState();
  const schemes = state.configSchemes?.[pluginId];
  if (!schemes) return;
  delete schemes[schemeName];
  writeState(state);
}

function getWorkflowEntryPath(pluginId: string): string | null {
  const manifest = getManifest(pluginId);
  if (!manifest) return null;
  const dir = resolvePluginDir(pluginId);
  if (!dir) return null;
  const workflowEntry = manifest.entries?.workflow || 'workflow.json';
  const workflowPath = path.join(dir, workflowEntry);
  return existsSync(workflowPath) ? workflowPath : null;
}

function getRegisteredView(pluginId: string) {
  const plugin = listPlugins().find(item => item.id === pluginId);
  if (!plugin?.enabled || !plugin.hasWorkflow || !plugin.hasView) throw new Error('Plugin view unavailable');
  activatePlugin(plugin);
  const state = pluginRuntimeState.get(pluginId);
  if (!state?.activated || !state.view?.html) throw new Error('Plugin view not registered');
  return state.view;
}

export function getPluginView(pluginId: string) {
  return { html: getRegisteredView(pluginId).html };
}

export async function invokePluginView(pluginId: string, action: string, params: unknown) {
  const { actions } = getRegisteredView(pluginId);
  if (!Object.hasOwn(actions, action) || typeof actions[action] !== 'function') {
    throw new Error('Unknown plugin view action');
  }
  return actions[action](params);
}

export function getWorkflowNodes(pluginId: string, locale?: string): NodeTypeDefinition[] {
  const manifest = getManifest(pluginId);
  if (!manifest) throw new Error('Plugin not found');
  if (Array.isArray(manifest.workflowNodes)) return manifest.workflowNodes;

  const plugin = listPlugins().find(item => item.id === pluginId);
  if (plugin) {
    const actions = getRegisteredPluginActions(plugin, locale);
    if (actions.length) return createPluginActions(actions).workflow().nodes as NodeTypeDefinition[];
  }

  const workflowPath = getWorkflowEntryPath(pluginId);
  if (!workflowPath) return [];
  if (workflowPath.endsWith('.js') || workflowPath.endsWith('.cjs')) {
    return loadCommonJsWorkflowNodes(workflowPath);
  }
  const payload = readJsonFile<{ nodes?: NodeTypeDefinition[] } | NodeTypeDefinition[]>(workflowPath);
  if (Array.isArray(payload)) return payload;
  return Array.isArray(payload?.nodes) ? payload.nodes : [];
}

export function getPluginTools(pluginId: string, locale?: string): PluginToolDefinition[] {
  const plugin = listPlugins().find(item => item.id === pluginId);
  if (!plugin) throw new Error('Plugin not found');

  const actions = getRegisteredPluginActions(plugin, locale);
  if (!actions.length) return [];
  return createPluginActions(actions).tools().tools;
}

export async function executePluginTool(
  pluginId: string,
  name: string,
  args: Record<string, any>,
  api: Record<string, any> = {},
  locale?: string,
  configOverride?: Record<string, string>,
): Promise<any> {
  const plugin = listPlugins().find(item => item.id === pluginId);
  if (!plugin) throw new Error('Plugin not found');

  await ensurePluginStartupForTrigger(pluginId, 'first-request');

  const pluginConfig = configOverride ?? getPluginConfig(pluginId);
  refreshPluginRuntimeConfig(plugin, pluginConfig);

  const actions = getRegisteredPluginActions(plugin, locale);
  if (!actions.length) throw new Error(`Plugin has no registered tools: ${pluginId}`);

  const mergedArgs = Object.assign({}, pluginConfig, args);
  // 包裹 handler 执行入口，使插件内部任意 fetch 都能在调试日志带上 plugin 来源。
  return runWithPluginSource({ pluginId, pluginName: plugin.name }, () =>
    createPluginActions(actions).tools().handler(name, mergedArgs, { ...api, config: pluginConfig }),
  );
}

function getExecutablePluginByNodeType(nodeType: string): ExecutablePlugin | null {
  for (const plugin of listWorkflowPlugins()) {
    if (!plugin.enabled) continue;

    let actions: PluginActionDefinition[];
    try {
      actions = getRegisteredPluginActions(plugin);
    } catch (error) {
      console.error(`[plugin:${plugin.id}] failed to load actions, skipping:`, error);
      continue;
    }
    if (actions.length) {
      const { nodes } = createPluginActions(actions).workflow();
      const rawNode = (nodes as Array<NodeTypeDefinition & { handler?: WorkflowNodeHandler }>).find(node => node.type === nodeType);
      const handler = rawNode?.handler;
      if (handler) return { plugin, handler, api: createBuiltinPluginApi({ pluginId: plugin.id, pluginName: (plugin as any).name }) };
    }

    const workflowPath = getWorkflowEntryPath(plugin.id);
    if (!workflowPath || (!workflowPath.endsWith('.js') && !workflowPath.endsWith('.cjs'))) continue;

    try {
      const { handlers } = loadCommonJsWorkflowModule(workflowPath);
      const handler = handlers.get(nodeType);
      if (handler) return { plugin, handler, api: createBuiltinPluginApi({ pluginId: plugin.id, pluginName: (plugin as any).name }) };
    } catch (error) {
      const nodes = loadCommonJsWorkflowNodes(workflowPath);
      if (nodes.some(node => node.type === nodeType)) {
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(`Plugin node "${nodeType}" from "${plugin.id}" failed to load: ${message}`);
      }
      continue;
    }
  }
  return null;
}

export function canExecuteWorkflowNode(nodeType: string): boolean {
  return Boolean(getExecutablePluginByNodeType(nodeType));
}

export function requiresClientExecution(nodeType: string): boolean {
  const executable = getExecutablePluginByNodeType(nodeType);
  return executable?.plugin.type === 'client' || executable?.plugin.type === 'both';
}

export function getPluginIdByNodeType(nodeType: string): string | null {
  return getExecutablePluginByNodeType(nodeType)?.plugin.id ?? null;
}

export function getWorkflowNodeDefinitionByType(nodeType: string): NodeTypeDefinition | null {
  for (const plugin of listWorkflowPlugins()) {
    if (!plugin.enabled) continue;
    let definition: NodeTypeDefinition | undefined;
    try {
      definition = getWorkflowNodes(plugin.id).find(node => node.type === nodeType);
    } catch (error) {
      console.error(`[plugin:${plugin.id}] failed to load workflow nodes, skipping:`, error);
      continue;
    }
    if (definition) return definition;
  }
  return null;
}

export async function executeWorkflowNode(
  nodeType: string,
  args: Record<string, any>,
  hooks: {
    pluginConfigs?: Record<string, Record<string, unknown>>;
    showMcpCard?: (schema: unknown, call: import('./interaction-manager.js').CardCall) => Promise<unknown>;
    logger: {
      info(message: string): void;
      warning(message: string): void;
      error(message: string): void;
    };
  },
): Promise<any> {
  const executable = getExecutablePluginByNodeType(nodeType);
  if (!executable) throw new Error(`Plugin node is not enabled or has no executable handler: ${nodeType}`);

  await ensurePluginStartupForTrigger(executable.plugin.id, 'first-request');

  // 仅向节点传入自身的当前配置，不包含其他命名方案，也不写入节点参数。
  const active = hooks.pluginConfigs?.[executable.plugin.id] ?? getPluginConfig(executable.plugin.id);
  const config: Record<string, string> = {};
  for (const { key } of executable.plugin.config ?? []) {
    const value = active[key];
    if (typeof value === 'string') config[key] = value;
  }
  return runWithPluginSource({ pluginId: executable.plugin.id, pluginName: executable.plugin.name }, () =>
    executable.handler(
      {
        api: executable.api,
        config,
        nodeId: '',
        nodeLabel: nodeType,
        upstream: {},
        logger: hooks.logger,
        showMcpCard: hooks.showMcpCard,
      },
      args,
    ),
  );
}
