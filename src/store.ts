import type {Reading} from './reading';
import {useSyncExternalStore} from 'react';
import {api, stream} from './api';
import type {Chat, Effort, Msg, Opts, Phase, Ref, Round, Run, Side, Status, Usage} from './types';

const KEY = 'glimmer-chat/v1';

export interface Jump {
  path: string;
  start: number;
  end: number;
  /** 同じ場所を続けて押しても反応させるための通し番号 */
  seq: number;
}

interface State {
  chats: Chat[];
  activeId: string;
  recentRoots: string[];
  mode: 'system' | 'light' | 'dark';
  /** 配色の名前。古い保存データには無い */
  skin?: string;
  /** 変えた項目だけが入る */
  reading?: Partial<Reading>;
  /** 文脈がこの割合を超えたら自動で圧縮する。0 なら自動ではしない */
  compactAt?: number;
  panels: {code: boolean; side: boolean; /** 左の一覧。初版の保存データには無い */ nav?: boolean};
  /** ここから下は保存しない */
  runs: Record<string, Run>;
  drafts: Record<string, Ref[]>;
  status: Status | null;
  jump: Jump | null;
  toast: string | null;
  usage: Record<string, Usage>;
}

/** 回答の選択範囲を引用したときの目印 */
export const QUOTE = 'selection';

/** フォルダがあるときは道具を使うための推論が要るので、none は low として送られる。 */
export const effectiveEffort = (root: string, effort: Effort): Effort => (root && effort === 'none' ? 'low' : effort);

const uid = () => crypto.randomUUID();
const defaultOpts: Opts = {lang: 'ja', effort: 'none'};

function newChat(from?: Chat): Chat {
  return {
    id: uid(),
    title: 'New chat',
    at: Date.now(),
    root: from?.root ?? '',
    messages: [],
    dropped: [],
    sides: [],
    activeSide: null,
    openFiles: [],
    activeFile: null,
    opts: from?.opts ?? defaultOpts,
  };
}

/** 圧縮の途中で終了したときの、書きかけの要約を除く。 */
const settled = (m: Msg) => m.role !== 'compact' || !!m.compact?.done;

/** 初版で保存した会話も開けるように、足りない項目を補う。 */
function upgrade(c: Chat): Chat {
  const {lang, effort} = c.opts;
  const relabel = (m: Msg): Msg => ({...m, refs: m.refs?.map(r => (r.label === '回答の一部' ? {...r, label: QUOTE} : r))});
  return {
    ...c,
    title: c.title === '新しいチャット' ? 'New chat' : c.title,
    messages: c.messages.filter(settled).map(relabel),
    opts: {lang, effort},
    dropped: c.dropped ?? [],
    sides: c.sides.map(s => ({...s, messages: s.messages.filter(settled).map(relabel), dropped: s.dropped ?? []})),
  };
}

function load(): State {
  const runtime = {runs: {}, drafts: {}, status: null, jump: null, toast: null, usage: {}};
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (saved?.chats?.length) return {...saved, chats: saved.chats.map(upgrade), ...runtime};
  } catch {
    // 壊れた保存データは使わず、新しく始める
  }
  const chat = newChat();
  return {chats: [chat], activeId: chat.id, recentRoots: [], mode: 'system', panels: {code: false, side: false}, ...runtime};
}

let state = load();
const listeners = new Set<() => void>();
let saveTimer: number | undefined;

function save() {
  saveTimer = undefined;
  const {chats, activeId, recentRoots, mode, skin, reading, compactAt, panels} = state;
  try {
    localStorage.setItem(KEY, JSON.stringify({chats, activeId, recentRoots, mode, skin, reading, compactAt, panels}));
  } catch {
    if (!state.toast) set({toast: 'History storage is full. Delete some old chats.'});
  }
}

export function set(patch: Partial<State>) {
  state = {...state, ...patch};
  listeners.forEach(fn => fn());
  saveTimer ??= window.setTimeout(save, 400);
}
window.addEventListener('pagehide', save);

