// GIF -> 透明 PNG 帧序列（桌面宠物素材转换器）
//
// 用法：
//   npm run sprites                       # 按 tools/sprites.config.json 转换全部预设
//   node tools/gif-to-sprites.js --preset bubu
//   node tools/gif-to-sprites.js --src path/new.gif --out assets/sprites/newpet --name 新宠物
//
// 处理流程：卡片底剥离 -> 青/粉描边清理 -> 文字区擦除+补洞 -> 小彩斑清理
//           -> 边界收边 -> 填内部空洞 -> 身体补实 -> 五官/腮红保护 -> 残条清理
const fs = require('fs');
const path = require('path');
const { parseGIF, decompressFrames } = require('gifuct-js');
const { PNG } = require('pngjs');

const PROJECT_ROOT = path.resolve(__dirname, '..');
const CONFIG_PATH = path.join(__dirname, 'sprites.config.json');
const MANIFEST_PATH = path.join(PROJECT_ROOT, 'assets', 'sprites', 'sprites.js');

// 调试用：DUMP_FRAMES=1 时把每步中间结果写到 .tmp-images/frames
function dump(full, W, H, name) {
  if (!process.env.DUMP_FRAMES) return;
  const outDir = path.join(PROJECT_ROOT, '.tmp-images', 'frames');
  fs.mkdirSync(outDir, { recursive: true });
  const p = new PNG({ width: W, height: H });
  p.data.set(full);
  fs.writeFileSync(path.join(outDir, `debug_${name}.png`), PNG.sync.write(p));
}

const dist = (a, b) => Math.max(Math.abs(a[0]-b[0]), Math.abs(a[1]-b[1]), Math.abs(a[2]-b[2]));
const px = (full, i) => [full[i*4], full[i*4+1], full[i*4+2]];

// ---- 取卡片底色：inset 处矩形环上像素的众数 ----
function ringBgColor(full, W, H, inset) {
  const counts = new Map();
  const add = (x, y) => {
    const i = y*W+x;
    if (full[i*4+3] === 0) return;
    const [r, g, b] = px(full, i);
    if (r+g+b < 300) return;                 // 跳过深色轮廓
    const key = `${r>>3},${g>>3},${b>>3}`;
    const e = counts.get(key) || { n: 0, s: [0, 0, 0] };
    e.n++; e.s[0] += r; e.s[1] += g; e.s[2] += b;
    counts.set(key, e);
  };
  for (let x = inset; x < W-inset; x += 2) { add(x, inset); add(x, H-1-inset); }
  for (let y = inset; y < H-inset; y += 2) { add(inset, y); add(W-1-inset, y); }
  let best = null, bn = -1;
  for (const e of counts.values()) {
    if (e.n > bn) { bn = e.n; best = [Math.round(e.s[0]/e.n), Math.round(e.s[1]/e.n), Math.round(e.s[2]/e.n)]; }
  }
  return best;
}

// ---- 从"外部"剥离满足 predicate 的连通区域 ----
// 种子 = 边框上的像素，或与透明像素相邻的像素（这样多轮剥离能连续生效）
function peelOutside(full, W, H, predicate) {
  const seen = new Uint8Array(W*H);
  const queue = [];
  const push = (i) => {
    if (seen[i]) return;
    if (full[i*4+3] === 0) return;
    if (!predicate(...px(full, i))) return;
    seen[i] = 1; queue.push(i);
  };
  const touchesOutside = (x, y) => {
    if (x === 0 || y === 0 || x === W-1 || y === H-1) return true;
    return full[(y*W+x-1)*4+3] === 0 || full[(y*W+x+1)*4+3] === 0
        || full[((y-1)*W+x)*4+3] === 0 || full[((y+1)*W+x)*4+3] === 0;
  };

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y*W+x;
      if (full[i*4+3] === 0) continue;
      if (touchesOutside(x, y)) push(i);
    }
  }

  let head = 0;
  while (head < queue.length) {
    const i = queue[head++], x = i%W, y = (i/W)|0;
    if (x > 0) push(i-1);
    if (x < W-1) push(i+1);
    if (y > 0) push(i-W);
    if (y < H-1) push(i+W);
  }
  for (const i of queue) full[i*4+3] = 0;
  return queue.length;
}

