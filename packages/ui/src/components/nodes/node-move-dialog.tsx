import { inArray, useLiveQuery } from '@tanstack/react-db';
import { useNavigate } from '@tanstack/react-router';
import { Copy, FolderInput, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';

import type { LocalNode, LocalSpaceNode } from '@colanode/client/types';
import { extractNodeRole, hasNodeRole } from '@colanode/core';
import { Avatar } from '@colanode/ui/components/avatars/avatar';
import { Button } from '@colanode/ui/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@colanode/ui/components/ui/dialog';
import { Input } from '@colanode/ui/components/ui/input';
import { useI18n } from '@colanode/ui/contexts/i18n';
import { useWorkspace } from '@colanode/ui/contexts/workspace';
import { canAdminInRoot, isNodeDescendantOf } from '@colanode/ui/lib/sidebar-dnd';

interface NodeMoveDialogProps {
  node: LocalNode & { name: string };
  mode?: 'move' | 'copy';
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export const NodeMoveDialog = ({
  node,
  mode = 'move',
  open,
  onOpenChange,
}: NodeMoveDialogProps) => {
  const workspace = useWorkspace();
  const navigate = useNavigate({ from: '/workspace/$userId' });
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);

  const candidatesQuery = useLiveQuery(
    (q) =>
      q
        .from({ nodes: workspace.collections.nodes })
        .where(({ nodes }) =>
          inArray(
            nodes.type,
            node.type === 'channel' ? ['space'] : ['space', 'page', 'folder']
          )
        ),
    [workspace.userId, node.type]
  );

  const destinations = useMemo(() => {
    const all = (candidatesQuery.data ?? []) as LocalNode[];
    const spacesById = new Map<string, LocalSpaceNode>();
    for (const item of all) {
      if (item.type === 'space') {
        spacesById.set(item.id, item);
      }
    }

    const qLower = query.trim().toLowerCase();
    const list: Array<{
      id: string;
      name: string;
      avatar: string | null | undefined;
      type: 'space' | 'page' | 'folder';
      spaceName: string;
      disabled: boolean;
    }> = [];

    for (const item of all) {
      if (
        item.type !== 'space' &&
        item.type !== 'page' &&
        item.type !== 'folder'
      ) {
        continue;
      }
      const rootSpace = spacesById.get(item.rootId);
      if (!rootSpace) {
        continue;
      }
      const role = extractNodeRole(rootSpace, workspace.userId);
      if (!role || !hasNodeRole(role, 'editor')) {
        continue;
      }

      if (mode === 'move') {
        if (isNodeDescendantOf(workspace.collections, item.id, node.id)) {
          continue;
        }
        if (
          item.rootId !== node.rootId &&
          !canAdminInRoot(workspace.collections, node.rootId, workspace.userId)
        ) {
          continue;
        }
      }

      const name = item.name ?? t('common.unnamed');
      const spaceName = rootSpace.name ?? t('common.unnamed');
      if (
        qLower &&
        !name.toLowerCase().includes(qLower) &&
        !spaceName.toLowerCase().includes(qLower)
      ) {
        continue;
      }

      list.push({
        id: item.id,
        name,
        avatar: item.avatar,
        type: item.type,
        spaceName,
        disabled: mode === 'move' && item.id === node.parentId,
      });
    }

    list.sort((a, b) => {
      if (a.type === 'space' && b.type !== 'space') return -1;
      if (a.type !== 'space' && b.type === 'space') return 1;
      const sc = a.spaceName.localeCompare(b.spaceName);
      if (sc !== 0) return sc;
      return a.name.localeCompare(b.name);
    });

    return list;
  }, [candidatesQuery.data, query, node.id, node.parentId, mode, workspace.userId, t]);

  const handleSelect = async (targetId: string) => {
    if (busy) return;
    setBusy(true);
    try {
      if (mode === 'copy') {
        const res = await window.colanode.executeMutation({
          type: 'node.duplicate',
          userId: workspace.userId,
          nodeId: node.id,
          targetParentId: targetId,
        });
        if (!res.success) {
          toast.error(res.error.message || t('nodeActions.duplicateError'));
          return;
        }
        toast.success(t('nodeActions.duplicated'));
        onOpenChange(false);
        void navigate({ to: '$nodeId', params: { nodeId: res.output.id } });
      } else {
        const res = await window.colanode.executeMutation({
          type: 'node.move',
          userId: workspace.userId,
          nodeId: node.id,
          targetParentId: targetId,
        });
        if (!res.success) {
          toast.error(res.error.message || t('nodeActions.moveError'));
          return;
        }
        if (res.output.moved) {
          toast.success(t('nodeActions.moved'));
        }
        onOpenChange(false);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {mode === 'copy' ? (
              <Copy className="size-4" />
            ) : (
              <FolderInput className="size-4" />
            )}
            {mode === 'copy'
              ? t('nodeActions.copyToTitle', { name: node.name })
              : t('nodeActions.moveToTitle', { name: node.name })}
          </DialogTitle>
          <DialogDescription>
            {mode === 'copy'
              ? t('nodeActions.copyToDesc')
              : t('nodeActions.moveToDesc')}
          </DialogDescription>
        </DialogHeader>
        <div className="relative">
          <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('nodeActions.searchDestinations')}
            className="pl-8"
          />
        </div>
        <div className="max-h-72 overflow-y-auto space-y-1 pr-1">
          {destinations.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              {t('nodeActions.noDestinations')}
            </p>
          ) : (
            destinations.map((dest) => (
              <Button
                key={dest.id}
                type="button"
                variant="ghost"
                disabled={busy || dest.disabled}
                className="w-full justify-start gap-2 h-9 px-2 font-normal"
                onClick={() => void handleSelect(dest.id)}
              >
                <Avatar
                  id={dest.id}
                  name={dest.name}
                  avatar={dest.avatar}
                  className="size-4 shrink-0"
                />
                <span className="truncate flex-1 text-left">{dest.name}</span>
                <span className="text-xs text-muted-foreground shrink-0">
                  {dest.disabled
                    ? t('nodeActions.currentLocation')
                    : dest.type === 'space'
                      ? t('nodeActions.spaceBadge')
                      : dest.spaceName}
                </span>
              </Button>
            ))
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
};
