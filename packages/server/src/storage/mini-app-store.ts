import { AsyncLocalStorage } from 'node:async_hooks';
import { readFileSync, writeFileSync, existsSync, rmSync, readdirSync, renameSync, statSync, realpathSync } from 'node:fs';
import { join, dirname, resolve, sep, isAbsolute, basename } from 'node:path';
import type { WorkflowAgentTimelineItem } from '@flow-spaces/shared';
import { readJsonFile, writeJsonFile, ensureDir, getMiniAppsDir } from './json-store.js';
import { walkDir } from '../utils.js';

export interface MiniAppProject {
  id: string;
  name: string;
  description?: string;
  version: string;
  type: 'react' | 'html';
  tags?: string[];
  extensions?: 'workspace'[];
  /** 只推送变更标记，由应用服务分页读取的配置文件。 */
  pagedConfigs?: string[];
  adminView?: { file: string; actions: string[] };
  enabledPlugins?: string[];
  /** 依赖的工作流（本地 workflow id 或 name，也支持商店模板 id/name），预览页据此核查缺失并提示一键安装 */
  enabledWorkflows?: string[];
  pluginConfigSchemes?: Record<string, string>;
  agentPermissions?: string[];
  agentConfigId?: string;
  enabled?: boolean;
  requireLogin?: boolean;
  allowCollaboration?: boolean;
  enableAgents?: boolean;
  /** Agent Chat 的展示位置；缺省为宿主外层 dock。 */
  agentChatPlacement?: 'dock' | 'mini-app-slot';
  /** agents.json 的种子配置：服务器启动时若 agents.json 不存在，则用它落地初始化。 */
  agents?: unknown[];
  mainFile: string;
  /** 支持的设备类型，如 ['mobile', 'ipad', 'pc'] */
  devices?: string[];
  icon?: string;
  avatarUrl?: string;
  backgroundUrl?: string;
  createdAt: string;
  /** 直接关联的本地项目目录，删除列表项时不删除该目录 */
  localPath?: string;
  /** 扫描候选/登记来源目录名（mini-apps 根下单级目录），未登记时按它探测展示资源 */
  dirName?: string;
  storeUrl?: string;
  storeChecksum?: string;
  /** 更新时保留开发版源码安装模式 */
  storeDevelopment?: boolean;
  /** 商店发布版直接使用 dist 运行 */
  storeDist?: boolean;
}

function baseDir(): string {
  return getMiniAppsDir();
}

function indexPath(): string {
  // 商店目录的 index.json 由 generate-index.mjs 维护，运行时状态单独保存。
  const root = baseDir();
  return join(root, existsSync(join(root, 'checksums.json')) ? 'runtime-index.json' : 'index.json');
}

function projectDir(projectId: string): string {
  return getProject(projectId)?.localPath ?? join(baseDir(), projectId);
}

export function getProjectDir(projectId: string): string {
  return projectDir(projectId);
}

function manifestPath(projectId: string): string {
  return join(projectDir(projectId), 'manifest.json');
}

function srcDir(projectId: string): string {
  return join(projectDir(projectId), 'src');
}

function safeSrcPath(projectId: string, filePath: string): string {
  if (!filePath || filePath.includes('\0')) throw new Error('Invalid file path');
  if (filePath.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(filePath)) {
    throw new Error('Absolute paths are not allowed');
  }
  const root = resolve(srcDir(projectId));
  const target = resolve(root, filePath);
  if (target !== root && !target.startsWith(root + sep)) {
    throw new Error(`Path escapes project src directory: ${filePath}`);
  }
  return target;
}

/**
 * 解析并校验项目 src 目录下的文件绝对路径（防穿越）。
 * 供路由层以正确 MIME 流式返回 src 下的静态资源（js/css/字体等）。
 */
export function resolveSrcPath(projectId: string, filePath: string): string {
  return safeSrcPath(projectId, filePath);
}

function projectAssetReader(projectId: string) {
  if (!getProject(projectId)) throw new Error(`Project not found: ${projectId}`);
  const root = realpathSync(projectDir(projectId));
  return (name: string): string | undefined => {
    const path = join(root, name);
    if (!existsSync(path)) return undefined;
    const target = realpathSync(path);
    if (!target.startsWith(root + sep)) throw new Error('Asset path escapes project directory');
    return readFileSync(target, 'utf-8');
  };
}

export function readReadme(projectId: string): string | null {
  return projectAssetReader(projectId)('README.md') ?? null;
}

/** 固定组件产物约定：项目根目录 dist/index.cjs 与可选 dist/index.css。 */
export function readDistBundle(projectId: string): { code: string; css?: string } | null {
  const readAsset = projectAssetReader(projectId);
  const code = readAsset('dist/index.cjs');
  if (!code?.trim()) return null;
  return { code, css: readAsset('dist/index.css') };
}

function safeProjectSubdirPath(projectId: string, dirName: 'configs' | 'data', filePath: string): string {
  if (!filePath || filePath.includes('\0')) throw new Error('Invalid file path');
  if (filePath.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(filePath)) {
    throw new Error('Absolute paths are not allowed');
  }
  const root = resolve(projectDir(projectId), dirName);
  const target = resolve(root, filePath);
  if (target !== root && !target.startsWith(root + sep)) {
    throw new Error(`Path escapes project ${dirName} directory: ${filePath}`);
  }
  return target;
}

/**
 * 剥离旧版记录在 manifest 里的 updatedAt 字段
 * （启动时间已改为集中记录，manifest.json 不再承载时间戳）。
 */
function stripLegacyTimestamps(project: MiniAppProject): MiniAppProject {
  const next = { ...project };
  delete (next as Record<string, unknown>).updatedAt;
  return next;
}

/** 从已有资源补齐列表展示字段，不改写项目 manifest。 */
function withProjectAssets(project: MiniAppProject): MiniAppProject {
  const directory = project.localPath ?? join(baseDir(), project.id);
  const firstFile = (names: (string | undefined)[]) => names.find(name =>
    name && /^[^/\\:]+\.(png|jpe?g|gif|webp|svg)$/i.test(name) && existsSync(join(directory, name)));
  return {
    ...project,
    avatarUrl: project.avatarUrl || firstFile(['avatar.png', project.icon, 'icon.png', 'icon.svg']),
    backgroundUrl: project.backgroundUrl || firstFile(['background.png', 'background.jpg', 'background.jpeg', 'background.webp', 'cover.png', 'cover.jpg', 'cover.jpeg', 'cover.webp']),
  };
}

