import { Check, Cloud, CloudOff, Loader2, Upload } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';

import { Button } from '@colanode/ui/components/ui/button';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@colanode/ui/components/ui/tooltip';
import { useI18n } from '@colanode/ui/contexts/i18n';
import { useWorkspace } from '@colanode/ui/contexts/workspace';
import { useLiveQuery } from '@colanode/ui/hooks/use-live-query';
import { useMutation } from '@colanode/ui/hooks/use-mutation';

const MUTATION_TIMEOUT_MS = 15_000;
const UPLOAD_STALL_TIMEOUT_MS = 20_000;

interface WorkspaceSyncStatusInnerProps {
  userId: string;
}

const WorkspaceSyncStatusInner = ({
  userId,
}: WorkspaceSyncStatusInnerProps) => {
  const [now, setNow] = useState(() => Date.now());
  const [lastManualRetryAt, setLastManualRetryAt] = useState(0);
  const { t } = useI18n();
  const { mutate, isPending: isRetrying } = useMutation();

  const syncStatusQuery = useLiveQuery({
    type: 'workspace.sync.status.get',
    userId,
  });

  const status = syncStatusQuery.data;

  const pendingMutations = status?.pendingMutationsCount ?? 0;
  const failedMutations = status?.failedMutationsCount ?? 0;
  const pendingUploads = status?.pendingUploadsCount ?? 0;
  const uploadingUploads = status?.uploadingUploadsCount ?? 0;
  const failedUploads = status?.failedUploadsCount ?? 0;
  const activeUploads = pendingUploads + uploadingUploads;
  const totalPending = pendingMutations + activeUploads + failedUploads;

  const oldestMutationMs = status?.oldestMutationAt
    ? Date.parse(status.oldestMutationAt)
    : null;
  const oldestUploadMs = status?.oldestPendingUploadAt
    ? Date.parse(status.oldestPendingUploadAt)
    : null;
  const lastUploadProgressMs = status?.lastUploadProgressAt
    ? Date.parse(status.lastUploadProgressAt)
    : null;

  const mutationElapsedMs =
    pendingMutations > 0 && oldestMutationMs !== null
      ? now - Math.max(oldestMutationMs, lastManualRetryAt)
      : 0;

  const uploadActivityBaseMs = Math.max(
    lastUploadProgressMs ?? 0,
    oldestUploadMs ?? 0,
    lastManualRetryAt
  );
  const uploadStallElapsedMs =
    activeUploads > 0 && uploadActivityBaseMs > 0
      ? now - uploadActivityBaseMs
      : 0;

  const isWithinManualRetryGrace =
    lastManualRetryAt > 0 && now - lastManualRetryAt < MUTATION_TIMEOUT_MS;

  const isTimedOut =
    mutationElapsedMs >= MUTATION_TIMEOUT_MS ||
    uploadStallElapsedMs >= UPLOAD_STALL_TIMEOUT_MS;

  const hasErrorOrOffline =
    status !== null &&
    status !== undefined &&
    (!status.isServerAvailable ||
      failedMutations > 0 ||
      failedUploads > 0 ||
      Boolean(status.lastSyncError));

  const isUnsynced =
    totalPending > 0 &&
    !isRetrying &&
    ((hasErrorOrOffline && !isWithinManualRetryGrace) || isTimedOut);

  const handleManualRetry = () => {
    setLastManualRetryAt(Date.now());
    setNow(Date.now());
    mutate({
      input: {
        type: 'workspace.sync.retry',
        userId,
      },
      onError(error) {
        toast.error(error.message || t('syncStatus.retryFailed'));
      },
    });
  };

  useEffect(() => {
    if (totalPending === 0 || isUnsynced) {
      return;
    }

    const timer = window.setInterval(() => {
      setNow(Date.now());
    }, 1000);

    return () => {
      window.clearInterval(timer);
    };
  }, [totalPending, isUnsynced]);

  useEffect(() => {
    if (totalPending === 0) {
      return;
    }

    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [totalPending]);

  useEffect(() => {
    if (totalPending === 0) {
      return;
    }

    const handleOnline = () => {
      mutate({
        input: {
          type: 'workspace.sync.retry',
          userId,
        },
      });
    };

    window.addEventListener('online', handleOnline);
    return () => {
      window.removeEventListener('online', handleOnline);
    };
  }, [totalPending, userId, mutate]);

  if (syncStatusQuery.isPending || !status) {
    return null;
  }

  if (totalPending === 0) {
    const lastSyncedText = status.lastSyncedAt
      ? t('syncStatus.lastSynced', {
          time: new Date(status.lastSyncedAt).toLocaleTimeString(),
        })
      : t('syncStatus.allSavedTooltip');

    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <div className="flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-muted-foreground select-none">
            <span className="relative flex items-center justify-center">
              <Cloud className="size-3.5 text-emerald-600 dark:text-emerald-400" />
              <Check className="size-2 absolute text-emerald-600 dark:text-emerald-400 stroke-[3]" />
            </span>
            <span className="hidden sm:inline">{t('syncStatus.allSaved')}</span>
          </div>
        </TooltipTrigger>
        <TooltipContent side="bottom">{lastSyncedText}</TooltipContent>
      </Tooltip>
    );
  }

  if (isUnsynced) {
    const details: string[] = [];
    if (pendingMutations > 0) {
      details.push(
        t('syncStatus.pendingMutations', { count: pendingMutations })
      );
    }
    if (activeUploads + failedUploads > 0) {
      details.push(
        t('syncStatus.pendingUploads', {
          count: activeUploads + failedUploads,
        })
      );
    }
    if (!status.isServerAvailable) {
      details.push(t('syncStatus.serverUnavailable'));
    } else if (status.lastSyncError) {
      details.push(t('syncStatus.errorReason', { error: status.lastSyncError }));
    } else if (isTimedOut) {
      details.push(t('syncStatus.timeoutHint'));
    }

    return (
      <div className="flex items-center gap-1.5">
        <Tooltip>
          <TooltipTrigger asChild>
            <div className="flex items-center gap-1.5 rounded-md bg-amber-500/10 px-2 py-1 text-xs font-medium text-amber-700 dark:text-amber-400 select-none">
              <CloudOff className="size-3.5 shrink-0" />
              <span>
                {totalPending > 1
                  ? t('syncStatus.unsyncedCount', { count: totalPending })
                  : t('syncStatus.unsynced')}
              </span>
            </div>
          </TooltipTrigger>
          <TooltipContent side="bottom" className="max-w-xs space-y-1">
            {details.map((line, index) => (
              <p key={index}>{line}</p>
            ))}
            <p className="opacity-80">{t('syncStatus.retryHint')}</p>
          </TooltipContent>
        </Tooltip>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-6 px-2 text-xs gap-1"
          onClick={handleManualRetry}
          disabled={isRetrying}
        >
          <Upload className="size-3" />
          {t('syncStatus.retryButton')}
        </Button>
      </div>
    );
  }

  const savingLabel =
    activeUploads > 0 && status.activeUploadProgress !== null
      ? t('syncStatus.savingProgress', {
          progress: status.activeUploadProgress,
        })
      : t('syncStatus.saving');

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <div className="flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-muted-foreground select-none">
          <Loader2 className="size-3.5 animate-spin" />
          <span>{savingLabel}</span>
        </div>
      </TooltipTrigger>
      <TooltipContent side="bottom">
        {t('syncStatus.savingTooltip')}
      </TooltipContent>
    </Tooltip>
  );
};

export const WorkspaceSyncStatus = () => {
  const workspace = useWorkspace();

  if (!workspace?.userId) {
    return null;
  }

  return <WorkspaceSyncStatusInner userId={workspace.userId} />;
};
