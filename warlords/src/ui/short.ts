// Short labels for small HUD buttons (ability icons, item cards, touch buttons).
// Chinese uses the card / skill glyphs; English gets a curated short word so a
// 44–60 px button never shows "Righteous Severance" squeezed to nothing.
// Pure data + functions (no DOM): unit-tested in tests/unit/ui.
import type { Lang } from '../game/settings';
import type { AbilityDef } from '../data/types';
import { ITEM_BY_ID } from '../data';

/** Ability id → short English label (≤ 9 characters). Missing ids fall back to shortEnglish(). */
export const ABILITY_SHORT_EN: Readonly<Record<string, string>> = {
  liubei_rende: 'Benevol.',
  liubei_jimin: 'Supplies',
  liubei_banner: 'Banner',
  liubei_jijiang: 'Rouse',
  guanyu_wusheng: 'Saint',
  guanyu_qinglong: 'Cleave',
  guanyu_yijue: 'Sever',
  zhangfei_shemao: 'Flurry',
  zhangfei_paoxiao: 'Roar',
  zhangfei_duanqiao: 'Thunder',
  zhugeliang_guanxing: 'Stargaze',
  zhugeliang_bazhen: 'Maze',
  zhugeliang_kongcheng: 'Fort',
  zhaoyun_longdan: 'Courage',
  zhaoyun_qijin: '7 In 7 Out',
  zhaoyun_jiuzhu: 'Rescue',
  machao_mashu: 'Horse',
  machao_tieji: 'Cavalry',
  machao_charge: 'Charge',
  huangyueying_jizhi: 'Wisdom',
  huangyueying_muniu: 'Turret',
  huangyueying_qicai: 'Genius',
  huangzhong_liegong: 'Bow',
  huangzhong_chuanyang: '100 Pace',
  huangzhong_laodang: 'Vigor',
  caocao_jianxiong: 'Villain',
  caocao_ningjiao: 'Betray',
  caocao_wangmei: 'Plums',
  caocao_hujia: 'Escort',
  simayi_fankui: 'Retaliate',
  simayi_guicai: 'Reflect',
  simayi_langgu: 'Wolf Eye',
  xiahoudun_ganglie: 'Unyield',
  xiahoudun_bashi: 'Eat Eye',
  xiahoudun_charge: 'Charge',
  zhangliao_liaolai: 'Liao!',
  zhangliao_tuxi: 'Raid',
  zhangliao_weizhen: 'Terror',
  xuchu_huchi: 'Tiger',
  xuchu_luoyi: 'Bare',
  xuchu_slam: 'Slam',
  guojia_tiandu: 'Envy',
  guojia_yiji: 'Airdrop',
  guojia_guimou: 'Scheme',
  zhenji_qingguo: 'Beauty',
  zhenji_luoshen: 'Luo',
  zhenji_lingbo: 'Steps',
  xiahouyuan_jixing: 'March',
  xiahouyuan_shensu: 'Godspeed',
  xiahouyuan_hubu: 'Stride',
  sunquan_quanheng: 'Deliber.',
  sunquan_zhiheng: 'Balance',
  sunquan_zuoduan: 'Recruit',
  sunquan_jiuyuan: 'Rescue',
  ganning_jinfan: 'Sails',
  ganning_qixi: 'EMP',
  ganning_jieying: 'Raiders',
  lumeng_keji: 'Restraint',
  lumeng_baiyi: 'White',
  lumeng_gongxin: 'Mind',
  huanggai_chidan: 'Loyalty',
  huanggai_kurou: 'Injury',
  huanggai_huochuan: 'Fire Ship',
  zhouyu_yingzi: 'Bearing',
  zhouyu_fanjian: 'Discord',
  zhouyu_chibi: 'Inferno',
  daqiao_liuli: 'Displace',
  daqiao_guose: 'Beauty',
  daqiao_anxian: 'Serenity',
  luxun_qianxun: 'Modesty',
  luxun_lianying: 'Camps',
  luxun_huoshao: 'Burn',
  luxun_liaoyuan: 'Wildfire',
  sunshangxiang_xiaoji: 'Princess',
  sunshangxiang_jieyin: 'Bond',
  sunshangxiang_gongyao: 'Arrows',
  huatuo_jijiu: 'First Aid',
  huatuo_qingnang: 'Satchel',
  huatuo_mafei: 'Gas',
  lubu_wushuang: 'Peerless',
  lubu_fangtian: 'Sweep',
  lubu_sheji: 'Gate Shot',
  diaochan_biyue: 'Eclipse',
  diaochan_lijian: 'Dissent',
  diaochan_lianhuan: 'Chains',
  zhangjiao_guidao: 'Ghost Way',
  zhangjiao_leiji: 'Lightning',
  zhangjiao_taiping: 'Storm',
  zhangjiao_huangtian: 'Heaven',
  yuanshao_mingmen: 'Lineage',
  yuanshao_luanji: 'Volley',
  yuanshao_sishi: 'Crossbows',
  yuanshao_xueyi: 'Bloodline',
  menghuo_huoshou: 'Culprit',
  menghuo_zaiqi: 'Resurge',
  menghuo_nanman: 'Invasion',
  menghuo_xiangbing: 'Elephant',
};

