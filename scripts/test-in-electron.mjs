/** Runs the core tests in the Node.js that ships inside Electron, which differs from the one that runs `npm test`. */
import { spawnSync } from 'node:child_process';
import electron from 'electron';

const { status } = spawnSync(electron, ['--import', 'tsx', '--test', 'test/*.test.ts'], { stdio: 'inherit', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
process.exit(status ?? 1);
