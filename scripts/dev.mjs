import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const BACKEND_DIR = resolve(ROOT_DIR, 'backend');
const FRONTEND_DIR = resolve(ROOT_DIR, 'frontend');
const isPreview = process.argv.includes('--preview');

function hasBackendDeps(pythonBin) {
  const res = spawnSync(
    pythonBin,
    ['-c', 'import uvicorn, fastapi, insightface, cv2'],
    { cwd: BACKEND_DIR, stdio: 'ignore' },
  );
  return res.status === 0;
}

function findBackendPython() {
  const venvCandidates = [
    resolve(BACKEND_DIR, '.venv', 'bin', 'python'),
    resolve(BACKEND_DIR, '.venv', 'Scripts', 'python.exe'),
  ];
  for (const candidate of venvCandidates) {
    if (existsSync(candidate) && hasBackendDeps(candidate)) {
      return candidate;
    }
  }
  for (const cmd of ['python3.12', 'python3.11', 'python3.10', 'python3']) {
    if (hasBackendDeps(cmd)) {
      return cmd;
    }
  }
  return null;
}

function pipePrefixed(stream, label, colorCode, target) {
  if (!stream) return;
  const rl = createInterface({ input: stream, crlfDelay: Infinity });
  const prefix = `\x1b[${colorCode}m[${label}]\x1b[0m `;
  rl.on('line', (line) => {
    target.write(`${prefix}${line}\n`);
  });
}

const viteBin = resolve(FRONTEND_DIR, 'node_modules', 'vite', 'bin', 'vite.js');
if (!existsSync(viteBin)) {
  console.error('Frontend dependencies are missing. Run: npm --prefix frontend install');
  process.exit(1);
}

// Automatically free ports 8000 and 5173 if occupied by stale processes
function freePort(port) {
  try {
    const res = spawnSync('lsof', ['-ti', `:${port}`], { encoding: 'utf-8' });
    if (res.stdout) {
      const pids = res.stdout.trim().split(/\s+/).filter(Boolean);
      for (const pid of pids) {
        if (Number(pid) !== process.pid) {
          try {
            process.kill(Number(pid), 'SIGKILL');
          } catch {}
        }
      }
    }
  } catch {}
}
freePort(8000);
freePort(5173);

const backendPython = findBackendPython();
if (!backendPython) {
  console.error(
    [
      'Backend Python environment is not ready (requires Python 3.10+ with backend/requirements.txt).',
      'Set it up with:',
      '  cd backend && python3.12 -m venv .venv && source .venv/bin/activate && pip install -r requirements.txt',
    ].join('\n'),
  );
  process.exit(1);
}

const children = [];
let shuttingDown = false;
let pendingExitCode = 0;
let forceKillTimer = null;

function allExited() {
  return children.every((child) => child.exitCode !== null || child.signalCode !== null);
}

function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  pendingExitCode = exitCode;
  for (const child of children) {
    if (!child.killed && child.exitCode === null && child.signalCode === null) {
      child.kill('SIGTERM');
    }
  }
  if (allExited()) {
    process.exit(pendingExitCode);
  }
  forceKillTimer = setTimeout(() => {
    for (const child of children) {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill('SIGKILL');
      }
    }
    process.exit(pendingExitCode);
  }, 1500);
}

function launch(label, colorCode, command, args, cwd, extraEnv = {}) {
  const child = spawn(command, args, {
    cwd,
    env: { ...process.env, ...extraEnv },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.push(child);
  pipePrefixed(child.stdout, label, colorCode, process.stdout);
  pipePrefixed(child.stderr, label, colorCode, process.stderr);
  child.on('exit', (code, signal) => {
    if (shuttingDown) {
      if (allExited()) {
        clearTimeout(forceKillTimer);
        process.exit(pendingExitCode);
      }
      return;
    }
    const reason = signal ? `signal ${signal}` : `code ${code ?? 1}`;
    console.error(`\x1b[${colorCode}m[${label}]\x1b[0m exited (${reason}). Stopping all services...`);
    shutdown(code && code !== 0 ? code : 1);
  });
  return child;
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

launch(
  'backend',
  '36',
  backendPython,
  ['-m', 'uvicorn', 'app:app', '--port', '8000', '--reload'],
  BACKEND_DIR,
  { PYTHONUNBUFFERED: '1' },
);

launch(
  'frontend',
  '32',
  process.execPath,
  [viteBin, ...(isPreview ? ['preview'] : [])],
  FRONTEND_DIR,
);