// ---- 色度判断：青 / 粉 / 绿 / 淡紫 这类高亮彩色描边 ----
function isChromatic(r, g, b) {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  const sat = mx - mn;
  if (mx < 150) return false;               // 深色轮廓不处理
  if (sat < 26) return false;               // 近灰/近白不处理
  const cyan  = b > r + 15 && g > r + 10;
  const pink  = r > g + 26 && b >= g - 8 && r > 205;   // 放宽 b 的门槛，覆盖 (251,173,176) 这类浅粉
  const green = g > r + 14 && g > b + 10;
  const lilac = b > g + 12 && r > g + 6;
  return cyan || pink || green || lilac;
}

// ---- 细带色度清理：按"粗细"区分腮红和描边 ----
// 腮红/舌头是粗块（腐蚀后仍存活），青粉描边是细带（腐蚀后消失）
function removeThinChromatic(full, W, H, erodeR, dilateR) {
  const mask = new Uint8Array(W*H);
  for (let i = 0; i < W*H; i++) {
    if (full[i*4+3] === 0) continue;
    if (isChromatic(...px(full, i))) mask[i] = 1;
  }

  const erode = (src, r) => {
    const tmp = new Uint8Array(W*H);
    const dst = new Uint8Array(W*H);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        let v = 1;
        for (let dx = -r; dx <= r; dx++) {
          const nx = x+dx;
          if (nx < 0 || nx >= W) { v = 0; break; }
          if (!src[y*W+nx]) { v = 0; break; }
        }
        tmp[y*W+x] = v;
      }
    }
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        let v = 1;
        for (let dy = -r; dy <= r; dy++) {
          const ny = y+dy;
          if (ny < 0 || ny >= H) { v = 0; break; }
          if (!tmp[ny*W+x]) { v = 0; break; }
        }
        dst[y*W+x] = v;
      }
    }
    return dst;
  };
  const dilate = (src, r) => {
    const tmp = new Uint8Array(W*H);
    const dst = new Uint8Array(W*H);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        let v = 0;
        for (let dx = -r; dx <= r && !v; dx++) {
          const nx = x+dx;
          if (nx < 0 || nx >= W) continue;
          if (src[y*W+nx]) v = 1;
        }
        tmp[y*W+x] = v;
      }
    }
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        let v = 0;
        for (let dy = -r; dy <= r && !v; dy++) {
          const ny = y+dy;
          if (ny < 0 || ny >= H) continue;
          if (tmp[ny*W+x]) v = 1;
        }
        dst[y*W+x] = v;
      }
    }
    return dst;
  };

  const thick = erode(mask, erodeR);
  const protect = dilate(thick, dilateR);

  let n = 0;
  for (let i = 0; i < W*H; i++) {
    if (!mask[i]) continue;
    if (protect[i]) continue;
    full[i*4+3] = 0; n++;
  }
  return n;
}

// ---- 从透明区向外 BFS，铲掉贴边的彩色描边 ----
function removeChromatic(full, W, H) {
  const visited = new Uint8Array(W*H);
  const queue = [];
  for (let i = 0; i < W*H; i++) if (full[i*4+3] === 0) { visited[i] = 1; queue.push(i); }

  let head = 0;
  while (head < queue.length) {
    const i = queue[head++], x = i%W, y = (i/W)|0;
    const nb = [];
    if (x > 0) nb.push(i-1);
    if (x < W-1) nb.push(i+1);
    if (y > 0) nb.push(i-W);
    if (y < H-1) nb.push(i+W);
    for (const ni of nb) {
      if (visited[ni]) continue;
      visited[ni] = 1;
      if (full[ni*4+3] === 0) { queue.push(ni); continue; }
      if (isChromatic(...px(full, ni))) { full[ni*4+3] = 0; queue.push(ni); }
    }
  }
}

// ---- 取角色主体色（脸中央区域的众数）----
function bodyColor(full, W, H) {
  const counts = new Map();
  for (let y = Math.round(H*0.30); y < Math.round(H*0.55); y++) {
    for (let x = Math.round(W*0.35); x < Math.round(W*0.65); x++) {
      const i = y*W+x;
      if (full[i*4+3] === 0) continue;
      const [r, g, b] = px(full, i);
      const key = `${r>>3},${g>>3},${b>>3}`;
      const e = counts.get(key) || { n: 0, s: [0, 0, 0] };
      e.n++; e.s[0] += r; e.s[1] += g; e.s[2] += b;
      counts.set(key, e);
    }
  }
  let best = null, bn = -1;
  for (const e of counts.values()) {
    if (e.n > bn) { bn = e.n; best = [Math.round(e.s[0]/e.n), Math.round(e.s[1]/e.n), Math.round(e.s[2]/e.n)]; }
  }
  return best;
}

