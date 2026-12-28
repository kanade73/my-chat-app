import {useEffect, useState, type ReactNode} from 'react';
import {Button} from '@astryxdesign/core/Button';
import {Divider} from '@astryxdesign/core/Divider';
import {HStack} from '@astryxdesign/core/HStack';
import {Icon} from '@astryxdesign/core/Icon';
import {IconButton} from '@astryxdesign/core/IconButton';
import {Popover} from '@astryxdesign/core/Popover';
import {Text} from '@astryxdesign/core/Text';
import {VStack} from '@astryxdesign/core/VStack';
import {DEFAULT_COMPACT_AT, compact, openFile, refreshUsage, runKey, useStore, type Loaded} from '../store';
import type {Chat, Side} from '../types';

const RADIUS = 8;
const AROUND = 2 * Math.PI * RADIUS;
const n = (value: number) => value.toLocaleString('en-US');

function Row({label, value, isStrong}: {label: ReactNode; value: ReactNode; isStrong?: boolean}) {
  return (
    <HStack gap={3} hAlign="between" vAlign="center">
      <Text type="supporting" color={isStrong ? 'primary' : 'secondary'}>
        {label}
      </Text>
      <Text type="supporting" hasTabularNumbers weight={isStrong ? 'semibold' : undefined}>
        {value}
      </Text>
    </HStack>
  );
}

/** 文脈の埋まり具合を示す円。くわしい内訳は押したときだけ出す。 */
export function ContextGauge({chat, side, loaded, onDrop}: {
  chat: Chat;
  side: Side | null;
  loaded: Loaded[];
  onDrop: (ids: string[]) => void;
}) {
  const sideId = side?.id ?? null;
  const key = runKey(chat.id, sideId);
  const usage = useStore(s => s.usage[key]);
  const running = useStore(s => !!s.runs[key]);
  const model = useStore(s => s.status?.model);
  const compactAt = useStore(s => s.compactAt ?? DEFAULT_COMPACT_AT);
  const [open, setOpen] = useState(false);
  const messages = side ? side.messages : chat.messages;
  const dropped = side ? chat.dropped.length + side.dropped.length : chat.dropped.length;

  useEffect(() => {
    void refreshUsage(chat.id, sideId);
  }, [chat.id, chat.root, sideId, side?.useMain, dropped, messages.length, model]);

  const ratio = usage ? Math.min(1, usage.total / usage.limit) : 0;
  const percent = Math.round(ratio * 100);
  const stats = messages.findLast(m => m.stats)?.stats;
  const cached = stats ? Math.round((100 * stats.cachedTokens) / (stats.firstPromptTokens || stats.promptTokens || 1)) : 0;

  const detail = usage && (
    <VStack gap={3} className="context-detail">
      <VStack gap={1}>
        <Row isStrong label="Context" value={`${n(usage.total)} / ${n(usage.limit)} (${percent}%)`} />
        <Row label="system prompt" value={n(usage.system)} />
        {chat.root && (
          <>
            <Row label="tool schemas" value={n(usage.tools)} />
            <Row label="repo map" value={n(usage.map)} />
            <Row label="code" value={n(usage.code)} />
          </>
        )}
        <Row label="messages" value={n(usage.messages)} />
        <Button
          size="sm"
          variant="secondary"
          label="Compact now"
          tooltip="Summarize the conversation and continue from the summary (/compact)"
          isDisabled={running || !messages.length}
          onClick={() => {
            setOpen(false);
            void compact(chat.id, sideId);
          }}
        />
      </VStack>
      {chat.root && (
        <>
          <Divider />
          <VStack gap={1}>
            <Row isStrong label="Code in context" value={`${loaded.length} file${loaded.length === 1 ? '' : 's'}`} />
            {!!loaded.length && (
              <div className="context-files">
                {loaded.map(l => {
                  const whole = l.ranges.length === 1 && l.ranges[0][0] === 1 && l.ranges[0][1] >= l.total;
                  return (
                    <HStack key={l.path} gap={1} hAlign="between" vAlign="center">
                      <div className="context-row">
                        <Button
                          size="sm"
                          variant="ghost"
                          label={whole ? l.path : `${l.path}:${l.ranges.map(r => r.join('-')).join(',')}`}
                          onClick={() => openFile(`${chat.root}/${l.path}`, whole ? 0 : l.ranges[0][0], l.ranges[0][1])}
                        />
                      </div>
                      <HStack gap={1} vAlign="center">
                        <Text type="supporting" color="secondary" hasTabularNumbers>
                          {n(l.ids.reduce((sum, id) => sum + (usage.parts[id] ?? 0), 0))}
                        </Text>
                        <IconButton
                          size="sm"
                          variant="ghost"
                          label={`Evict ${l.path}`}
                          tooltip="Evict from context"
                          isDisabled={running}
                          icon={<Icon icon="close" size="xsm" />}
                          onClick={() => onDrop(l.ids)}
                        />
                      </HStack>
                    </HStack>
                  );
                })}
              </div>
            )}
            {dropped > 0 && <Row label="evicted reads" value={dropped} />}
          </VStack>
        </>
      )}
      {stats && (
        <>
          <Divider />
          <VStack gap={1}>
            <Row isStrong label="Last response" value={`${stats.seconds}s`} />
            <Row label="prompt_tokens" value={n(stats.promptTokens)} />
            <Row label="cached_tokens (first request)" value={`${n(stats.cachedTokens)} (${cached}%)`} />
            <Row label="completion_tokens" value={n(stats.completionTokens)} />
            <Row label="tok/s (wall)" value={stats.tps} />
            {stats.rounds != null && <Row label="tool rounds" value={stats.rounds} />}
            {stats.effort && <Row label="reasoning_effort" value={stats.effort} />}
            <Row label="finish_reason" value={stats.finish ?? '-'} />
          </VStack>
        </>
      )}
      <Divider />
      <VStack gap={1}>
        <Row isStrong label="Model" value={model ?? '-'} />
        <Row label="context_length" value={n(usage.limit)} />
        <Row label="auto-compact above" value={compactAt ? n(Math.round(usage.limit * compactAt)) : 'off'} />
        {chat.root && <Row label="auto-evict above" value={n(usage.evictAt)} />}
        <Row label="max_tokens" value={n(usage.maxTokens)} />
      </VStack>
    </VStack>
  );

  return (
    <Popover label="Context details" placement="above" alignment="end" width={340} isOpen={open} onOpenChange={setOpen} content={detail ?? <Text>No data yet</Text>}>
      <IconButton
        size="sm"
        variant="ghost"
        label={`Context ${percent}% used`}
        tooltip={`Context ${percent}%`}
        icon={
          <svg className="gauge-button" width="20" height="20" viewBox="0 0 20 20" aria-hidden>
            <circle className="gauge-track" cx="10" cy="10" r={RADIUS} />
            {ratio > 0 && (
              <circle
                className="gauge-fill"
                data-level={ratio > 0.8 ? 'high' : 'ok'}
                cx="10"
                cy="10"
                r={RADIUS}
                transform="rotate(-90 10 10)"
                strokeDasharray={AROUND}
                strokeDashoffset={AROUND * (1 - Math.max(ratio, 0.02))}
              />
            )}
          </svg>
        }
      />
    </Popover>
  );
}
