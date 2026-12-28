import {useState} from 'react';
import {AlertDialog} from '@astryxdesign/core/AlertDialog';
import {Button} from '@astryxdesign/core/Button';
import {HStack} from '@astryxdesign/core/HStack';
import {Icon} from '@astryxdesign/core/Icon';
import {IconButton} from '@astryxdesign/core/IconButton';
import {SideNav, SideNavHeading, SideNavItem, SideNavSection} from '@astryxdesign/core/SideNav';
import {StatusDot} from '@astryxdesign/core/StatusDot';
import {Text} from '@astryxdesign/core/Text';
import {VStack} from '@astryxdesign/core/VStack';
import {Cog6ToothIcon, PencilSquareIcon, TrashIcon} from '@heroicons/react/24/outline';
import {createChat, deleteChat, set, useStore} from '../store';
import {SKINS, skinOf} from '../themes';
import type {Chat} from '../types';

function groups(chats: Chat[]): [string, Chat[]][] {
  const today = new Date().setHours(0, 0, 0, 0);
  const sorted = [...chats].sort((a, b) => b.at - a.at);
  const week = today - 6 * 86_400_000;
  return (
    [
      ['Today', sorted.filter(c => c.at >= today)],
      ['Past week', sorted.filter(c => c.at < today && c.at >= week)],
      ['Older', sorted.filter(c => c.at < week)],
    ] as [string, Chat[]][]
  ).filter(([, list]) => list.length);
}

export function Sidebar({onOpenSettings}: {onOpenSettings: () => void}) {
  const chats = useStore(s => s.chats);
  const activeId = useStore(s => s.activeId);
  const runs = useStore(s => s.runs);
  const status = useStore(s => s.status);
  const icon = useStore(s => SKINS[skinOf(s.skin)].icon);
  const [doomed, setDoomed] = useState<Chat | null>(null);
  return (
    <>
      <SideNav
        resizable={{defaultWidth: 232, minWidth: 190, maxWidth: 340, autoSaveId: 'glimmer-nav-width'}}
        header={<SideNavHeading heading="glimmer" icon={icon && <img src={icon} alt="" className="app-icon" />} />}
        topContent={
          <Button
            variant="secondary"
            width="100%"
            label="New chat"
            icon={<Icon icon={PencilSquareIcon} size="sm" />}
            onClick={() => createChat()}
          />
        }
        footer={
          <HStack gap={2} vAlign="center" hAlign="between">
            <HStack gap={2} vAlign="center">
              <StatusDot
                variant={status?.healthy ? 'success' : 'neutral'}
                label={status?.healthy ? 'Running' : 'Stopped'}
                isPulsing={Object.keys(runs).length > 0}
              />
              <VStack>
                <Text type="supporting">{status?.model ?? (status ? 'glimmer stopped' : 'Disconnected')}</Text>
                {status?.wiredGiB != null && (
                  <Text type="supporting" color="secondary" hasTabularNumbers>
                    wired {status.wiredGiB} GB
                  </Text>
                )}
              </VStack>
            </HStack>
            <IconButton
              size="sm"
              variant="ghost"
              label="Settings"
              tooltip="Settings (⌘,)"
              icon={<Icon icon={Cog6ToothIcon} size="sm" />}
              onClick={onOpenSettings}
            />
          </HStack>
        }>
        {groups(chats).map(([title, list]) => (
          <SideNavSection key={title} title={title}>
            {list.map(c => (
              <SideNavItem
                key={c.id}
                size="sm"
                label={c.title}
                isSelected={c.id === activeId}
                onClick={() => set({activeId: c.id, jump: null})}
                actions={
                  <IconButton
                    size="sm"
                    variant="ghost"
                    label={`Delete “${c.title}”`}
                    icon={<Icon icon={TrashIcon} size="xsm" />}
                    onClick={() => setDoomed(c)}
                  />
                }
              />
            ))}
          </SideNavSection>
        ))}
      </SideNav>
      <AlertDialog
        isOpen={!!doomed}
        onOpenChange={open => !open && setDoomed(null)}
        title="Delete this chat?"
        description={`“${doomed?.title ?? ''}” and its side chats will be deleted. This cannot be undone.`}
        cancelLabel="Cancel"
        actionLabel="Delete"
        onAction={() => {
          if (doomed) deleteChat(doomed.id);
          setDoomed(null);
        }}
      />
    </>
  );
}
