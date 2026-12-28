import { Loader2, Sparkles } from 'lucide-react';

import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@colanode/ui/components/ui/tooltip';
import { useI18n } from '@colanode/ui/contexts/i18n';
import { useLocalAiOptional } from '@colanode/ui/contexts/local-ai';
import { cn } from '@colanode/ui/lib/utils';

interface AiTriggerButtonProps {
  variant: 'desktop-sidebar' | 'mobile-header';
}

export const AiTriggerButton = ({ variant }: AiTriggerButtonProps) => {
  const ai = useLocalAiOptional();
  const { t } = useI18n();

  if (!ai) {
    return null;
  }

  const isUnavailable = !ai.status?.enabled || !ai.status?.available;
  const hasHistory = ai.entries.length > 0;
  const isDisabled = isUnavailable && !hasHistory;
  const activeCount = ai.activeJobsCount;

  const tooltipText = isUnavailable
    ? ai.status?.reason === 'disabled'
      ? t('ai.status.disabled')
      : t('ai.status.offline')
    : activeCount > 0
      ? t('ai.buttonActiveBadge', { count: activeCount })
      : t('ai.buttonLabel');

  const handleClick = () => {
    if (isDisabled) {
      return;
    }
    if (ai.isOpen) {
      ai.closePanel();
    } else {
      ai.openPanel();
    }
  };

  if (variant === 'desktop-sidebar') {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <span className="inline-flex">
            <button
              type="button"
              disabled={isDisabled}
              aria-label={t('ai.buttonLabel')}
              onClick={handleClick}
              className={cn(
                'w-10 h-10 flex items-center justify-center rounded-md relative transition-colors',
                isDisabled
                  ? 'opacity-45 cursor-not-allowed text-muted-foreground'
                  : 'cursor-pointer hover:bg-sidebar-accent',
                isUnavailable && hasHistory && 'opacity-70',
                ai.isOpen && !isDisabled && 'bg-sidebar-accent'
              )}
            >
              {activeCount > 0 ? (
                <Loader2 className="size-5 animate-spin text-foreground" />
              ) : (
                <Sparkles
                  className={cn(
                    'size-5',
                    ai.isOpen && !isDisabled
                      ? 'text-foreground'
                      : 'text-muted-foreground'
                  )}
                />
              )}
              {activeCount > 0 && (
                <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-medium text-primary-foreground">
                  {activeCount}
                </span>
              )}
            </button>
          </span>
        </TooltipTrigger>
        <TooltipContent side="right">{tooltipText}</TooltipContent>
      </Tooltip>
    );
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex">
          <button
            type="button"
            disabled={isDisabled}
            aria-label={t('ai.buttonLabel')}
            onClick={handleClick}
            className={cn(
              'relative flex h-7 items-center gap-1 rounded-md px-2 text-xs transition-colors',
              isDisabled
                ? 'opacity-45 cursor-not-allowed text-muted-foreground'
                : 'cursor-pointer text-muted-foreground hover:bg-accent hover:text-foreground',
              isUnavailable && hasHistory && 'opacity-70',
              ai.isOpen && !isDisabled && 'bg-accent text-foreground'
            )}
          >
            {activeCount > 0 ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Sparkles className="size-3.5" />
            )}
            <span className="hidden xs:inline">{t('ai.buttonLabel')}</span>
            {activeCount > 0 && (
              <span className="ml-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-medium text-primary-foreground">
                {activeCount}
              </span>
            )}
          </button>
        </span>
      </TooltipTrigger>
      <TooltipContent side="bottom">{tooltipText}</TooltipContent>
    </Tooltip>
  );
};
