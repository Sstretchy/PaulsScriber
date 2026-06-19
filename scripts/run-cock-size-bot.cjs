const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');

const projectRoot = path.resolve(__dirname, '..');

const candidateRoots = [
  process.env.COCK_SIZE_BOT_ROOT,
  path.resolve(projectRoot, '..', 'cockSizeBot'),
  path.resolve(projectRoot, 'cockSizeBot'),
  projectRoot,
  path.join('C:', 'Users', 'Helga', 'Desktop', 'cockSizeBot'),
].filter(Boolean);

const resolveBotRuntime = () => {
  for (const root of candidateRoots) {
    const runtime = {
      pythonPath: path.join(root, '.venv-win', 'Scripts', 'python.exe'),
      botPath: path.join(root, 'code', 'bot.py'),
    };

    if (fs.existsSync(runtime.pythonPath) && fs.existsSync(runtime.botPath)) {
      return runtime;
    }
  }

  const attemptedRoots = candidateRoots.map((root) => ` - ${root}`).join('\n');
  throw new Error(
    `Unable to locate cock-size-bot runtime. Checked:\n${attemptedRoots}`,
  );
};

const { pythonPath, botPath } = resolveBotRuntime();
const botCwd = path.dirname(botPath);

const child = spawn(pythonPath, [botPath], {
  cwd: botCwd,
  env: {
    ...process.env,
    PYTHONIOENCODING: 'utf-8',
    PYTHONUTF8: '1',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
  windowsHide: true,
});

child.stdout.pipe(process.stdout);
child.stderr.pipe(process.stderr);

const forwardSignal = (signal) => {
  if (!child.killed) {
    child.kill(signal);
  }
};

process.on('SIGINT', () => forwardSignal('SIGINT'));
process.on('SIGTERM', () => forwardSignal('SIGTERM'));
process.on('SIGHUP', () => forwardSignal('SIGHUP'));

child.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }

  process.exit(code ?? 0);
});

child.on('error', (error) => {
  console.error('Failed to start cock-size-bot child process:', error);
  process.exit(1);
});
