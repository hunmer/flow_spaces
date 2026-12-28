import 'dotenv/config';
import { tsImport } from 'tsx/esm/api';

const { getPluginsDir } = await tsImport('./src/storage/json-store.ts', import.meta.url);
// Plugin modules are loaded dynamically. Watching them interrupts installs mid-request.
process.argv.splice(2, 0, 'watch', '--exclude', getPluginsDir().replaceAll('\\', '/') + '/**',
  '--tsconfig', 'tsconfig.dev.json', 'src/app.ts');
await import('tsx/cli');
