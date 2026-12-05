const { app, BrowserWindow, ipcMain, screen, globalShortcut } = require('electron');
const { fork } = require('child_process');
const path = require('path');

const PET_WIDTH = 300;
const PET_HEIGHT = 300;

let petWindow = null;
let inputProcess = null;
let clickThrough = false;

if (!app.requestSingleInstanceLock()) {
  app.quit();
}

function sendBounds() {
  if (!petWindow || petWindow.isDestroyed()) return;
  petWindow.webContents.send('bounds-changed', petWindow.getBounds());
}

function createWindow() {
  const display = screen.getPrimaryDisplay();
  const area = display.workArea;

  petWindow = new BrowserWindow({
    width: PET_WIDTH,
    height: PET_HEIGHT,
    x: area.x + area.width - PET_WIDTH - 28,
    y: area.y + area.height - PET_HEIGHT - 28,
    transparent: true,
    frame: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    hasShadow: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  petWindow.setAlwaysOnTop(true, 'screen-saver');
  petWindow.loadFile(path.join(__dirname, 'index.html'));
  petWindow.webContents.on('did-finish-load', sendBounds);
  petWindow.on('move', sendBounds);
  petWindow.on('closed', () => { petWindow = null; });
}

function startInputServer() {
  const childEnv = { ...process.env, ELECTRON_RUN_AS_NODE: '1' };
  delete childEnv.NODE_OPTIONS;

  inputProcess = fork(path.join(__dirname, 'input-server.js'), [], {
    env: childEnv,
    stdio: ['ignore', 'pipe', 'pipe', 'ipc']
  });

  if (inputProcess.stdout) {
    inputProcess.stdout.on('data', (data) => process.stdout.write(`[input] ${data}`));
  }
  if (inputProcess.stderr) {
    inputProcess.stderr.on('data', (data) => process.stderr.write(`[input:error] ${data}`));
  }
  inputProcess.on('message', (message) => {
    if (petWindow && !petWindow.isDestroyed()) {
      petWindow.webContents.send('input-event', message);
    }
  });
  inputProcess.on('exit', (code) => {
    if (code !== 0 && code !== null) {
      console.error(`[input] hook process exited with code ${code}`);
    }
  });
}

function setClickThrough(enabled) {
  if (!petWindow || petWindow.isDestroyed()) return;
  clickThrough = enabled;
  petWindow.setIgnoreMouseEvents(enabled, { forward: true });
  petWindow.webContents.send('through-changed', enabled);
}

function registerShortcuts() {
  globalShortcut.register('Ctrl+Alt+Shift+T', () => setClickThrough(!clickThrough));
  globalShortcut.register('Ctrl+Alt+Shift+Q', () => app.quit());
}

ipcMain.on('pet-drag-move', (_event, dx, dy) => {
  if (!petWindow || petWindow.isDestroyed()) return;
  const current = petWindow.getBounds();
  const area = screen.getPrimaryDisplay().workArea;

  const nextX = Math.max(
    area.x - current.width + 70,
    Math.min(current.x + dx, area.x + area.width - 70)
  );
  const nextY = Math.max(
    area.y - current.height + 70,
    Math.min(current.y + dy, area.y + area.height - 70)
  );

  petWindow.setBounds({ x: Math.round(nextX), y: Math.round(nextY), width: current.width, height: current.height });
});

ipcMain.on('pet-toggle-through', () => setClickThrough(!clickThrough));
ipcMain.on('pet-quit', () => app.quit());

app.whenReady().then(() => {
  createWindow();
  startInputServer();
  registerShortcuts();
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  if (inputProcess && !inputProcess.killed) inputProcess.kill();
});

app.on('window-all-closed', () => app.quit());
