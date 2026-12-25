import { useNavigate } from '@tanstack/react-router';
import { Copy, Download, FileDown, FolderInput, Image, LetterText, Settings, Trash2 } from 'lucide-react';
import { Fragment, useState } from 'react';
import { toast } from 'sonner';

import { LocalPageNode } from '@colanode/client/types';
import { NodeRole, hasNodeRole } from '@colanode/core';
import { NodeCollaboratorAudit } from '@colanode/ui/components/collaborators/node-collaborator-audit';
import { NodeDeleteDialog } from '@colanode/ui/components/nodes/node-delete-dialog';
import { NodeMoveDialog } from '@colanode/ui/components/nodes/node-move-dialog';
import { RoleBadge } from '@colanode/ui/components/ui/role-badge';
import { PageUpdateDialog } from '@colanode/ui/components/pages/page-update-dialog';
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

interface PageSettingsProps {
  page: LocalPageNode;
  role: NodeRole;
}

export const PageSettings = ({ page, role }: PageSettingsProps) => {
  const { t } = useI18n();
  const workspace = useWorkspace();
  const navigate = useNavigate({ from: '/workspace/$userId' });
  const [showUpdateDialog, setShowUpdateDialog] = useState(false);
  const [showDeleteDialog, setShowDeleteModal] = useState(false);
  const [showMoveDialog, setShowMoveDialog] = useState(false);
  const [showCopyDialog, setShowCopyDialog] = useState(false);
  const [isDuplicating, setIsDuplicating] = useState(false);

  const handleDuplicate = async () => {
    if (!canEdit || isDuplicating) return;
    setIsDuplicating(true);
    try {
      const res = await window.colanode.executeMutation({
        type: 'node.duplicate',
        userId: workspace.userId,
        nodeId: page.id,
      });
      if (!res.success) {
        toast.error(res.error.message || t('nodeActions.duplicateError'));
        return;
      }
      toast.success(t('nodeActions.duplicated'));
      void navigate({ to: '$nodeId', params: { nodeId: res.output.id } });
    } finally {
      setIsDuplicating(false);
    }
  };

  const canEdit = hasNodeRole(role, 'editor');
  const canDelete = hasNodeRole(role, 'admin');

  const handleExportTransfer = async () => {
    const res = await window.colanode.executeMutation({
      type: 'workspace.transfer.export',
      userId: workspace.userId,
      nodeId: page.id,
    });
    if (!res.success) {
      toast.error(res.error.message || t('transfer.exportError'));
      return;
    }
    const content = JSON.stringify(res.output.bundle);
    const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = res.output.filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    if (res.output.skippedFiles > 0) {
      toast.warning(
        t('transfer.exportedWithSkipped', { count: res.output.skippedFiles })
      );
    } else {
      toast.success(t('transfer.exported'));
    }
  };

  const handleExportPdf = () => {
    const previousTitle = document.title;
    const exportTitle = page.name.trim() || 'Colanode Page';
    let restored = false;

    const restoreTitle = () => {
      if (restored) {
        return;
      }
      restored = true;
      document.title = previousTitle;
      window.removeEventListener('afterprint', restoreTitle);
    };

    document.title = exportTitle;
    window.addEventListener('afterprint', restoreTitle);

    // Wait briefly so the Radix dropdown portal unmounts and unlocks scroll before print preview
    window.setTimeout(() => {
      try {
        window.print();
      } finally {
        window.setTimeout(restoreTitle, 1000);
      }
    }, 150);
  };

  return (
    <Fragment>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Settings className="size-4 cursor-pointer text-muted-foreground hover:text-foreground" />
        </DropdownMenuTrigger>
        <DropdownMenuContent side="bottom" className="mr-2 w-80 max-w-[calc(100vw-2rem)]">
          <DropdownMenuLabel className="flex items-center justify-between gap-2">
            <span className="truncate">{page.name}</span>
            <RoleBadge
              role={role}
              title={!canDelete ? t('permissions.adminOnlyDelete') : undefined}
            />
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            className="flex items-center gap-2 cursor-pointer"
            onClick={() => {
              if (!canEdit) {
                return;
              }

              setShowUpdateDialog(true);
            }}
            disabled={!canEdit}
          >
            <LetterText className="size-4" />
            {t('common.rename')}
          </DropdownMenuItem>
          <DropdownMenuItem
            className="flex items-center gap-2 cursor-pointer"
            disabled={!canEdit}
            onClick={() => {
              if (!canEdit) {
                return;
              }

              setShowUpdateDialog(true);
            }}
          >
            <Image className="size-4" />
            {t('common.updateIcon')}
          </DropdownMenuItem>
          <DropdownMenuItem
            className="flex items-center gap-2 cursor-pointer"
            disabled={!canEdit || isDuplicating}
            onClick={() => void handleDuplicate()}
          >
            <Copy className="size-4" />
            {t('common.duplicate')}
          </DropdownMenuItem>
          <DropdownMenuItem
            className="flex items-center gap-2 cursor-pointer"
            disabled={!canEdit}
            onClick={() => {
              if (!canEdit) return;
              setShowCopyDialog(true);
            }}
          >
            <Copy className="size-4" />
            {t('nodeActions.copyTo')}
          </DropdownMenuItem>
          <DropdownMenuItem
            className="flex items-center gap-2 cursor-pointer"
            disabled={!canEdit}
            onClick={() => {
              if (!canEdit) return;
              setShowMoveDialog(true);
            }}
          >
            <FolderInput className="size-4" />
            {t('nodeActions.moveTo')}
          </DropdownMenuItem>
          <DropdownMenuItem
            className="flex items-center gap-2 cursor-pointer"
            onClick={handleExportPdf}
          >
            <FileDown className="size-4" />
            {t('common.exportPdf')}
          </DropdownMenuItem>
          <DropdownMenuItem
            className="flex items-center gap-2 cursor-pointer"
            onClick={() => void handleExportTransfer()}
          >
            <Download className="size-4" />
            {t('transfer.exportButton')}
          </DropdownMenuItem>
          <span
            className="block"
            title={!canDelete ? t('permissions.adminOnlyDelete') : undefined}
          >
            <DropdownMenuItem
              className="flex items-center gap-2 cursor-pointer"
              disabled={!canDelete}
              onClick={() => {
                if (!canDelete) return;
                setShowDeleteModal(true);
              }}
            >
              <Trash2 className="size-4" />
              {t('common.delete')}
            </DropdownMenuItem>
          </span>
          <DropdownMenuSeparator />
          <DropdownMenuLabel>{t('common.createdBy')}</DropdownMenuLabel>
          <DropdownMenuItem>
            <NodeCollaboratorAudit
              collaboratorId={page.createdBy}
              date={page.createdAt}
            />
          </DropdownMenuItem>
          {page.updatedBy && page.updatedAt && (
            <Fragment>
              <DropdownMenuSeparator />
              <DropdownMenuLabel>{t('common.lastUpdatedBy')}</DropdownMenuLabel>
              <DropdownMenuItem>
                <NodeCollaboratorAudit
                  collaboratorId={page.updatedBy}
                  date={page.updatedAt}
                />
              </DropdownMenuItem>
            </Fragment>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <NodeDeleteDialog
        id={page.id}
        title={t('pages.deleteConfirmTitle')}
        description={t('pages.deleteConfirmDesc')}
        open={showDeleteDialog}
        onOpenChange={setShowDeleteModal}
      />
      <PageUpdateDialog
        page={page}
        role={role}
        open={showUpdateDialog}
        onOpenChange={setShowUpdateDialog}
      />
      <NodeMoveDialog
        node={page}
        mode="move"
        open={showMoveDialog}
        onOpenChange={setShowMoveDialog}
      />
      <NodeMoveDialog
        node={page}
        mode="copy"
        open={showCopyDialog}
        onOpenChange={setShowCopyDialog}
      />
    </Fragment>
  );
};
