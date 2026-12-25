import { eq, inArray, useLiveQuery } from '@tanstack/react-db';
import { ChevronRight } from 'lucide-react';
import { useRef, useState } from 'react';
import { useDrag, useDrop } from 'react-dnd';

import { LocalNode, LocalPageNode } from '@colanode/client/types';
import { Avatar } from '@colanode/ui/components/avatars/avatar';
import { SidebarItem } from '@colanode/ui/components/layouts/sidebars/sidebar-item';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@colanode/ui/components/ui/collapsible';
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

interface PageSidebarItemProps {
  page: LocalPageNode;
}

export const PageSidebarItem = ({ page }: PageSidebarItemProps) => {
  const workspace = useWorkspace();
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const rowRef = useRef<HTMLDivElement>(null);

  const childrenQuery = useLiveQuery(
    (q) =>
      q
        .from({ nodes: workspace.collections.nodes })
        .where(({ nodes }) => eq(nodes.parentId, page.id))
        .where(({ nodes }) =>
          inArray(nodes.type, ['page', 'database', 'folder'])
        )
        .orderBy(({ nodes }) => nodes.id, 'asc'),
    [workspace.userId, page.id]
  );

  const children = (childrenQuery.data ?? []) as LocalNode[];
  const hasChildren = children.length > 0;
  const canDrag = canEditInRoot(workspace.collections, page.rootId, workspace.userId);

  const [{ isDragging }, drag] = useDrag<
    SidebarDragItem,
    void,
    { isDragging: boolean }
  >({
    type: SIDEBAR_NODE_DND_TYPE,
    item: () => ({
      id: page.id,
      type: 'page',
      parentId: page.parentId ?? null,
      rootId: page.rootId,
      name: page.name ?? t('common.unnamed'),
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
        page.id,
        'page',
        page.rootId,
        workspace.collections,
        workspace.userId
      ),
    drop: (item, monitor) => {
      if (monitor.didDrop()) return;
      setOpen(true);
      void executeSidebarNodeMove({
        userId: workspace.userId,
        nodeId: item.id,
        targetParentId: page.id,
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
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      className="group/page-item w-full"
    >
      <Link from="/workspace/$userId" to="$nodeId" params={{ nodeId: page.id }}>
        {({ isActive }) => (
          <div
            ref={rowRef}
            className={cn(
              'group/page-row text-sm flex h-7 min-w-0 items-center gap-2 rounded-md px-2 text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground cursor-pointer',
              isActive &&
                'bg-sidebar-accent text-sidebar-accent-foreground font-medium',
              isDragging && 'opacity-50',
              isOver && canDrop && 'ring-1 ring-primary bg-sidebar-accent'
            )}
          >
            {hasChildren ? (
              <CollapsibleTrigger asChild>
                <button
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setOpen(!open);
                  }}
                  className="flex items-center cursor-pointer rounded-sm hover:bg-sidebar-border"
                >
                  <Avatar
                    id={page.id}
                    avatar={page.avatar}
                    name={page.name}
                    className="group-hover/page-row:hidden size-4 shrink-0"
                  />
                  <ChevronRight className="hidden transition-transform group-hover/page-row:block group-data-[state=open]/page-item:rotate-90 size-4 shrink-0" />
                </button>
              </CollapsibleTrigger>
            ) : (
              <Avatar
                id={page.id}
                avatar={page.avatar}
                name={page.name}
                className="size-4 shrink-0"
              />
            )}
            <span className="line-clamp-1 w-full grow text-left">
              {page.name ?? t('common.unnamed')}
            </span>
          </div>
        )}
      </Link>
      {hasChildren && (
        <CollapsibleContent>
          <ul className="ml-3 flex min-w-0 flex-col gap-0.5 py-0.5">
            {children.map((child) => (
              <li key={child.id}>
                <SidebarItem node={child} />
              </li>
            ))}
          </ul>
        </CollapsibleContent>
      )}
    </Collapsible>
  );
};