// ---- 文字区擦除：只铲彩色 + 明显不是主体色的亮色 ----
function eraseTextBand(full, W, H, body) {
  const x0 = Math.round(W*0.01), x1 = Math.round(W*0.62);
  const y0 = Math.round(H*0.74), y1 = Math.round(H*0.98);
  let n = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = y*W+x;
      if (full[i*4+3] === 0) continue;
      const c = px(full, i);
      if (isChromatic(...c)) { full[i*4+3] = 0; n++; continue; }
      const mx = Math.max(...c), mn = Math.min(...c);
      if (mn > 220 && mx-mn < 40 && body && dist(c, body) > 45) { full[i*4+3] = 0; n++; }
    }
  }
  return n;
}

// ---- 铲掉零散小碎片（飘着的粉色小闪电、文字残留的孤立笔画等）----
function removeSmallBlobs(full, W, H, ratio = 0.02) {
  const label = new Int32Array(W*H).fill(-1);
  const comps = [];
  let cur = 0;
  for (let start = 0; start < W*H; start++) {
    if (label[start] !== -1 || full[start*4+3] === 0) continue;
    const stack = [start];
    label[start] = cur;
    const pixels = [];
    while (stack.length) {
      const i = stack.pop();
      pixels.push(i);
      const x = i%W, y = (i/W)|0;
      const nb = [];
      if (x > 0) nb.push(i-1);
      if (x < W-1) nb.push(i+1);
      if (y > 0) nb.push(i-W);
      if (y < H-1) nb.push(i+W);
      for (const ni of nb) {
        if (label[ni] === -1 && full[ni*4+3] !== 0) { label[ni] = cur; stack.push(ni); }
      }
    }
    comps.push(pixels);
    cur++;
  }
  if (!comps.length) return 0;

  const areas = comps.map(p => p.length);
  const largest = Math.max(...areas);
  let removed = 0;
  comps.forEach((pixels, ci) => {
    if (areas[ci] === largest) return;
    if (areas[ci] > largest * ratio) return;
    for (const i of pixels) full[i*4+3] = 0;
    removed++;
  });
  return removed;
}

// ---- 文字区补洞：被角色包围的透明像素用最近的不透明像素颜色填上 ----
function inpaintEnclosed(full, W, H, body) {
  const x0 = Math.round(W*0.01), x1 = Math.round(W*0.62);
  const y0 = Math.round(H*0.70), y1 = Math.round(H*0.99);
  const R = Math.max(8, Math.round(W*0.03));
  const targets = [];

  const rayHit = (x, y, dx, dy) => {
    for (let s = 1; s <= R; s++) {
      const nx = x + dx*s, ny = y + dy*s;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) return false;
      if (full[(ny*W+nx)*4+3] > 40) return true;
    }
    return false;
  };

  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = y*W+x;
      if (full[i*4+3] > 40) continue;
      const enclosed = rayHit(x, y, -1, 0) && rayHit(x, y, 1, 0)
                    && rayHit(x, y, 0, -1) && rayHit(x, y, 0, 1);
      if (enclosed) targets.push(i);
    }
  }

  let filled = 0;
  for (let pass = 0; pass < R; pass++) {
    let changed = 0;
    for (const i of targets) {
      if (full[i*4+3] > 40) continue;
      const x = i%W, y = (i/W)|0;
      let best = -1, bestD = 1e9;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const nx = x+dx, ny = y+dy;
          if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
          const ni = ny*W+nx;
          if (full[ni*4+3] <= 40) continue;
          const d = dx*dx + dy*dy;
          if (d < bestD) { bestD = d; best = ni; }
        }
      }
      if (best >= 0) {
        // 用主体色平铺，避免按最近邻取样产生竖条纹
        const src = body || [full[best*4], full[best*4+1], full[best*4+2]];
        full[i*4] = src[0]; full[i*4+1] = src[1];
        full[i*4+2] = src[2]; full[i*4+3] = 255;
        changed++; filled++;
      }
    }
    if (!changed) break;
  }
  return filled;
}