// ---- Launch times ----
// 所有 mini-app 的最后启动时间集中记录在 mini-apps/launch-times.json，
// 不再写入各项目自己的 manifest.json。
function launchTimesPath(): string {
  return join(baseDir(), 'launch-times.json');
}

/** 全部项目的最后启动时间（projectId → ISO 时间）。 */
export function getLaunchTimes(): Record<string, string> {
  return readJsonFile<Record<string, string>>(launchTimesPath()) ?? {};
}

export function getLaunchTime(projectId: string): string | undefined {
  return getLaunchTimes()[projectId];
}

/** 记录一次启动（预览页打开时调用），返回记录的时间。 */
export function markLaunched(projectId: string): string {
  const times = getLaunchTimes();
  const now = new Date().toISOString();
  times[projectId] = now;
  writeJsonFile(launchTimesPath(), times);
  return now;
}

/** 删除项目时同步清掉启动时间记录。 */
function clearLaunchTime(projectId: string): void {
  const times = getLaunchTimes();
  if (!(projectId in times)) return;
  delete times[projectId];
  writeJsonFile(launchTimesPath(), times);
}

// ---- CRUD ----

// 商店更新只补齐清单声明的内置工具，不替用户启用新的第三方插件。
function mergeDependencies(existing: MiniAppProject, manifest: Pick<MiniAppProject, 'enabledPlugins' | 'enabledWorkflows'>) {
  const builtin = '@flow-spaces/builtin';
  const plugins = existing.enabledPlugins ?? [];
  return {
    enabledPlugins: Array.isArray(manifest.enabledPlugins) && manifest.enabledPlugins.includes(builtin) && !plugins.includes(builtin)
      ? [...plugins, builtin] : existing.enabledPlugins,
    enabledWorkflows: manifest.enabledWorkflows ?? existing.enabledWorkflows,
  };
}

export function listProjects(): MiniAppProject[] {
  // 旧数据兼容：index.json 中可能残留 updatedAt，读时剥离
  // 首次分离时从旧索引读取注册信息，后续只读运行时注册表。
  const projects = readJsonFile<MiniAppProject[]>(indexPath())
    ?? readJsonFile<MiniAppProject[]>(join(baseDir(), 'index.json')) ?? [];
  return projects.map(project => withProjectAssets(stripLegacyTimestamps(project)));
}

/**
 * 扫描 mini-apps/ 下每个项目目录的 manifest.json，重建 index.json。
 * 每次调用都从磁盘读取最新 manifest；商店目录写 runtime-index.json，避免覆盖发布索引。
 */
export function rebuildIndex(): MiniAppProject[] {
  const root = baseDir();
  if (!existsSync(root)) return [];

  const registered = new Map(listProjects().map(project => [project.id, project]));
  const onDisk: MiniAppProject[] = [];
  for (const project of registered.values()) {
    if (!project.localPath) continue;
    try {
      const manifest = readJsonFile<MiniAppProject>(join(project.localPath, 'manifest.json'));
      if (manifest) {
        project.adminView = manifest.adminView;
        project.allowCollaboration = manifest.allowCollaboration;
      }
      if (typeof manifest?.requireLogin === 'boolean') project.requireLogin = manifest.requireLogin;
    } catch { /* 外部清单写入期间沿用已登记的权限。 */ }
    onDisk.push(project);
  }
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || registered.get(entry.name)?.localPath) continue;
    const manifest = readJsonFile<MiniAppProject & { updatedAt?: string }>(manifestPath(entry.name));
    if (manifest && manifest.id === entry.name) {
      // 迁移：旧 manifest 带 updatedAt 时就地重写去掉
      if (manifest.updatedAt !== undefined) {
        writeJsonFile(manifestPath(entry.name), stripLegacyTimestamps(manifest));
      }
      const saved = registered.get(entry.name);
      onDisk.push({
        ...stripLegacyTimestamps(manifest),
        ...(saved?.storeUrl ? {
          ...mergeDependencies(saved, manifest),
          createdAt: saved.createdAt,
          requireLogin: manifest.requireLogin ?? saved.requireLogin,
          allowCollaboration: saved.allowCollaboration ?? manifest.allowCollaboration,
        } : {}),
        storeUrl: saved?.storeUrl ?? manifest.storeUrl,
        storeChecksum: saved?.storeChecksum ?? manifest.storeChecksum,
        storeDevelopment: saved?.storeDevelopment ?? manifest.storeDevelopment,
        storeDist: saved?.storeDist ?? manifest.storeDist,
      });
    }
  }

  onDisk.sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));
  const projects = onDisk.map(withProjectAssets);
  writeJsonFile(indexPath(), projects);
  return projects;
}

/** name 与已有项目重复时抛出。route 层用 instanceof 判别并返回 409。 */
export class DuplicateNameError extends Error {
  constructor(public readonly duplicateName: string) {
    super(`Mini app name already exists: ${duplicateName}`);
    this.name = 'DuplicateNameError';
  }
}

/**
 * 校验 name 在全局唯一（trim 后精确匹配、大小写敏感）。
 * @param excludeId 更新场景排除自身，避免未改名误报。
 */
function assertNameUnique(name: string, excludeId?: string): void {
  const target = name.trim();
  const conflict = listProjects().find(
    (p) => p.id !== excludeId && p.name.trim() === target,
  );
  if (conflict) throw new DuplicateNameError(name);
}

/**
 * 把 name 转成可同时用作目录名与 URL path 的 id：替换文件系统/URL 非法字符
 * （\ / : * ? " < > |、控制字符、空白）为 _，去除首尾 -_. 。保留中文等可读
 * 字符（URL 中非 ASCII 由 fetch 自动 percent-encode）。结果为空则抛错。
 *
 * 注：id 仅在创建时取 name，之后固定；改名只更新 manifest.name，不改 id/目录。
 */
