/** 游戏里出现的全部文字。改字之后跑一次 npm run fonts，字体子集要跟着更新。 */
import type { SayId } from '../sim/sim';

export interface Note {
  id: string;
  /** 手写内容，一行一段；空行就是空行 */
  lines: string[];
  sign?: string;
}

/** 第一层老周留下的字条，写在维保单背面 */
export const NOTES: Record<string, Note> = {
  'L1-1': {
    id: 'L1-1',
    lines: ['97.11.14 夜　3 号楼客梯', '', '负一层不停，自己往下走。', '开门是这儿。平层是准的，差不出五毫米。', '轿厢里只有往下的灯亮，别的都不应。', '喊了两声，没人。先找别的梯。', '', '墙上画了记号。', '箭头是我走过的，方框是放了东西的。'],
    sign: '周',
  },
  'L1-2': {
    id: 'L1-2',
    lines: ['找着梯了，门机没电。', '线管往西走，那一片全黑，配电箱在里头。', '箱里烧了一支保险管。备用的搁在库房，', '跟着带方框的箭头走。', '', '灯有毛病。一闪就灭一盏，挨着个儿灭，', '朝人这边来。查了，不是线路。', '灭了的灯底下站着个东西。', '灯不闪，它不动。'],
  },
  'L1-3': {
    id: 'L1-3',
    lines: ['保险管两支，我用一支，留一支。', '', '蹲了半宿，看明白了：', '它走灯底下。灯管坏了的地方它不进，', '自己刚灭过的地方它也不回头。', '手电也算灯。', '我在黑处把手电关了，', '它在边上站了一根烟的工夫，走了。', '', '今天本来是小子的班。他家里有事，我替的。'],
  },
  'L1-4': {
    id: 'L1-4',
    lines: ['合上闸这片灯就全亮，它就进得来了。', '看好路再合。', '从这儿到梯门，我跑了三十来秒。', '', '这活儿本来得两个人，', '一个合闸，一个去按梯。'],
    sign: '周',
  },
};

/** 轿厢里那张维保单的正面 */
export const SHEET = {
  title: '电梯维修保养单',
  rows: [
    ['单位', '纺织机械厂家属院 3 号楼'],
    ['设备', '客梯　K-0317　六层七站'],
    ['日期', '2008 年 11 月 14 日　夜'],
    ['事由', '该楼定于 11 月 17 日拆除。末次检修，全程录像，交拆迁办存档。'],
  ],
  checks: [
    ['各层平层', '√'],
    ['轿厢照明、按钮', '√'],
    ['门机', '√'],
    ['运行至一楼，切断主电源，贴封条', ''],
  ],
  last: ['上次检修', '1997 年 11 月 14 日　周广顺　（单据未交回）'],
};

export const SAY: Record<SayId, string> = {
  'intro.pressed': '',
  'intro.nostop': '没停。',
  'intro.dead': '没反应。急停也没反应。',
  'intro.only': '只有这一个按钮亮着。',
  'lift.nopower': '按了没反应。门机没电。',
  'lift.back': '按了，门不关。这部梯不走了。',
  'lift.called': '有电了。等它开门。',
  'lift.wait': '还有人没进来。',
  'breaker.nofuse': '烧了一支保险管，合不上闸。',
  'breaker.fused': '换上了。合闸就有电。',
  'breaker.on': '',
  'fuse.got': '保险管，三十二安的。能用。',
  'battery.got': '两节一号电池。',
  'battery.low': '手电快没电了。',
  'battery.dead': '手电没电了。',
  woke: '又在梯口。墙上的粉笔印还在。',
};

export const WOKE_AGAIN = '梯口。';

export const OPENING = ['纺织机械厂家属院　3 号楼', '客梯　末次检修'];

export const END = {
  lines: ['电梯还在往下。'],
  note: '第一层到这里。下面几层还没修好。',
};

export const UI = {
  continue: '继续',
  restart: '从头开始',
  start: '开始',
  settings: '设置',
  controls: '操作',
  back: '返回',
  resume: '接着走',
  quit: '回到标题',
  papers: '维保单',
  paused: '暂停',
  sound: '声音',
  volume: '音量',
  tape: '录像带质感',
  tapeLevels: ['关', '轻', '标准'],
  flicker: '减少闪烁',
  sensitivity: '转头速度',
  invert: '上下反转',
  quality: '画面',
  qualityLevels: { auto: '自动', low: '流畅', high: '精细' },
  on: '开',
  off: '关',
  fullscreen: '全屏',
  exitFullscreen: '退出全屏',
  confirm: '会清掉现在的进度和粉笔记号。确定？',
  yes: '确定',
  no: '算了',
  headphones: '戴耳机。画面有闪烁，可以在设置里减弱。',
  rotate: '把手机横过来更好玩',
  loading: '正在接通电源',
  drag: '按住左键拖动来看，右键是粉笔',
  again: '再玩一遍第一层',
  noWebgl: '这个浏览器打不开 3D 画面（需要 WebGL2）。换一个新一点的浏览器试试。',
  skip: '按住跳过',
  noPapers: '还没捡到。',
  page: '第 {n} 张',
  closeNote: '收起来',
  sheetLabel: '看维保单',
  touch: { use: '用', light: '手电', chalk: '粉笔', crouch: '蹲', back: '回头', pause: '停', papers: '单' },
};

/** 按键说明：键位、做什么 */
export const KEYS: [string, string][] = [
  ['W A S D', '走'],
  ['鼠标', '看'],
  ['Shift', '跑'],
  ['C', '蹲'],
  ['E', '拿、按、看'],
  ['F', '手电'],
  ['左键', '粉笔：点一下画箭头，按住随便画'],
  ['右键', '也是手电'],
  ['Q', '回头看'],
  ['Tab', '翻看字条'],
  ['M', '静音'],
  ['Esc', '暂停'],
];

export const TOUCH_KEYS: [string, string][] = [
  ['左边拖动', '走，推到头就是跑'],
  ['右边拖动', '看'],
  ['粉笔', '点一下画箭头，按住再拖动就是画线'],
  ['回头', '按住看身后'],
  ['单', '翻看字条'],
];

/** 第一次用到时才出现的提示 */
export const HINTS = {
  desktop: {
    move: 'W A S D 走　鼠标看',
    run: '按住 Shift 跑',
    chalk: '对着墙点左键，画个箭头',
    light: 'F 手电',
    hide: '关掉手电，别动',
    back: '按住 Q 回头看',
  },
  touch: {
    move: '左边拖动走路，右边拖动看',
    run: '左边推到头就是跑',
    chalk: '对着墙点「粉笔」，画个箭头',
    light: '点「手电」照亮',
    hide: '关掉手电，别动',
    back: '按住「回头」看身后',
  },
};
