import {useEffect, useMemo, useRef, useState, type ReactNode} from 'react';
import {
  ChatComposer,
  ChatComposerDrawer,
  ChatComposerInput,
  type ChatComposerInputHandle,
  type ChatComposerTrigger,
} from '@astryxdesign/core/Chat';
import {HStack} from '@astryxdesign/core/HStack';
import {Selector} from '@astryxdesign/core/Selector';
import {ToggleButton} from '@astryxdesign/core/ToggleButton';
import {Token} from '@astryxdesign/core/Token';
import {createStaticSource} from '@astryxdesign/core/Typeahead';
import {QUOTE, afterCompact, effectiveEffort, fileRef, loadedCode, notify, runKey, send, setDraft, stop, threadOf, updateChat, updateSide, useStore} from '../store';
import type {Chat, Effort, Opts, Side} from '../types';
import {ContextGauge} from './ContextGauge';
import {FolderMenu} from './FolderMenu';
import {runCommand, COMMANDS} from './commands';

const EFFORTS: {value: Effort; label: string; description?: string}[] = [
  {value: 'none', label: 'none', description: 'skip_reasoning'},
  {value: 'low', label: 'low'},
  {value: 'medium', label: 'medium'},
  {value: 'high', label: 'high'},
  {value: 'xhigh', label: 'xhigh'},
];

const EMPTY: never[] = [];
const commandTrigger = (hasFolder: boolean): ChatComposerTrigger => ({
  character: '/',
  searchSource: createStaticSource(COMMANDS.filter(c => hasFolder || !c.needsFolder).map(c => ({id: c.name, label: `/${c.name}  ${c.help}`}))),
  onSelect: item => `/${item.id} `,
  menuLabel: 'Commands',
  emptySearchText: '',
});

export function Composer({chat, side, files, onPickFolder}: {
  chat: Chat;
  side: Side | null;
  files: string[];
  onPickFolder?: () => void;
}) {
  const key = runKey(chat.id, side?.id ?? null);
  const refs = useStore(s => s.drafts[key]) ?? EMPTY;
  const run = useStore(s => s.runs[key]);
  const [value, setValue] = useState('');
  const input = useRef<ChatComposerInputHandle>(null);
  const opts = chat.opts;
  const setOpts = (patch: Partial<Opts>) => updateChat(chat.id, {opts: {...opts, ...patch}});

  useEffect(() => {
    if (refs.length) input.current?.focus();
  }, [refs]);

  const dropped = side ? [...chat.dropped, ...side.dropped] : chat.dropped;
  const loaded = useMemo(() => loadedCode(afterCompact(threadOf(chat, side)), dropped), [chat.messages, chat.dropped, side]);
  const drop = (ids: string[]) =>
    side
      ? updateSide(chat.id, side.id, s => ({dropped: [...s.dropped, ...ids]}))
      : updateChat(chat.id, c => ({dropped: [...c.dropped, ...ids]}));

  const triggers = useMemo(() => {
    const mention: ChatComposerTrigger = {
      character: '@',
      searchSource: createStaticSource(files.map(f => ({id: f, label: f}))),
      onSelect: item => ({value: `\`${item.id}\``, label: item.label, variant: 'blue'}),
      menuLabel: 'Files',
    };
    return [...(files.length ? [mention] : []), ...(side ? [] : [commandTrigger(!!chat.root)])];
  }, [files, side, chat.root]);

  const submit = (raw: string) => {
    const text = raw.trim();
    if (!text || run) return;
    setValue('');
    if (!side && runCommand(chat, text)) return;
    // CLI と同じく、先頭の ! はその 1 問だけ深掘りにする
    const deep = /^[!！]\s*(.+)$/s.exec(text);
    const mentioned = files.filter(f => text.includes(`\`${f}\``) && !loaded.some(l => l.path === f) && !refs.some(r => r.label === f));
    setDraft(key, []);
    Promise.all(mentioned.map(f => fileRef(chat, f))).then(
      added => send(chat.id, side?.id ?? null, deep ? deep[1] : text, [...refs, ...added], deep ? {...opts, effort: 'high'} : opts),
      notify,
    );
  };

  const chips: ReactNode[] = [];
  refs.forEach((r, i) =>
    chips.push(
      <Token
        key={`ref${i}`}
        size="sm"
        color="purple"
        label={r.text && r.label === QUOTE ? quoteLabel(r.text) : r.label}
        onRemove={() => setDraft(key, refs.filter((_, j) => j !== i))}
      />,
    ),
  );

  return (
    <ChatComposer
      density={side ? 'compact' : 'balanced'}
      value={value}
      onChange={setValue}
      onSubmit={submit}
      onStop={() => stop(chat.id, side?.id ?? null)}
      isStopShown={!!run}
      drawer={
        chips.length ? (
          <ChatComposerDrawer>
            <HStack gap={1} wrap="wrap" vAlign="center">
              {chips}
            </HStack>
          </ChatComposerDrawer>
        ) : undefined
      }
      input={
        <ChatComposerInput
          handleRef={input}
          value={value}
          onChange={setValue}
          triggers={triggers}
          pasteAsToken={false}
          label={side ? 'Side chat input' : 'Message input'}
          placeholder={side ? 'Ask on the side…' : chat.root ? 'Ask about this folder…' : 'Ask anything…'}
        />
      }
      footerActions={
        <HStack gap={1} vAlign="center" wrap="wrap">
          {onPickFolder && <FolderMenu chat={chat} placement="above" onPickFolder={onPickFolder} />}
          <Selector
            size="sm"
            variant="ghost"
            placement="above"
            label="reasoning_effort"
            isLabelHidden
            options={chat.root ? EFFORTS.slice(1) : EFFORTS}
            value={effectiveEffort(chat.root, opts.effort)}
            onChange={v => v && setOpts({effort: v as Effort})}
          />
          <ToggleButton
            size="sm"
            label="Respond in English (faster than Japanese)"
            tooltip="Respond in English (faster than Japanese)"
            isPressed={opts.lang === 'en'}
            onPressedChange={en => setOpts({lang: en ? 'en' : 'ja'})}>
            EN
          </ToggleButton>
        </HStack>
      }
      sendActions={<ContextGauge chat={chat} side={side} loaded={loaded} onDrop={drop} />}
    />
  );
}

function quoteLabel(text: string) {
  const plain = text.replace(/\$+[^$]*\$+/g, '[formula]').replace(/\s+/g, ' ').trim();
  return `“${plain.length > 26 ? `${plain.slice(0, 26)}…` : plain}”`;
}
