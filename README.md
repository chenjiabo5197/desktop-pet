# 桌面宠物（desktop-pet）

一个基于 Electron 的 Windows 桌面宠物：宠物趴在键盘上，你打字时它会把"手"按到对应的键帽上。

## 功能

- 两只角色：**布布**（棕色）和 **一二**（白色），点击 `◐` 切换。
- 标准 **68 键（65%）** 键盘：Esc 在左上、`~` 在右上、右侧竖列为 ` / Del / PgUp / PgDn，方向键和空格键位置按实物配列。
- **全局键盘输入联动**：按下任意键（含 Shift / Ctrl / Alt / CapsLock），对应键帽会下沉变深，并出现一个短暂爪印；宠物会朝那颗键轻微倾斜。
- 打字时播放敲键盘帧动画与粒子效果，点击宠物有反馈气泡。
- 窗口始终置顶，可拖拽移动；支持鼠标穿透开关。
- 键盘图层位于宠物之上，重叠区域只显示键盘，符合真实遮挡关系。

## 运行

需要 Windows + Node.js。

```bash
npm install
npm start
```

`npm start` 会通过 `launch.js` 启动 Electron 主进程，并 fork 一个 `input-server.js` 子进程做全局键盘钩子。

## 操作

- 拖拽宠物：移动窗口。
- `◐`：切换布布 / 一二。
- `▣`：鼠标穿透开关。
- `×`：退出。
- 快捷键：
  - `Ctrl + Alt + Shift + T`：鼠标穿透开关
  - `Ctrl + Alt + Shift + Q`：退出

## 项目结构

| 文件 | 作用 |
| --- | --- |
| `main.js` | Electron 主进程：窗口、拖拽、快捷键、输入事件转发 |
| `launch.js` | `npm start` 启动器，清理代理相关环境变量后启动 Electron |
| `input-server.js` | `uiohook-napi` 全局键盘/鼠标钩子子进程 |
| `preload.js` | 主进程与渲染进程之间的安全 IPC 桥 |
| `renderer.js` | 帧动画、气泡/粒子、按键联动与爪印 |
| `index.html` / `styles.css` | 页面结构与样式（宠物素材、SVG 键盘） |
| `assets/sprites/` | 布布和一二各 10 帧透明 PNG；`sprites.js` 为自动生成的素材清单 |
| `assets/*.gif` | 生成透明帧用的原始 GIF |
| `tools/gif-to-sprites.js` | GIF → 透明 PNG 帧序列转换器 |
| `tools/sprites.config.json` | 各宠物素材的转换预设 |

## 更换宠物动图

转换器会完成：剥离卡片底色和杂边、清理描边、擦掉文字、补内部空洞、保护五官/腮红、裁掉会糊住键盘的底部残条。

```bash
npm install          # 首次安装会带上 gifuct-js / pngjs
npm run sprites      # 按 tools/sprites.config.json 转换全部预设
npm run sprites:bubu # 只转换布布
npm run sprites:yier # 只转换一二
```

新增宠物：把 GIF 放进 `assets/`，在 `tools/sprites.config.json` 的 `presets` 里加一项，然后重新运行 `npm run sprites`。转换器会同时更新 `assets/sprites/sprites.js` 清单，应用启动时自动读取，不需要改渲染代码。

常用配置项：

- `frames`：输出帧数（默认取 GIF 全部帧；现有角色为 10 帧）。
- `cutRatio`：身体填充起始高度，默认 `0.60`。
- `bottomRatio`：身体填充结束高度，默认 `0.94`。
- `skipWhitePeel` / `bodyOverride`：白色本体角色（如一二）需要分别设为 `true` 和 `[255,255,255]`。
- `trimStrip`：是否清理底部会压住键盘的细残条。
- `frameBottomRatios`：按帧号单独覆盖 `bottomRatio`，例如 `{ "3": 0.84 }`。

一次性转换（不写配置）：

```bash
node tools/gif-to-sprites.js \
  --src assets/new-pet.gif \
  --out assets/sprites/new-pet \
  --name 新宠物 \
  --frames 10 --cut 0.6 --bottom 0.94 --trim-strip
```

## 说明

全局输入监听依赖 `uiohook-napi`，目前面向 Windows。键盘 SVG 中每个键都带 `data-key`，与 uiohook 的按键名称对应，供按键动画定位。
