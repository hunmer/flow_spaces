import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, copyFileSync, createReadStream, existsSync, linkSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const read = file => readFileSync(file, 'utf8');
const run = (cmd, args, options = {}) => execFileSync(cmd, args, { stdio: 'inherit', ...options });
const output = (cmd, ...args) => run(cmd, args, { stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8' }).trim();
function pnpm(...args) {
  const cli = process.env.npm_execpath;
  if (!cli) throw Error('请使用 pnpm release:nas');
  return /\.[cm]?js$/i.test(cli) ? run(process.execPath, [cli, ...args]) : run(cli, args);
}
const git = (...args) => run('git', args);
const docker = (...args) => run('docker', args);

function bump(version) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error('版本格式错误');
  return version.replace(/\d+$/, n => String(Number(n) + 1));
}

export function plan(load = read) {
  const app = JSON.parse(load('package.json')).version;
  const server = JSON.parse(load('packages/server/package.json')).version;
  const next = bump(app), nextServer = bump(server);
  const files = {};
  for (const file of ['package.json', 'packages/server/package.json', 'compose.yaml', 'README.md', 'docs/docker-deployment.md']) {
    const source = load(file);
    let result;
    if (file.endsWith('package.json')) {
      const v = file === 'package.json' ? app : server;
      result = source.replace(`"version": "${v}"`, `"version": "${bump(v)}"`);
    } else {
      if (!source.includes('flow-spaces:' + app)) throw Error(file + ' 镜像版本不一致');
      result = source.replaceAll('flow-spaces:' + app, 'flow-spaces:' + next)
        .replaceAll('flow-spaces-' + app + '.tar', 'flow-spaces-' + next + '.tar');
      if (file.startsWith('docs/')) {
        result = result.replace('Flow Spaces ' + app, 'Flow Spaces ' + next)
          .replace('服务端版本 `' + server + '`', '服务端版本 `' + nextServer + '`')
          .replaceAll('before-' + app + '.tar.gz', 'before-' + next + '.tar.gz')
          .replace(/旧镜像（如 `flow-spaces:[\d.]+`/, '旧镜像（如 `flow-spaces:' + app + '`');
      }
    }
    if (result === source) throw Error(file + ' 未找到版本');
    files[file] = result;
  }
  return { app, server, next, nextServer, files };
}

export function connect() {
  const bin = 'C:/Program Files/Git/usr/bin/ssh.exe';
  const password = process.env.FLOW_NAS_PASSWORD || output('pwsh', '-NoProfile', '-Command',
    "[Console]::Write([Environment]::GetEnvironmentVariable('FLOW_NAS_PASSWORD','User'))");
  if (!password) throw Error('缺少 FLOW_NAS_PASSWORD');
  const env = { ...process.env, FLOW_NAS_PASSWORD: password, SSH_ASKPASS_REQUIRE: 'force',
    SSH_ASKPASS: resolve('scripts/nas-askpass.sh').replaceAll('\\', '/'), DISPLAY: 'nas' };
  return (command, input = 'ignore') => run(existsSync(bin) ? bin : 'ssh', [
    '-T', '-o', 'StrictHostKeyChecking=yes', '-o', 'PreferredAuthentications=password',
    '-o', 'NumberOfPasswordPrompts=1', '-o', 'ConnectTimeout=10', '-o', 'ServerAliveInterval=15',
    'admin@192.168.1.200', command,
  ], { env, stdio: [input, 'inherit', 'inherit'] });
}

async function digest(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

export async function pack(version) {
  const name = 'flow-spaces-' + version;
  const tar = name + '.tar';
  const dir = mkdtempSync('dist/nas-');
  const zip = resolve('dist', name + '-linux-amd64-offline.zip');
  try {
    linkSync('dist/' + tar, dir + '/' + tar);
    copyFileSync('compose.yaml', dir + '/compose.yaml');
    copyFileSync('docs/docker-deployment.md', dir + '/docker-deployment.md');
    const files = [tar, 'compose.yaml', 'docker-deployment.md'];
    const hashes = await Promise.all(files.map(file => digest(dir + '/' + file)));
    writeFileSync(dir + '/SHA256SUMS', files.map((file, i) => hashes[i] + '  ' + file + '\n').join(''));
    run('tar', ['-acf', zip, ...files, 'SHA256SUMS'], { cwd: dir });
    console.log(zip, hashes[0]);
    return hashes[0];
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function release(args) {
  if (args.length > 1 || (args.length && !['--dry-run', '--resume'].includes(args[0]))) throw Error('仅支持 --dry-run 或 --resume');
  const dry = args.includes('--dry-run'), resume = args.includes('--resume');
  pnpm('preflight');
  if (output('git', 'branch', '--show-current') !== 'master' || output('git', 'status', '--porcelain')) {
    throw Error('请在干净的 master 工作区发布');
  }
  const { app, server, next, nextServer, files } = plan();
  const version = resume ? app : next, backend = resume ? server : nextServer;
  const title = `发布 Docker ${version} 和服务端 ${backend}`;
  console.log(title);
  if (resume && output('git', 'log', '-1', '--format=%s') !== title) throw Error('HEAD 不是发布提交');
  git('fetch', 'origin', 'master');
  git('merge-base', '--is-ancestor', 'FETCH_HEAD', 'HEAD');
  docker('compose', 'config', '-q');
  const platform = output('docker', 'info', '--format', '{{.OSType}}/{{.Architecture}}');
  if (!/^linux\/(amd64|x86_64)$/.test(platform)) throw Error('Docker 需要 Linux amd64');
  const ssh = connect();
  const remote = (...params) => ssh('set -- ' + params.join(' ') + '\n' + read('scripts/deploy-nas.sh'));
  remote('check', version);
  if (dry) return console.log('预演通过，未改版本、推送或部署');
  if (!resume) {
    for (const [file, content] of Object.entries(files)) writeFileSync(file, content);
    docker('compose', 'config', '-q');
    git('diff', '--check');
    git('commit', '-m', title, '--', ...Object.keys(files));
  }
  git('push', 'origin', 'master');
  pnpm('check:contracts');
  pnpm('build');
  pnpm('--filter', '@flow-spaces/server', 'build');
  if (output('git', 'status', '--porcelain')) throw Error('构建期间工作区发生变化');
  const image = 'flow-spaces:' + version;
  const archive = 'dist/flow-spaces-' + version + '.tar';
  mkdirSync('dist', { recursive: true });
  docker('compose', 'build');
  docker('image', 'save', '-o', archive, image);
  docker('image', 'load', '-i', archive);
  const sha = await pack(version);
  const fd = openSync(archive, 'r');
  try {
    ssh(`set -eu; cd ~/flow-spaces; umask 077; tmp=$(mktemp .upload.XXXXXX); cat > "$tmp"; mv "$tmp" .release-${sha}.tar`, fd);
  } finally {
    closeSync(fd);
  }
  remote(version, backend, sha);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await release(process.argv.slice(2));
}
