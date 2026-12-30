import { useSyncExternalStore } from 'react';

const nextMode = { follow: 'light', light: 'dark', dark: 'follow' } as const;
type Mode = keyof typeof nextMode;

function subscribe(notify: () => void) {
  window.addEventListener('storage', notify);
  return () => window.removeEventListener('storage', notify);
}

export function useMiniAppTheme(projectId?: string) {
  const key = projectId ? `flow-spaces:mini-app-theme:${projectId}` : null;
  const mode = useSyncExternalStore<Mode>(subscribe, () => {
    const value = key && localStorage.getItem(key);
    return value === 'dark' || value === 'light' ? value : 'follow';
  }, () => 'follow');

  function cycle() {
    if (!key) return;
    const next = nextMode[mode];
    if (next === 'follow') localStorage.removeItem(key);
    else localStorage.setItem(key, next);
    window.dispatchEvent(new StorageEvent('storage', { key }));
  }

  return { mode, cycle };
}
