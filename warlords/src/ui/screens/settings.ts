// Settings modal: language, name, controls, graphics, audio, network
// (explains 公共P2P vs 局域网/自建服务器 and `npm run server`).
import { DEFAULT_SETTINGS, QUALITIES, defaultQuality, settings, type Lang, type UserSettings } from '../../game/settings';
import type { Screen, SettingsTab, UiCtx } from '../ctx';
import { Bag, h } from '../dom';
import { getLang, t, tx } from '../i18n';
import { button, field, nameFieldModel, segmented, slider, tabs, textInput, toggle } from '../widgets';
import { requestGyroPermission, shouldUseTouch } from '../touch';
import { openTouchEditor, type TouchEditor } from '../touchEditor';
import { choiceChosen, choicePatch, defaultChoice, markModeChosen, relayAddressPatch, type ConnChoice } from '../invite';
import { officialServer } from '../../net/official';
import { gpuShortName, isMac, qualityName } from '../perfcheck';
import { macNotesBox } from './help';
import { createAboutBox } from '../desktopUpdate';

/** localhost, 127/8, 10/8, 172.16/12, 192.168/16, 169.254/16, ::1, fc00::/7, *.local: nobody has a TLS certificate there */
export function isPrivateHost(host: string): boolean {
  const h = host.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return false;
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h === '::1') return true;
  if (/^f[cd][0-9a-f]{2}:/.test(h)) return true;
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
}

/** Reset every setting but the player's name and language (and the GPU benchmark: a measurement, not a choice — 自动 uses it again). */
export function resetSettings(current: UserSettings): UserSettings {
  return { ...structuredClone(DEFAULT_SETTINGS), quality: defaultQuality(), playerName: current.playerName, lang: current.lang, gpuBench: current.gpuBench };
}

const pct = (v: number): string => `${Math.round(v * 100)}%`;
const mul = (v: number): string => `${v.toFixed(2)}×`;