// ---- 文字带闭运算：把被文字打出来的洞按周围轮廓补回去 ----
// 只作用于底部文字带，可分离的方形结构元，O(W*H)
function closeAlphaBand(full, W, H, radius, body) {
  const y0 = Math.max(0, Math.round(H*0.68));
  const mask = new Uint8Array(W*H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) mask[y*W+x] = full[(y*W+x)*4+3] > 40 ? 1 : 0;
  }

  const dilH = new Uint8Array(W*H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let v = 0;
      for (let dx = -radius; dx <= radius; dx++) {
        const nx = x+dx;
        if (nx < 0 || nx >= W) continue;
        if (mask[y*W+nx]) { v = 1; break; }
      }
      dilH[y*W+x] = v;
    }
  }
  const dil = new Uint8Array(W*H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let v = 0;
      for (let dy = -radius; dy <= radius; dy++) {
        const ny = y+dy;
        if (ny < 0 || ny >= H) continue;
        if (dilH[ny*W+x]) { v = 1; break; }
      }
      dil[y*W+x] = v;
    }
  }
  const eroH = new Uint8Array(W*H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let v = 1;
      for (let dx = -radius; dx <= radius; dx++) {
        const nx = x+dx;
        if (nx < 0 || nx >= W) continue;
        if (!dil[y*W+nx]) { v = 0; break; }
      }
      eroH[y*W+x] = v;
    }
  }
  const clo = new Uint8Array(W*H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let v = 1;
      for (let dy = -radius; dy <= radius; dy++) {
        const ny = y+dy;
        if (ny < 0 || ny >= H) continue;
        if (!eroH[ny*W+x]) { v = 0; break; }
      }
      clo[y*W+x] = v;
    }
  }

  // 闭运算新增的像素（在文字带内）用最近的不透明邻居颜色填充
  // 关键：跳过彩色像素作为取样源，否则会把描边残留的粉/青填成一圈色带
  const targets = [];
  for (let y = y0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y*W+x;
      if (clo[i] && full[i*4+3] <= 40) targets.push(i);
    }
  }
  const usable = (ni) => full[ni*4+3] > 40 && !isChromatic(...px(full, ni));
  let filled = 0;
  for (let pass = 0; pass < radius*2; pass++) {
    let changed = 0;
    for (const i of targets) {
      if (full[i*4+3] > 40) continue;
      const x = i%W, y = (i/W)|0;
      let best = -1, bestD = 1e9;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const nx = x+dx, ny = y+dy;
          if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
          const ni = ny*W+nx;
          if (!usable(ni)) continue;
          const d = dx*dx + dy*dy;
          if (d < bestD) { bestD = d; best = ni; }
        }
      }
      if (best >= 0) {
        // 用主体色平铺，避免按最近邻取样产生竖条纹
        const src = body || [full[best*4], full[best*4+1], full[best*4+2]];
        full[i*4] = src[0]; full[i*4+1] = src[1];
        full[i*4+2] = src[2]; full[i*4+3] = 255;
        changed++; filled++;
      }
    }
    if (!changed) break;
  }
  return filled;
}

// ---- 边界清理：贴边但不是"角色色"的像素一律铲掉（干掉描边残留与抖动噪点）----
function cleanBoundary(full, W, H, body, radius) {
  const src = full.slice();
  const isTransparent = (x, y) => x < 0 || y < 0 || x >= W || y >= H || src[(y*W+x)*4+3] < 40;

  const isCharacterColor = (r, g, b) => {
    // 深色轮廓：必须是暖调（r 最高）。深青/深蓝是描边与背景混出来的脏色，要剔掉
    if (Math.max(r, g, b) < 145) return !(g > r + 6 || b > r + 6);
    if (r > 195 && g > 155 && b < g + 6) return true;               // 暖亮色：腮红 / 肚皮（r>g>b）
    if (body && dist([r, g, b], body) <= 72) return true;           // 主体色
    return false;
  };

  let cleared = 0;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y*W+x;
      if (src[i*4+3] < 40) continue;
      let nearEdge = false;
      for (let dy = -radius; dy <= radius && !nearEdge; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
          if (isTransparent(x+dx, y+dy)) { nearEdge = true; break; }
        }
      }
      if (!nearEdge) continue;
      if (!isCharacterColor(src[i*4], src[i*4+1], src[i*4+2])) { full[i*4+3] = 0; cleared++; }
    }
  }
  return cleared;
}


// ---- 边缘取色：半透明过渡像素改用最近实心像素的颜色，避免露出与背景混合的脏色 ----
function bleedEdgeColor(full, W, H, radius = 3) {
  const src = full.slice();
  let n = 0;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y*W+x)*4;
      const a = src[i+3];
      if (a === 0 || a === 255) continue;
      let best = -1, bestD = 1e9;
      for (let dy = -radius; dy <= radius; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
          const nx = x+dx, ny = y+dy;
          if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
          const ni = (ny*W+nx)*4;
          if (src[ni+3] !== 255) continue;
          const d = dx*dx + dy*dy;
          if (d < bestD) { bestD = d; best = ni; }
        }
      }
      if (best >= 0) {
        full[i] = src[best]; full[i+1] = src[best+1]; full[i+2] = src[best+2];
        n++;
      }
    }
  }
  return n;
}

