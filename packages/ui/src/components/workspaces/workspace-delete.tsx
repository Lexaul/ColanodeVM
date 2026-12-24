import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { toast } from 'sonner';

import { collections } from '@colanode/ui/collections';

import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@colanode/ui/components/ui/alert-dialog';
import { Button } from '@colanode/ui/components/ui/button';
import { Spinner } from '@colanode/ui/components/ui/spinner';
import { useI18n } from '@colanode/ui/contexts/i18n';
import { useWorkspace } from '@colanode/ui/contexts/workspace';
import { useMutation } from '@colanode/ui/hooks/use-mutation';

export const WorkspaceDelete = () => {
  const workspace = useWorkspace();
  const { t } = useI18n();
  const navigate = useNavigate();
  const { mutate, isPending } = useMutation();

  const [showDeleteModal, setShowDeleteModal] = useState(false);

  return (
    <>
      <div className="flex items-center justify-between gap-6">
        <div className="flex-1 space-y-1">
          <h3 className="font-semibold">{t('workspaces.deleteWorkspace')}</h3>
          <p className="text-sm text-muted-foreground">
            {t('workspaces.deleteWorkspaceWarning')}
          </p>
        </div>
        <div className="shrink-0">
          <Button
            variant="destructive"
            onClick={() => {
              setShowDeleteModal(true);
            }}
            className="w-20"
          >
            {t('common.delete')}
          </Button>
        </div>
      </div>
      <AlertDialog open={showDeleteModal} onOpenChange={setShowDeleteModal}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t('workspaces.deleteConfirmTitle')}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t('workspaces.deleteConfirmDesc')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            <Button
              variant="destructive"
              disabled={isPending}
              onClick={() => {
                mutate({
                  input: {
                    type: 'workspace.delete',
                    userId: workspace.userId,
                  },
                  onSuccess() {
                    setShowDeleteModal(false);
                    toast.success(t('workspaces.workspaceDeleted'));

                    const nextWorkspace = Array.from(
                      collections.workspaces.values()
                    ).find(
                      (item) =>
                        item.userId !== workspace.userId &&
                        collections.accounts.has(item.accountId)
                    );

                    if (nextWorkspace) {
                      navigate({
                        to: '/workspace/$userId',
                        params: { userId: nextWorkspace.userId },
                        replace: true,
                      });
                    } else {
                      navigate({
                        to: '/create',
                        replace: true,
                      });
                    }
                  },
                  onError(error) {
                    toast.error(error.message);
                  },
                });
              }}
            >
              {isPending && <Spinner className="mr-1" />}
              {t('common.delete')}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
};