export function createSettingsPanel(ctx: UiCtx, initialTab: SettingsTab, onClose: () => void): Screen {
  const bag = new Bag();
  let tab: SettingsTab = initialTab;
  const back = h('div', { class: 'sg-modal-back sg-settings-back', role: 'dialog', aria: { modal: 'true', label: t('settings.title') }, data: { screen: 'settings' } });
  const body = h('div', { class: 'set-body' });
  const sheet = h('div', { class: 'sg-modal sg-settings sg-panel sg-corners', tabindex: -1 });
  back.appendChild(sheet);

  const upd = (patch: Partial<UserSettings>): void => settings.update(patch);
  // the lobby name is sent once the edit is committed (blur / Enter / closing the
  // panel), not on every keystroke: each setName is a network message + lobby rebroadcast
  let sentName = settings.get().playerName.trim();
  const commitName = (): void => {
    const name = settings.get().playerName.trim().slice(0, 16);
    if (!name || name === sentName) return;
    sentName = name;
    const s = ctx.session;
    if (s && s.phase === 'lobby') s.setName(name);
  };
  const net = (patch: Partial<UserSettings['net']>): void => settings.update({ net: { ...settings.get().net, ...patch } });

  const nameInput = (): HTMLInputElement => {
    // a generated 无名N is the placeholder ("Nameless 885" in English), not a value to edit
    const m = nameFieldModel(settings.get().playerName, getLang(), t('title.namePh'));
    const input = textInput(m.value, (v) => upd({ playerName: m.toStored(v) }), { maxlength: 16, placeholder: m.placeholder, label: t('settings.name') });
    input.addEventListener('change', commitName);
    return input;
  };

  const general = (): HTMLElement[] => {
    const st = settings.get();
    return [
      field(t('settings.language'), segmented([
        { value: 'zh' as Lang, label: '中文' },
        { value: 'en' as Lang, label: 'English' },
      ], st.lang, (v) => upd({ lang: v }), { name: t('settings.language') })),
      field(t('settings.name'), nameInput()),
      // 版本 · build N — 已是最新 / 有新版本 · 下载 / 重启并更新 (desktop app); 网页版 refreshes itself
      field(t('settings.about'), about()),
    ];
  };

  let aboutBox: { el: HTMLElement; dispose(): void } | null = null;
  const about = (): HTMLElement => {
    aboutBox?.dispose();
    aboutBox = createAboutBox(ctx.version ?? '');
    return aboutBox.el;
  };
  bag.add(() => aboutBox?.dispose());

  const controls = (): HTMLElement[] => {
    const st = settings.get();
    const all = [
      field(t('settings.mouse'), slider(st.mouseSensitivity, 0.2, 3, 0.05, (v) => upd({ mouseSensitivity: v }), mul, t('settings.mouse'))),
      field(t('settings.ads'), slider(st.adsSensitivity, 0.5, 1.5, 0.05, (v) => upd({ adsSensitivity: v }), mul, t('settings.ads')),
        tx('相对倍镜换算：1.00× 时，任何倍镜下鼠标移动同样距离，准星扫过的画面比例都与腰射相同（4 倍镜自动约 0.22 倍速）。',
          'Relative to the zoom: at 1.00× the reticle sweeps the same share of the picture per mouse inch through every sight as at the hip (a 4× scope turns at about 0.22×).')),
      field(tx('开镜换算系数', 'ADS coefficient'), segmented([
        { value: 0, label: tx('准星处 (0)', 'At crosshair (0)') },
        { value: 1.33, label: tx('4:3 边缘 (1.33)', '4:3 edge (1.33)') },
      ], st.adsCoef >= 0.5 ? 1.33 : 0, (v) => upd({ adsCoef: v }), { name: tx('开镜换算系数', 'ADS coefficient') }),
        tx('0：准星附近的转动与腰射一致（默认）；1.33：在 4:3 画面边缘处一致，高倍镜略快。', '0: turns match near the crosshair (default); 1.33: they match at the edge of a 4:3 box — high zoom a little faster.')),
      field(t('settings.invertY'), toggle(st.invertY, (v) => upd({ invertY: v }), t('settings.invertY'))),
      field(tx('视角', 'View'), segmented([
        { value: 'auto' as const, label: t('common.auto') },
        { value: 'first' as const, label: tx('第一人称', 'First person') },
        { value: 'third' as const, label: tx('第三人称', 'Third person') },
      ], st.cameraView, (v) => upd({ cameraView: v }), { name: tx('视角', 'View') }),
      tx('“自动”：键鼠第一人称，触屏第三人称。对局中按 H 切换。', '“Auto”: first person with mouse + keyboard, third person on touch. H switches in a match.')),
      field(t('settings.touch'), segmented([
        { value: 'auto' as const, label: t('common.auto') },
        { value: 'on' as const, label: t('common.on') },
        { value: 'off' as const, label: t('common.off') },
      ], st.touchControls, (v) => upd({ touchControls: v }), { name: t('settings.touch') }),
      tx('“自动”会在触屏设备上显示虚拟摇杆与按钮。', '“Auto” shows the virtual stick and buttons on touch devices.')),
      ...touchFields(st),
      // a Mac: the trackpad, ⌥ for 闪避, the ⌘ / fn keys
      isMac() ? macNotesBox('settings') : null,
    ].filter((x): x is HTMLElement => !!x);
    if (!shouldUseTouch(st.touchControls)) return all;
    // a phone: its own controls first, the mouse's below them
    const from = all.findIndex((x) => x.dataset.sec === 'touch');
    return [...all.slice(from), ...all.slice(0, from)];
  };

  /** 自定义按键, open over the panel */
  let editor: TouchEditor | null = null;
  bag.add(() => editor?.dispose());

  /** One tap sets every touch sensitivity; the sliders under it fine-tune. */
  const TOUCH_PRESETS: Readonly<Record<'low' | 'mid' | 'high', Partial<UserSettings>>> = {
    low: { touchLook: 0.75, touchAds: 0.9, touchAds2: 0.85, touchAds4: 0.8, touchFire: 0.9, touchFree: 1 },
    mid: { touchLook: 1, touchAds: 1, touchAds2: 1, touchAds4: 1, touchFire: 1, touchFree: 1 },
    high: { touchLook: 1.4, touchAds: 1.1, touchAds2: 1.1, touchAds4: 1.1, touchFire: 1.1, touchFree: 1 },
  };
  const presetOf = (st: UserSettings): 'low' | 'mid' | 'high' | 'own' =>
    (Object.keys(TOUCH_PRESETS) as ('low' | 'mid' | 'high')[]).find((k) => Object.entries(TOUCH_PRESETS[k]).every(([f, v]) => st[f as keyof UserSettings] === v)) ?? 'own';

  /** Touch: how the stick and buttons behave, where they sit, the sensitivities by sight, the gyro. */
  const touchFields = (st: UserSettings): HTMLElement[] => {
    const sens = (label: string, key: 'touchLook' | 'touchAds' | 'touchAds2' | 'touchAds4' | 'touchFire' | 'touchFree', min: number, max: number, hint?: string): HTMLElement =>
      field(label, slider(st[key], min, max, 0.05, (v) => upd({ [key]: v }), mul, label), hint);
    return [
      h('h3', { class: 'sg-h3 set-sub', data: { sec: 'touch' } }, tx('触屏操作', 'Touch controls')),
      field(tx('操作方式', 'Scheme'), segmented([
        { value: 1 as const, label: tx('摇杆浮动', 'Floating stick') },
        { value: 2 as const, label: tx('开火跟手', 'Fire follows') },
        { value: 3 as const, label: tx('全部固定', 'All fixed') },
      ], st.touchScheme, (v) => upd({ touchScheme: v }), { name: tx('操作方式', 'Scheme') }),
      tx('摇杆浮动：左下按哪里，摇杆就在哪里。开火跟手：摇杆固定，按住右手开火键拖动时按键跟着手指。全部固定：两个都不动。', 'Floating stick: it appears under your thumb. Fire follows: fixed stick, the right fire button rides along with your thumb. All fixed: neither moves.')),
      field(tx('按键布局', 'Button layout'), button(tx('自定义按键', 'Edit layout'), () => {
        editor?.dispose();
        editor = openTouchEditor(back.parentElement ?? document.body, () => {
          editor = null;
          renderBody();
        });
      }, { cls: 'small gold set-layout' }),
      tx('拖动每个按键换位置，调大小和透明度，可存三套。', 'Drag every button where you want it, set its size and opacity; three sets.')),
      field(tx('开镜方式', 'Aim button'), segmented([
        { value: 'tap' as const, label: tx('点按', 'Tap') },
        { value: 'hold' as const, label: tx('长按', 'Hold') },
        { value: 'mixed' as const, label: tx('混合', 'Mixed') },
      ], st.touchAdsMode, (v) => upd({ touchAdsMode: v }), { name: tx('开镜方式', 'Aim button') }),
      tx('混合：点一下保持开镜，按住则松手收镜。', 'Mixed: a tap keeps the sights up, a long press lowers them on release.')),
      field(tx('左手开火键', 'Left fire button'), segmented([
        { value: 'always' as const, label: tx('一直显示', 'Always') },
        { value: 'ads' as const, label: tx('开镜时', 'While aimed') },
        { value: 'off' as const, label: t('common.off') },
      ], st.touchLeftFire, (v) => upd({ touchLeftFire: v }), { name: tx('左手开火键', 'Left fire button') })),
      field(tx('按住开镜、松开射击', 'Hold to aim, release to fire'), toggle(st.touchFireRelease, (v) => upd({ touchFireRelease: v }), tx('按住开镜、松开射击', 'Hold to aim, release to fire')),
        tx('狙击枪 / 弓 / 射手步枪：按住开火键抬起瞄准，松开时射出。', 'Sniper / bows / DMRs: holding fire raises the sights, letting go shoots.')),
      field(tx('辅助瞄准', 'Aim assist'), segmented([
        { value: 'off' as const, label: t('common.off') },
        { value: 'low' as const, label: tx('弱', 'Low') },
        { value: 'standard' as const, label: tx('标准', 'Standard') },
      ], st.aimAssist, (v) => upd({ aimAssist: v }), { name: tx('辅助瞄准', 'Aim assist') }),
      tx('仅触屏：准星扫到敌人身上时转动放慢，只减速，不会自己动准星，也不会换目标或吸附子弹。鼠标永不生效。',
        'Touch only: the look slows while the crosshair is on a target. It never moves the crosshair by itself, changes target or bends a shot. Never with a mouse.')),
      field(tx('触屏灵敏度', 'Touch sensitivity'), segmented([
        { value: 'low' as const, label: tx('低', 'Low') },
        { value: 'mid' as const, label: tx('中', 'Medium') },
        { value: 'high' as const, label: tx('高', 'High') },
        { value: 'own' as const, label: tx('自定义', 'Custom') },
      ], presetOf(st), (v) => {
        if (v !== 'own') upd(TOUCH_PRESETS[v]);
        renderBody();
      }, { name: tx('触屏灵敏度', 'Touch sensitivity') })),
      field(tx('转身加速', 'Fast flicks'), toggle(st.touchAccel, (v) => upd({ touchAccel: v }), tx('转身加速', 'Fast flicks')), tx('慢慢滑时精细瞄准，快速一甩转得更多。', 'A slow drag aims finely; a quick flick turns further.')),
      sens(tx('镜头 · 不开镜', 'Look, not aiming'), 'touchLook', 0.3, 3),
      sens(tx('镜头 · 机瞄 / 红点', 'Look, iron / red dot'), 'touchAds', 0.3, 2),
      sens(tx('镜头 · 2–3 倍', 'Look, 2–3×'), 'touchAds2', 0.3, 2),
      sens(tx('镜头 · 4 倍以上', 'Look, 4× and up'), 'touchAds4', 0.3, 2, tx('开镜的三项都相对倍镜换算：1.00× 时准星扫过的画面比例与不开镜相同。', 'The three aiming ones are relative to the zoom: at 1.00× the reticle sweeps the same share of the picture as unaimed.')),
      sens(tx('开火时镜头', 'Look while firing'), 'touchFire', 0.3, 2, tx('压枪手感：按住开火时再乘上这个倍数。', 'Recoil control: multiplies the look while fire is held.')),
      sens(tx('自由视角', 'Free look'), 'touchFree', 0.3, 3),
      field(tx('陀螺仪瞄准', 'Gyro aiming'), segmented([
        { value: 'off' as const, label: t('common.off') },
        { value: 'scoped' as const, label: tx('开镜时', 'While aimed') },
        { value: 'always' as const, label: tx('始终', 'Always') },
      ], st.gyro, (v) => {
        upd({ gyro: v });
        // iOS asks for motion access on a user gesture: this tap is one. No access → back to 关闭, and say so
        if (v === 'off') return;
        void requestGyroPermission().then((ok) => {
          if (ok) return;
          upd({ gyro: 'off' });
          renderBody();
          body.querySelector('.gyro-no')?.classList.remove('sg-hidden');
        });
      }, { name: tx('陀螺仪瞄准', 'Gyro aiming') }),
      tx('转动手机微调准星（开镜时按倍镜换算）。', 'Turn the phone to fine-tune the aim (scaled with the zoom while aimed).')),
      h('p', { class: 'gyro-no sg-hidden', role: 'status' }, tx('没有拿到陀螺仪权限，已关掉。在 Safari 里直接打开游戏，弹窗点「允许」。', 'No access to the gyro, so it is off. Open the game itself in Safari and tap Allow.')),
      field(tx('陀螺仪灵敏度', 'Gyro sensitivity'), slider(st.gyroGain, 0.5, 4, 0.1, (v) => upd({ gyroGain: v }), mul, tx('陀螺仪灵敏度', 'Gyro sensitivity'))),
    ];
  };

  const graphics = (): HTMLElement[] => {
    const st = settings.get();
    // 自动（当前：高清）: the tier follows this machine (GPU benchmark, 自动调节画质); a tier below it is the player's pick
    const tuning = ctx.autoTuning?.() ?? false;
    const auto = h('button', { type: 'button', class: 'q-auto', aria: { pressed: st.qualityAuto }, data: { value: 'auto' } },
      tuning ? tx('自动（检测中…）', 'Auto (checking…)') : tx(`自动（当前：${qualityName(st.quality)}）`, `Auto (now: ${qualityName(st.quality)})`));
    auto.addEventListener('click', () => {
      if (settings.get().qualityAuto) return;
      if (ctx.setQualityAuto) ctx.setQualityAuto();
      else upd({ qualityAuto: true });
    });
    const tiers = segmented(QUALITIES.map((q) => ({ value: q, label: t(`settings.quality.${q}`) })), st.quality, (v) => upd({ quality: v, qualityAuto: false }), { name: t('settings.quality') });
    tiers.classList.toggle('auto', st.qualityAuto);
    return [
      field(t('settings.fov'), slider(st.fov, 60, 100, 1, (v) => upd({ fov: v }), (v) => `${v}°`, t('settings.fov'))),
      field(tx('画面晃动', 'Camera motion'), slider(st.cameraMotion, 0, 1, 0.05, (v) => upd({ cameraMotion: v }), pct, tx('画面晃动', 'Camera motion')),
        tx('爆炸震动、落地下沉、闪避倾斜、疾跑视野。容易晕就调低。', 'Blast shake, landing dip, dodge lean and the wider view of a sprint. Turn it down if it makes you dizzy.')),
      field(t('settings.quality'), h('div', { class: 'set-quality' }, auto, tiers),
        st.qualityAuto
          ? tx('自动：按显卡测速选择画质和渲染比例（换显卡会重新测）。', 'Auto: picked from a quick benchmark of your graphics card — quality and render scale (measured again on a new GPU).')
          : tx('集成显卡或手机选“流畅”；很卡或没有独立显卡（软件渲染）选“极速”。', 'Pick “Low” on integrated GPUs and phones; “Lowest” when it still stutters (no GPU / software rendering).')),
      field(tx('自动调节画质', 'Auto-adjust quality'), toggle(st.autoAdjust, (v) => upd({ autoAdjust: v }), tx('自动调节画质', 'Auto-adjust quality')),
        st.qualityAuto
          ? tx('对局中持续卡顿（低于 28 帧；高清 / 极致低于 50 帧）时先降分辨率、再降一档画质；很流畅时在暂停或下一局提高一档。', 'In a match that keeps lagging (under 28 fps; High / Ultra under 50): resolution first, then one tier down; with lots of headroom one tier up at a pause or the next match.')
          : tx('对局中持续卡顿（低于 28 帧；高清 / 极致低于 50 帧）时先降分辨率、再降一档画质。', 'In a match that keeps lagging (under 28 fps; High / Ultra under 50): resolution first, then one tier down.')),
      field(t('settings.fps'), toggle(st.showFps, (v) => upd({ showFps: v }), t('settings.fps')),
        tx('对局中按 F3 也可开关：帧率、帧时间、绘制调用、渲染比例、画质与显卡。', 'F3 toggles it in a match: frame rate and time, draw calls, render scale, tier and GPU.')),
      gpuLine(),
    ];
  };

  /** 显卡：<renderer> — which GPU the browser draws with (a software renderer is flagged). */
  const gpuLine = (): HTMLElement => {
    const { renderer, software } = ctx.gpu;
    return h('div', { class: `set-gpu${software ? ' soft' : ''}`, title: renderer },
      ctx.openPerfCheck ? button(tx('性能体检', 'Performance check'), () => ctx.openPerfCheck?.(), { cls: 'small gold pc-open' }) : null,
      h('span', { class: 'lbl' }, tx('显卡：', 'GPU: ')),
      h('b', null, gpuShortName(renderer) || tx('未知', 'unknown')),
      software ? h('span', { class: 'warn' }, tx('（软件渲染：浏览器没有使用显卡）', ' (software rendering: the browser is not using the GPU)')) : null,
      renderer ? h('code', null, renderer) : null,
    );
  };

  const audio = (): HTMLElement[] => {
    const st = settings.get();
    return [
      field(t('settings.master'), slider(st.masterVolume, 0, 1, 0.01, (v) => upd({ masterVolume: v }), pct, t('settings.master'))),
      field(t('settings.music'), slider(st.musicVolume, 0, 1, 0.01, (v) => upd({ musicVolume: v }), pct, t('settings.music'))),
      field(tx('配乐', 'Soundtrack'), segmented([
        { value: 'noname' as const, label: tx('无名杀', 'Noname') },
        { value: 'original' as const, label: tx('原创国风', 'Original') },
      ], st.musicSource === 'original' ? 'original' : 'noname', (v) => upd({ musicSource: v }), { name: tx('配乐', 'Soundtrack') }),
        tx('「无名杀」曲目在线加载自开源项目 无名杀（github.com/libnoname/noname），版权归原作者；加载不到时自动改用原创国风配乐。',
          'The Noname tracks stream from the open-source project 无名杀 (github.com/libnoname/noname), rights with their authors; if they can’t load, the original score plays instead.')),
      field(t('settings.sfx'), slider(st.sfxVolume, 0, 1, 0.01, (v) => upd({ sfxVolume: v }), pct, t('settings.sfx'))),
      field(t('settings.voice'), toggle(st.voiceLines, (v) => upd({ voiceLines: v }), t('settings.voice'))),
    ];
  };

  const network = (): HTMLElement[] => {
    const n = settings.get().net;
    const official = officialServer();
    return [
      h('div', { class: 'net-explain' },
        h('div', { class: 'opt' },
          h('h3', { class: 'sg-h3' }, t('online.peer')),
          h('p', null, tx(
            '通过 PeerJS 公共信令服务器建立 WebRTC 点对点连接，无需自己架服务器。房主的电脑就是主机。若公共服务器访问缓慢或被屏蔽，可在下方填写自建的 PeerJS 服务器。',
            'Uses the public PeerJS signalling cloud to set up direct WebRTC connections — no server of your own. The host’s machine runs the game. If the public cloud is slow or blocked, point it at your own PeerJS server below.',
          )),
        ),
        h('div', { class: 'opt' },
          h('h3', { class: 'sg-h3' }, t('online.ws')),
          h('p', null, tx(
            '局域网 / 自建服务器：在任意一台电脑的 warlords 目录运行 ',
            'LAN / self-hosted: on any machine, run ',
          ), h('code', null, 'npm run server'), tx(
            '（默认端口 8787），然后把地址填为 ws://<该电脑IP>:8787/ws。该服务器同时提供 PeerJS 信令（路径 /peerjs），可填入下方的 PeerJS 设置。',
            ' inside the warlords folder (port 8787 by default), then set the address to ws://<that-machine-IP>:8787/ws. The same server also hosts PeerJS signalling (path /peerjs) for the PeerJS fields below.',
          )),
        ),
      ),
      field(t('settings.netMode'), segmented<ConnChoice>([
        ...(official ? [{ value: 'official' as const, label: t('online.official') }] : []),
        { value: 'peer' as const, label: t('online.peer') },
        { value: 'ws' as const, label: official ? t('online.own') : t('online.ws') },
      // what online play would use now — a fresh profile: 官方服务器（推荐）, not the stored P2P default
      ], defaultChoice({ mode: n.mode, wsUrl: n.wsUrl, chosen: choiceChosen() }), (v) => {
        markModeChosen();
        net(choicePatch(v, settings.get().net));
        renderBody();
      }, { name: t('settings.netMode') })),
      field(t('settings.wsUrl'), textInput(n.wsUrl, (v) => net(relayAddressPatch(v, settings.get().net)), { placeholder: t('settings.wsUrlPh'), label: t('settings.wsUrl') })),
      field(t('settings.peerHost'), (() => {
        const input = textInput(n.peerHost, (v) => net({ peerHost: v.trim() }), { placeholder: t('settings.peerHostPh'), label: t('settings.peerHost') });
        // a LAN / localhost signalling server has no TLS certificate: HTTPS/WSS off by itself
        input.addEventListener('change', () => {
          if (isPrivateHost(input.value) && settings.get().net.peerSecure) {
            net({ peerSecure: false });
            renderBody();
          }
        });
        return input;
      })(), tx('局域网 / 本机地址会自动关闭 HTTPS/WSS。', 'LAN / localhost addresses switch HTTPS/WSS off automatically.')),
      field(t('settings.peerPort'), textInput(String(n.peerPort), (v) => {
        const port = Number.parseInt(v, 10);
        if (Number.isFinite(port) && port > 0 && port < 65536) net({ peerPort: port });
      }, { type: 'number', label: t('settings.peerPort') })),
      field(t('settings.peerPath'), textInput(n.peerPath, (v) => net({ peerPath: v.trim() || '/' }), { label: t('settings.peerPath') })),
      field(t('settings.peerSecure'), toggle(n.peerSecure, (v) => net({ peerSecure: v }), t('settings.peerSecure'))),
      field(t('settings.turn'), textInput(n.turnUrl, (v) => net({ turnUrl: v.trim() }), { placeholder: 'turn:example.com:3478', label: t('settings.turn') }),
        tx('严格 NAT（如部分校园网、4G）下直连失败时才需要。', 'Only needed when direct connections fail behind strict NATs (some campus / mobile networks).')),
      field(t('settings.turnUser'), textInput(n.turnUser, (v) => net({ turnUser: v }), { label: t('settings.turnUser') })),
      field(t('settings.turnPass'), textInput(n.turnPass, (v) => net({ turnPass: v }), { type: 'password', label: t('settings.turnPass') })),
      h('div', { class: 'row-actions' }, button(t('settings.resetNet'), () => {
        settings.update({ net: structuredClone(DEFAULT_SETTINGS.net) });
        renderBody();
      }, { cls: 'small dark' })),
    ];
  };

  const SECTIONS: Record<SettingsTab, () => HTMLElement[]> = { general, controls, graphics, audio, network };

  const renderBody = (): void => {
    body.replaceChildren(...SECTIONS[tab]());
  };

  // 画质 moves by itself (the GPU benchmark finished, 自动调节画质, 自动 turned on): the graphics tab follows
  const qualityKey = (st: UserSettings): string => `${st.quality}|${st.qualityAuto}|${st.autoAdjust}|${st.gpuBench?.at ?? 0}`;
  let lastQuality = qualityKey(settings.get());
  bag.add(
    settings.subscribe((st) => {
      const k = qualityKey(st);
      if (k === lastQuality) return;
      lastQuality = k;
      if (tab === 'graphics') renderBody();
    }),
  );

  // PLATFORM-4: a quality switch made mid-match applies in stages — 「应用中…」 in the heading meanwhile
  let applying = false;
  const applyingBadge = h('span', { class: 'set-applying sg-hidden', role: 'status' });
  const showApplying = (): void => {
    applyingBadge.textContent = t('settings.applying');
    applyingBadge.classList.toggle('sg-hidden', !applying);
  };
  const offApplying = ctx.qualityApplying?.((on) => {
    applying = on;
    showApplying();
  });
  if (offApplying) bag.add(offApplying);

  const build = (): void => {
    const ids: SettingsTab[] = ['general', 'controls', 'graphics', 'audio', 'network'];
    showApplying();
    sheet.replaceChildren(
      h('header', { class: 'set-head' },
        h('h2', { class: 'sg-h2' }, t('settings.title')),
        applyingBadge,
        button('✕', onClose, { cls: 'icon small ghost', title: t('common.close'), sfx: 'back' }),
      ),
      tabs(ids.map((id) => ({ id, label: t(`settings.tab.${id}`) })), tab, (id) => {
        tab = id;
        renderBody();
      }),
      body,
      h('footer', { class: 'set-foot' },
        button(t('settings.reset'), () => {
          void ctx.confirm(tx('恢复全部默认设置？（名号与语言会保留）', 'Reset every setting to default? (your name and language are kept)')).then((yes) => {
            if (!yes) return;
            settings.update(resetSettings(settings.get()));
            // 自动 again: the stored benchmark's pick (or a new benchmark)
            ctx.setQualityAuto?.();
            build();
          });
        }, { cls: 'small dark' }),
        button(t('common.close'), onClose, { cls: 'gold', sfx: 'back' }),
      ),
    );
    renderBody();
  };

  bag.listen(back, 'pointerdown', (ev) => {
    if (ev.target === back) onClose();
  });
  build();
  return {
    el: back,
    relabel: build,
    dispose: () => {
      commitName();
      bag.dispose();
    },
  };
}
