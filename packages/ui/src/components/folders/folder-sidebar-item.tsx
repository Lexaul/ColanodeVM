import { useRef } from 'react';
import { useDrag, useDrop } from 'react-dnd';

import { LocalFolderNode } from '@colanode/client/types';
import { Avatar } from '@colanode/ui/components/avatars/avatar';
import { Link } from '@colanode/ui/components/ui/link';
import { useI18n } from '@colanode/ui/contexts/i18n';
import { useWorkspace } from '@colanode/ui/contexts/workspace';
import {
  canDropSidebarNode,
  canEditInRoot,
  executeSidebarNodeMove,
  SIDEBAR_NODE_DND_TYPE,
  type SidebarDragItem,
} from '@colanode/ui/lib/sidebar-dnd';
import { cn } from '@colanode/ui/lib/utils';

interface FolderSidebarItemProps {
  folder: LocalFolderNode;
}

export const FolderSidebarItem = ({ folder }: FolderSidebarItemProps) => {
  const workspace = useWorkspace();
  const { t } = useI18n();
  const rowRef = useRef<HTMLDivElement>(null);

  const canDrag = canEditInRoot(workspace.collections, folder.rootId, workspace.userId);

  const [{ isDragging }, drag] = useDrag<
    SidebarDragItem,
    void,
    { isDragging: boolean }
  >({
    type: SIDEBAR_NODE_DND_TYPE,
    item: () => ({
      id: folder.id,
      type: 'folder',
      parentId: folder.parentId ?? null,
      rootId: folder.rootId,
      name: folder.name ?? t('common.unnamed'),
    }),
    canDrag: () => canDrag,
    collect: (monitor) => ({
      isDragging: monitor.isDragging(),
    }),
  });

  const [{ isOver, canDrop }, drop] = useDrop<
    SidebarDragItem,
    void,
    { isOver: boolean; canDrop: boolean }
  >({
    accept: SIDEBAR_NODE_DND_TYPE,
    canDrop: (item) =>
      canDropSidebarNode(
        item,
        folder.id,
        'folder',
        folder.rootId,
        workspace.collections,
        workspace.userId
      ),
    drop: (item, monitor) => {
      if (monitor.didDrop()) return;
      void executeSidebarNodeMove({
        userId: workspace.userId,
        nodeId: item.id,
        targetParentId: folder.id,
        successMessage: t('nodeActions.moved'),
        errorFallback: t('nodeActions.moveError'),
      });
    },
    collect: (monitor) => ({
      isOver: monitor.isOver({ shallow: true }),
      canDrop: monitor.canDrop(),
    }),
  });

  drag(drop(rowRef));

  return (
    <Link from="/workspace/$userId" to="$nodeId" params={{ nodeId: folder.id }}>
      {({ isActive }) => (
        <div
          ref={rowRef}
          className={cn(
            'text-sm flex h-7 min-w-0 items-center gap-2 rounded-md px-2 text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground cursor-pointer',
            isActive &&
              'bg-sidebar-accent text-sidebar-accent-foreground font-medium',
            isDragging && 'opacity-50',
            isOver && canDrop && 'ring-1 ring-primary bg-sidebar-accent'
          )}
        >
          <Avatar
            id={folder.id}
            avatar={folder.avatar}
            name={folder.name}
            className="size-4 shrink-0"
          />
          <span className="line-clamp-1 w-full grow text-left">
            {folder.name ?? t('common.unnamed')}
          </span>
        </div>
      )}
    </Link>
  );
};
