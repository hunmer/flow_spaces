import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ts = createRequire(new URL('../apps/web/package.json', import.meta.url))('typescript');
const typeStyles = new Set(Array.from(
  readFileSync(new URL('../apps/web/src/styles/boardui/typography.css', import.meta.url), 'utf8')
    .matchAll(/^\s*--(text-[\w-]+)\s*:/gm), m => m[1]).filter(s => !s.includes('--')));
const rawColor = /(?:^|:)!?(?:bg|text|border(?:-[xysetblr])?|ring(?:-offset)?|outline|shadow|fill|stroke|from|via|to|divide|decoration|placeholder|accent)-(?:white|black|(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d+)(?:[!/]|$)/;
const rawType = /(?:^|:)!?text-(?:xs|sm|base|lg|\d?xl|\[\d+(?:\.\d+)?(?:px|rem|em)\])(?:[!/]|$)/;
const literalColor = /(?:^|[\[:,_])(?:#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})\b|oklch\()/i;

function diagnostics(file, source) {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest);
  const issues = [];
  function report(node, message) {
    const { line } = tree.getLineAndCharacterOfPosition(node.getStart(tree));
    issues.push({ line: line + 1, message });
  }
  function visit(node, context) {
    if (ts.isImportDeclaration(node) && !node.importClause?.isTypeOnly) {
      const pkg = node.moduleSpecifier.text;
      if (pkg === 'next' || pkg.startsWith('next/')) report(node, pkg + ' → 使用 React / Vite 接口');
      if (pkg === 'clsx') report(node, 'clsx → @/utils/cx');
      if (pkg === 'lucide-react' || pkg === '@tabler/icons-react') report(node, pkg + ' → @remixicon/react');
    }
    if (ts.isCallExpression(node) && node.expression.text === 'fetch') {
      const url = node.arguments[0];
      const prefix = url && (ts.isTemplateExpression(url) ? url.head.text : url.text);
      if (typeof prefix === 'string' && prefix.startsWith('/api/')) report(node, 'fetch /api/ → @/lib/sdk');
    }
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText(tree);
      const hidden = node.attributes.properties.some(a => ts.isJsxAttribute(a) &&
        (a.name.text === 'hidden' || (a.name.text === 'type' && a.initializer?.text === 'hidden')));
      if (['input', 'select'].includes(tag) && !hidden && !file.includes('/components/base/')) {
        report(node, '<' + tag + '> → @/components/base/' + tag);
      }
    }
    if (ts.isJsxAttribute(node)) {
      const name = node.name.text;
      const value = node.initializer;
      const expr = value && ts.isJsxExpression(value) && value.expression;
      if (name === 'className' || name?.endsWith('ClassName')) {
        context = 'class';
        if (expr && ts.isBinaryExpression(expr) && expr.operatorToken.kind === ts.SyntaxKind.PlusToken) {
          report(value, 'className 拼接 → @/utils/cx');
        }
      } else if (['style', 'color', 'fill', 'stroke'].includes(name)) {
        context = 'style';
      } else if (['leadingIcon', 'trailingIcon'].includes(name) && expr &&
                 (ts.isJsxElement(expr) || ts.isJsxSelfClosingElement(expr))) {
        report(node, name + ' 传图标组件引用');
      }
    }
    if (ts.isCallExpression(node) && ['cx', 'cn', 'clsx', 'cva', 'sortCx'].includes(node.expression.text)) context = 'class';
    if (context && (ts.isStringLiteral(node) || ts.isTemplateLiteralToken(node))) {
      const tokens = node.text.split(/\s+/);
      if (context === 'class' && tokens.some(t => typeStyles.has(t)) &&
          tokens.some(t => /^(?:font-(?:thin|extralight|light|normal|medium|semibold|bold|extrabold|black)|leading-.+|tracking-.+)$/.test(t))) {
        report(node, 'BoardUI 组合字号已含字重、行高和字距，请选对应的组合样式并移除覆盖类');
      }
      for (const token of tokens) {
        if (literalColor.test(token) || (context === 'class' && rawColor.test(token))) {
          report(node, token + ' → src/styles/boardui/theme.css');
        } else if (context === 'class' && rawType.test(token)) {
          report(node, token + ' → src/styles/boardui/typography.css');
        }
      }
    }
    ts.forEachChild(node, child => visit(child, context));
  }
  visit(tree);
  return issues;
}

// Count identical findings per file, so moving existing lines doesn't block an unrelated change.
export function newIssues(file, before, after) {
  const counts = new Map();
  for (const { message } of diagnostics(file, before)) counts.set(message, (counts.get(message) ?? 0) + 1);
  return diagnostics(file, after).filter(({ message }) => {
    const count = counts.get(message) ?? 0;
    if (!count) return true;
    counts.set(message, count - 1);
    return false;
  });
}

export function checkChanges(base = 'HEAD', cwd = fileURLToPath(new URL('../', import.meta.url))) {
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  const ref = git('rev-parse', '--verify', '--end-of-options', base + '^{tree}').trim();
  const changed = git('diff', '--name-status', '-z', '--no-renames', '--diff-filter=AM', ref, '--', 'apps/web/src').split('\0');
  const files = new Map();
  for (let i = 0; i < changed.length - 1; i += 2) files.set(changed[i + 1], changed[i] === 'M');
  for (const file of git('ls-files', '-z', '--others', '--exclude-standard', '--', 'apps/web/src').split('\0')) {
    if (file) files.set(file, false);
  }
  const errors = [];
  for (const [file, modified] of files) {
    if (!/\.[jt]sx?$/.test(file) || /\.(?:test|spec)\.[jt]sx?$/.test(file)) continue;
    const path = join(cwd, file);
    if (!lstatSync(path).isFile()) continue;
    const before = modified ? git('show', ref + ':' + file) : '';
    for (const { line, message } of newIssues(file, before, readFileSync(path, 'utf8'))) {
      errors.push(file + ':' + line + ' ' + message);
    }
  }
  return errors;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const errors = checkChanges(process.argv[2]);
  if (errors.length) {
    console.error(errors.join('\n'));
    process.exitCode = 1;
  }
}
