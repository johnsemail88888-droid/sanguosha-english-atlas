// The context object every screen receives from the app shell.
import type { MatchSettings } from '../core/types';
import type { GameSession } from '../game/session';
import type { NetServerConfig } from '../game/settings';
import type { AppDeps, LoadProgress } from './app';
import type { PortraitCache, SfxName } from './widgets';
import type { LobbyChatLog } from './screens/lobby';
import type { InviteNotice } from './quickInvite';
import type { CreateIntent } from './versionFix';

export type ScreenId =
  | 'title'
  | 'single'
  | 'online'
  | 'lobby'
  | 'roles'
  | 'heroSelect'
  | 'loading'
  | 'match'
  | 'gameOver'
  | 'gallery'
  | 'help';

export type SettingsTab = 'general' | 'controls' | 'graphics' | 'audio' | 'network';

export interface Screen {
  readonly el: HTMLElement;
  dispose(): void;
  /** re-render text after a language change (screens without it are rebuilt) */
  relabel?(): void;
}

export interface UiCtx {
  readonly deps: AppDeps;
  /** the `.sg-root` element */
  readonly root: HTMLElement;
  readonly portraits: PortraitCache;
  readonly session: GameSession | null;
  readonly sessionKind: 'single' | 'online' | null;
  /** WebGL 2 probe at boot: without it no match can render (the title explains and blocks play) */
  readonly webgl: { ok: boolean; reason: string | null };
  /** the GPU the browser renders WebGL with ('' = unknown); `software`: hardware acceleration is off (the game crawls) */
  readonly gpu: { renderer: string; software: boolean };
  /** this build's version (the desktop app's: 0.1.<build>) — 设置 → 关于 */
  readonly version?: string;
  sfx(name: SfxName): void;
  toast(text: string, kind?: 'info' | 'error'): void;
  confirm(text: string, opts?: { ok?: string; cancel?: string; title?: string }): Promise<boolean>;
  alert(title: string, text: string): Promise<void>;
  openSettings(tab?: SettingsTab): void;
  /** navigate between non-session screens */
  go(screen: ScreenId): void;
  /** saved (or generated) player name */
  playerName(): string;
  /** create the local session, apply settings and start */
  startSingle(patch: Partial<MatchSettings>): void;
  /** 演武场·水战 (`practice`: alone with the fire, the boats and the bridge) */
  startRiver?(practice?: boolean): void;
  hostOnline(mode: 'peer' | 'ws'): Promise<void>;
  joinOnline(code: string, mode: 'peer' | 'ws'): Promise<void>;
  /**
   * 邀请朋友一起玩 (title): create a room in the default mode, copy its invite link (the
   * clipboard write starts inside this click) and land in the lobby with the link shown.
   */
  quickInvite?(): void;
  /** the online screen was opened by quickInvite(): host at once (consumed once) */
  takeQuickHost?(): boolean;
  /** ?create=1 (a version fix carried 创建房间 over): the connection its room is on, and whether it is created at once (consumed once) */
  pendingCreate?(): CreateIntent | null;
  /** the quickInvite() link of the current lobby and whether it was copied; `cb` now and on every change */
  inviteNotice?(cb: (n: InviteNotice | null) => void): () => void;
  /** 取消 the join in progress: the session it still produces is left at once */
  cancelJoin?(): void;
  /** leave the current session (and by default return to the title) */
  leaveSession(goTitle?: boolean): void;
  /** single player: go back to the lobby and immediately start again */
  playAgain(): void;
  /** the hero you picked this match (still known after the hero-select phase ends), if any */
  myHero(): string | null;
  /** room code from `?room=` (consumed once) */
  pendingRoom(): string | null;
  /**
   * Staged 3D loading progress of the current match view (null before the view
   * exists). `cb` is called right away and on every change.
   */
  loadProgress?(cb: (p: LoadProgress | null) => void): () => void;
  /**
   * A mid-match graphics-tier switch is being applied (PLATFORM-4: 「应用中…」). `cb` is called
   * right away and on every change; returns the unsubscribe.
   */
  qualityApplying?(cb: (on: boolean) => void): () => void;
  /** lobby chat history of the current online session (kept across matches) */
  chatLog?(): LobbyChatLog | null;
  /** how the current online session connects (invite links carry it) */
  connection?(): { mode: 'peer' | 'ws'; net: NetServerConfig } | null;
  /** open 性能体检 (is the GPU used, how fast, how to fix it) */
  openPerfCheck?(): void;
  /** probe the GPU again and run the 2 s benchmark (性能体检's 重新检测); ctx.gpu / the stored benchmark update, and on 自动 the tier */
  recheckGpu?(): Promise<void>;
  /** 设置 → 画质 → 自动 turned on: the benchmark's pick becomes the tier (the benchmark runs first when this GPU has none) */
  setQualityAuto?(): void;
  /** the GPU benchmark is running (设置 shows 「自动（检测中…）」) */
  autoTuning?(): boolean;
}
