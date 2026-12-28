import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { toast } from 'sonner';

import { collections } from '@colanode/ui/collections';
import { LogoutBreadcrumb } from '@colanode/ui/components/auth/logout-breadcrumb';
import { Container } from '@colanode/ui/components/layouts/containers/container';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@colanode/ui/components/ui/alert-dialog';
import { Button } from '@colanode/ui/components/ui/button';
import { Separator } from '@colanode/ui/components/ui/separator';
import { Spinner } from '@colanode/ui/components/ui/spinner';
import { useI18n } from '@colanode/ui/contexts/i18n';
import { useLocalAiOptional } from '@colanode/ui/contexts/local-ai';
import { useWorkspace } from '@colanode/ui/contexts/workspace';
import { useMutation } from '@colanode/ui/hooks/use-mutation';

export const LogoutContainer = () => {
  const { t } = useI18n();
  const workspace = useWorkspace();
  const ai = useLocalAiOptional();
  const navigate = useNavigate();
  const { mutate, isPending } = useMutation();
  const [confirmOpen, setConfirmOpen] = useState(false);

  const performLogout = () => {
    ai?.clearWorkspaceStorage();
    mutate({
      input: {
        type: 'account.logout',
        accountId: workspace.accountId,
      },
      onSuccess() {
        const hasOtherAccounts = Array.from(collections.accounts.values()).some(
          (account) => account.id !== workspace.accountId
        );
        navigate({
          to: hasOtherAccounts ? '/' : '/auth/login',
          replace: true,
        });
      },
      onError(error) {
        toast.error(error.message);
      },
    });
  };

  return (
    <Container type="full" breadcrumb={<LogoutBreadcrumb />}>
      <div className="max-w-4xl space-y-8">
        <div className="space-y-6">
          <div>
            <h2 className="text-2xl font-semibold tracking-tight">
              {t('accounts.logoutTitle')}
            </h2>
            <Separator className="mt-3" />
          </div>
          <div className="flex flex-col gap-6 md:flex-row md:items-center md:justify-between">
            <div className="flex-1 space-y-2">
              <h3 className="font-semibold">{t('accounts.signOutTitle')}</h3>
              <p className="text-sm text-muted-foreground">
                {t('accounts.signOutDesc')}
              </p>
            </div>
            <div className="w-full md:w-auto md:shrink-0">
              <Button
                variant="destructive"
                disabled={isPending}
                className="w-full cursor-pointer md:w-20"
                onClick={() => {
                  if ((ai?.activeJobsCount ?? 0) > 0) {
                    setConfirmOpen(true);
                    return;
                  }
                  performLogout();
                }}
              >
                {isPending && <Spinner className="mr-1" />}
                {t('accounts.logoutTitle')}
              </Button>
            </div>
          </div>
        </div>
      </div>
      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('ai.logout.confirmTitle')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('ai.logout.confirmDesc', { count: ai?.activeJobsCount ?? 0 })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={performLogout}>
              {t('ai.logout.confirmAction')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Container>
  );
};