function safeNameId(name: string): string {
  const cleaned = name
    .trim()
    .replace(/[\\/:*?"<>|\x00-\x1f]+/g, '_')
    .replace(/\s+/g, '_')
    .replace(/^[-_.]+|[-_.]+$/g, '');
  if (!cleaned) throw new Error('Invalid project name: results in empty id');
  return cleaned;
}

export function getProject(projectId: string): MiniAppProject | null {
  return listProjects().find(p => p.id === projectId) ?? null;
}

/** 只登记已有目录，源项目的 manifest 和文件保持原样。 */
export function addLocalProject(directory: string): MiniAppProject {
  if (!directory || !isAbsolute(directory)) throw new Error('An absolute project directory is required');
  const localPath = realpathSync(directory);
  if (!statSync(localPath).isDirectory()) throw new Error('Project path must be a directory');
  const projects = listProjects();
  const linked = projects.find(project => project.localPath === localPath);
  if (linked) return linked;
  const manifest = readJsonFile<Partial<MiniAppProject>>(join(localPath, 'manifest.json'));
  if (!manifest || typeof manifest.name !== 'string' || !manifest.name.trim()
    || (manifest.type !== 'react' && manifest.type !== 'html')) {
    throw new Error('manifest.json must contain a name and a valid type (react/html)');
  }
  const mainFile = manifest.mainFile ?? (manifest.type === 'react' ? 'index.jsx' : 'index.html');
  if (typeof mainFile !== 'string' || isAbsolute(mainFile)) throw new Error('Invalid mainFile');
  const srcRoot = resolve(localPath, 'src');
  const entryPath = resolve(srcRoot, mainFile);
  if (!entryPath.startsWith(srcRoot + sep) || !existsSync(entryPath) || !statSync(entryPath).isFile()) {
    throw new Error('mainFile must point to an existing file inside src/');
  }
  const id = safeNameId(typeof manifest.id === 'string' ? manifest.id : basename(localPath));
  if (getProject(id) || existsSync(join(baseDir(), id))) throw new DuplicateNameError(manifest.name);
  assertNameUnique(manifest.name);
  const project: MiniAppProject = stripLegacyTimestamps({
    ...manifest,
    id, name: manifest.name, type: manifest.type, mainFile,
    version: manifest.version ?? '1.0.0',
    createdAt: manifest.createdAt ?? new Date().toISOString(),
    localPath,
  });
  writeJsonFile(indexPath(), [...projects, project]);
  return withProjectAssets(project);
}

/** 未登记扫描候选的展示资源：按目录名在 mini-apps 根下探测约定图标/封面文件（防穿越）。 */
export function findScanAssetFile(dirName: string, kind: 'avatar' | 'background'): string | null {
  if (!isSafeScanDirName(dirName)) return null;
  let directory: string;
  try {
    const root = realpathSync(baseDir());
    directory = realpathSync(join(root, dirName));
    if (!directory.startsWith(root + sep)) return null;
  } catch {
    return null;
  }
  const names = kind === 'avatar'
    ? ['avatar.png', 'icon.png', 'icon.svg']
    : ['background.png', 'background.jpg', 'background.jpeg', 'background.webp', 'cover.png', 'cover.jpg', 'cover.jpeg', 'cover.webp'];
  return names.map(name => join(directory, name)).find(path => existsSync(path)) ?? null;
}

/** 扫描候选目录名合法性：仅允许单级目录名，防路径穿越。 */
function isSafeScanDirName(dirName: string): boolean {
  return !!dirName && !/[/\\\\]/.test(dirName) && !dirName.includes('..') && dirName !== '.' && dirName !== '..';
}

/** 从目录内 manifest.json 解析出可登记的 MiniAppProject 形状（不校验入口文件存在性）。 */
function readScanManifest(dirName: string, directory: string): MiniAppProject | null {
  const manifest = readJsonFile<Partial<MiniAppProject>>(join(directory, 'manifest.json'));
  if (!manifest || typeof manifest.name !== 'string' || !manifest.name.trim()
    || (manifest.type !== 'react' && manifest.type !== 'html')) return null;
  try {
    const id = safeNameId(typeof manifest.id === 'string' && manifest.id.trim() ? manifest.id : dirName);
    // 候选展示与登记落盘都带上自动发现的展示资源：manifest.json 显式字段优先，
    // 约定文件名（avatar/icon/background/cover）兜底。
    return stripLegacyTimestamps(withProjectAssets({
      ...manifest,
      id,
      name: manifest.name,
      type: manifest.type,
      mainFile: manifest.mainFile ?? (manifest.type === 'react' ? 'index.jsx' : 'index.html'),
      version: manifest.version ?? '1.0.0',
      createdAt: manifest.createdAt ?? new Date().toISOString(),
      localPath: directory,
      dirName,
    }));
  } catch {
    return null; // manifest.id 归一化后为空等异常目录，跳过
  }
}

/**
 * 扫描 mini-apps/ 根下尚未登记的应用目录（含有效 manifest.json 且入口文件存在）。
 * 供「扫描本地应用」弹窗展示候选；登记用 registerScannedProject。
 */
export function scanLocalProjects(): MiniAppProject[] {
  const root = baseDir();
  if (!existsSync(root)) return [];
  const registered = new Set(listProjects().map(p => p.id));
  const candidates: MiniAppProject[] = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || !isSafeScanDirName(entry.name)) continue;
    const directory = join(root, entry.name);
    const candidate = readScanManifest(entry.name, directory);
    if (!candidate || registered.has(candidate.id)) continue;
    // 与 addLocalProject 同规：入口文件必须存在于 src/ 下
    const srcRoot = resolve(directory, 'src');
    const entryPath = resolve(srcRoot, candidate.mainFile);
    if (isAbsolute(candidate.mainFile) || !entryPath.startsWith(srcRoot + sep)
      || !existsSync(entryPath) || !statSync(entryPath).isFile()) continue;
    candidates.push(candidate);
  }
  return candidates;
}

/**
 * 把 mini-apps/ 根下扫描到的目录登记进列表：localPath 指向目录自身，
 * 不移动/复制文件；从列表移除时也只删登记不删文件。
 */
export function registerScannedProject(dirName: string): MiniAppProject {
  if (!isSafeScanDirName(dirName)) throw new Error('Invalid directory name');
  const directory = realpathSync(join(baseDir(), dirName));
  if (!statSync(directory).isDirectory()) throw new Error('Directory not found');
  const project = readScanManifest(dirName, directory);
  if (!project) throw new Error('manifest.json must contain a name and a valid type (react/html)');
  if (getProject(project.id)) throw new Error(`Project already registered: ${project.id}`);
  assertNameUnique(project.name);
  writeJsonFile(indexPath(), [...listProjects(), project]);
  return project;
}

