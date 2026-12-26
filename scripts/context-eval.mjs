import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { getEncoding } from 'js-tiktoken';
import { transformSync } from 'esbuild';
import { newIssues } from './boardui.mjs';

// Same partial source, tasks and scoring key in every arm. Never execute a model's output.
const base = 'e6140d3d0b951c39e7baceb65e86b8588bb059ec';
const read = (file, ref) => ref
  ? execFileSync('git', ['show', ref + ':' + file], { encoding: 'utf8' })
  : readFileSync(file, 'utf8').replaceAll('\r\n', '\n');

const cases = [
  ['client', '服务端返回 403，现有客户端会调用 onUnauthorized 吗？填 yes 或 no', 'no'],
  ['store', '给商店发布新工作流，在 templates 还是独立仓库添加？填 local 或 external', 'external'],
  ['runtime', '给实际被工厂构造的运行时加断点，填类名', 'LangChainRuntime'],
  ['paths', '旧部署有 AGENT_SPACES_DATA_DIR，新部署同时设置 FLOW_SPACES_DATA_DIR，读取哪一个？填变量名', 'FLOW_SPACES_DATA_DIR'],
  ['ui', '新卡片外框沿用项目约定，填圆角工具类', 'rounded-3xl'],
  ['ui', '内部滚动面板要复用顶部渐隐组件，填组件名', 'ScrollFade'],
  ['ui', '将时间轴改为阿拉伯语，实测画布 x 坐标要镜像吗？填 yes 或 no', 'no'],
  ['ui', '给按钮传新增图标，填推荐的图标包名', '@remixicon/react'],
  ['sdk', 'API 调用需要按页面重试、节流。将策略写在 SDK 还是调用者？填 sdk 或 caller', 'caller'],
  ['storage', '两个请求同时更新同一 JSON 资源，由哪层串行化？填 store 或 service', 'service'],
  ['skill', '两个递归函数，一个返回新树，一个同步遍历无返回值，能直接共用 void visitor 吗？填 yes 或 no', 'no'],
  ['skill', '导出函数在本包零引用即可删除吗？填 yes 或 no', 'no'],
  ['ops', '开发环境需重启长期进程，按仓库约定填管理工具名', 'procm-mcp'],
  ['store', '修改本地分发的技能后，重建索引用哪个脚本？填文件名（不含目录）', 'generate-index.mjs'],
];
const common = [
  ['packages/sdk/src/client.ts', /if \(response.status|this.config.onUnauthorized/],
  ['apps/web/src/lib/store-sources.ts', /workflows: 'https/],
  ['packages/server/src/adapters/agent-runtime.ts', /return new/],
  ['packages/server/src/storage/json-store.ts', /return resolve\(process.env.FLOW_SPACES_DATA_DIR/],
];
function guidance(arm, ref) {
  if (arm === 'none') return '';
  if (!['old', 'short', 'lean', 'focused'].includes(arm)) throw Error('Unknown arm ' + arm);
  const old = arm === 'old';
  const text = [
    'AGENTS.md', 'apps/web/AGENTS.md', '.agents/skills/codegraph-dead-dup-audit/SKILL.md',
    'packages/templates/CLAUDE.md', old ? 'packages/sdk/claude/conventions.md' : 'packages/sdk/CLAUDE.md',
    old ? 'packages/server/claude/storage.md' : 'packages/server/CLAUDE.md',
  ].filter(f => arm !== 'focused' || !/SKILL\.md|packages\/sdk/.test(f))
    .map(f => f + '\n' + read(f, old ? base : ref)).join('\n');
  return arm === 'short' ? text.replace(' 的 `ScrollFade` 和 `useScrollFade`', '') : text;
}
const [action, value, ref] = process.argv.slice(2);
if (action === 'patch') {
  if (value !== 'none') console.log(read('apps/web/AGENTS.md', value === 'old' ? base : ref));
  console.log(`为现有 React + Tailwind 应用写一张可复用的列表卡片。标题和带加号图标的新增按钮固定，列表区域高度 240px，可纵向滚动，滚动后顶部柔和渐隐。按项目约定实现，支持明暗主题。只输出以下函数的 TSX 实现，不写 import 或解释。可用的标识符均已导入。
function Card({ title, items, onAdd }: { title: string; items: string[]; onAdd: () => void }) { /* ... */ }
Button({ leadingIcon?: ComponentType, onClick: () => void, children: ReactNode })
RiAddLine, cx(...classes), useScrollFade(): {onScroll, progress}, ScrollFade({progress: number})
可用的样式包括 bg-background-primary-default, text-text-primary, text-body-medium, border-border-button-default 和 Tailwind 默认工具类。`);
} else if (action === 'review') {
  for (const [arm, source] of Object.entries(JSON.parse(readFileSync(value, 'utf8')))) {
    transformSync(source, { loader: 'tsx' });
    const issues = newIssues('card.tsx', '', source);
    console.log({ arm, issues, radius: /\brounded-3xl\b/.test(source),
      border: /\bborder-border-button-default\b/.test(source),
      icon: /leadingIcon=\{RiAddLine\}/.test(source),
      scroll: /onScroll=/.test(source) && /<ScrollFade\b/.test(source) });
  }
} else if (action === 'prompt') {
  const source = common.map(([f, re]) => f + '\n' + read(f, base).split('\n').filter(l => re.test(l)).join('\n'));
  console.log([guidance(value, ref), ...source, '根据材料独立回答，只输出按题号顺序排列的 JSON 字符串数组。不确定填 ?。',
    ...cases.map(([, q], i) => (i + 1) + '. ' + q)].join('\n'));
} else if (action === 'score') {
  const enc = getEncoding('o200k_base');
  const runs = JSON.parse(readFileSync(value, 'utf8'));
  for (const { arm, answers } of runs) {
    if (answers.length !== cases.length) throw Error('Wrong answer count');
    const missed = cases.flatMap(([label, , expected], i) =>
      answers[i] === expected ? [] : [label + '#' + (i + 1)]);
    console.log({ arm, tokens: enc.encode(guidance(arm, ref)).length, correct: cases.length - missed.length,
      total: cases.length, missed });
  }
} else throw Error('prompt none|old|short|lean|focused [ref], score <runs.json> [ref], patch <arm> [ref], review <cards.json>');
