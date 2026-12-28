export type Effort = 'none' | 'low' | 'medium' | 'high' | 'xhigh';

/** 1 発言ごとの切り替え。バックエンドが最後の発言にだけ反映するので、ファイルの KV は壊れない。 */
export interface Opts {
  lang: 'ja' | 'en';
  effort: Effort;
}

/** 発言に添えるもの。text は引用文、file はファイルの範囲（本文は送信時にバックエンドが読む）。 */
export interface Ref {
  label: string;
  text?: string;
  id?: string;
  file?: {path: string; start: number; end: number; total: number; cut?: boolean};
}

/** モデルがコードを調べた 1 手。本文は保存せず、送るたびにバックエンドが作り直す。 */
export interface Step {
  id: string;
  name: string;
  args: string;
  kind: 'read' | 'search' | 'list' | 'error';
  path?: string;
  start?: number;
  end?: number;
  total?: number;
  cut?: boolean;
  pattern?: string;
  hits?: number;
  error?: string;
}

export interface Round {
  text: string;
  reasoning: string;
  steps: Step[];
}

export interface Stats {
  promptTokens: number;
  cachedTokens: number;
  /** 最初の問い合わせ時点の量。KV の効きはこれで割る。 */
  firstPromptTokens: number;
  answerTokens: number;
  completionTokens: number;
  seconds: number;
  tps: number;
  finish: string | null;
  effort?: Effort;
  rounds?: number;
}

/** 文脈の内訳（トークン数）。 */
export interface Usage {
  system: number;
  tools: number;
  map: number;
  code: number;
  messages: number;
  total: number;
  /** モデルの上限と、古い読み込みを外し始める量 */
  limit: number;
  evictAt: number;
  maxTokens: number;
  /** 読み込みの id ごと */
  parts: Record<string, number>;
}

export interface Compaction {
  /** 書き終わるまでは false。false のあいだは無いものとして扱う */
  done: boolean;
  auto: boolean;
  /** 要約せず本文のまま残した質問の id */
  keep: string[];
  /** それまでに読んだファイルと行 */
  files: string[];
  before: number;
  after?: number;
  seconds?: number;
  cachedTokens?: number;
  promptTokens?: number;
  completionTokens?: number;
}

export interface Msg {
  id: string;
  /** note は /map などの手元の表示で、モデルには送らない。compact は会話を圧縮した位置で、content が要約。 */
  role: 'user' | 'assistant' | 'note' | 'compact';
  compact?: Compaction;
  content: string;
  at: number;
  reasoning?: string;
  rounds?: Round[];
  /** 送った時点で画面に開いていたファイル */
  viewing?: string;
  refs?: Ref[];
  opts?: Opts;
  stats?: Stats;
  error?: string;
  stopped?: boolean;
}

export interface Side {
  id: string;
  title: string;
  /** メインの会話を何件目まで踏まえるか */
  forkAt: number;
  useMain: boolean;
  messages: Msg[];
  dropped: string[];
}

export interface Chat {
  id: string;
  title: string;
  at: number;
  root: string;
  messages: Msg[];
  /** 文脈の上限に収めるため、または手で、文脈から外した読み込みの id */
  dropped: string[];
  sides: Side[];
  activeSide: string | null;
  openFiles: string[];
  activeFile: string | null;
  opts: Opts;
}

export interface FileSymbol {
  kind: string;
  name: string;
  start: number;
  end: number;
  signature: string;
}

export interface FileData {
  path: string;
  text: string;
  lines: number;
  symbols: FileSymbol[];
}

export interface Status {
  healthy: boolean;
  model: string | null;
  context: number;
  queue: number;
  wiredGiB: number | null;
}

export type Phase = 'queued' | 'waiting' | 'reading' | 'thinking' | 'writing' | 'compacting';

export interface Run {
  phase: Phase;
  since: number;
  detail?: string;
  abort: AbortController;
}
