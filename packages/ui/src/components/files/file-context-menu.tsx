import { useNavigate } from '@tanstack/react-router';
import { Folder, Trash2 } from 'lucide-react';
import { Fragment, useState } from 'react';

import { NodeDeleteDialog } from '@colanode/ui/components/nodes/node-delete-dialog';
import { useI18n } from '@colanode/ui/contexts/i18n';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuShortcut,
  ContextMenuTrigger,
} from '@colanode/ui/components/ui/context-menu';

interface FileContextMenuProps {
  id: string;
  children: React.ReactNode;
}

export const FileContextMenu = ({ id, children }: FileContextMenuProps) => {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [openDelete, setOpenDelete] = useState(false);

  return (
    <Fragment>
      <ContextMenu>
        <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
        <ContextMenuContent className="w-64">
          <ContextMenuItem
            onSelect={() => {
              navigate({
                from: '/workspace/$userId',
                to: '$nodeId',
                params: { nodeId: id },
              });
            }}
            className="pl-2"
          >
            <ContextMenuShortcut className="ml-0">
              <Folder className="mr-2 size-4" />
            </ContextMenuShortcut>
            {t('common.open')}
          </ContextMenuItem>
          <ContextMenuItem
            onClick={() => setOpenDelete(true)}
            className="flex items-center gap-x-2 pl-2 text-red-500 cursor-pointer"
          >
            <ContextMenuShortcut className="ml-0">
              <Trash2 className="size-4 text-red-500" />
            </ContextMenuShortcut>
            <span className="text-red-500">{t('common.delete')}</span>
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
      <NodeDeleteDialog
        id={id}
        title={t('files.deleteConfirmTitle')}
        description={t('files.deleteConfirmDesc')}
        open={openDelete}
        onOpenChange={setOpenDelete}
      />
    </Fragment>
  );
};
