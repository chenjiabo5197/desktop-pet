const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('petAPI', {
  onInput: (callback) => ipcRenderer.on('input-event', (_event, payload) => callback(payload)),
  onBounds: (callback) => ipcRenderer.on('bounds-changed', (_event, payload) => callback(payload)),
  onThrough: (callback) => ipcRenderer.on('through-changed', (_event, payload) => callback(payload)),
  dragMove: (dx, dy) => ipcRenderer.send('pet-drag-move', dx, dy),
  toggleThrough: () => ipcRenderer.send('pet-toggle-through'),
  quit: () => ipcRenderer.send('pet-quit')
});
