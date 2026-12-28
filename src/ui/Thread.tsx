import {useEffect, useState, type ReactNode} from 'react';
import {
  ChatLayout,
  ChatMessage,
  ChatMessageBubble,
  ChatMessageList,
  ChatMessageMetadata,
} from '@astryxdesign/core/Chat';
import {Banner} from '@astryxdesign/core/Banner';
import {Button} from '@astryxdesign/core/Button';
import {Collapsible} from '@astryxdesign/core/Collapsible';
import {Divider} from '@astryxdesign/core/Divider';
import {HStack} from '@astryxdesign/core/HStack';
import {Icon} from '@astryxdesign/core/Icon';
import {IconButton} from '@astryxdesign/core/IconButton';
import {Link} from '@astryxdesign/core/Link';
import {Spinner} from '@astryxdesign/core/Spinner';
import {Text} from '@astryxdesign/core/Text';
import {VStack} from '@astryxdesign/core/VStack';
import {ChatBubbleLeftRightIcon, SparklesIcon} from '@heroicons/react/24/outline';
import {QUOTE, notify, openFile, runKey, send, startSide, stopOthers, useStore} from '../store';
import type {Chat, Msg, Run, Side, Step} from '../types';
import {Rich} from './rich';

const PHASE: Record<Run['phase'], string> = {
  queued: 'Queued (concurrency = 1)',
  waiting: 'Prefill',
  reading: 'Prefill (tool results)',
  thinking: 'Reasoning',
  writing: 'Decoding',
  compacting: 'Compacting context',
};

function RunStatus({run, runId}: {run: Run; runId: string}) {
  const [now, setNow] = useState(Date.now());
  const othersRunning = useStore(s => Object.keys(s.runs).some(k => k !== runId));
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <HStack gap={2} vAlign="center" wrap="wrap">
      <Spinner size="sm" />
      <Text type="supporting" color="secondary" hasTabularNumbers>
        {PHASE[run.phase]}
        {' · '}
        {Math.max(0, Math.round((now - run.since) / 1000))}s
      </Text>
      {run.phase === 'queued' && othersRunning && (
        <Button size="sm" variant="secondary" label="Answer this first" tooltip="Aborts the running generation" onClick={() => stopOthers(runId)} />
      )}
    </HStack>
  );
}

function Refs({msg}: {msg: Msg}) {
  if (!msg.refs?.length) return null;
  return (
    <VStack gap={1}>
      {msg.refs.map((r, i) => (
        <div key={i} className="quote">
          {r.text && r.label === QUOTE ? (
            <Rich text={r.text} isStreaming={false} compact />
          ) : (
            <Text type="supporting" color="secondary">
              {r.label}
            </Text>
          )}
        </div>
      ))}
    </VStack>
  );
}

const STEP: Record<Step['kind'], string> = {read: 'read_file', search: 'search', list: 'list_files', error: 'error'};

function target(s: Step) {
  if (s.kind === 'read') return `${s.path}${s.start === 1 && s.end === s.total ? '' : `:${s.start}-${s.end}`}`;
  return s.kind === 'search' ? s.pattern : s.path;
}

function outcome(s: Step) {
  if (s.kind === 'read') return `${s.end! - s.start! + 1} lines`;
  if (s.kind === 'search') return `${s.hits ?? 0} hits`;
  return s.error ?? '';
}

/** 読んだコードと推論。ふだんは 1 行だけにして、押したときに開く。 */
function Trace({chat, side, msg}: {chat: Chat; side: Side | null; msg: Msg}) {
  const steps = (msg.rounds ?? []).flatMap(r => r.steps);
  if (!steps.length && !msg.reasoning) return null;
  const dropped = side ? [...chat.dropped, ...side.dropped] : chat.dropped;
  const files = new Set(steps.filter(s => s.kind === 'read').map(s => s.path)).size;
  const label = files
    ? `Read ${files} file${files > 1 ? 's' : ''}`
    : steps.length
      ? `${steps.length} tool call${steps.length > 1 ? 's' : ''}`
      : 'Reasoning';
  return (
    <Collapsible
      defaultIsOpen={false}
      chevronPosition="start"
      trigger={
        <Text type="supporting" color="secondary">
          {label}
        </Text>
      }>
      <VStack gap={2} className="trace">
        {!!steps.length && (
          <VStack gap={0.5}>
            {steps.map(s => (
              <HStack key={s.id} gap={2} vAlign="center" wrap="wrap">
                <Text type="supporting" color="secondary">
                  {STEP[s.kind]}
                </Text>
                {s.kind === 'read' ? (
                  <Link
                    href="#"
                    className="cite"
                    onClick={e => {
                      e.preventDefault();
                      openFile(`${chat.root}/${s.path}`, s.start, s.end);
                    }}>
                    <Text type="supporting">{target(s)}</Text>
                  </Link>
                ) : (
                  <Text type="supporting">{target(s)}</Text>
                )}
                <Text type="supporting" color="secondary">
                  {outcome(s)}
                  {dropped.includes(s.id) ? ' · evicted' : ''}
                </Text>
              </HStack>
            ))}
          </VStack>
        )}
        {msg.reasoning && (
          <div className="reasoning">
            <Text type="supporting" color="secondary" display="block">
              {msg.reasoning}
            </Text>
          </div>
        )}
      </VStack>
    </Collapsible>
  );
}

