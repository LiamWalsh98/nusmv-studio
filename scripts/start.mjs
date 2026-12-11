import { spawn } from 'node:child_process';
import electron from 'electron';

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const app = spawn(electron, ['.', ...process.argv.slice(2)], {
  env,
  stdio: 'inherit',
});
app.on('error', (error) => {
  console.error(error.message);
  process.exitCode = 1;
});
app.on('exit', (code) => {
  process.exitCode = code ?? 1;
});
