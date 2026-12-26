import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { cx } from '../apps/web/src/utils/cx.ts';
import { checkChanges, newIssues } from './boardui.mjs';

test('every BoardUI typography utility survives merging with a color, but replaces another type style', () => {
  const css = readFileSync(new URL('../apps/web/src/styles/boardui/typography.css', import.meta.url), 'utf8');
  const styles = Array.from(css.matchAll(/^\s*--(text-[\w-]+)\s*:/gm), m => m[1]).filter(s => !s.includes('--'));
  assert.ok(styles.includes('text-body-medium'));
  for (const style of styles) {
    assert.equal(cx('text-body-medium text-text-secondary', style, 'text-text-primary'), style + ' text-text-primary');
  }
});

test('composite typography cannot be overridden with a second weight, line height or tracking', () => {
  for (const suffix of ['font-semibold', 'leading-5', 'tracking-wide']) {
    const source = `<h2 className="text-body-medium ${suffix}" />`;
    assert.match(newIssues('card.tsx', '', source)[0].message, /组合字号/);
  }
  assert.deepEqual(newIssues('card.tsx', '', '<h2 className="text-body-semibold text-text-primary" />'), []);
});

test('semantic tokens, charts, translated text, links and comments do not trigger palette checks', () => {
  const source = [
    'import { RiAddLine } from "@remixicon/react"; // bg-red-500',
    'const example = "text-sm";',
    '<Button leadingIcon={RiAddLine} href="#abc" className={cx("bg-accent-500 text-body-medium",',
    '  ok && "dark:text-text-white border-border-button-default fill-chart-2")} />;',
    '<input type="hidden" />;',
    '<svg fill="url(#abc)" />;',
  ].join('\n');
  assert.deepEqual(newIssues('card.tsx', '', source), []);
});

test('new Next imports and direct API calls fail, i18n shim and external store URLs remain valid', () => {
  const source = [
    'import Link from "next/link";',
    'import { useTranslations } from "next-intl";',
    'fetch("https://example.org/api/feed");',
    'fetch("/api/users");',
    'fetch(`/api/workflows/${id}`);',
  ].join('\n');
  assert.deepEqual(newIssues('card.tsx', '', source).map(issue => issue.line), [1, 4, 5]);
});

test('component, icon, color, typography and class-merging diagnostics point to offending lines', () => {
  const source = [
    'import clsx from "clsx";',
    'import { Plus } from "lucide-react";',
    '<select className="text-sm dark:hover:bg-white/20" />;',
    '<input style={{ color: "#fff" }} />;',
    '<Button leadingIcon={<Plus/>} className={"border-neutral-200 " + extra} />;',
    'const classes = cx(active && "text-xl", "bg-[oklch(1_0_0)]");',
    'const disabled = <div className={`p-2 ${x} !text-gray-500`} />;',
  ].join('\n');
  assert.deepEqual(newIssues('card.tsx', '', source).map(i => i.line), [1, 2, 3, 3, 3, 4, 4, 5, 5, 5, 6, 6, 7]);
});

test('diff includes staged and untracked files while leaving pre-existing violations alone', t => {
  const root = mkdtempSync(join(tmpdir(), 'boardui-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-c', 'core.autocrlf=false', ...args], { cwd: root, encoding: 'utf8' });
  const src = join(root, 'apps/web/src');
  mkdirSync(src, { recursive: true });
  git('init', '-q');
  const existing = join(src, 'old.tsx');
  const bad = '<div className="bg-white" />;\n';
  writeFileSync(existing, bad);
  git('add', '.');
  const base = git('write-tree').trim();
  writeFileSync(existing, '\n' + bad + bad);
  git('add', '.');
  writeFileSync(join(src, 'new card.tsx'), '<div className="text-lg" />;');
  writeFileSync(join(src, 'fixture.test.tsx'), bad);
  const errors = checkChanges(base, root);
  assert.equal(errors.length, 2);
  assert.match(errors[0], /old\.tsx:3 bg-white/);
  assert.match(errors[1], /new card\.tsx:1 text-lg/);
});
