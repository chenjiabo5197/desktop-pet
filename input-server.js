const hookModule = require('uiohook-napi');

const uIOhook = hookModule.uIOhook || (hookModule.default && hookModule.default.uIOhook);
const UiohookKey = hookModule.UiohookKey || (hookModule.default && hookModule.default.UiohookKey) || {};

if (!uIOhook) {
  console.error('uIOhook failed to load. Global input capture will not work.');
  process.exit(1);
}

const keyNames = new Map(
  Object.entries(UiohookKey)
    .filter(([, value]) => typeof value === 'number')
    .map(([name, code]) => [code, name])
);

const MODIFIER_KEYS = new Set([
  'SHIFT', 'CONTROL', 'ALT', 'META',
  'CAPSLOCK', 'NUMLOCK', 'LSHIFT', 'RSHIFT',
  'LCONTROL', 'RCONTROL', 'LALT', 'RALT', 'LWIN', 'RWIN'
]);

let lastMoveSent = 0;
const MOVE_THROTTLE_MS = 33;

function send(payload) {
  if (process.connected) process.send(payload);
}

uIOhook.on('keydown', (event) => {
  const rawName = keyNames.get(event.keycode) || String(event.keycode);
  if (MODIFIER_KEYS.has(rawName.toUpperCase())) return;

  send({
    type: 'keydown',
    key: rawName.length <= 2 ? rawName.toUpperCase() : rawName,
    code: event.keycode,
    shiftKey: !!event.shiftKey,
    ctrlKey: !!event.ctrlKey,
    altKey: !!event.altKey,
    t: Date.now()
  });
});

uIOhook.on('mousemove', (event) => {
  const now = Date.now();
  if (now - lastMoveSent < MOVE_THROTTLE_MS) return;
  lastMoveSent = now;
  send({ type: 'mousemove', x: event.x, y: event.y, t: now });
});

uIOhook.on('click', (event) => {
  send({
    type: 'click',
    x: event.x,
    y: event.y,
    button: String(event.button),
    clicks: event.clicks,
    t: Date.now()
  });
});

try {
  uIOhook.start();
  console.log('Global input hook started.');
} catch (error) {
  console.error(`Failed to start input hook: ${error.message}`);
  process.exit(1);
}

process.on('disconnect', () => {
  try { uIOhook.stop(); } catch (_) { /* ignore */ }
  process.exit(0);
});