// ---- alpha 二值化：去掉半透明过渡带，避免在任意桌面背景上出现彩色光晕 ----
function binarizeAlpha(full, W, H, threshold = 128) {
  for (let i = 0; i < W*H; i++) {
    const a = full[i*4+3];
    full[i*4+3] = a >= threshold ? 255 : 0;
  }
}

function erodeAlpha(full, W, H, radius) {
  const src = full.slice();
  const clear = (x, y) => x < 0 || y < 0 || x >= W || y >= H || src[(y*W+x)*4+3] === 0;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y*W+x)*4;
      if (src[i+3] === 0) continue;
      let edge = false;
      for (let dy = -radius; dy <= radius && !edge; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
          if (clear(x+dx, y+dy)) { edge = true; break; }
        }
      }
      if (edge) full[i+3] = 0;
    }
  }
}

function fillInteriorHoles(full, W, H) {
  const reachable = new Uint8Array(W*H);
  const queue = [];
  const push = (x, y) => {
    const i = y*W+x;
    if (reachable[i] || full[i*4+3] !== 0) return;
    reachable[i] = 1; queue.push(i);
  };
  for (let x = 0; x < W; x++) { push(x, 0); push(x, H-1); }
  for (let y = 0; y < H; y++) { push(0, y); push(W-1, y); }
  let head = 0;
  while (head < queue.length) {
    const i = queue[head++], x = i%W, y = (i/W)|0;
    if (x > 0) push(x-1, y);
    if (x < W-1) push(x+1, y);
    if (y > 0) push(x, y-1);
    if (y < H-1) push(x, y+1);
  }
  for (let pass = 0; pass < 8; pass++) {
    let changed = 0;
    for (let y = 1; y < H-1; y++) {
      for (let x = 1; x < W-1; x++) {
        const i = y*W+x;
        if (reachable[i] || full[i*4+3] !== 0) continue;
        const counts = new Map();
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (!dx && !dy) continue;
            const nx = x+dx, ny = y+dy;
            if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
            const ni = ny*W+nx;
            if (full[ni*4+3] === 0) continue;
            const key = `${full[ni*4]>>3},${full[ni*4+1]>>3},${full[ni*4+2]>>3}`;
            const e = counts.get(key) || { n: 0, s: [0,0,0] };
            e.n++; e.s[0] += full[ni*4]; e.s[1] += full[ni*4+1]; e.s[2] += full[ni*4+2];
            counts.set(key, e);
          }
        }
        let best = null, bn = 0;
        for (const e of counts.values()) {
          if (e.n > bn) { bn = e.n; best = [Math.round(e.s[0]/e.n), Math.round(e.s[1]/e.n), Math.round(e.s[2]/e.n)]; }
        }
        if (best) {
          full[i*4] = best[0]; full[i*4+1] = best[1]; full[i*4+2] = best[2]; full[i*4+3] = 255;
          changed++;
        }
      }
    }
    if (!changed) break;
  }
}






