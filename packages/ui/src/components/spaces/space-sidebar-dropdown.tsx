import { useNavigate } from '@tanstack/react-router';
import {
  Database,
  Ellipsis,
  Folder,
  MessageCircle,
  Plus,
  Settings,
  StickyNote,
  Upload,
} from 'lucide-react';
import { Fragment, useRef, useState } from 'react';
import { toast } from 'sonner';

import type { TransferBundle } from '@colanode/client/mutations';
import { LocalSpaceNode } from '@colanode/client/types';
import { extractNodeRole, hasNodeRole } from '@colanode/core';
import { ChannelCreateDialog } from '@colanode/ui/components/channels/channel-create-dialog';
import { DatabaseCreateDialog } from '@colanode/ui/components/databases/database-create-dialog';
import { FolderCreateDialog } from '@colanode/ui/components/folders/folder-create-dialog';
import { PageCreateDialog } from '@colanode/ui/components/pages/page-create-dialog';
import { useI18n } from '@colanode/ui/contexts/i18n';
import { useWorkspace } from '@colanode/ui/contexts/workspace';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@colanode/ui/components/ui/dropdown-menu';

interface SpaceSidebarDropdownProps {
  space: LocalSpaceNode;
}

export const SpaceSidebarDropdown = ({ space }: SpaceSidebarDropdownProps) => {
  const { t } = useI18n();
  const workspace = useWorkspace();
  const navigate = useNavigate({ from: '/workspace/$userId' });

  const fileInputRef = useRef<HTMLInputElement>(null);
  const role = extractNodeRole(space, workspace.userId);
  const canEdit = role ? hasNodeRole(role, 'editor') : false;
  const canAdmin = role ? hasNodeRole(role, 'admin') : false;

  const handleImportFile = async (file: File) => {
    try {
      const text = await file.text();
      const bundle = JSON.parse(text) as TransferBundle;
      const res = await window.colanode.executeMutation({
        type: 'workspace.transfer.import',
        userId: workspace.userId,
        targetParentId: space.id,
        bundle,
      });
      if (!res.success) {
        toast.error(res.error.message || t('transfer.importError'));
        return;
      }
      toast.success(
        t('transfer.imported', {
          nodes: res.output.importedNodes,
          files: res.output.importedFiles,
        })
      );
      if (res.output.rootNodeId) {
        void navigate({
          to: '$nodeId',
          params: { nodeId: res.output.rootNodeId },
        });
      }
    } catch {
      toast.error(t('transfer.importError'));
    }
  };

  const [openCreatePage, setOpenCreatePage] = useState(false);
  const [openCreateChannel, setOpenCreateChannel] = useState(false);
  const [openCreateDatabase, setOpenCreateDatabase] = useState(false);
  const [openCreateFolder, setOpenCreateFolder] = useState(false);

  return (
    <Fragment>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button className="text-muted-foreground opacity-0 transition-opacity group-hover/sidebar-space:opacity-100 flex items-center justify-center p-0 mr-1 size-4 focus-visible:outline-none focus-visible:ring-0 cursor-pointer">
            <Ellipsis />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent className="ml-1 w-72">
          <DropdownMenuLabel>
            {space.name ?? t('common.unnamed')}
          </DropdownMenuLabel>
          {canEdit && (
            <Fragment>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onSelect={() => setOpenCreatePage(true)}
                className="flex flex-row items-center gap-2 cursor-pointer"
              >
                <StickyNote className="size-4" />
                <span>{t('spaces.addPage')}</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => setOpenCreateChannel(true)}
                className="flex flex-row items-center gap-2 cursor-pointer"
              >
                <MessageCircle className="size-4" />
                <span>{t('spaces.addChannel')}</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => setOpenCreateDatabase(true)}
                className="flex flex-row items-center gap-2 cursor-pointer"
              >
                <Database className="size-4" />
                <span>{t('spaces.addDatabase')}</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => setOpenCreateFolder(true)}
                className="flex flex-row items-center gap-2 cursor-pointer"
              >
                <Folder className="size-4" />
                <span>{t('spaces.addFolder')}</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => fileInputRef.current?.click()}
                className="flex flex-row items-center gap-2 cursor-pointer"
              >
                <Upload className="size-4" />
                <span>{t('transfer.importButton')}</span>
              </DropdownMenuItem>
            </Fragment>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onClick={() =>
              navigate({
                to: '$nodeId',
                params: { nodeId: space.id },
              })
            }
            className="flex flex-row items-center gap-2 cursor-pointer"
          >
            <Settings className="size-4" />
            <span>{t('common.settings')}</span>
          </DropdownMenuItem>
          {canAdmin && (
            <DropdownMenuItem
              onClick={() =>
                navigate({
                  to: '$nodeId',
                  params: { nodeId: space.id },
                })
              }
              className="flex flex-row items-center gap-2 cursor-pointer"
            >
              <Plus className="size-4" />
              <span>{t('spaces.addCollaborators')}</span>
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <input
        ref={fileInputRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={(e) => {
          const selected = e.target.files?.[0];
          e.target.value = '';
          if (selected) {
            void handleImportFile(selected);
          }
        }}
      />
      {openCreateChannel && (
        <ChannelCreateDialog
          spaceId={space.id}
          open={openCreateChannel}
          onOpenChange={setOpenCreateChannel}
        />
      )}
      {openCreatePage && (
        <PageCreateDialog
          spaceId={space.id}
          open={openCreatePage}
          onOpenChange={setOpenCreatePage}
        />
      )}
      {openCreateDatabase && (
        <DatabaseCreateDialog
          spaceId={space.id}
          open={openCreateDatabase}
          onOpenChange={setOpenCreateDatabase}
        />
      )}
      {openCreateFolder && (
        <FolderCreateDialog
          spaceId={space.id}
          open={openCreateFolder}
          onOpenChange={setOpenCreateFolder}
        />
      )}
    </Fragment>
  );
};
