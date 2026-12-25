# 往下 · 客户端小样

用 Godot 做的一小段人防工程：带拐弯的直墙拱顶坑道、一道防护密闭门、一个通风机房、两个穿防护服的队友。
只能走动、开关手电，用来看画面方向。没有怪物、任务、存档和联机。网页版在仓库根目录，两边互不影响。

## 直接玩

打开 `out/往下.app`（先按下面导出）。W A S D 走动，鼠标转头，F 手电，Shift 快走，C 蹲下，Esc 放开鼠标。
放开鼠标后：F11 切换全屏，1 2 3 换画质，Q 退出。

应用只有临时签名。自己电脑上导出的能直接双击；传给别人的话，对方第一次打开会被系统拦下，要去“系统设置 → 隐私与安全性”里放行。

## 准备

- Godot 4.8 标准版：`brew install --cask godot`
- 导出模板 4.8.stable，放在 `~/Library/Application Support/Godot/export_templates/4.8.stable/`
- 只有重做素材时才要：node、ffmpeg、Chrome

第一次先导入素材，要压缩贴图，两到四分钟：

    godot --headless --path client --import

## 常用命令

都在仓库根目录跑，不用点编辑器。

    client/tools/all.sh                 重搭场景并烘焙光照，约一分半；会自己开关一次编辑器窗口
    client/tools/all.sh nobake          只重搭，不到一秒。没动灯和墙就用这个
    godot --path client                 窗口里跑
    godot --headless --path client --export-release Mac       → client/out/往下.app
    godot --headless --path client --export-release Windows   → client/out/windows/

    godot --path client --script res://tools/check.gd         检查走路、碰撞、手电、蹲下、画质
    godot --path client -- shots=/tmp/x [only=1,3-]           固定机位截图
    godot --path client -- bench                              沿固定路线测帧数，全屏加 --fullscreen
    godot --path client -- parts                              一项一项关掉，看时间花在哪
    godot --path client --always-on-top --write-movie /tmp/x.avi --fixed-fps 60 -- walk    录走动视频

测帧数、录像时窗口不能被别的窗口挡住：引擎发现看不见就不画了，录出来是定格的。测帧数时别的程序也不要占着显卡。

## 目录

- `tools/build.gd` 整个场景从这里来：墙、门、管线、灯、家什、贴花、碰撞。改布局改这里，不要手改 `scenes/tunnel.tscn`
- `game/look.gd` 画面：雾、环境光遮蔽、间接光、反射、辉光、调色
- `game/air.gd` 滴水、灰尘、灯闪和全部声音
- `game/player.gd` `torch.gd` `mate.gd` 走动、手电、队友；`screen.gd` 分辨率和画质
- `game/pools.gd` 哪儿积水；地面、水面反光、脚步声共用
- `shaders/` 墙、地面、水、铁件、防护服和面罩
- `addons/bake/` 替人按编辑器里的烘焙按钮，引擎没有给脚本留这个入口

## 素材从哪来

- 墙地面贴图、风机、滤毒罐、门、阀门、配电箱、电话、面具、防护服：用 Meshy 生成，再由 `tools/textures.mjs`、`props.mjs`、`meshes.gd`、`suit.gd` 处理。原始文件不在仓库里
- 绑骨和动作：`tools/meshy.mjs` 走 Meshy 的接口，密钥只从本机文件读
- 坑道和房间的结构、灯、管线：`tools/build.gd` 用代码搭
- 声音：`tools/sounds.mjs` 全部现算，没有外来素材
- 墙上的字和牌子：`tools/decals.mjs`，字体是思源黑体（SIL OFL 1.1）。界面文字用系统自带字体
