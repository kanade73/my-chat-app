import {DropdownMenu, DropdownMenuDivider, DropdownMenuItem} from '@astryxdesign/core/DropdownMenu';
import {Icon} from '@astryxdesign/core/Icon';
import {ChatBubbleOvalLeftIcon, FolderIcon, FolderOpenIcon, FolderPlusIcon} from '@heroicons/react/24/outline';
import {openRoot, useStore} from '../store';
import type {Chat} from '../types';

const base = (path: string) => path.slice(path.lastIndexOf('/') + 1) || path;
/** 同じ名前のフォルダを見分けるための置き場所 */
const place = (path: string) => path.slice(0, path.lastIndexOf('/')).replace(/^\/Users\/[^/]+/, '~') || '/';

/** いまのフォルダを示すボタン。押すと「フォルダなし」と前に選んだフォルダが並び、いちばん下で新しく選べる。 */
export function FolderMenu({chat, placement, onPickFolder}: {
  chat: Chat;
  placement: 'above' | 'below';
  onPickFolder: () => void;
}) {
  const recent = useStore(s => s.recentRoots);
  const roots = chat.root && !recent.includes(chat.root) ? [chat.root, ...recent] : recent;
  const label = chat.root ? base(chat.root) : 'No folder';
  const icon = <Icon icon={chat.root ? FolderOpenIcon : ChatBubbleOvalLeftIcon} size="sm" />;
  const current = <Icon icon="check" size="sm" label="Current" />;
  return (
    <DropdownMenu
      button={{label, icon, size: 'sm', variant: 'ghost'}}
      placement={placement}
      menuWidth={260}
      menuMaxHeight={420}>
      <DropdownMenuItem
        label="No folder"
        description="General chat"
        icon={<Icon icon={ChatBubbleOvalLeftIcon} size="sm" />}
        endContent={chat.root ? undefined : current}
        onClick={() => chat.root && openRoot('')}
      />
      {roots.map(root => (
        <DropdownMenuItem
          key={root}
          label={base(root)}
          description={place(root)}
          icon={<Icon icon={FolderIcon} size="sm" />}
          endContent={root === chat.root ? current : undefined}
          onClick={() => root !== chat.root && openRoot(root)}
        />
      ))}
      <DropdownMenuDivider />
      <DropdownMenuItem label="Choose folder…" icon={<Icon icon={FolderPlusIcon} size="sm" />} onClick={onPickFolder} />
    </DropdownMenu>
  );
}