export function useStore<T>(select: (s: State) => T): T {
  return useSyncExternalStore(
    fn => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => select(state),
  );
}

export const getState = () => state;
const chatOf = (id: string) => state.chats.find(c => c.id === id);
export const useChat = () => useStore(s => s.chats.find(c => c.id === s.activeId) ?? s.chats[0]);

export function updateChat(id: string, patch: Partial<Chat> | ((c: Chat) => Partial<Chat>)) {
  set({chats: state.chats.map(c => (c.id === id ? {...c, ...(typeof patch === 'function' ? patch(c) : patch)} : c))});
}

export const runKey = (chatId: string, sideId: string | null) => `${chatId}:${sideId ?? 'main'}`;

export const toggleNav = () => set({panels: {...state.panels, nav: state.panels.nav === false}});

export const setReading = (patch: Partial<Reading>) => set({reading: {...state.reading, ...patch}});

export function notify(error: unknown) {
  set({toast: error instanceof Error ? error.message : String(error)});
}

// ---- チャットの作成・切り替え ------------------------------------------------
export function createChat(keepRoot = true) {
  const current = chatOf(state.activeId);
  if (current && current.messages.length === 0 && current.sides.length === 0) return;
  const chat = newChat(keepRoot ? current : undefined);
  set({chats: [chat, ...state.chats], activeId: chat.id});
  if (chat.root) api.warm(chat.root).catch(() => {});
}

export function deleteChat(id: string) {
  for (const [key, run] of Object.entries(state.runs)) if (key.startsWith(`${id}:`)) run.abort.abort();
  let chats = state.chats.filter(c => c.id !== id);
  if (!chats.length) chats = [newChat()];
  set({chats, activeId: state.activeId === id ? chats[0].id : state.activeId});
}

// ---- フォルダとファイル ------------------------------------------------------
export function openRoot(root: string) {
  const chat = chatOf(state.activeId)!;
  // root が空なら、フォルダを使わないふつうのチャット。
  // 会話の途中で対象を替えると、前に読んだ場所の意味が変わるので、新しいチャットにする
  if (chat.messages.length || chat.sides.length) {
    const next = {...newChat(chat), root};
    set({chats: [next, ...state.chats], activeId: next.id});
  } else {
    updateChat(chat.id, {root, openFiles: [], activeFile: null, dropped: []});
  }
  if (!root) return;
  set({
    recentRoots: [root, ...state.recentRoots.filter(r => r !== root)].slice(0, 10),
    panels: {...state.panels, code: true},
  });
  // 質問を書いているあいだに、フォルダの地図を先に読ませておく
  api.warm(root).catch(() => {});
}

export function openFile(path: string, start = 0, end = start) {
  const chat = chatOf(state.activeId)!;
  updateChat(chat.id, {
    activeFile: path,
    openFiles: chat.openFiles.includes(path) ? chat.openFiles : [...chat.openFiles, path].slice(-8),
  });
  set({
    panels: {...state.panels, code: true},
    jump: start ? {path, start, end, seq: (state.jump?.seq ?? 0) + 1} : null,
  });
}

export const displayPath = (chat: Chat, path: string) => (path.startsWith(`${chat.root}/`) ? path.slice(chat.root.length + 1) : path);

export function codeRef(chat: Chat, path: string, start: number, end: number, lines: string[]): Ref {
  const label = `${displayPath(chat, path)}:${start}${end > start ? `-${end}` : ''}`;
  return {label, text: lines.slice(start - 1, end).map((l, i) => `${start + i}| ${l}`).join('\n')};
}

/** `path`、`path:10-20`、関数名を、質問に添えるファイルに変える。 */
export async function fileRef(chat: Chat, spec: string): Promise<Ref> {
  const {path, start, end, total, cut} = await api.attach(chat.root, spec);
  const whole = start === 1 && end === total;
  return {id: uid(), label: whole ? path : `${path}:${start}-${end}`, file: {path, start, end, total, cut}};
}

