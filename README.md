# 往下

后室题材的第一人称恐怖游戏，网页直接玩：<https://nguxw.github.io/wangxia/>

你是修电梯的。电梯过了负一层没有停。

现在能玩第一层，大约八分钟。戴耳机。

## 操作

| 电脑 | | 手机 | |
| --- | --- | --- | --- |
| W A S D | 走 | 左边拖动 | 走，推到头是跑 |
| 鼠标 | 看 | 右边拖动 | 看 |
| Shift | 跑 | 蹲 | 蹲下、站起 |
| C | 蹲 | 用 | 拿、按、看 |
| E | 拿、按、看 | 手电 | 开关 |
| F 或右键 | 手电 | 粉笔 | 点一下画箭头，按住再拖是画线 |
| 左键 | 粉笔，点一下画箭头，按住随便画 | 回头 | 按住看身后 |
| Q | 按住回头看 | 单 | 翻看字条 |
| Tab / M / Esc | 字条 / 静音 / 暂停 | 停 | 暂停 |

进度和粉笔记号自动存在浏览器里。闪烁可以在设置里减弱。

## 开发

```sh
npm install
npm run dev        # 本地打开
npm test           # 迷宫、实体规则、存档、机器人通关、声音
npm run build      # 打包到 dist/，路径都是相对的
npm run fonts      # 改了文字之后重新切字体，原始字体要自己放进 .font-src/
```

- `src/sim/` 全部规则，不碰浏览器，测试和机器人直接跑它
- `src/render/` 画面　`src/audio/` 声音，都是代码合成的　`src/ui/` 界面　`src/input/` 操作
- `src/story/text.ts` 游戏里的全部文字
- [docs/story.md](docs/story.md) 五层的剧情大纲（有剧透）
- [docs/models.md](docs/models.md) 怎么把实体换成自己的 GLB 模型

推到 `main` 就会测试、打包、发布。

## 嵌进别的页面

```html
<iframe src="/wangxia/" allow="fullscreen; autoplay; gamepad" style="border:0;width:100%;height:100%"></iframe>
```

尺寸跟着 iframe 走。如果加了 `sandbox`，要带上 `allow-scripts allow-same-origin allow-pointer-lock`。

## 字体

手写体是 [Long Cang](https://fonts.google.com/specimen/Long+Cang)，点阵体是 [Fusion Pixel](https://github.com/TakWolf/fusion-pixel-font)，都是 OFL 许可，许可证在 `src/ui/fonts/licenses/`。
