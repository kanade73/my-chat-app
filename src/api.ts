import type {FileData, Ref, Status, Usage} from './types';

async function request<T>(url: string, body?: unknown): Promise<T> {
  const res = await fetch(
    url,
    body === undefined
      ? undefined
      : {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)},
  );
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data as T;
}

const q = encodeURIComponent;

export const api = {
  status: () => request<Status>('/api/status'),
  start: () => request<{ok: boolean}>('/api/start', {}),
  browse: (path: string) => request<{path: string; parent: string; dirs: string[]}>(`/api/browse?path=${q(path)}`),
  tree: (root: string) => request<{root: string; files: string[]; truncated: boolean}>(`/api/tree?root=${q(root)}`),
  file: (root: string, path: string) => request<FileData>(`/api/file?root=${q(root)}&path=${q(path)}`),
  attach: (root: string, spec: string) => request<NonNullable<Ref['file']>>('/api/attach', {root, spec}),
  context: (body: unknown) => request<Usage>('/api/context', body),
  map: (root: string) => request<{map: string}>('/api/map', {root}),
  warm: (root: string, history: unknown[] = []) => request<{ok: boolean}>('/api/warm', {root, history}),
};

/** /api/chat と /api/compact の SSE を読む。 */
export async function stream(
  url: string,
  body: unknown,
  signal: AbortSignal,
  onEvent: (name: string, data: any) => void,
): Promise<void> {
  const res = await fetch(url, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok || !res.body) throw new Error((await res.json().catch(() => null))?.error ?? `HTTP ${res.status}`);
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  for (;;) {
    const {done, value} = await reader.read();
    if (done) return;
    buffer += value;
    const blocks = buffer.split('\n\n');
    buffer = blocks.pop() ?? '';
    for (const block of blocks) {
      const match = /^event: (\w+)\ndata: (.*)$/s.exec(block);
      if (match) onEvent(match[1], JSON.parse(match[2]));
    }
  }
}
