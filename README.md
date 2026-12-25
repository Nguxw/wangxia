# 往下

后室题材的第一人称恐怖游戏，网页直接玩：<https://nguxw.github.io/wangxia/>

你是修电梯的。电梯过了负一层没有停。

现在能玩第一层，大约八分钟。戴耳机。一个人玩，或者和朋友一起，最多四个人。

## 几个人一起

标题页点“开房间”，把六位房间号念给他们，或者把链接发过去。他们点“加入房间”，填个名字就进来了。人到了点“开始”。

不用装东西，不用账号。最好在同一个 Wi‑Fi 下，房主用电脑，都关掉 VPN。连不上就点房间页里的“抄连接码”，两边互相扫一下，不靠任何服务器。细节在 [docs/multiplayer.md](docs/multiplayer.md)。

## 开在自己电脑上

不走上面那个网站，断了外网也能几个人一起玩。电脑上要有 [Node.js](https://nodejs.org) 22.18 或更新的版本。

```sh
npm install        # 只用做一次
npm run lan
```

终端里会给出两个地址和一个二维码。

1. 这台电脑打开 `http://localhost:4173`，点“开房间”。
2. 别的设备连同一个 Wi‑Fi，扫码，或者在浏览器里输终端给的地址，比如 `http://192.168.1.23:4173`。
3. 页面会说明：点“进去”，浏览器会警告一次，照着点过去。每台设备只用点一次，不用装证书，也不用改设置。
4. 点“加入房间”，输房间号。

窗口别关，电脑别睡。连不上看 [docs/multiplayer.md](docs/multiplayer.md#连不上时先看这几条)。要换端口：`npm run lan -- --port 8080`。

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
| T | 敲墙（几个人一起时） | 敲 | 敲墙 |
| Tab / M / Esc | 字条 / 静音 / 暂停 | 停 | 暂停 |

进度和粉笔记号自动存在浏览器里。闪烁可以在设置里减弱。

## 开发

```sh
npm install
npm run dev        # 本地打开
npm run lan        # 打包，开成局域网主机
npm test           # 迷宫、实体规则、存档、机器人通关、声音、联机
npm run build      # 打包到 dist/，路径都是相对的
npm run fonts      # 改了文字之后重新切字体，原始字体要自己放进 .font-src/
npm run suit -- 模型.glb   # 换掉同伴的模型，要求见 docs/models.md
```

- `src/sim/` 全部规则，不碰浏览器，测试和机器人直接跑它
- `src/render/` 画面　`src/audio/` 声音，都是代码合成的　`src/ui/` 界面　`src/input/` 操作
- `src/net/` 联机　`src/coop.ts` 联机的界面流程　`server/` 局域网主机
- `src/story/text.ts` 游戏里的全部文字
- [docs/story.md](docs/story.md) 五层的剧情大纲（有剧透）
- [docs/multiplayer.md](docs/multiplayer.md) 联机怎么连、怎么同步、规则改了什么
- [docs/models.md](docs/models.md) 怎么把同伴和实体换成自己的 GLB 模型

推到 `main` 就会测试、打包、发布。

## 客户端小样

`client/` 是用 Godot 做的一段人防工程，用来看画面方向，和网页版互不影响。怎么跑、怎么导出见 [client/README.md](client/README.md)。

## 嵌进别的页面

```html
<iframe src="/wangxia/" allow="fullscreen; autoplay; gamepad; camera; clipboard-write; clipboard-read" style="border:0;width:100%;height:100%"></iframe>
```

尺寸跟着 iframe 走。如果加了 `sandbox`，要带上 `allow-scripts allow-same-origin allow-pointer-lock`。`camera` 只在用摄像头扫连接码时用到，不给也能粘贴。

## 用到的东西

[three.js](https://threejs.org)（MIT）画画面，[uqr](https://github.com/unjs/uqr)（MIT）画二维码，[jsQR](https://github.com/cozmo/jsQR)（Apache‑2.0）在浏览器不会扫码时顶上。

同伴的模型和面罩后面的脸是用 [Meshy](https://www.meshy.ai) 生成的。

字体：手写体是 [Long Cang](https://fonts.google.com/specimen/Long+Cang)，点阵体是 [Fusion Pixel](https://github.com/TakWolf/fusion-pixel-font)，都是 OFL 许可，许可证在 `src/ui/fonts/licenses/`。