// ---- 底部补实体：保留原图的爪子轮廓，只把压在身上的文字替换成体色 ----
// 旧实现用 cut 行的横截面平铺成固定宽度矩形，把两侧突出的爪子抹掉了。
// 新实现逐行取原图的不透明范围（宽度随行变化 → 爪子保留），
// 行内：两端 edge 保留原始轮廓色，中间非轮廓像素一律填体色（吃掉文字）。
function extendBodyBlock(full, W, H, cutRatio, bottomRatio = 0.94, bodyOverride = null, frameIndex = -1) {
  const cut = Math.round(H * cutRatio);
  const bottom = Math.round(H * bottomRatio);
  const edge = Math.max(2, Math.round(W*0.012));

  // 体色：优先用外部传入（一二的白身体），否则取 cut 行最长不透明区间的众数
  let body = bodyOverride;
  if (!body) {
    let bestStart = -1, bestLen = 0, cur = -1;
    for (let x = 0; x <= W; x++) {
      const opaque = x < W && full[(cut*W+x)*4+3] > 40;
      if (opaque) { if (cur < 0) cur = x; }
      else if (cur >= 0) {
        if (x - cur > bestLen) { bestLen = x - cur; bestStart = cur; }
        cur = -1;
      }
    }
    if (bestLen < W*0.25) return 0;

    const counts = new Map();
    for (let x = bestStart + edge; x < bestStart + bestLen - edge; x++) {
      const k = (cut*W+x)*4;
      const key = `${full[k]>>3},${full[k+1]>>3},${full[k+2]>>3}`;
      const e = counts.get(key) || { n: 0, s: [0,0,0] };
      e.n++; e.s[0] += full[k]; e.s[1] += full[k+1]; e.s[2] += full[k+2];
      counts.set(key, e);
    }
    let bn = -1;
    for (const e of counts.values()) {
      if (e.n > bn) { bn = e.n; body = [Math.round(e.s[0]/e.n), Math.round(e.s[1]/e.n), Math.round(e.s[2]/e.n)]; }
    }
  }
  if (!body) return 0;

  // 深色暖调轮廓：勾出身体和两只爪子的外沿
  const isDarkOutline = (r, g, b) => {
    const mx = Math.max(r, g, b);
    return mx < 160 && r > g + 6 && r > b + 6;
  };
  // 腮红是亮橙色（约 246,189,130），不能被体色铺掉，否则只剩上半个圆
  const isBlush = (r, g, b) => r > 235 && g > 170 && g < 215 && b < 155 && r - g > 35;
  // 五官保护只到脸部高度，底部文字区继续用体色覆盖
  const featureLimit = Math.round(H * 0.75);

  // 转身帧身体和下方细横条之间原本隔着透明行；必须在填充前先找到，
  // 否则填充会把间隙补平，后面就分不出哪段是会糊住键盘的残条了。
  let fillBottom = bottom;
  {
    let seen = false;
    for (let y = cut + 1; y < bottom; y++) {
      let cnt = 0;
      for (let x = 0; x < W; x++) if (full[(y*W+x)*4+3] > 40) cnt++;
      if (cnt > W * 0.08) seen = true;
      if (seen && cnt <= 2) { fillBottom = y; break; }
    }
  }

  let filled = 0;
  for (let y = cut + 1; y < fillBottom; y++) {
    let L = -1, R = -1;
    // 先取深色轮廓端点，保证爪子凸起也算进外沿
    for (let x = 0; x < W; x++) {
      const k = (y*W+x)*4;
      if (full[k+3] > 40 && isDarkOutline(full[k], full[k+1], full[k+2])) {
        if (L < 0) L = x;
        R = x;
      }
    }
    if (L < 0) {
      for (let x = 0; x < W; x++) {
        if (full[(y*W+x)*4+3] > 40) { if (L < 0) L = x; R = x; }
      }
    }
    if (L < 0) continue;

    // 先整行铺体色，吃掉文字笔画、填平身体与爪子之间的缝
    for (let x = L; x <= R; x++) {
      const k = (y*W+x)*4;
      // 头部较低的帧（如 3/8），眼睛嘴巴也落进填充区；明显不是体色的像素一律保留。
      // 只保护脸部高度，下面的文字区仍会被体色覆盖。
      if (y < featureLimit && full[k+3] > 40) {
        const diff = Math.abs(full[k]-body[0]) + Math.abs(full[k+1]-body[1]) + Math.abs(full[k+2]-body[2]);
        if (diff > 70) continue;
      }
      // 腮红要留住：否则圆形腮红的下半会被体色盖掉，只剩上半弧
      if (full[k+3] > 40 && isBlush(full[k], full[k+1], full[k+2])) continue;
      const atEdge = x <= L + edge || x >= R - edge;
      if (atEdge) {
        if (full[k+3] < 40) { full[k]=body[0]; full[k+1]=body[1]; full[k+2]=body[2]; }
      } else {
        full[k]=body[0]; full[k+1]=body[1]; full[k+2]=body[2];
      }
      full[k+3]=255;
      filled++;
    }
    // 轮廓外的文字/杂点清空
    for (let x = 0; x < L; x++) full[(y*W+x)*4+3] = 0;
    for (let x = R+1; x < W; x++) full[(y*W+x)*4+3] = 0;
  }

  // 身体/残条以下全部留空
  for (let y = fillBottom; y < H; y++) {
    for (let x = 0; x < W; x++) full[(y*W+x)*4+3] = 0;
  }

  // 布布底部常有一条细横条会压在键盘上，右侧还有爪子要保留。
  // 所有布布帧都清掉横条所在的左下区域（一二没有这个问题，传 -1 跳过）。
  if (frameIndex >= 0) {
    // 键盘现在画在宠物前面，空格键自然可见，不需要再挖椭圆缺口。
    const y0 = Math.round(H * 0.90);
    const x1 = Math.round(W * 0.75);
    for (let y = y0; y < H; y++) {
      for (let x = 0; x <= x1; x++) full[(y*W+x)*4+3] = 0;
    }
  }
  return filled;
}



