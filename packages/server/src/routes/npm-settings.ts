import { Router } from 'express';
import { DEFAULT_NPM_REGISTRY, getNpmSettings, saveNpmSettings } from '../storage/npm-settings-store.js';

const router = Router();
const registries = [DEFAULT_NPM_REGISTRY, 'https://registry.npmjs.org'];

router.get('/', (_req, res) => {
  res.set('Cache-Control', 'no-store').json(getNpmSettings());
});

router.put('/', (req, res) => {
  const { registry, proxy = '' } = req.body ?? {};
  if (!registries.includes(registry)) {
    res.status(400).json({ error: 'Invalid npm registry' });
    return;
  }
  if (typeof proxy !== 'string' || (proxy.trim() && !validProxy(proxy.trim()))) {
    res.status(400).json({ error: 'Invalid HTTP proxy' });
    return;
  }
  res.set('Cache-Control', 'no-store').json(saveNpmSettings({ registry, proxy }));
});

function validProxy(value: string): boolean {
  if (!/^https?:\/\/[^\s\\]+$/i.test(value) || !URL.canParse(value)) return false;
  const url = new URL(value);
  return url.pathname === '/' && !url.search && !url.hash && url.port !== '0';
}

export default router;