const STOP_WORDS = new Set(['of', 'the', 'at', 'in', 'a', 'an', 'and', 'to', 'is']);

/** Fallback short English label: the longest meaningful word (≤ 9 chars), else the name cut to 8 + '.' */
export function shortEnglish(name: string): string {
  const words = name.split(/[\s,·/()-]+/).filter((w) => w && !STOP_WORDS.has(w.toLowerCase()));
  if (!words.length) return name.slice(0, 8);
  const fits = words.filter((w) => w.length <= 9);
  if (fits.length) return fits.reduce((a, b) => (b.length > a.length ? b : a));
  const w = words[0];
  return w.length > 9 ? `${w.slice(0, 8)}.` : w;
}

/** Icon label of an ability: two glyphs in Chinese, a short word in English. */
export function abilityShort(def: Pick<AbilityDef, 'id' | 'nameZh' | 'nameEn'>, lang: Lang): string {
  if (lang === 'en') return ABILITY_SHORT_EN[def.id] ?? shortEnglish(def.nameEn);
  return def.nameZh.slice(0, 2);
}

/**
 * Item (card) id → short label under the card glyph / painted emblem: at most two
 * glyphs in Chinese (a 44 px card fits two at the HUD's smallest size — 无中, 借刀 —
 * where 「无中生有」 was cut to 「无中…」), a short word in English. 乐不思蜀 is 「乐」 — what
 * players call it (NP-13: 「乐不」 read as a broken word); like 桃 it repeats its glyph.
 */
export const ITEM_SHORT: Readonly<Record<string, readonly [string, string]>> = {
  sha: ['杀', 'Ammo'],
  shan: ['闪', 'Dodge'],
  tao: ['桃', 'Peach'],
  jiu: ['酒', 'Wine'],
  wuzhong: ['无中', 'Draw 2'],
  guohe: ['过河', 'EMP'],
  shunshou: ['顺手', 'Steal'],
  juedou: ['决斗', 'Duel'],
  jiedao: ['借刀', 'Hack'],
  wuxie: ['无懈', 'Negate'],
  nanman: ['南蛮', 'Barbar.'],
  wanjian: ['万箭', 'Arrows'],
  taoyuan: ['桃园', 'Oath'],
  wugu: ['五谷', 'Harvest'],
  huogong: ['火攻', 'Fire'],
  tiesuo: ['铁索', 'Chains'],
  lebusishu: ['乐', 'Dance'],
  bingliang: ['兵粮', 'Starve'],
  shandian: ['闪电', 'Storm'],
  zhengbing: ['征兵', 'Recruit'],
  mizhao: ['密诏', 'Edict'],
};