export function createProject(input: {
  name: string;
  description?: string;
  type: 'react' | 'html';
  tags?: string[];
  requireLogin?: boolean;
  allowCollaboration?: boolean;
  mainFile: string;
  adminView?: MiniAppProject['adminView'];
  files?: Record<string, string>;
}): MiniAppProject {
  assertNameUnique(input.name);
  const id = safeNameId(input.name);
  if (existsSync(projectDir(id))) throw new DuplicateNameError(input.name);
  const now = new Date().toISOString();
  const project: MiniAppProject = {
    id,
    name: input.name,
    description: input.description,
    version: '1.0.0',
    type: input.type,
    tags: input.tags ?? [],
    adminView: input.adminView,
    requireLogin: input.requireLogin,
    allowCollaboration: input.allowCollaboration,
    mainFile: input.mainFile,
    createdAt: now,
  };

  ensureDir(projectDir(id));
  ensureDir(srcDir(id));
  writeJsonFile(manifestPath(id), project);

  if (input.files) {
    for (const [filePath, content] of Object.entries(input.files)) {
      const fullPath = join(srcDir(id), filePath);
      ensureDir(dirname(fullPath));
      writeFileSync(fullPath, content, 'utf-8');
    }
  }

  const projects = listProjects();
  projects.push(project);
  writeJsonFile(indexPath(), projects);

  return project;
}

export function updateProject(projectId: string, updates: Partial<Pick<MiniAppProject, 'name' | 'description' | 'tags' | 'enabledPlugins' | 'pluginConfigSchemes' | 'agentPermissions' | 'agentConfigId' | 'enableAgents' | 'agentChatPlacement' | 'enabled' | 'requireLogin' | 'allowCollaboration' | 'mainFile' | 'icon' | 'avatarUrl' | 'backgroundUrl' | 'devices'>>): MiniAppProject {
  if (updates.name !== undefined) assertNameUnique(updates.name, projectId);
  const projects = listProjects();
  const index = projects.findIndex(p => p.id === projectId);
  if (index === -1) throw new Error(`Project not found: ${projectId}`);

  const updated = {
    ...projects[index],
    ...updates,
    localPath: projects[index].localPath,
  };
  projects[index] = updated;
  writeJsonFile(indexPath(), projects);
  const { localPath: _localPath, ...manifest } = updated;
  writeJsonFile(manifestPath(projectId), manifest);
  return updated;
}

export function deleteProject(projectId: string): void {
  const project = getProject(projectId);
  const projects = listProjects().filter(p => p.id !== projectId);
  writeJsonFile(indexPath(), projects);
  clearLaunchTime(projectId);

  if (project?.localPath) return;
  const dir = join(baseDir(), projectId);
  if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
}

// ---- Files ----

export function getFileTree(projectId: string): string[] {
  return getFileManifest(projectId).map((entry) => entry.path);
}

export interface MiniAppFileEntry {
  path: string;
  mtimeMs: number;
}

/** Flat file list with mtime, so clients can diff for incremental refresh. */
// 目录级排除：node_modules/.git/dist 等巨型/构建目录不应进入 manifest，
// 否则编辑器预扫描会逐个读取数千个文件（如 vendor 内嵌的 SPA 源码工程）。
// vendor/ 一并排除：第三方构建产物只经 /src/file/* 静态路由按需加载，
// web 端（isSkippableAsset→isVendorPath）也从不预读它们；不排除时
// game-asset-canvas 这类 vendor 巨库（LPC spritesheet ~90k 文件）会让
// manifest 全树 statSync 阻塞 Express 十几秒，拖慢所有 mini-app 加载。
const MANIFEST_SKIP_DIRS = new Set(['node_modules', '.git', '.cache', '.turbo', '.parcel-cache', 'vendor']);
export function getFileManifest(projectId: string): MiniAppFileEntry[] {
  const dir = srcDir(projectId);
  if (!existsSync(dir)) return [];

  const files: MiniAppFileEntry[] = [];
  walkDir(dir, {
    skip: (name, isDir) => isDir && MANIFEST_SKIP_DIRS.has(name),
    visit: (fullPath, relPath, isDir) => {
      if (isDir) return;
      files.push({ path: relPath, mtimeMs: statSync(fullPath).mtimeMs });
    },
  });
  return files;
}

export function readFile(projectId: string, filePath: string): string | null {
  const fullPath = safeSrcPath(projectId, filePath);
  if (!existsSync(fullPath)) return null;
  return readFileSync(fullPath, 'utf-8');
}

export function writeFile(projectId: string, filePath: string, content: string): void {
  const fullPath = safeSrcPath(projectId, filePath);
  ensureDir(dirname(fullPath));
  writeFileSync(fullPath, content, 'utf-8');
}

export function writeBinaryFile(projectId: string, filePath: string, buffer: Buffer): number {
  const fullPath = safeSrcPath(projectId, filePath);
  ensureDir(dirname(fullPath));
  writeFileSync(fullPath, buffer);
  return buffer.byteLength;
}

export function deleteFile(projectId: string, filePath: string): void {
  const fullPath = safeSrcPath(projectId, filePath);
  if (!existsSync(fullPath)) return;
  const isDir = statSync(fullPath).isDirectory();
  rmSync(fullPath, { recursive: isDir, force: true });
}

export function renameFile(projectId: string, fromPath: string, toPath: string): void {
  const from = safeSrcPath(projectId, fromPath);
  const to = safeSrcPath(projectId, toPath);
  if (!existsSync(from)) throw new Error(`File not found: ${fromPath}`);
  ensureDir(dirname(to));
  renameSync(from, to);
}

export function createFolder(projectId: string, dirPath: string): void {
  const fullPath = safeSrcPath(projectId, dirPath);
  ensureDir(fullPath);
}

export function readConfig(projectId: string, filePath: string): unknown | null {
  const fullPath = safeProjectSubdirPath(projectId, 'configs', filePath);
  if (!existsSync(fullPath)) return null;
  return JSON.parse(readFileSync(fullPath, 'utf-8'));
}

export function writeConfig(projectId: string, filePath: string, value: unknown): void {
  const fullPath = safeProjectSubdirPath(projectId, 'configs', filePath);
  ensureDir(dirname(fullPath));
  writeFileSync(fullPath, JSON.stringify(value, null, 2), 'utf-8');
}

