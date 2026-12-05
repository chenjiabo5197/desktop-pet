const pet = document.getElementById('pet');
const bubble = document.getElementById('bubble');
const particleLayer = document.getElementById('particles');
const variantBtn = document.getElementById('btn-variant');
const throughBtn = document.getElementById('btn-through');
const quitBtn = document.getElementById('btn-quit');
const sprite = document.getElementById('sprite');

const IDLE_MS = 18000;
const TYPING_HOLD_MS = 280;
const LOOK_LIMIT = 0;

let bounds = { x: 0, y: 0, width: 300, height: 300 };
let typingTimer = null;
let blinkTimer = null;
let idleTimer = null;
let bubbleTimer = null;
let lastSpawn = 0;
let keyCounter = 0;
let through = false;
let dragging = false;
let movedDuringDrag = false;
let lastPointer = { x: 0, y: 0 };

const TYPING_GLYPHS = ['哒', '嗒', '✦', '·', '叮', '✧', '吧', '咚'];
const CHEERS = ['敲敲敲～', '我在呢！', '加油鸭', '噼里啪啦', '收到！', '你打字好快'];
// 素材清单由 tools/gif-to-sprites.js 生成；没生成时用内置配置兜底。
const SPRITES = (window.SPRITE_MANIFEST && window.SPRITE_MANIFEST.length)
  ? window.SPRITE_MANIFEST
  : [
      { dir: 'assets/sprites/bubu/', frames: 10, delay: 100, name: '布布' },
      { dir: 'assets/sprites/yier/', frames: 10, delay: 80, name: '一二' }
    ];

let spriteIndex = 0;
let frameIndex = 0;
let frameTimer = null;
let pressTimer = null;
let pawTimer = null;

// uiohook 的 rawName 与键盘 data-key 对齐；左侧修饰键用短名。
const KEY_ALIAS = {
  Shift: 'Shift', Ctrl: 'Ctrl', Alt: 'Alt', Meta: 'Meta',
  CapsLock: 'CapsLock', ShiftRight: 'ShiftRight', CtrlRight: 'CtrlRight', AltRight: 'AltRight'
};

function pressKey(rawName) {
  const name = KEY_ALIAS[rawName] || rawName;
  const el = document.querySelector(`.key[data-key="${name}"]`);
  if (!el) return;

  // 键帽下沉 + 变色
  el.classList.remove('pressed');
  void el.getBoundingClientRect();
  el.classList.add('pressed');
  clearTimeout(el._pressTimer);
  el._pressTimer = setTimeout(() => el.classList.remove('pressed'), 260);

  // 爪印压在对应键帽上（键盘图层在上，所以爪印画在键盘 SVG 里）
  const paw = document.getElementById('paw-press');
  if (paw) {
    const b = el.getBBox();
    paw.setAttribute('transform',
      `translate(${(b.x + b.width / 2).toFixed(1)} ${(b.y + b.height / 2).toFixed(1)})`);
    paw.setAttribute('opacity', '1');
    clearTimeout(pawTimer);
    pawTimer = setTimeout(() => paw.setAttribute('opacity', '0'), 260);
  }

  // 宠物轻微朝那颗键倾斜，像伸手去按
  const r = el.getBoundingClientRect();
  const dx = (r.left + r.width / 2 - 150) * 0.22;
  const dy = (r.top + r.height / 2 - 150) * 0.10;
  pet.style.setProperty('--press-x', `${dx.toFixed(1)}px`);
  pet.style.setProperty('--press-y', `${dy.toFixed(1)}px`);
  clearTimeout(pressTimer);
  pressTimer = setTimeout(() => {
    pet.style.setProperty('--press-x', '0px');
    pet.style.setProperty('--press-y', '0px');
  }, 260);
}

function scheduleIdle() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    pet.classList.remove('typing');
    pet.classList.add('sleeping');
    showBubble('Zzz…', 2600);
  }, IDLE_MS);
}

function markActive() {
  clearTimeout(idleTimer);
  pet.classList.remove('sleeping');
  scheduleIdle();
}

function showBubble(text, duration = 1500) {
  clearTimeout(bubbleTimer);
  bubble.textContent = text;
  bubble.classList.add('show');
  bubbleTimer = setTimeout(() => bubble.classList.remove('show'), duration);
}

function spawnGlyph(glyph) {
  const now = Date.now();
  if (now - lastSpawn < 55) return;
  lastSpawn = now;

  const el = document.createElement('div');
  el.className = 'particle';
  el.textContent = glyph;
  el.style.left = `${38 + Math.random() * 44}%`;
  el.style.top = `${62 + Math.random() * 8}%`;
  el.style.setProperty('--drift', `${(Math.random() - 0.5) * 46}px`);
  el.style.fontSize = `${13 + Math.random() * 7}px`;
  particleLayer.appendChild(el);
  setTimeout(() => el.remove(), 1200);
}

function blinkOnce() {
  clearTimeout(blinkTimer);
  pet.classList.remove('blink');
  void pet.offsetWidth;
  pet.classList.add('blink');
  blinkTimer = setTimeout(() => pet.classList.remove('blink'), 220);
}

function scheduleBlink() {
  setTimeout(() => {
    if (!pet.classList.contains('sleeping')) blinkOnce();
    scheduleBlink();
  }, 2800 + Math.random() * 4200);
}