function processGif(src, outDir, opts) {
  const absSrc = path.isAbsolute(src) ? src : path.resolve(PROJECT_ROOT, src);
  const absOut = path.isAbsolute(outDir) ? outDir : path.resolve(PROJECT_ROOT, outDir);
  const gif = parseGIF(fs.readFileSync(absSrc));
  const decoded = decompressFrames(gif, true);
  const envFrames = opts.frames && Number(opts.frames) > 0 ? Number(opts.frames) : decoded.length;
  const frames = decoded.slice(0, envFrames);
  if (frames.length !== decoded.length) {
    console.warn(`  ${path.basename(src)}: GIF 共 ${decoded.length} 帧，只取前 ${frames.length} 帧`);
  }
  const W = gif.lsd.width, H = gif.lsd.height;
  const target = opts.target || 320;
  fs.mkdirSync(absOut, { recursive: true });

  const canvas = new Uint8ClampedArray(W*H*4);

  frames.forEach((frame, fi) => {
    const { patch, dims } = frame;
    for (let y = 0; y < dims.height; y++) {
      const sy = dims.top + y;
      if (sy < 0 || sy >= H) continue;
      for (let x = 0; x < dims.width; x++) {
        const sx = dims.left + x;
        if (sx < 0 || sx >= W) continue;
        const pi = (y*dims.width + x)*4, di = (sy*W + sx)*4;
        if (patch[pi+3] === 0) continue;            // 关键：局部 patch 的透明像素不覆盖前帧
        canvas[di] = patch[pi]; canvas[di+1] = patch[pi+1];
        canvas[di+2] = patch[pi+2]; canvas[di+3] = patch[pi+3];
      }
    }

    const full = canvas.slice();
    const inset = Math.max(4, Math.round(W*0.03));
    const bg = ringBgColor(full, W, H, inset);

    // 1) 卡片底色（多轮，因为卡片外可能还有白边）
    // 一二本体是白色，不能整片按"近白"剥离，否则身体和爪子会被当成背景铲掉。
    if (!opts.skipWhitePeel) {
      peelOutside(full, W, H, (r, g, b) => dist([r, g, b], [249, 249, 251]) <= 22);
    } else {
      // 一二本体是白色：只清最外一圈白边（约 8%），让黄色卡底暴露给下一轮剥离。
      // 必须先清白边再剥 bg，否则 bg 没有透明种子，整片黄色会留下来。
      const band = Math.max(3, Math.round(W*0.08));
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          if (x >= band && x < W-band && y >= band && y < H-band) continue;
          const k = (y*W+x)*4;
          if (full[k+3] === 0) continue;
          if (dist([full[k], full[k+1], full[k+2]], [249, 249, 251]) <= 22) full[k+3] = 0;
        }
      }
    }
    if (bg) {
      for (let round = 0; round < 3; round++) {
        if (!peelOutside(full, W, H, (r, g, b) => dist([r, g, b], bg) <= 34)) break;
      }
    }

    dump(full, W, H, `${fi}_a_bg`);

    // 2) 青/粉描边：先 BFS 清贴边的，再全局清被包住的口袋
    removeChromatic(full, W, H);
    removeThinChromatic(full, W, H, 1, Math.max(3, Math.round(W*0.013)));
    dump(full, W, H, `${fi}_b_chroma`);

    // 3) 飘着的彩色小碎片
    const blobs = removeSmallBlobs(full, W, H, 0.02);
    dump(full, W, H, `${fi}_c_blobs`);

    // 4) 边界清理 + 收边 + 填内部空洞
    const body = bodyColor(full, W, H);
    const cleaned = cleanBoundary(full, W, H, body, 2);
    dump(full, W, H, `${fi}_d_clean`);
    // erodeAlpha 已去掉：轮廓本来就只有 4px，再腐蚀会被削细；
    // 边缘杂色由 removeChromatic + bleedEdgeColor + binarizeAlpha 处理
    fillInteriorHoles(full, W, H);
    dump(full, W, H, `${fi}_e_holes`);

    // 5) 底部补实体（文字压身的那段直接替换成平铺横截面）
    // 个别帧（如布布转身帧）下方只有细残条，用 frameBottomRatios 单独截短。
    const frameBottom = opts.frameBottomRatios && opts.frameBottomRatios[String(fi)];
    const extended = extendBodyBlock(
      full, W, H,
      opts.cutRatio || 0.60,
      frameBottom || opts.bottomRatio || 0.94,
      opts.bodyOverride || null,
      opts.trimStrip ? fi : -1
    );
    dump(full, W, H, `${fi}_f_extend`);

    bleedEdgeColor(full, W, H, 3);
    binarizeAlpha(full, W, H, 128);

    // 6) 清外框
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (x < 2 || x >= W-2 || y < 2 || y >= H-2) full[(y*W+x)*4+3] = 0;
      }
    }

    const out = new PNG({ width: target, height: target });
    const scale = Math.min(target/W, target/H);
    const drawW = Math.round(W*scale), drawH = Math.round(H*scale);
    const ox = Math.floor((target-drawW)/2), oy = Math.floor((target-drawH)/2);
    for (let y = 0; y < target; y++) {
      for (let x = 0; x < target; x++) {
        const di = (y*target+x)*4;
        if (x < ox || x >= ox+drawW || y < oy || y >= oy+drawH) { out.data[di+3] = 0; continue; }
        const sx = Math.min(W-1, Math.floor((x-ox)/scale));
        const sy = Math.min(H-1, Math.floor((y-oy)/scale));
        const si = (sy*W+sx)*4;
        out.data[di] = full[si]; out.data[di+1] = full[si+1];
        out.data[di+2] = full[si+2]; out.data[di+3] = full[si+3];
      }
    }
    fs.writeFileSync(path.join(absOut, `frame_${String(fi).padStart(2,'0')}.png`), PNG.sync.write(out));

    if (fi === 0) {
      console.log(`  bg=${JSON.stringify(bg)} body=${JSON.stringify(body)} blobs=${blobs} cleaned=${cleaned} extended=${extended}`);
    }
  });

  console.log(`${path.basename(src)} -> ${absOut}  ${frames.length} frames, ${frames[0].delay || opts.delay || 100}ms`);

  return {
    name: opts.name || path.basename(absOut),
    dir: path.relative(PROJECT_ROOT, absOut).replace(/\\/g, '/') + '/',
    frames: frames.length,
    delay: frames[0].delay || opts.delay || 100
  };
}