export async function attach(chatId: string, spec: string) {
  const ref = await fileRef(chatOf(chatId)!, spec);
  const key = runKey(chatId, null);
  const refs = state.drafts[key] ?? [];
  if (!refs.some(r => r.label === ref.label)) setDraft(key, [...refs, ref]);
  return ref;
}

export interface Loaded {
  path: string;
  ids: string[];
  ranges: [number, number][];
  total: number;
}

/** いま文脈に入っているコードを、ファイルごとにまとめる。 */
export function loadedCode(messages: Msg[], dropped: string[]): Loaded[] {
  const out = new Map<string, Loaded>();
  const add = (id: string, f: {path?: string; start?: number; end?: number; total?: number}) => {
    if (dropped.includes(id) || !f.path || !f.start) return;
    const item = out.get(f.path) ?? {path: f.path, ids: [], ranges: [], total: f.total ?? 0};
    item.ids.push(id);
    item.ranges.push([f.start, f.end!]);
    out.set(f.path, item);
  };
  for (const m of messages) {
    for (const r of m.refs ?? []) if (r.file && r.id) add(r.id, r.file);
    for (const s of (m.rounds ?? []).flatMap(r => r.steps)) if (s.kind === 'read') add(s.id, s);
  }
  for (const item of out.values()) {
    const merged: [number, number][] = [];
    for (const [a, b] of item.ranges.sort((x, y) => x[0] - y[0])) {
      const last = merged.at(-1);
      if (last && a <= last[1] + 1) last[1] = Math.max(last[1], b);
      else merged.push([a, b]);
    }
    item.ranges = merged;
  }
  return [...out.values()];
}

export function setDraft(key: string, refs: Ref[]) {
  set({drafts: {...state.drafts, [key]: refs}});
}

// ---- サイドチャット ---------------------------------------------------------
export function startSide(chatId: string, refs: Ref[] = [], title?: string): string {
  const chat = chatOf(chatId)!;
  const empty = chat.sides.find(s => !s.messages.length);
  const side: Side = {
    id: empty?.id ?? uid(),
    title: title?.replace(/\$+[^$]*\$+/g, 'formula').replace(/\s+/g, ' ').trim().slice(0, 28) || `Side ${chat.sides.length + (empty ? 0 : 1)}`,
    forkAt: chat.messages.length,
    useMain: true,
    messages: [],
    dropped: [],
  };
  updateChat(chatId, {sides: [...chat.sides.filter(s => s.id !== side.id), side], activeSide: side.id});
  setDraft(runKey(chatId, side.id), refs);
  set({panels: {...state.panels, side: true}});
  return side.id;
}

export function updateSide(chatId: string, sideId: string, patch: Partial<Side> | ((s: Side) => Partial<Side>)) {
  updateChat(chatId, c => ({
    sides: c.sides.map(s => (s.id === sideId ? {...s, ...(typeof patch === 'function' ? patch(s) : patch)} : s)),
  }));
}

export function closeSide(chatId: string, sideId: string) {
  state.runs[runKey(chatId, sideId)]?.abort.abort();
  updateChat(chatId, c => {
    const sides = c.sides.filter(s => s.id !== sideId);
    return {sides, activeSide: c.activeSide === sideId ? (sides.at(-1)?.id ?? null) : c.activeSide};
  });
}

// ---- 送信 -----------------------------------------------------------------
const messagesOf = (chatId: string, sideId: string | null) => {
  const chat = chatOf(chatId);
  return (sideId ? chat?.sides.find(s => s.id === sideId)?.messages : chat?.messages) ?? [];
};

function patchMessages(chatId: string, sideId: string | null, fn: (m: Msg[]) => Msg[]) {
  if (sideId) updateSide(chatId, sideId, s => ({messages: fn(s.messages)}));
  else updateChat(chatId, c => ({messages: fn(c.messages)}));
}

export function addNote(chatId: string, sideId: string | null, content: string) {
  patchMessages(chatId, sideId, m => [...m, {id: uid(), role: 'note', content, at: Date.now()}]);
}

