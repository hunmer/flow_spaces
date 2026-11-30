/** 匹配整条 `import ... from '...'`（支持多行 named import）。 */
export const IMPORT_STATEMENT_RE = /^[ \t]*import\s+([^;]+?)\s+from\s+(['"])([^'"]+)\2\s*;?[ \t]*$/gms;

export function isRelativeSpecifier(source: string): boolean {
  return source.startsWith('./') || source.startsWith('../');
}
