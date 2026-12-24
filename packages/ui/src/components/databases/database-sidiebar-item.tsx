import { eq, useLiveQuery } from '@tanstack/react-db';
import { ChevronRight } from 'lucide-react';
import { useRef, useState } from 'react';
import { useDrag } from 'react-dnd';

import {
  LocalDatabaseNode,
  LocalDatabaseViewNode,
} from '@colanode/client/types';
import { Avatar } from '@colanode/ui/components/avatars/avatar';
import { SidebarItem } from '@colanode/ui/components/layouts/sidebars/sidebar-item';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@colanode/ui/components/ui/collapsible';
import { Link } from '@colanode/ui/components/ui/link';
import { useWorkspace } from '@colanode/ui/contexts/workspace';
import {
  canEditInRoot,
  SIDEBAR_NODE_DND_TYPE,
  type SidebarDragItem,
} from '@colanode/ui/lib/sidebar-dnd';
import { cn } from '@colanode/ui/lib/utils';

interface DatabaseSidebarItemProps {
  database: LocalDatabaseNode;
}

export const DatabaseSidebarItem = ({ database }: DatabaseSidebarItemProps) => {
  const workspace = useWorkspace();
  const [open, setOpen] = useState(false);
  const rowRef = useRef<HTMLDivElement>(null);
  const canDrag = canEditInRoot(workspace.collections, database.rootId, workspace.userId);
  const [{ isDragging }, drag] = useDrag<SidebarDragItem, void, { isDragging: boolean }>({
    type: SIDEBAR_NODE_DND_TYPE,
    item: () => ({
      id: database.id,
      type: 'database',
      parentId: database.parentId ?? null,
      rootId: database.rootId,
      name: database.name ?? 'Unnamed',
    }),
    canDrag: () => canDrag,
    collect: (monitor) => ({ isDragging: monitor.isDragging() }),
  });
  drag(rowRef);

  const viewsQuery = useLiveQuery(
    (q) =>
      q
        .from({ nodes: workspace.collections.nodes })
        .where(({ nodes }) => eq(nodes.parentId, database.id))
        .where(({ nodes }) => eq(nodes.type, 'database_view'))
        .orderBy(
          ({ nodes }) => (nodes as unknown as LocalDatabaseViewNode).index,
          'asc'
        ),
    [workspace.userId, database.id]
  );

  const views = (viewsQuery.data ?? []) as LocalDatabaseViewNode[];
  const hasViews = views.length > 0;

  return (
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      className="group/database-item w-full"
    >
      <Link
        from="/workspace/$userId"
        to="$nodeId"
        params={{ nodeId: database.id }}
      >
        {({ isActive }) => (
          <div
            ref={rowRef}
            className={cn(
              'group/database-row text-sm flex h-7 min-w-0 items-center gap-2 rounded-md px-2 text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground cursor-pointer',
              isActive &&
                'bg-sidebar-accent text-sidebar-accent-foreground font-medium',
              isDragging && 'opacity-50'
            )}
          >
            {hasViews ? (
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
                    id={database.id}
                    avatar={database.avatar}
                    name={database.name}
                    className="group-hover/database-row:hidden size-4 shrink-0"
                  />
                  <ChevronRight className="hidden transition-transform group-hover/database-row:block group-data-[state=open]/database-item:rotate-90 size-4 shrink-0" />
                </button>
              </CollapsibleTrigger>
            ) : (
              <Avatar
                id={database.id}
                avatar={database.avatar}
                name={database.name}
                className="size-4"
              />
            )}
            <span className="line-clamp-1 w-full grow text-left">
              {database.name ?? 'Unnamed'}
            </span>
          </div>
        )}
      </Link>
      {hasViews && (
        <CollapsibleContent>
          <ul className="ml-3 flex min-w-0 flex-col gap-0.5 py-0.5">
            {views.map((view) => (
              <li key={view.id}>
                <SidebarItem node={view} />
              </li>
            ))}
          </ul>
        </CollapsibleContent>
      )}
    </Collapsible>
  );
};