export function itemShort(id: string, lang: Lang): string {
  const s = ITEM_SHORT[id];
  if (s) return lang === 'en' ? s[1] : s[0];
  const def = ITEM_BY_ID[id];
  if (!def) return id;
  return lang === 'en' ? shortEnglish(def.nameEn.replace(/\s*\(.*\)\s*/, '')) : def.nameZh.slice(0, 2);
}

/**
 * The label under a card when its painted emblem hides the glyph: always shown then.
 * Without the art the big glyph is on the card, and a label that only repeats it
 * (桃 under 桃) is `dup` — CSS hides it.
 */
export function itemLabel(id: string, lang: Lang): { text: string; dup: boolean } {
  const text = itemShort(id, lang);
  return { text, dup: text === ITEM_BY_ID[id]?.icon };
}

export type TouchKey = 'fire' | 'ads' | 'jump' | 'dodge' | 'reload' | 'swap' | 'interact' | 'mark' | 'wheel' | 'chat' | 'map' | 'score' | 'menu';

/**
 * Touch button labels. The shooting buttons say what mobile shooter players call them, under
 * an icon (开火 / 开镜 / 跳跃 / 闪避 / 装弹); the small bar and the marker keep one glyph in
 * Chinese; a short word in English. Never a key name: a phone has no F.
 */
export const TOUCH_LABEL: Readonly<Record<TouchKey, readonly [string, string]>> = {
  fire: ['开火', 'Fire'],
  ads: ['开镜', 'Aim'],
  jump: ['跳跃', 'Jump'],
  dodge: ['闪避', 'Roll'],
  reload: ['装弹', 'Reload'],
  swap: ['切枪', 'Swap'],
  interact: ['互动', 'Use'],
  mark: ['标', 'Mark'],
  wheel: ['令', 'Call'],
  chat: ['聊', 'Chat'],
  map: ['图', 'Map'],
  score: ['战', 'Score'],
  menu: ['☰', '☰'],
};

export function touchLabel(key: TouchKey, lang: Lang): string {
  const l = TOUCH_LABEL[key];
  return lang === 'en' ? l[1] : l[0];
}

/** What the touch interact button does right now (the HUD's F prompt), null: nothing in reach. */
export type InteractKind = 'revive' | 'recall' | 'airdrop' | 'crate' | 'pickup' | 'full' | 'selfRevive' | 'pull' | 'drum' | 'gong' | 'play' | 'gate';

const INTERACT_LABEL: Readonly<Record<InteractKind, readonly [string, string]>> = {
  pickup: ['拾取', 'Take'],
  full: ['替换', 'Swap'],
  crate: ['打开', 'Open'],
  airdrop: ['打开', 'Open'],
  revive: ['救援', 'Revive'],
  recall: ['招魂', 'Recall'],
  // downed: the button calls for a 桃 (「需要桃！」; the card slot drinks the Wine)
  selfRevive: ['呼救', 'Help'],
  // the map's things (sim/react): 草船借箭, 借东风, 鸣金 …
  pull: ['拔箭', 'Pull'],
  drum: ['擂鼓', 'Drum'],
  gong: ['敲锣', 'Gong'],
  play: ['抚琴', 'Play'],
  gate: ['开门', 'Gate'],
};

/** The button's word for a thing of the map. */
export const thingInteract = (type: string): InteractKind => (type === 'altar' ? 'drum' : type === 'gong' ? 'gong' : type === 'qin' ? 'play' : type === 'gate' ? 'gate' : 'pull');

/** The touch interact button's label: what a tap does now (拾取 / 打开 / 救援 …), else 「互动」. */
export function interactLabel(kind: InteractKind | null | undefined, lang: Lang): string {
  const l = kind ? INTERACT_LABEL[kind] : null;
  return l ? (lang === 'en' ? l[1] : l[0]) : touchLabel('interact', lang);
}
