export type PluginIconSource =
  | { type: 'plugin'; path: string }
  | { type: 'url'; url: string }
  | { type: 'builtin'; variant: 'local' | 'store' };

export function pluginIconSource(plugin?: { id: string; iconPath?: string }): PluginIconSource {
  if (!plugin?.iconPath) return { type: 'builtin', variant: 'local' };
  if (/^(?:[a-z][a-z\d+\-.]*:)?\/\//i.test(plugin.iconPath)) {
    return { type: 'url', url: plugin.iconPath };
  }
  return { type: 'plugin', path: `/api/plugins/${encodeURIComponent(plugin.id)}/icon` };
}