function pagedConfigs(projectId: string): Set<string> {
  try {
    const paths = readJsonFile<MiniAppProject>(manifestPath(projectId))?.pagedConfigs;
    return new Set(Array.isArray(paths) ? paths : []);
  } catch {
    // 开发时清单可能正在写入，此时沿用注册信息。
    return new Set(getProject(projectId)?.pagedConfigs ?? []);
  }
}

export function configForClient(projectId: string, path: string, value: unknown): unknown {
  return pagedConfigs(projectId).has(path) ? { paged: true } : value;
}

/** 客户端快照跳过分页配置的正文，重连时仍通知应用刷新。 */
export function listConfigs(projectId: string): Record<string, unknown> {
  const root = join(projectDir(projectId), 'configs');
  const result: Record<string, unknown> = {};
  if (!existsSync(root)) return result;
  const paged = pagedConfigs(projectId);
  walkDir(root, {
    visit: (fullPath, relPath, isDir) => {
      if (isDir || !relPath.endsWith('.json')) return;
      if (paged.has(relPath)) {
        result[relPath] = { paged: true };
        return;
      }
      try {
        result[relPath] = JSON.parse(readFileSync(fullPath, 'utf-8'));
      } catch {
        /* skip malformed config */
      }
    },
  });
  return result;
}

export function writeDataFile(projectId: string, filePath: string, content: Buffer | string): number {
  const fullPath = safeProjectSubdirPath(projectId, 'data', filePath);
  ensureDir(dirname(fullPath));
  writeFileSync(fullPath, content);
  return Buffer.byteLength(content);
}

// 读取 data 目录下的文件为 Buffer（缩略图生成、本地资源访问等用）。
export function readDataFile(projectId: string, filePath: string): Buffer | null {
  const fullPath = safeProjectSubdirPath(projectId, 'data', filePath);
  if (!existsSync(fullPath)) return null;
  return readFileSync(fullPath);
}

// 删除 data 目录下的文件（不存在视为已删，幂等）。仅允许删文件，不删目录。
// 供 mini-app 清理不再被引用的本地产物（如提示词参考图/效果图）。
export function deleteDataFile(projectId: string, filePath: string): boolean {
  const fullPath = safeProjectSubdirPath(projectId, 'data', filePath);
  if (!existsSync(fullPath)) return false;
  if (!statSync(fullPath).isFile()) throw new Error('Cannot delete a directory via data file API');
  rmSync(fullPath);
  return true;
}

// 解析 data 目录下文件的绝对路径（不要求存在），供需要 fs 路径的调用方使用。
export function resolveDataPath(projectId: string, filePath: string): string {
  return safeProjectSubdirPath(projectId, 'data', filePath);
}

// ---- ZIP Import ----

/**
 * 商店增量安装的元数据 upsert：只合并元数据，不触碰 src/（文件由 service 层按 md5 清单增量写入）。
 * 更新时同步内置工具和工作流声明，保留第三方插件选择等用户配置。
 */
export function upsertStoreProject(input: {
  id: string;
  name: string;
  type?: 'react' | 'html';
  description?: string;
  version?: string;
  tags?: string[];
  enabledPlugins?: string[];
  requireLogin?: boolean;
  allowCollaboration?: boolean;
  pagedConfigs?: string[];
  adminView?: MiniAppProject['adminView'];
  /** 依赖的工作流声明（manifest.enabledWorkflows），随商店安装/导入透传 */
  enabledWorkflows?: string[];
  mainFile?: string;
  icon?: string;
  storeUrl?: string;
  storeChecksum?: string;
  storeDevelopment?: boolean;
  storeDist?: boolean;
}): MiniAppProject {
  const id = safeNameId(input.id);
  const existing = getProject(id);
  if (existing?.localPath) throw new Error('Cannot overwrite a linked local mini-app');

  if (existing) {
    const updated: MiniAppProject = {
      ...existing,
      ...mergeDependencies(existing, input),
      requireLogin: input.requireLogin ?? existing.requireLogin,
      allowCollaboration: existing.allowCollaboration ?? input.allowCollaboration,
      pagedConfigs: input.pagedConfigs ?? existing.pagedConfigs,
      ...('adminView' in input && { adminView: input.adminView }),
      type: input.type ?? existing.type,
      mainFile: input.mainFile ?? existing.mainFile,
      icon: input.icon ?? existing.icon,
      storeUrl: input.storeUrl ?? existing.storeUrl,
      storeChecksum: input.storeChecksum ?? existing.storeChecksum,
      storeDevelopment: input.storeDevelopment ?? existing.storeDevelopment,
      storeDist: input.storeDist ?? existing.storeDist,
    };
    // 增量安装模式：更新分支不回写项目目录的 manifest.json——
    // 文件级 md5 幂等要求本地文件与商店源字节一致；storeUrl 等商店元数据只进 index.json 注册表。
    // （新建分支仍写 manifestPath 兜底存在性，随后被清单里的源版 manifest.json 覆盖）
    const projects = listProjects();
    const idx = projects.findIndex((p) => p.id === id);
    if (idx !== -1) projects[idx] = updated;
    else projects.push(updated);
    writeJsonFile(indexPath(), projects);
    return updated;
  }

  // ---- 新建模式（同 importFromDir 的创建分支，含旧插件 ID 归一化）----
  assertNameUnique(input.name);
  const now = new Date().toISOString();
  const LEGACY_BUILTIN_PLUGIN_ID = '@flow-spaces/builtin';
  const normalizePluginIds = (ids?: string[]) =>
    ids?.map((p) => (p === LEGACY_BUILTIN_PLUGIN_ID ? '@flow-spaces/builtin' : p));
  const project: MiniAppProject = {
    id,
    name: input.name,
    description: input.description,
    version: input.version ?? '1.0.0',
    type: input.type ?? 'react',
    tags: input.tags ?? [],
    enabledPlugins: normalizePluginIds(input.enabledPlugins),
    requireLogin: input.requireLogin,
    allowCollaboration: input.allowCollaboration,
    adminView: input.adminView,
    pagedConfigs: input.pagedConfigs,
    enabledWorkflows: input.enabledWorkflows,
    mainFile: input.mainFile ?? 'index.jsx',
    icon: input.icon,
    createdAt: now,
    storeUrl: input.storeUrl,
    storeChecksum: input.storeChecksum,
    storeDevelopment: input.storeDevelopment,
    storeDist: input.storeDist,
  };

  const targetDir = projectDir(id);
  ensureDir(targetDir);
  writeJsonFile(manifestPath(id), project);

  const projects = listProjects();
  projects.push(project);
  writeJsonFile(indexPath(), projects);
  return project;
}