function lookAt(clientX, clientY) {
  const cx = bounds.x + bounds.width / 2;
  const cy = bounds.y + bounds.height * 0.44;
  const dx = clientX - cx;
  const dy = clientY - cy;
  const dist = Math.hypot(dx, dy) || 1;
  const strength = Math.min(LOOK_LIMIT, dist / 22);
  const nx = (dx / dist) * strength;
  const ny = (dy / dist) * strength;
  pet.style.setProperty('--look-x', `${nx}px`);
  pet.style.setProperty('--look-y', `${ny * 0.65}px`);
  pet.style.setProperty('--head-rot', `${nx * 0.35}deg`);
  pet.style.setProperty('--head-shift', `${nx * 0.18}px`);
}

function handleKeyDown(event) {
  markActive();
  pressKey(event.key);
  pet.classList.add('typing');
  clearTimeout(typingTimer);
  typingTimer = setTimeout(() => pet.classList.remove('typing'), TYPING_HOLD_MS);

  const glyph = /^[A-Z0-9]$/.test(event.key || '')
    ? event.key
    : TYPING_GLYPHS[Math.floor(Math.random() * TYPING_GLYPHS.length)];
  spawnGlyph(glyph);

  keyCounter += 1;
  if (keyCounter % 22 === 0) {
    showBubble(CHEERS[Math.floor(Math.random() * CHEERS.length)], 1300);
  }
}

function handleInput(event) {
  if (!event) return;

  if (event.type === 'keydown') {
    handleKeyDown(event);
    return;
  }

  if (event.type === 'mousemove') {
    lookAt(event.x, event.y);
    return;
  }

  if (event.type === 'click') {
    markActive();
    const inside = event.x >= bounds.x && event.x <= bounds.x + bounds.width &&
                   event.y >= bounds.y && event.y <= bounds.y + bounds.height;
    if (!inside) {
      lookAt(event.x, event.y);
      if (Math.random() < 0.45) {
        showBubble(['嗯？', '看这边！', '嗨～'][Math.floor(Math.random() * 3)], 1000);
      }
    }
  }
}

function reactToPetClick() {
  markActive();
  pet.classList.remove('pop');
  void pet.offsetWidth;
  pet.classList.add('pop');
  setTimeout(() => pet.classList.remove('pop'), 380);
  showBubble(['摸摸头～', '嘿嘿', '别闹啦', '在打工！'][Math.floor(Math.random() * 4)], 1100);
  spawnGlyph('♥');
}

pet.addEventListener('pointerdown', (event) => {
  if (event.target.closest('.ctrl')) return;
  dragging = true;
  movedDuringDrag = false;
  lastPointer = { x: event.screenX, y: event.screenY };
  pet.setPointerCapture(event.pointerId);
});

pet.addEventListener('pointermove', (event) => {
  if (!dragging) return;
  const dx = event.screenX - lastPointer.x;
  const dy = event.screenY - lastPointer.y;
  if (dx === 0 && dy === 0) return;
  lastPointer = { x: event.screenX, y: event.screenY };
  movedDuringDrag = true;
  petAPI.dragMove(dx, dy);
});

pet.addEventListener('pointerup', (event) => {
  if (!dragging) return;
  dragging = false;
  try { pet.releasePointerCapture(event.pointerId); } catch (_) { /* ignore */ }
  if (!movedDuringDrag) reactToPetClick();
});

variantBtn.addEventListener('click', () => {
  spriteIndex = (spriteIndex + 1) % SPRITES.length;
  loadSprite();
  showBubble(`${SPRITES[spriteIndex].name}来啦～`, 1200);
});

throughBtn.addEventListener('click', () => petAPI.toggleThrough());
quitBtn.addEventListener('click', () => petAPI.quit());

window.petAPI.onInput(handleInput);
window.petAPI.onBounds((next) => { bounds = next; });
window.petAPI.onThrough((enabled) => {
  through = enabled;
  pet.classList.toggle('through', enabled);
  throughBtn.title = enabled
    ? '当前：鼠标穿透（按 Ctrl+Alt+Shift+T 恢复）'
    : '鼠标穿透开关（Ctrl+Alt+Shift+T）';
});

function loadSprite() {
  clearInterval(frameTimer);
  const current = SPRITES[spriteIndex];
  pet.classList.toggle('is-yier', spriteIndex === 1);

  sprite.onload = () => {
    if (sprite.naturalWidth > 0) pet.classList.add('custom-sprite');
  };
  sprite.onerror = () => {
    pet.classList.remove('custom-sprite');
  };

  // 时间戳破坏缓存：素材重新生成后不会读到旧帧
  const ver = Date.now();
  const urls = Array.from({ length: current.frames }, (_, i) =>
    `${current.dir}frame_${String(i).padStart(2, '0')}.png?v=${ver}`
  );
  urls.forEach((url) => { const img = new Image(); img.src = url; });

  frameIndex = 0;
  const showFrame = () => {
    sprite.src = urls[frameIndex];
    frameIndex = (frameIndex + 1) % urls.length;
  };
  showFrame();
  frameTimer = setInterval(showFrame, current.delay);
}

loadSprite();
scheduleBlink();
scheduleIdle();
