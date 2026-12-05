const { spawn } = require('child_process');
const electronBinary = require('electron');

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
delete env.NODE_OPTIONS;

const child = spawn(electronBinary, [__dirname], {
  env,
  stdio: 'inherit'
});

child.on('exit', (code) => process.exit(code === null ? 0 : code));
child.on('error', (error) => {
  console.error(`Failed to launch Electron: ${error.message}`);
  process.exit(1);
});