export class ZipOverwriteRequired extends Error {
  constructor(readonly id: string, readonly projectName: string) {
    super('Mini app already exists');
  }
}

export function importFromDir(extractDir: string, manifest: Partial<MiniAppProject> & { name: string; type: 'react' | 'html'; mainFile: string }, overwriteId?: string): MiniAppProject {
  // id：优先用调用方传入的稳定 id（商店模板 id），否则从 name 生成。创建后固定不变。
  // 这样商店模板可按 id 判断「已安装」、按 storeChecksum 判断「有更新」。
  let id: string;
  try {
    id = manifest.id ? safeNameId(manifest.id) : safeNameId(manifest.name);
  } catch {
    // 名称清洗后为空（如纯符号/全下划线的文件名），回退到带时间戳的默认 id，避免导入直接失败
    id = `imported-${Date.now()}`;
  }
  const contentRoot = resolveContentRoot(extractDir, manifest.mainFile);
  const existing = getProject(id);
  if (existing?.localPath) throw new Error('Cannot overwrite a linked local mini-app');
  if (existing && overwriteId !== id) throw new ZipOverwriteRequired(id, existing.name);
  if (!existing && existsSync(projectDir(id))) throw new Error('Mini app directory already exists');
  const source = existsSync(join(contentRoot, 'src')) ? join(contentRoot, 'src') : contentRoot;
  if (!statSync(join(source, manifest.mainFile), { throwIfNoEntry: false })?.isFile()) {
    throw new Error('Missing mini app entry file');
  }

  if (existing) {
    // ---- 更新模式：覆盖源码，保留用户配置字段，刷新模板版本标记 ----
    const updated: MiniAppProject = {
      ...existing,
      ...mergeDependencies(existing, manifest),
      version: manifest.version ?? existing.version,
      avatarUrl: manifest.avatarUrl ?? existing.avatarUrl,
      backgroundUrl: manifest.backgroundUrl ?? existing.backgroundUrl,
      storeDist: false,
      adminView: manifest.adminView,
      pagedConfigs: manifest.pagedConfigs,
      type: manifest.type ?? existing.type,
      mainFile: manifest.mainFile ?? existing.mainFile,
      icon: manifest.icon ?? existing.icon,
      agentPermissions: manifest.agentPermissions ?? existing.agentPermissions,
      agentChatPlacement: manifest.agentChatPlacement ?? existing.agentChatPlacement,
      requireLogin: manifest.requireLogin ?? existing.requireLogin,
      allowCollaboration: existing.allowCollaboration ?? manifest.allowCollaboration,
      enableAgents: manifest.enableAgents ?? existing.enableAgents,
      agents: manifest.agents ?? existing.agents,
      storeUrl: manifest.storeUrl ?? existing.storeUrl,
      storeChecksum: manifest.storeChecksum,
    };

    // 全量覆盖 src —— 商店版本即最新全集
    const targetSrc = srcDir(id);
    rmSync(targetSrc, { recursive: true, force: true });
    ensureDir(targetSrc);
    copyDirSync(source, targetSrc);
    // 快速加载也不能继续使用旧版编译产物。
    for (const file of ['index.cjs', 'index.css']) rmSync(join(projectDir(id), 'dist', file), { force: true });

    writeJsonFile(manifestPath(id), updated);
    const projects = listProjects();
    const idx = projects.findIndex((p) => p.id === id);
    if (idx !== -1) projects[idx] = updated;
    else projects.push(updated);
    writeJsonFile(indexPath(), projects);
    return updated;
  }

  // ---- 新建模式 ----
  assertNameUnique(manifest.name);
  const now = new Date().toISOString();
  // 旧上游模板（hunmer/flow-spaces）的 enabledPlugins 可能仍用改名前的内置插件 ID，归一化到当前 ID
  const LEGACY_BUILTIN_PLUGIN_ID = '@flow-spaces/builtin';
  const normalizePluginIds = (ids?: string[]) =>
    ids?.map((p) => (p === LEGACY_BUILTIN_PLUGIN_ID ? '@flow-spaces/builtin' : p));
  const project: MiniAppProject = {
    id,
    name: manifest.name,
    description: manifest.description,
    version: manifest.version ?? '1.0.0',
    type: manifest.type,
    tags: manifest.tags ?? [],
    enabledPlugins: normalizePluginIds(manifest.enabledPlugins),
    pagedConfigs: manifest.pagedConfigs,
    adminView: manifest.adminView,
    enabledWorkflows: manifest.enabledWorkflows,
    agentPermissions: manifest.agentPermissions,
    agentConfigId: manifest.agentConfigId,
    requireLogin: manifest.requireLogin,
    allowCollaboration: manifest.allowCollaboration,
    enableAgents: manifest.enableAgents,
    agentChatPlacement: manifest.agentChatPlacement,
    agents: manifest.agents,
    mainFile: manifest.mainFile,
    icon: manifest.icon,
    avatarUrl: manifest.avatarUrl,
    backgroundUrl: manifest.backgroundUrl,
    createdAt: now,
    storeUrl: manifest.storeUrl,
    storeChecksum: manifest.storeChecksum,
  };

  const targetDir = projectDir(id);
  ensureDir(targetDir);
  writeJsonFile(manifestPath(id), project);

  const targetSrc = srcDir(id);
  ensureDir(targetSrc);
  copyDirSync(source, targetSrc);

  const projects = listProjects();
  projects.push(project);
  writeJsonFile(indexPath(), projects);

  return project;
}

/**
 * ZIP 解压后内容可能被多余的顶层目录包裹（如 `ai_creator_tool-master/`，
 * 甚至双重嵌套）。从 extractDir 向下定位真正的内容根：
 *  - 若当前目录直接含 `src/` 子目录（标准布局）→ 当前即内容根
 *  - 若当前目录含 mainFile（扁平布局）→ 当前即内容根
 *  - 否则下钻唯一子目录继续判断，最多 4 层，找不到则回退 extractDir
 */
