const { spawnSync } = require('node:child_process');
const path = require('node:path');

const vitest = path.join(__dirname, '..', 'node_modules', 'vitest', 'vitest.mjs');
const result = spawnSync(
  process.execPath,
  ['--no-experimental-webstorage', vitest, 'run'],
  {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, NODE_OPTIONS: '--no-experimental-webstorage' },
    stdio: 'inherit',
  },
);

process.exit(result.status ?? 1);