type Sent = Pick<Msg, 'content' | 'reasoning' | 'refs' | 'opts' | 'rounds' | 'viewing'> & {role: 'user' | 'assistant' | 'summary'; files?: string[]};

const lastCompact = (messages: Msg[]) => messages.findLastIndex(m => m.role === 'compact' && m.compact?.done);

/** いちばん新しい圧縮より後の発言。それより前に読んだコードは、もう文脈に無い。 */
export const afterCompact = (messages: Msg[]) => messages.slice(lastCompact(messages) + 1);

/** モデルへ送る履歴。圧縮した会話は、要約と、残した往復の本文だけになる。 */
function toHistory(messages: Msg[]): Sent[] {
  const at = lastCompact(messages);
  if (at < 0) return pairs(messages);
  const {content, compact} = messages[at];
  const kept = messages.slice(0, at).flatMap((m, i, all) => (compact!.keep.includes(m.id) ? [m, all.slice(i + 1).find(x => x.role === 'assistant')!] : []));
  return [
    {role: 'summary', content, files: compact!.files},
    ...pairs(kept).map(m => ({...m, rounds: undefined, reasoning: undefined, viewing: undefined, refs: m.refs?.filter(r => r.text)})),
    ...pairs(messages.slice(at + 1)),
  ];
}

/** 質問と回答の組。何も得られずに終わった往復は落とす。 */
function pairs(messages: Msg[]) {
  const out: Sent[] = [];
  const talk = messages.filter(m => m.role === 'user' || m.role === 'assistant');
  for (let i = 0; i + 1 < talk.length; i++) {
    const [user, answer] = [talk[i], talk[i + 1]];
    if (user.role !== 'user' || answer.role !== 'assistant' || !(answer.content || answer.rounds?.length)) continue;
    out.push({role: 'user', content: user.content, refs: user.refs, opts: user.opts, viewing: user.viewing});
    out.push({role: 'assistant', content: answer.content || '(interrupted)', reasoning: answer.reasoning, rounds: answer.rounds});
  }
  return out;
}

export function stop(chatId: string, sideId: string | null) {
  state.runs[runKey(chatId, sideId)]?.abort.abort();
}

/** 実行中のほかの回答を止めて、待っている回答を先に通す。 */
export function stopOthers(key: string) {
  for (const [other, run] of Object.entries(state.runs)) if (other !== key && run.phase !== 'queued') run.abort.abort();
}

