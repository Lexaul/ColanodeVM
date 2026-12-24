import { toast } from 'sonner';

import type { LocalNode, LocalSpaceNode } from '@colanode/client/types';
import { extractNodeRole, hasNodeRole } from '@colanode/core';
import type { WorkspaceCollections } from '@colanode/ui/collections';

export const SIDEBAR_NODE_DND_TYPE = 'sidebar-node';

export interface SidebarDragItem {
  id: string;
  type: 'page' | 'database' | 'folder' | 'channel';
  parentId: string | null;
  rootId: string;
  name: string;
}

export const canEditInRoot = (
  collections: WorkspaceCollections,
  rootId: string,
  userId: string
): boolean => {
  const root = collections.nodes.get(rootId) as LocalSpaceNode | undefined;
  if (!root || root.type !== 'space') {
    return false;
  }
  const role = extractNodeRole(root, userId);
  return role ? hasNodeRole(role, 'editor') : false;
};

export const canAdminInRoot = (
  collections: WorkspaceCollections,
  rootId: string,
  userId: string
): boolean => {
  const root = collections.nodes.get(rootId) as LocalSpaceNode | undefined;
  if (!root || root.type !== 'space') {
    return false;
  }
  const role = extractNodeRole(root, userId);
  return role ? hasNodeRole(role, 'admin') : false;
};

export const isNodeDescendantOf = (
  collections: WorkspaceCollections,
  candidateId: string,
  ancestorId: string
): boolean => {
  let currentId: string | null = candidateId;
  const visited = new Set<string>();
  while (currentId && !visited.has(currentId)) {
    if (currentId === ancestorId) {
      return true;
    }
    visited.add(currentId);
    const node = collections.nodes.get(currentId) as LocalNode | undefined;
    currentId = node?.parentId ?? null;
  }
  return false;
};

export const canDropSidebarNode = (
  item: SidebarDragItem,
  targetId: string,
  targetType: 'space' | 'page' | 'folder',
  targetRootId: string,
  collections: WorkspaceCollections,
  userId: string
): boolean => {
  if (item.id === targetId || item.parentId === targetId) {
    return false;
  }
  if (item.type === 'channel' && targetType !== 'space') {
    return false;
  }
  if (!canEditInRoot(collections, item.rootId, userId)) {
    return false;
  }
  if (!canEditInRoot(collections, targetRootId, userId)) {
    return false;
  }
  if (item.rootId !== targetRootId && !canAdminInRoot(collections, item.rootId, userId)) {
    return false;
  }
  if (isNodeDescendantOf(collections, targetId, item.id)) {
    return false;
  }
  return true;
};

export const executeSidebarNodeMove = async ({
  userId,
  nodeId,
  targetParentId,
  successMessage,
  errorFallback,
}: {
  userId: string;
  nodeId: string;
  targetParentId: string;
  successMessage: string;
  errorFallback: string;
}) => {
  const result = await window.colanode.executeMutation({
    type: 'node.move',
    userId,
    nodeId,
    targetParentId,
  });

  if (!result.success) {
    toast.error(result.error.message || errorFallback);
    return false;
  }

  if (result.output.moved) {
    toast.success(successMessage);
  }
  return true;
};