// ---------- CLI ----------
function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const key = a.slice(2);
    const next = argv[i + 1];
    if (next && !next.startsWith('--')) { args[key] = next; i++; }
    else args[key] = true;
  }
  return args;
}

function writeManifest(entries) {
  if (!entries.length) return;
  const body = '// 由 tools/gif-to-sprites.js 自动生成，请勿手动修改\n' +
    'window.SPRITE_MANIFEST = ' + JSON.stringify(entries, null, 2) + ';\n';
  fs.writeFileSync(MANIFEST_PATH, body);
  console.log(`manifest -> ${path.relative(PROJECT_ROOT, MANIFEST_PATH)}`);
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const configPath = args.config
    ? path.resolve(PROJECT_ROOT, args.config)
    : CONFIG_PATH;
  const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  const presets = config.presets || {};
  const entries = [];

  if (args.src) {
    // 临时转换：不写回配置，只生成素材与清单
    const out = args.out || `assets/sprites/${path.basename(args.src, path.extname(args.src))}`;
    const preset = {
      name: args.name || path.basename(out),
      src: args.src,
      out,
      target: Number(args.target || 320),
      cutRatio: Number(args.cut || 0.60),
      bottomRatio: Number(args.bottom || 0.94),
      skipWhitePeel: !!args.white,
      trimStrip: !!args['trim-strip'],
      frames: Number(args.frames || 0) || undefined
    };
    if (args.body) preset.bodyOverride = args.body.split(',').map(Number);
    if (args['frame-bottom']) {
      preset.frameBottomRatios = {};
      for (const pair of String(args['frame-bottom']).split(',')) {
        const [i, r] = pair.split(':');
        preset.frameBottomRatios[i.trim()] = Number(r);
      }
    }
    entries.push(processGif(preset.src, preset.out, preset));
  } else {
    const names = args.preset
      ? [String(args.preset)]
      : (args.all || !args.preset ? Object.keys(presets) : []);
    for (const name of names) {
      const preset = presets[name];
      if (!preset) {
        console.error(`未找到预设：${name}`);
        process.exitCode = 1;
        continue;
      }
      entries.push(processGif(preset.src, preset.out, { ...preset, name: preset.name || name }));
    }
  }

  writeManifest(entries);
}

main();