function Answer({chat, side, msg, question, run, isLast}: {
  chat: Chat;
  side: Side | null;
  msg: Msg;
  question?: Msg;
  run?: Run;
  isLast: boolean;
}) {
  const live = isLast && !!run;
  const stats = msg.stats;
  const kv = stats?.promptTokens ? Math.round((100 * stats.cachedTokens) / (stats.firstPromptTokens || stats.promptTokens)) : 0;
  return (
    <ChatMessage sender="assistant">
      <VStack gap={2} width="100%">
        <Trace chat={chat} side={side} msg={msg} />
        {msg.content && (
          <div data-quote="text">
            <Rich text={msg.content} isStreaming={live} compact={!!side} />
          </div>
        )}
        {live && <RunStatus run={run} runId={runKey(chat.id, side?.id ?? null)} />}
        {msg.error && <Banner status="error" title="Generation failed" description={msg.error} />}
        {!live && msg.stopped && (
          <HStack gap={2} vAlign="center">
            <Text type="supporting" color="secondary">
              Aborted
            </Text>
            {isLast && (msg.content || msg.rounds?.length) && (
              <Button
                size="sm"
                variant="secondary"
                label="Continue"
                onClick={() => send(chat.id, side?.id ?? null, 'Continue from where you left off.', [], question?.opts ?? chat.opts)}
              />
            )}
          </HStack>
        )}
        {!live && (msg.content || msg.error || msg.stopped) && (
          <ChatMessageMetadata
            footer={
              <HStack gap={0.5} vAlign="center" wrap="wrap">
                <IconButton
                  size="sm"
                  variant="ghost"
                  label="Copy"
                  tooltip="Copy"
                  icon={<Icon icon="copy" size="sm" />}
                  onClick={() => navigator.clipboard.writeText(msg.content).catch(notify)}
                />
                {!side && (
                  <IconButton
                    size="sm"
                    variant="ghost"
                    label="Side chat from here"
                    tooltip="Side chat from here"
                    icon={<Icon icon={ChatBubbleLeftRightIcon} size="sm" />}
                    onClick={() => startSide(chat.id)}
                  />
                )}
                {question && isLast && (
                  <IconButton
                    size="sm"
                    variant="ghost"
                    label="Retry with effort=high"
                    tooltip="Retry with effort=high"
                    icon={<Icon icon={SparklesIcon} size="sm" />}
                    onClick={() =>
                      send(chat.id, side?.id ?? null, question.content, question.refs ?? [], {...chat.opts, effort: 'high'})
                    }
                  />
                )}
                {stats && (
                  <Text type="supporting" color="secondary" hasTabularNumbers>
                    {stats.seconds}s · {stats.tps} tok/s · KV {kv}%
                    {stats.finish === 'length' ? ' · finish_reason=length' : ''}
                  </Text>
                )}
              </HStack>
            }
          />
        )}
      </VStack>
    </ChatMessage>
  );
}

/** 会話を圧縮した位置。ふだんは 1 行だけで、押すと要約が読める。 */
function Compacted({msg, run, runId}: {msg: Msg; run?: Run; runId: string}) {
  const c = msg.compact!;
  const k = (tokens?: number) => (tokens == null ? '…' : tokens.toLocaleString('en-US'));
  return (
    <VStack gap={2} className="compacted">
      <Divider />
      {!c.done && run && <RunStatus run={run} runId={runId} />}
      <Collapsible
        defaultIsOpen={false}
        chevronPosition="start"
        trigger={
          <Text type="supporting" color="secondary" hasTabularNumbers>
            {c.done ? `${c.auto ? 'Auto-compacted' : 'Compacted'} · ${k(c.before)} → ${k(c.after)} tokens · ${c.seconds}s` : 'Summary so far'}
          </Text>
        }>
        <VStack gap={2} className="trace">
          <Rich text={msg.content} isStreaming={!c.done} compact />
          {!!c.files.length && (
            <Text type="supporting" color="secondary" display="block">
              Files read: {c.files.join(', ')}
            </Text>
          )}
          <Text type="supporting" color="secondary" display="block">
            The model now sees this summary and the last {c.keep.length === 1 ? 'exchange' : `${c.keep.length} exchanges`} instead of the messages above.
          </Text>
        </VStack>
      </Collapsible>
      <Divider />
    </VStack>
  );
}

export function Thread({chat, side, composer, emptyState}: {
  chat: Chat;
  side: Side | null;
  composer: ReactNode;
  emptyState: ReactNode;
}) {
  const run = useStore(s => s.runs[runKey(chat.id, side?.id ?? null)]);
  const messages = side ? side.messages : chat.messages;
  const density = side ? 'compact' : 'balanced';
  return (
    <ChatLayout className="reading" key={side?.id ?? chat.id} density={side ? 'compact' : 'spacious'} composer={composer} emptyState={emptyState} style={{flex: 1, minHeight: 0}}>
      {messages.length ? (
        <ChatMessageList density={density} align="top" isStreaming={!!run}>
          {messages.map((m, i) => {
            if (m.role === 'user')
              return (
                <ChatMessage key={m.id} sender="user">
                  <ChatMessageBubble>
                    <VStack gap={2}>
                      <Refs msg={m} />
                      <span className="user-text">{m.content}</span>
                    </VStack>
                  </ChatMessageBubble>
                </ChatMessage>
              );
            if (m.role === 'note')
              return (
                <div key={m.id} className="note">
                  <Rich text={m.content} isStreaming={false} compact />
                </div>
              );
            if (m.role === 'compact') return <Compacted key={m.id} msg={m} run={run} runId={runKey(chat.id, side?.id ?? null)} />;
            return (
              <Answer
                key={m.id}
                chat={chat}
                side={side}
                msg={m}
                question={messages[i - 1]?.role === 'user' ? messages[i - 1] : undefined}
                run={run}
                isLast={i === messages.length - 1}
              />
            );
          })}
        </ChatMessageList>
      ) : null}
    </ChatLayout>
  );
}