function resolveContentRoot(extractDir: string, mainFile: string): string {
  const isContentRoot = (dir: string): boolean =>
    existsSync(join(dir, 'src')) ||
    (!!mainFile && existsSync(join(dir, mainFile)));

  let current = extractDir;
  for (let depth = 0; depth < 4; depth++) {
    if (isContentRoot(current)) return current;
    const entries = readdirSync(current, { withFileTypes: true }).filter((e) => e.isDirectory());
    if (entries.length !== 1) break;
    current = join(current, entries[0].name);
  }
  return extractDir;
}

function copyDirSync(src: string, dest: string): void {
  ensureDir(dest);
  for (const entry of readdirSync(src, { withFileTypes: true })) {
    const srcPath = join(src, entry.name);
    const destPath = join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirSync(srcPath, destPath);
    } else {
      writeFileSync(destPath, readFileSync(srcPath));
    }
  }
}

// ---- Agents config & chat ----

/** 读取项目 agents.json（多 agent 配置）。缺失返回 null。 */
export function readAgentsConfig(projectId: string): unknown[] | null {
  const filePath = join(projectDir(projectId), 'agents.json');
  if (!existsSync(filePath)) return null;
  try {
    const data = JSON.parse(readFileSync(filePath, 'utf-8'));
    return Array.isArray(data) ? data : null;
  } catch {
    return null;
  }
}

/** agents.json 是否已在磁盘上存在（不解析内容，仅判存在，避免把损坏文件误判为「缺失」）。 */
export function agentsConfigExists(projectId: string): boolean {
  return existsSync(join(projectDir(projectId), 'agents.json'));
}

/**
 * 整体覆盖写入项目 agents.json。用于服务器启动时从 manifest.agents 种子首次落地。
 * 这是后台初始化，不产生任何 manifest 副作用。
 */
export function writeAgentsConfig(projectId: string, configs: unknown[]): void {
  writeJsonFile(join(projectDir(projectId), 'agents.json'), configs);
}

/**
 * 用 manifest.agents 种子重置 agents.json，但保留每个 agent 已配置的 provider 相关字段：
 * providerId / modelProvider / modelId / runtimeKind（用户密钥配置不丢失）。
 * 其余字段（systemPrompt/suggestions/introduction/tools/avatar/name 等）用种子值覆盖。
 * 返回重置后的配置数量；无种子抛错。
 */
export function resetAgentsConfig(projectId: string): number {
  const project = getProject(projectId);
  if (!project) throw new Error(`Project not found: ${projectId}`);
  const seed = project.agents;
  if (!Array.isArray(seed) || seed.length === 0) {
    throw new Error('No agents seed in manifest');
  }
  const existing = readAgentsConfig(projectId) ?? [];
  const existingById = new Map<string, Record<string, unknown>>();
  for (const e of existing) {
    if (e && typeof e === 'object' && !Array.isArray(e)) {
      const rec = e as Record<string, unknown>;
      if (typeof rec.id === 'string') existingById.set(rec.id, rec);
    }
  }
  // 保留的 provider 相关字段
  const PRESERVE_KEYS = ['providerId', 'modelProvider', 'modelId', 'runtimeKind'] as const;
  const merged = seed.map((raw) => {
    const seedRec = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
    const id = typeof seedRec.id === 'string' ? seedRec.id : '';
    const cur = id ? existingById.get(id) : undefined;
    const next: Record<string, unknown> = { ...seedRec };
    if (cur) {
      for (const key of PRESERVE_KEYS) {
        const v = cur[key];
        // 仅当现有值非空时保留（否则保留种子原值或 undefined）
        if (v !== undefined && v !== '' && v !== null) next[key] = v;
      }
    }
    return next;
  });
  writeAgentsConfig(projectId, merged);
  return merged.length;
}

/** 读取单条 agent 的完整配置（含 apiKey，仅供编辑器加载）。缺失返回 null。 */
export function readAgentConfig(projectId: string, agentId: string): Record<string, unknown> | null {
  const configs = readAgentsConfig(projectId);
  if (!configs) return null;
  return configs.find(
    (c): c is Record<string, unknown> =>
      !!c && typeof c === 'object' && !Array.isArray(c) && (c as Record<string, unknown>).id === agentId,
  ) ?? null;
}

/**
 * 写入/更新一条 agent config 到 agents.json（整条替换；不存在则追加）。
 * @returns 写入的 entry
 */
export function upsertAgentConfig(
  projectId: string,
  agentId: string,
  entry: Record<string, unknown>,
): Record<string, unknown> {
  const filePath = join(projectDir(projectId), 'agents.json');
  const configs: unknown[] = readAgentsConfig(projectId) ?? [];
  const storedEntry = toStoredAgentConfig(entry);
  const idx = configs.findIndex(
    (c) => !!c && typeof c === 'object' && !Array.isArray(c) && (c as Record<string, unknown>).id === agentId,
  );
  if (idx >= 0) configs[idx] = storedEntry;
  else configs.push(storedEntry);
  writeJsonFile(filePath, configs);
  return storedEntry;
}

function toStoredAgentConfig(entry: Record<string, unknown>): Record<string, unknown> {
  const { apiKey: _apiKey, apiBase: _apiBase, baseURL: _baseURL, ...stored } = entry;
  void _apiKey;
  void _apiBase;
  void _baseURL;
  return stored;
}

export interface MiniAppChatMessage {
  id: string;
  sessionId: string;
  agentId: string;
  role: 'user' | 'agent';
  content: string;
  route?: string;
  toolCalls?: Array<{ name: string; input: unknown; result: unknown }>;
  timeline?: WorkflowAgentTimelineItem[];
  timestamp: string;
}

/** 单会话文件结构：chat/{sessionId}.json */
export interface MiniAppChatSession {
  id: string;
  agentId: string;
  title: string;
  messages: MiniAppChatMessage[];
  createdAt: string;
  updatedAt: string;
}

// Scope all session operations, including asynchronous history reads and saves in the agent runtime.
const sharedChat = new AsyncLocalStorage<string>();

export function withSharedChat<T>(scope: string, run: () => T): T {
  if (!/^[a-f0-9]{64}$/.test(scope)) throw Error('Invalid chat scope');
  return sharedChat.run(scope, run);
}

function chatRootDir(projectId: string): string {
  const scope = sharedChat.getStore();
  const root = join(projectDir(projectId), 'chat');
  return scope ? join(root, 'shared', scope) : root;
}

function chatSessionFile(projectId: string, sessionId: string): string {
  return join(chatRootDir(projectId), `${sessionId}.json`);
}

