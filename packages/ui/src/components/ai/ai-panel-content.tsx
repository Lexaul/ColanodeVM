import {
  AlertCircle,
  Check,
  Copy,
  FileText,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
  Sparkles,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { AiMarkdown } from '@colanode/ui/components/ai/ai-markdown';
import { Badge } from '@colanode/ui/components/ui/badge';
import { Button } from '@colanode/ui/components/ui/button';
import { Checkbox } from '@colanode/ui/components/ui/checkbox';
import { Textarea } from '@colanode/ui/components/ui/textarea';
import { useI18n } from '@colanode/ui/contexts/i18n';
import { type AiSessionEntry, useLocalAi } from '@colanode/ui/contexts/local-ai';
import { useIsMobile } from '@colanode/ui/hooks/use-is-mobile';
import { cn } from '@colanode/ui/lib/utils';

const MAX_QUESTION_CHARS = 1000;
const CHAR_COUNT_THRESHOLD = 800;
const MAX_ACTIVE_JOBS_PER_USER = 2;

interface AiPanelContentProps {
  onNavigateSource: (nodeId: string) => void;
  onClose: () => void;
}

export const AiPanelContent = ({
  onNavigateSource,
  onClose,
}: AiPanelContentProps) => {
  const ai = useLocalAi();
  const { t } = useI18n();
  const isMobile = useIsMobile();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [copiedJobId, setCopiedJobId] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const selectedEntry: AiSessionEntry | null = ai.selectedJobId
    ? ai.entries.find((entry) => entry.jobId === ai.selectedJobId) ?? null
    : null;

  const isUnavailable = !ai.status?.enabled || !ai.status?.available;
  const isInputDisabled =
    isUnavailable || ai.isSubmitting || ai.activeJobsCount >= MAX_ACTIVE_JOBS_PER_USER;

  // Auto-focus only on desktop to avoid popping the virtual keyboard on mobile.
  useEffect(() => {
    if (ai.isOpen && !isMobile && !isUnavailable) {
      const timer = window.setTimeout(() => {
        textareaRef.current?.focus();
      }, 50);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [ai.isOpen, isMobile, isUnavailable]);

  // Live elapsed timer for processing job.
  useEffect(() => {
    if (selectedEntry?.status !== 'processing') {
      return undefined;
    }
    setNow(Date.now());
    const timer = window.setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [selectedEntry?.jobId, selectedEntry?.status]);

  const handleCopy = async (entry: AiSessionEntry) => {
    if (!entry.answer) {
      return;
    }
    try {
      await navigator.clipboard.writeText(entry.answer);
      setCopiedJobId(entry.jobId);
      window.setTimeout(() => {
        setCopiedJobId((prev) => (prev === entry.jobId ? null : prev));
      }, 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (
      !isMobile &&
      event.key === 'Enter' &&
      (event.metaKey || event.ctrlKey)
    ) {
      event.preventDefault();
      if (!isInputDisabled && ai.draftQuestion.trim().length > 0) {
        void ai.submitQuestion();
      }
    }
  };

  const processingSeconds =
    selectedEntry && selectedEntry.status === 'processing'
      ? Math.max(0, Math.floor((now - selectedEntry.createdAt) / 1000))
      : 0;

  return (
    <div className="flex h-full w-full flex-col bg-background text-foreground">
      {/* Header */}
      <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border px-3">
        <div className="flex min-w-0 items-center gap-2">
          <Sparkles className="size-4 shrink-0 text-primary" />
          <span className="truncate text-sm font-semibold">
            {t('ai.title')}
          </span>
          <Badge variant="secondary" className="shrink-0 text-[10px] px-1.5 py-0">
            {t('ai.readOnlyBadge')}
          </Badge>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {ai.entries.length > 0 && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-xs gap-1"
              onClick={() => ai.selectJob(null)}
            >
              <Plus className="size-3.5" />
              {t('ai.history.newQuestion')}
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-7"
            aria-label={t('common.close')}
            onClick={onClose}
          >
            <X className="size-4" />
          </Button>
        </div>
      </div>

      {/* Offline / disabled banner */}
      {isUnavailable && (
        <div className="flex items-center justify-between gap-2 border-b border-border bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-400">
          <span className="flex items-center gap-1.5 min-w-0">
            <AlertCircle className="size-3.5 shrink-0" />
            <span className="truncate">
              {ai.isCheckingStatus
                ? t('ai.status.checking')
                : ai.status?.reason === 'disabled'
                  ? t('ai.status.disabled')
                  : t('ai.status.offline')}
            </span>
          </span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-6 shrink-0 px-2 text-xs gap-1"
            disabled={ai.isCheckingStatus}
            onClick={() => void ai.refreshStatus()}
          >
            <RefreshCw
              className={cn('size-3', ai.isCheckingStatus && 'animate-spin')}
            />
            {t('ai.status.retryCheck')}
          </Button>
        </div>
      )}

      {/* Session history strip */}
      {ai.entries.length > 0 && (
        <div className="shrink-0 border-b border-border px-3 py-2">
          <div className="mb-1 text-[11px] font-medium text-muted-foreground">
            {t('ai.history.title')}
          </div>
          <div className="flex gap-1.5 overflow-x-auto pb-0.5">
            {ai.entries.map((entry) => {
              const isSelected = selectedEntry?.jobId === entry.jobId;
              const isActive =
                entry.status === 'queued' || entry.status === 'processing';
              return (
                <button
                  key={entry.jobId}
                  type="button"
                  onClick={() => ai.selectJob(entry.jobId)}
                  className={cn(
                    'flex max-w-[180px] shrink-0 items-center gap-1.5 rounded-md border px-2 py-1 text-left text-xs transition-colors cursor-pointer',
                    isSelected
                      ? 'border-primary bg-primary/10 text-foreground font-medium'
                      : 'border-border bg-muted/40 text-muted-foreground hover:bg-accent hover:text-foreground'
                  )}
                >
                  {isActive && (
                    <Loader2 className="size-3 shrink-0 animate-spin" />
                  )}
                  {entry.status === 'failed' && (
                    <AlertCircle className="size-3 shrink-0 text-destructive" />
                  )}
                  <span className="truncate">{entry.question}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Body */}
      <div className="flex-1 overflow-y-auto px-3 py-3 space-y-4">
        {!selectedEntry ? (
          <div className="flex h-full flex-col items-center justify-center px-4 text-center text-sm text-muted-foreground">
            <Sparkles className="mb-2 size-6 opacity-50" />
            <p>{t('ai.result.empty')}</p>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="rounded-md bg-muted/60 px-3 py-2 text-sm">
              <div className="mb-1 flex items-center gap-2 text-[11px] text-muted-foreground">
                <span className="truncate">
                  {selectedEntry.scope === 'page' && selectedEntry.pageTitle
                    ? t('ai.scope.currentPage', {
                        title: selectedEntry.pageTitle,
                      })
                    : t('ai.scope.workspace')}
                </span>
              </div>
              <p className="whitespace-pre-wrap break-words font-medium text-foreground">
                {selectedEntry.question}
              </p>
            </div>

            {selectedEntry.status === 'queued' && (
              <div className="flex items-center justify-between gap-2 rounded-md border border-border px-3 py-3 text-xs text-muted-foreground">
                <div className="flex items-center gap-2 min-w-0">
                  <Loader2 className="size-4 shrink-0 animate-spin" />
                  <span>
                    {t('ai.queue.queued', {
                      position: selectedEntry.position,
                      total: Math.max(
                        selectedEntry.queueLength,
                        selectedEntry.position
                      ),
                    })}
                  </span>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 shrink-0 text-xs"
                  disabled={selectedEntry.isCancelling}
                  onClick={() => void ai.cancelJob(selectedEntry.jobId)}
                >
                  {selectedEntry.isCancelling
                    ? t('ai.queue.cancelling')
                    : t('ai.queue.cancel')}
                </Button>
              </div>
            )}

            {selectedEntry.status === 'processing' && (
              <div className="flex items-center justify-between gap-2 rounded-md border border-border px-3 py-3 text-xs text-muted-foreground">
                <div className="flex items-center gap-2 min-w-0">
                  <Loader2 className="size-4 shrink-0 animate-spin" />
                  <span>
                    {processingSeconds >= 10
                      ? t('ai.queue.processingSlow', {
                          seconds: processingSeconds,
                        })
                      : t('ai.queue.processing', {
                          seconds: processingSeconds,
                        })}
                  </span>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 shrink-0 text-xs"
                  disabled={selectedEntry.isCancelling}
                  onClick={() => void ai.cancelJob(selectedEntry.jobId)}
                >
                  {selectedEntry.isCancelling
                    ? t('ai.queue.cancelling')
                    : t('ai.queue.cancel')}
                </Button>
              </div>
            )}

            {selectedEntry.status === 'cancelled' && (
              <div className="flex items-center justify-between gap-2 rounded-md border border-border bg-muted/40 px-3 py-3 text-xs text-muted-foreground">
                <span>{t('ai.queue.cancelled')}</span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 text-xs gap-1"
                  onClick={() => ai.retryEntry(selectedEntry)}
                >
                  <RotateCcw className="size-3" />
                  {t('ai.toast.failedAction')}
                </Button>
              </div>
            )}

            {selectedEntry.status === 'failed' && (
              <div className="space-y-2 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-3 text-xs text-destructive">
                <div className="flex items-start gap-2">
                  <AlertCircle className="mt-0.5 size-4 shrink-0" />
                  <span className="break-words">
                    {selectedEntry.error || t('ai.toast.failedTitle')}
                  </span>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 text-xs gap-1 text-foreground"
                  onClick={() => ai.retryEntry(selectedEntry)}
                >
                  <RotateCcw className="size-3" />
                  {t('ai.toast.failedAction')}
                </Button>
              </div>
            )}

            {selectedEntry.status === 'completed' && (
              <div className="space-y-3">
                <div className="flex justify-end">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 px-2 text-xs gap-1"
                    onClick={() => void handleCopy(selectedEntry)}
                  >
                    {copiedJobId === selectedEntry.jobId ? (
                      <>
                        <Check className="size-3.5 text-emerald-600" />
                        {t('ai.result.copied')}
                      </>
                    ) : (
                      <>
                        <Copy className="size-3.5" />
                        {t('ai.result.copy')}
                      </>
                    )}
                  </Button>
                </div>

                {selectedEntry.answer && (
                  <AiMarkdown content={selectedEntry.answer} />
                )}

                {selectedEntry.sources.length > 0 && (
                  <div className="space-y-1.5 pt-2 border-t border-border">
                    <div className="text-xs font-medium text-muted-foreground">
                      {t('ai.result.sourcesTitle')}
                    </div>
                    <div className="space-y-1.5">
                      {selectedEntry.sources.map((source, index) => (
                        <button
                          key={`${source.nodeId}-${index}`}
                          type="button"
                          onClick={() => onNavigateSource(source.nodeId)}
                          className="w-full rounded-md border border-border bg-muted/30 px-2.5 py-2 text-left transition-colors hover:bg-accent cursor-pointer"
                        >
                          <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                            <FileText className="size-3.5 shrink-0 text-muted-foreground" />
                            <span className="truncate">
                              [{index + 1}] {source.title}
                            </span>
                          </div>
                          {source.excerpt && (
                            <p className="mt-1 line-clamp-2 text-[11px] text-muted-foreground">
                              {source.excerpt}
                            </p>
                          )}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {selectedEntry.elapsedMs !== null && (
                  <p className="pt-1 text-[11px] text-muted-foreground">
                    {selectedEntry.sourceCount > 0
                      ? selectedEntry.imageCount > 0
                        ? t('ai.result.metaWithImages', {
                            count: selectedEntry.sourceCount,
                            images: selectedEntry.imageCount,
                            seconds: (selectedEntry.elapsedMs / 1000).toFixed(1),
                          })
                        : t('ai.result.meta', {
                            count: selectedEntry.sourceCount,
                            seconds: (selectedEntry.elapsedMs / 1000).toFixed(1),
                          })
                      : t('ai.result.metaNoSources', {
                          seconds: (selectedEntry.elapsedMs / 1000).toFixed(1),
                        })}
                  </p>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Composer */}
      <div className="shrink-0 border-t border-border p-3 space-y-2">
        {ai.scopeFallbackHint && (
          <div className="flex items-start justify-between gap-2 rounded-md bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-700 dark:text-amber-400">
            <span>{ai.scopeFallbackHint}</span>
            <button
              type="button"
              onClick={ai.clearScopeFallbackHint}
              className="shrink-0 cursor-pointer opacity-70 hover:opacity-100"
            >
              <X className="size-3" />
            </button>
          </div>
        )}

        <div className="space-y-1.5">
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => ai.setDraftScope('workspace')}
              className={cn(
                'rounded-md border px-2 py-1 text-xs transition-colors cursor-pointer',
                ai.draftScope === 'workspace'
                  ? 'border-primary bg-primary/10 text-foreground font-medium'
                  : 'border-border text-muted-foreground hover:bg-accent'
              )}
            >
              {t('ai.scope.workspace')}
            </button>
            <button
              type="button"
              disabled={!ai.currentPage}
              onClick={() => {
                if (ai.currentPage) {
                  ai.setDraftScope('page');
                }
              }}
              className={cn(
                'max-w-full truncate rounded-md border px-2 py-1 text-xs transition-colors',
                !ai.currentPage
                  ? 'border-border opacity-50 cursor-not-allowed text-muted-foreground'
                  : ai.draftScope === 'page'
                    ? 'border-primary bg-primary/10 text-foreground font-medium cursor-pointer'
                    : 'border-border text-muted-foreground hover:bg-accent cursor-pointer'
              )}
            >
              {ai.currentPage
                ? t('ai.scope.currentPage', { title: ai.currentPage.name })
                : t('ai.scope.currentPageUnavailable')}
            </button>
          </div>

          {ai.draftScope === 'page' && ai.currentPage && (
            <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer select-none">
              <Checkbox
                checked={ai.draftIncludeSubpages}
                onCheckedChange={(checked) =>
                  ai.setDraftIncludeSubpages(checked === true)
                }
              />
              <span>{t('ai.scope.includeSubpages')}</span>
            </label>
          )}

          {(ai.status?.maxImages ?? 0) > 0 && (
            <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer select-none">
              <Checkbox
                checked={ai.draftIncludeImages}
                onCheckedChange={(checked) =>
                  ai.setDraftIncludeImages(checked === true)
                }
              />
              <span>
                {t('ai.scope.includeImages', {
                  max: ai.status?.maxImages ?? 3,
                })}
              </span>
            </label>
          )}

          {ai.draftScope === 'page' && ai.hasUnsyncedChanges && (
            <p className="text-[11px] text-amber-600 dark:text-amber-400">
              {t('ai.scope.unsyncedHint')}
            </p>
          )}
        </div>

        <Textarea
          ref={textareaRef}
          value={ai.draftQuestion}
          onChange={(event) => ai.setDraftQuestion(event.target.value)}
          onKeyDown={handleKeyDown}
          maxLength={MAX_QUESTION_CHARS}
          disabled={isUnavailable || ai.isSubmitting}
          placeholder={t('ai.input.placeholder')}
          rows={3}
          className="min-h-[72px] resize-none text-sm"
        />

        <div className="flex items-center justify-between gap-2">
          <div className="text-[11px] text-muted-foreground truncate">
            {ai.draftQuestion.length >= CHAR_COUNT_THRESHOLD
              ? t('ai.input.charCount', {
                  count: ai.draftQuestion.length,
                  max: MAX_QUESTION_CHARS,
                })
              : !isMobile
                ? t('ai.input.shortcutHint')
                : ''}
          </div>
          <Button
            type="button"
            size="sm"
            className="h-8 gap-1.5 shrink-0"
            disabled={isInputDisabled || ai.draftQuestion.trim().length === 0}
            onClick={() => void ai.submitQuestion()}
          >
            {ai.isSubmitting ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Send className="size-3.5" />
            )}
            {ai.isSubmitting
              ? t('ai.input.submitting')
              : ai.activeJobsCount > 0
                ? t('ai.input.joinQueue')
                : t('ai.input.submit')}
          </Button>
        </div>
      </div>
    </div>
  );
};