export async function send(chatId: string, sideId: string | null, content: string, refs: Ref[], opts: Opts) {
  const key = runKey(chatId, sideId);
  if (state.runs[key]) return;
  const chat = chatOf(chatId)!;
  const side = sideId ? chat.sides.find(s => s.id === sideId)! : null;
  const before = messagesOf(chatId, sideId);
  const context = contextBody(chat, side);
  const viewing = chat.root && state.panels.code && chat.activeFile ? displayPath(chat, chat.activeFile) : undefined;
  const user: Msg = {id: uid(), role: 'user', content, refs: refs.length ? refs : undefined, opts, viewing, at: Date.now()};
  const answer: Msg = {id: uid(), role: 'assistant', content: '', at: Date.now()};
  patchMessages(chatId, sideId, m => [...m, user, answer]);
  if (!before.some(m => m.role === 'user')) {
    const title = content.replace(/`/g, '').replace(/\s+/g, ' ').trim().slice(0, 32);
    if (!sideId) updateChat(chatId, {title});
    else if (/^(サイド|Side) \d+$/.test(side!.title)) updateSide(chatId, sideId, {title});
  }
  updateChat(chatId, {at: Date.now()});

  const abort = new AbortController();
  const setRun = (phase: Phase, detail?: string) => {
    const since = state.runs[key]?.since ?? Date.now();
    set({runs: {...state.runs, [key]: {phase, detail, since, abort}}});
  };
  setRun('waiting');

  // トークンごとに再描画しないよう、1 フレームにまとめて反映する
  let text = '';
  let reasoning = '';
  let rounds: Round[] = [];
  let frame = 0;
  const patchAnswer = (patch: Partial<Msg>) =>
    patchMessages(chatId, sideId, m => m.map(x => (x.id === answer.id ? {...x, ...patch} : x)));
  const flush = () => {
    cancelAnimationFrame(frame);
    frame = 0;
    patchAnswer({content: text, reasoning: reasoning || undefined});
  };
  const schedule = () => {
    frame ||= requestAnimationFrame(flush);
  };

  let finished = false;
  let completed = false;
  try {
    await stream(
      '/api/chat',
      {...context, message: {role: 'user', content, refs, opts, viewing}},
      abort.signal,
      (name, data) => {
        if (name === 'queued') setRun('queued');
        else if (name === 'start') setRun(data.round ? 'reading' : 'waiting');
        else if (name === 'context') set({usage: {...state.usage, [key]: data}});
        else if (name === 'round') {
          // ここまでの文章は途中経過だったので、回答欄を空けて次を待つ
          rounds = [...rounds, data];
          text = reasoning = '';
          flush();
          patchAnswer({rounds});
        } else if (name === 'dropped') {
          if (sideId) updateSide(chatId, sideId, s => ({dropped: [...new Set([...s.dropped, ...data.ids])]}));
          else updateChat(chatId, c => ({dropped: [...new Set([...c.dropped, ...data.ids])]}));
        }
        else if (name === 'reasoning') {
          reasoning += data.text;
          if (state.runs[key]?.phase !== 'thinking') setRun('thinking');
          schedule();
        } else if (name === 'delta') {
          text += data.text;
          if (state.runs[key]?.phase !== 'writing') setRun('writing');
          schedule();
        } else if (name === 'done') {
          finished = completed = true;
          flush();
          patchAnswer({stats: {...data, effort: effectiveEffort(chat.root, opts.effort), rounds: rounds.length}});
        } else if (name === 'error') {
          finished = true;
          flush();
          patchAnswer({error: data.message});
        }
      },
    );
    if (!finished) {
      flush();
      patchAnswer({error: 'Connection lost'});
    }
  } catch (error) {
    flush();
    if (abort.signal.aborted) patchAnswer({stopped: true});
    else patchAnswer({error: error instanceof Error ? error.message : String(error)});
  } finally {
    const {[key]: _, ...runs} = state.runs;
    set({runs});
    const usage = await refreshUsage(chatId, sideId);
    const limit = state.compactAt ?? DEFAULT_COMPACT_AT;
    // 読み終えた文脈がキャッシュに残っているうちに、次の質問を書いているあいだに済ませる
    if (completed && limit && usage && usage.total > usage.limit * limit) void compact(chatId, sideId, {auto: true});
  }
}

// ---- コンパクション ----------------------------------------------------------
export const DEFAULT_COMPACT_AT = 0.7;
const KEEP_PAIRS = 2;
const KEEP_CHARS = 3000;
/** 要約に置き換わる分がこれより小さければ、圧縮しても得にならない */
const MIN_TOKENS = 3000;

/** それまでの会話をモデル自身に要約させ、以後は要約から続ける。画面の会話は消さない。 */
export async function compact(chatId: string, sideId: string | null, {auto = false, focus = ''} = {}) {
  const key = runKey(chatId, sideId);
  const usage = await refreshUsage(chatId, sideId);
  const chat = chatOf(chatId);
  const side = sideId ? chat?.sides.find(s => s.id === sideId) : null;
  if (!chat || side === undefined || state.runs[key]) return;
  const thread = threadOf(chat, side);
  if (!usage) return;

  // 直近の往復は本文のまま残す。最後の 1 往復は長くても残す
  const keep: string[] = [];
  let chars = 0;
  const answered = thread.filter((m, i) => m.role === 'user' && thread[i + 1]?.role === 'assistant' && thread[i + 1].content);
  for (const m of answered.toReversed().slice(0, KEEP_PAIRS)) {
    const size = m.content.length + thread[thread.indexOf(m) + 1].content.length;
    if (keep.length && chars + size > KEEP_CHARS) break;
    chars += size;
    keep.unshift(m.id);
  }
  if (usage.code + usage.messages - chars * 0.7 < MIN_TOKENS) {
    if (!auto) notify('Nothing worth compacting yet');
    return;
  }
  const files = [
    ...new Set([
      ...loadedCode(afterCompact(thread), []).map(l => `${l.path}:${l.ranges.map(r => r.join('-')).join(',')}`),
      ...(thread[lastCompact(thread)]?.compact?.files ?? []),
    ]),
  ].slice(0, 40);

  const mark: Msg = {id: uid(), role: 'compact', content: '', at: Date.now(), compact: {done: false, auto, keep, files, before: usage.total}};
  const patch = (p: Partial<Msg>) => patchMessages(chatId, sideId, m => m.map(x => (x.id === mark.id ? {...x, ...p} : x)));
  const abort = new AbortController();
  const since = Date.now();
  const setRun = (phase: Phase) => set({runs: {...state.runs, [key]: {phase, since, abort}}});
  const body = {...contextBody(chat, side), keep: keep.length, focus, lang: chat.opts.lang};
  patchMessages(chatId, sideId, m => [...m, mark]);
  setRun('compacting');
  let text = '';
  let done = false;
  try {
    await stream('/api/compact', body, abort.signal, (name, data) => {
      if (name === 'queued') setRun('queued');
      else if (name === 'start') setRun('compacting');
      else if (name === 'reset') text = '';
      else if (name === 'delta') patch({content: (text += data.text)});
      else if (name === 'error') throw new Error(data.message);
      else if (name === 'done') {
        done = true;
        patch({content: text.trim(), compact: {...mark.compact!, ...data, done: true}});
      }
    });
    if (!done) throw new Error('Connection lost while compacting. Nothing was changed.');
  } catch (error) {
    if (!done) patchMessages(chatId, sideId, m => m.filter(x => x.id !== mark.id));
    if (!abort.signal.aborted) notify(error);
  } finally {
    const {[key]: _, ...runs} = state.runs;
    set({runs});
  }
  const now = await refreshUsage(chatId, sideId);
  if (!done) return;
  patchMessages(chatId, sideId, m => m.map(x => (x.id === mark.id ? {...x, compact: {...x.compact!, after: now?.total}} : x)));
  const next = chatOf(chatId);
  const nextSide = sideId ? next?.sides.find(s => s.id === sideId) : null;
  // 先頭が変わったので、次の質問で待たないように読ませておく
  if (next && nextSide !== undefined) api.warm(next.root, contextBody(next, nextSide).history).catch(() => {});
}

/** 次に送るときの文脈の内訳を、モデルを使わずに見積もる。 */
export async function refreshUsage(chatId: string, sideId: string | null): Promise<Usage | undefined> {
  const chat = chatOf(chatId);
  const side = sideId ? chat?.sides.find(s => s.id === sideId) : null;
  const key = runKey(chatId, sideId);
  if (!chat || side === undefined || state.runs[key]) return;
  try {
    const usage = await api.context(contextBody(chat, side));
    if (!state.runs[key]) set({usage: {...state.usage, [key]: usage}});
    return usage;
  } catch {
    // フォルダが消えたときなど。ゲージは前の値のままにする
  }
}

/** その会話が踏まえる発言。サイドチャットは、分かれる前のメインから続く。 */
export const threadOf = (chat: Chat, side: Side | null) =>
  side ? [...(side.useMain ? chat.messages.slice(0, side.forkAt) : []), ...side.messages] : chat.messages;

const contextBody = (chat: Chat, side: Side | null) => ({
  root: chat.root,
  history: toHistory(threadOf(chat, side)),
  dropped: [...chat.dropped, ...(side?.dropped ?? [])],
});

// ---- glimmer サーバーの状態 --------------------------------------------------
export async function refreshStatus() {
  try {
    set({status: await api.status()});
  } catch {
    set({status: null});
  }
}