export function getChatSessionDirectory(projectId: string, sessionId: string): string | null {
  safeSessionId(sessionId);
  return existsSync(chatSessionFile(projectId, sessionId)) ? chatRootDir(projectId) : null;
}

function safeSessionId(sessionId: string): string {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(sessionId)) {
    throw new Error('Invalid sessionId');
  }
  return sessionId;
}

/** 标题：首条 user 消息截断 30 字。 */
function deriveTitle(messages: MiniAppChatMessage[]): string {
  const first = messages.find((m) => m.role === 'user');
  if (!first) return 'New session';
  const text = first.content.trim().replace(/\s+/g, ' ');
  return text.length > 30 ? `${text.slice(0, 30)}…` : text;
}

/** 读取整个会话文件；不存在返回 null。 */
export function readChatSession(projectId: string, sessionId: string): MiniAppChatSession | null {
  safeSessionId(sessionId);
  const file = chatSessionFile(projectId, sessionId);
  if (!existsSync(file)) return null;
  try {
    const data = JSON.parse(readFileSync(file, 'utf-8'));
    if (!data || typeof data !== 'object' || !Array.isArray(data.messages)) return null;
    return data as MiniAppChatSession;
  } catch { return null; }
}

/** 列出所有会话摘要（不含消息体），按 updatedAt 降序。 */
export function listChatSessions(projectId: string): Array<Omit<MiniAppChatSession, 'messages'>> {
  const dir = chatRootDir(projectId);
  if (!existsSync(dir)) return [];
  const sessions: Array<Omit<MiniAppChatSession, 'messages'>> = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory() || !entry.name.endsWith('.json')) continue;
    try {
      const data = JSON.parse(readFileSync(join(dir, entry.name), 'utf-8'));
      if (!data || typeof data !== 'object' || typeof data.id !== 'string') continue;
      sessions.push({
        id: data.id,
        agentId: data.agentId,
        title: typeof data.title === 'string' ? data.title : 'New session',
        createdAt: data.createdAt,
        updatedAt: data.updatedAt,
      });
    } catch { /* skip malformed */ }
  }
  sessions.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
  return sessions;
}

/** 保存一条消息：读取会话 → 追加 → 整体写回。会话不存在则新建。 */
export function saveAgentChat(projectId: string, message: MiniAppChatMessage): void {
  safeSessionId(message.sessionId);
  ensureDir(chatRootDir(projectId));
  let session = readChatSession(projectId, message.sessionId);
  if (!session) {
    const now = new Date().toISOString();
    session = {
      id: message.sessionId,
      agentId: message.agentId,
      title: 'New session',
      messages: [],
      createdAt: now,
      updatedAt: now,
    };
  }
  // 同 id 幂等替换，避免重复落盘
  const idx = session.messages.findIndex((m) => m.id === message.id);
  if (idx >= 0) session.messages[idx] = message;
  else session.messages.push(message);

  session.messages.sort((a, b) => {
    if (a.timestamp !== b.timestamp) return a.timestamp < b.timestamp ? -1 : 1;
    if (a.role !== b.role) return a.role === 'user' ? -1 : 1;
    return 0;
  });
  session.title = deriveTitle(session.messages);
  session.updatedAt = new Date().toISOString();
  writeFileSync(chatSessionFile(projectId, message.sessionId), JSON.stringify(session, null, 2), 'utf-8');
}

/** 列出某 session 的全部消息，按 timestamp 升序。 */
export function listAgentChats(projectId: string, sessionId: string): MiniAppChatMessage[] {
  const session = readChatSession(projectId, sessionId);
  return session ? session.messages : [];
}

/** 清空整个 session（删除文件）。agentId 仅用于校验归属，不再支持部分删除。 */
export function clearAgentChats(projectId: string, sessionId: string, agentId?: string): void {
  safeSessionId(sessionId);
  const file = chatSessionFile(projectId, sessionId);
  if (!existsSync(file)) return;
  if (agentId) {
    const session = readChatSession(projectId, sessionId);
    if (!session || session.agentId !== agentId) return;
  }
  rmSync(file, { force: true });
}

/** 重命名会话（手动改标题）。 */
export function renameChatSession(projectId: string, sessionId: string, title: string): MiniAppChatSession | null {
  safeSessionId(sessionId);
  const session = readChatSession(projectId, sessionId);
  if (!session) return null;
  session.title = title.trim().slice(0, 60) || session.title;
  session.updatedAt = new Date().toISOString();
  writeFileSync(chatSessionFile(projectId, sessionId), JSON.stringify(session, null, 2), 'utf-8');
  return session;
}

/** 从指定消息处截断历史并复制为新会话。 */
export function branchChatSession(
  projectId: string,
  sourceSessionId: string,
  newSessionId: string,
  messageId: string,
): MiniAppChatSession | null {
  safeSessionId(sourceSessionId);
  safeSessionId(newSessionId);
  const source = readChatSession(projectId, sourceSessionId);
  if (!source) return null;
  const messageIndex = source.messages.findIndex((message) => message.id === messageId);
  if (messageIndex < 0) return null;

  const now = new Date().toISOString();
  const messages = source.messages.slice(0, messageIndex + 1).map((message) => ({
    ...message,
    sessionId: newSessionId,
  }));
  const session: MiniAppChatSession = {
    id: newSessionId,
    agentId: source.agentId,
    title: deriveTitle(messages),
    messages,
    createdAt: now,
    updatedAt: now,
  };
  ensureDir(chatRootDir(projectId));
  writeFileSync(chatSessionFile(projectId, newSessionId), JSON.stringify(session, null, 2), 'utf-8');
  return session;
}

/** 删除单条消息。返回更新后的会话（null 表示 session 或消息不存在）。 */
export function deleteChatMessage(projectId: string, sessionId: string, messageId: string): MiniAppChatSession | null {
  safeSessionId(sessionId);
  const session = readChatSession(projectId, sessionId);
  if (!session) return null;
  const idx = session.messages.findIndex((m) => m.id === messageId);
  if (idx < 0) return null;
  session.messages.splice(idx, 1);
  session.title = deriveTitle(session.messages);
  session.updatedAt = new Date().toISOString();
  writeFileSync(chatSessionFile(projectId, sessionId), JSON.stringify(session, null, 2), 'utf-8');
  return session;
}
