import { eq, useLiveQuery as useDbLiveQuery } from '@tanstack/react-db';
import { useParams } from '@tanstack/react-router';
import {
  createContext,
  ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { toast } from 'sonner';

import type {
  AiJobStatus,
  AiMutationFailure,
  AiSource,
  AiStatusData,
} from '@colanode/client/mutations';
import { getLocaleLabel, useI18n } from '@colanode/ui/contexts/i18n';
import { useWorkspace } from '@colanode/ui/contexts/workspace';
import { useIsMobile } from '@colanode/ui/hooks/use-is-mobile';
import { useLiveQuery } from '@colanode/ui/hooks/use-live-query';

const MAX_HISTORY_ENTRIES = 20;
const FAST_POLL_MS = 1500;
const SLOW_POLL_MS = 3000;
const FAST_POLL_WINDOW_MS = 10_000;
const TOAST_DURATION_MS = 10_000;

export const getAiSessionStorageKey = (workspaceId: string): string =>
  `colanode.ai.activeJobs.${workspaceId}`;

export type AiScope = 'workspace' | 'page';

export interface AiCurrentPage {
  id: string;
  name: string;
}

export interface AiSessionEntry {
  jobId: string;
  question: string;
  scope: AiScope;
  pageId?: string;
  pageTitle?: string;
  includeSubpages: boolean;
  includeImages: boolean;
  status: AiJobStatus;
  position: number;
  queueLength: number;
  answer: string | null;
  sources: AiSource[];
  sourceCount: number;
  imageCount: number;
  elapsedMs: number | null;
  error: string | null;
  isCancelling: boolean;
  createdAt: number;
}

interface StoredActiveJob {
  jobId: string;
  question: string;
  scope: AiScope;
  pageId?: string;
  pageTitle?: string;
  includeSubpages: boolean;
  includeImages?: boolean;
  createdAt: number;
}

interface LocalAiContextValue {
  isOpen: boolean;
  openPanel: (jobId?: string) => void;
  closePanel: () => void;
  setOpen: (open: boolean) => void;
  status: AiStatusData | null;
  isCheckingStatus: boolean;
  refreshStatus: () => Promise<void>;
  currentPage: AiCurrentPage | null;
  hasUnsyncedChanges: boolean;
  entries: AiSessionEntry[];
  selectedJobId: string | null;
  selectJob: (jobId: string | null) => void;
  activeJobsCount: number;
  draftQuestion: string;
  setDraftQuestion: (value: string) => void;
  draftScope: AiScope;
  setDraftScope: (scope: AiScope) => void;
  draftIncludeSubpages: boolean;
  setDraftIncludeSubpages: (value: boolean) => void;
  draftIncludeImages: boolean;
  setDraftIncludeImages: (value: boolean) => void;
  scopeFallbackHint: string | null;
  clearScopeFallbackHint: () => void;
  isSubmitting: boolean;
  submitQuestion: () => Promise<void>;
  cancelJob: (jobId: string) => Promise<void>;
  retryEntry: (entry: AiSessionEntry) => void;
  clearWorkspaceStorage: () => void;
}

const LocalAiContext = createContext<LocalAiContextValue | null>(null);

const isTerminalStatus = (status: AiJobStatus): boolean =>
  status === 'completed' || status === 'failed' || status === 'cancelled';

const readStoredJobs = (workspaceId: string): StoredActiveJob[] => {
  try {
    const raw = window.sessionStorage.getItem(
      getAiSessionStorageKey(workspaceId)
    );
    if (!raw) {
      return [];
    }
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter(
      (item): item is StoredActiveJob =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as StoredActiveJob).jobId === 'string' &&
        typeof (item as StoredActiveJob).question === 'string'
    );
  } catch {
    return [];
  }
};

const writeStoredJobs = (workspaceId: string, jobs: StoredActiveJob[]) => {
  try {
    const key = getAiSessionStorageKey(workspaceId);
    if (jobs.length === 0) {
      window.sessionStorage.removeItem(key);
    } else {
      window.sessionStorage.setItem(key, JSON.stringify(jobs));
    }
  } catch {
    // ignore storage errors
  }
};

const removeStoredJob = (workspaceId: string, jobId: string) => {
  const existing = readStoredJobs(workspaceId);
  const next = existing.filter((job) => job.jobId !== jobId);
  writeStoredJobs(workspaceId, next);
};

const upsertStoredJob = (workspaceId: string, job: StoredActiveJob) => {
  const existing = readStoredJobs(workspaceId);
  const filtered = existing.filter((item) => item.jobId !== job.jobId);
  writeStoredJobs(workspaceId, [job, ...filtered].slice(0, MAX_HISTORY_ENTRIES));
};

export const LocalAiProvider = ({ children }: { children: ReactNode }) => {
  const workspace = useWorkspace();
  const { locale, t } = useI18n();
  const isMobile = useIsMobile();
  const params = useParams({ strict: false }) as { nodeId?: string };
  const routeNodeId = typeof params.nodeId === 'string' ? params.nodeId : '';

  const nodeQuery = useDbLiveQuery(
    (q) =>
      q
        .from({ nodes: workspace.collections.nodes })
        .where(({ nodes }) => eq(nodes.id, routeNodeId))
        .findOne(),
    [workspace.userId, routeNodeId]
  );

  const currentPage = useMemo<AiCurrentPage | null>(() => {
    const node = nodeQuery.data;
    if (!routeNodeId || !node || node.type !== 'page') {
      return null;
    }
    return {
      id: node.id,
      name: node.name || t('common.unnamed'),
    };
  }, [routeNodeId, nodeQuery.data, t]);

  const syncStatusQuery = useLiveQuery({
    type: 'workspace.sync.status.get',
    userId: workspace.userId,
  });

  const hasUnsyncedChanges =
    (syncStatusQuery.data?.pendingMutationsCount ?? 0) > 0 ||
    (syncStatusQuery.data?.failedMutationsCount ?? 0) > 0;

  const [isOpen, setIsOpenState] = useState(false);
  const [status, setStatus] = useState<AiStatusData | null>(null);
  const [isCheckingStatus, setIsCheckingStatus] = useState(false);
  const [entries, setEntries] = useState<AiSessionEntry[]>(() => {
    const restored = readStoredJobs(workspace.workspaceId);
    return restored.map((job) => ({
      jobId: job.jobId,
      question: job.question,
      scope: job.scope,
      pageId: job.pageId,
      pageTitle: job.pageTitle,
      includeSubpages: job.includeSubpages,
      includeImages: job.includeImages ?? true,
      status: 'queued',
      position: 0,
      queueLength: 0,
      answer: null,
      sources: [],
      sourceCount: 0,
      imageCount: 0,
      elapsedMs: null,
      error: null,
      isCancelling: false,
      createdAt: job.createdAt,
    }));
  });
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [draftQuestion, setDraftQuestion] = useState('');
  const [draftScope, setDraftScope] = useState<AiScope>('workspace');
  const [draftIncludeSubpages, setDraftIncludeSubpages] = useState(false);
  const [draftIncludeImages, setDraftIncludeImages] = useState(true);
  const [scopeFallbackHint, setScopeFallbackHint] = useState<string | null>(
    null
  );
  const [isSubmitting, setIsSubmitting] = useState(false);

  const pollTimersRef = useRef<Map<string, number>>(new Map());
  const pollStartedAtRef = useRef<Map<string, number>>(new Map());
  const unmountedRef = useRef(false);
  const isOpenRef = useRef(isOpen);
  const selectedJobIdRef = useRef(selectedJobId);
  const entriesRef = useRef(entries);
  const wasOpenRef = useRef(false);
  const isMobileRef = useRef(isMobile);

  isOpenRef.current = isOpen;
  selectedJobIdRef.current = selectedJobId;
  entriesRef.current = entries;
  isMobileRef.current = isMobile;

  useEffect(() => {
    if (!currentPage && draftScope === 'page') {
      setDraftScope('workspace');
    }
  }, [currentPage, draftScope]);

  const stopPolling = useCallback((jobId: string) => {
    const timer = pollTimersRef.current.get(jobId);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      pollTimersRef.current.delete(jobId);
    }
    pollStartedAtRef.current.delete(jobId);
  }, []);

  const stopAllPolling = useCallback(() => {
    for (const timer of pollTimersRef.current.values()) {
      window.clearTimeout(timer);
    }
    pollTimersRef.current.clear();
    pollStartedAtRef.current.clear();
  }, []);

  const clearWorkspaceStorage = useCallback(() => {
    stopAllPolling();
    try {
      window.sessionStorage.removeItem(
        getAiSessionStorageKey(workspace.workspaceId)
      );
    } catch {
      // ignore storage errors
    }
  }, [stopAllPolling, workspace.workspaceId]);

  const openPanel = useCallback((jobId?: string) => {
    if (jobId) {
      setSelectedJobId(jobId);
    } else if (!selectedJobIdRef.current) {
      const active = entriesRef.current.find(
        (entry) => entry.status === 'queued' || entry.status === 'processing'
      );
      if (active) {
        setSelectedJobId(active.jobId);
      }
    }
    setIsOpenState(true);
  }, []);

  const closePanel = useCallback(() => {
    setIsOpenState(false);
  }, []);

  const setOpen = useCallback(
    (open: boolean) => {
      if (open) {
        openPanel();
      } else {
        closePanel();
      }
    },
    [openPanel, closePanel]
  );

  const selectJob = useCallback((jobId: string | null) => {
    setSelectedJobId(jobId);
  }, []);

  const clearScopeFallbackHint = useCallback(() => {
    setScopeFallbackHint(null);
  }, []);

  const mapFailureMessage = useCallback(
    (failure: AiMutationFailure): string => {
      if (failure.status === 429) {
        return failure.message || t('ai.errors.queueFull');
      }
      if (failure.status === 403) {
        return t('ai.errors.forbidden');
      }
      if (failure.status === 404) {
        return t('ai.errors.expired');
      }
      if (failure.status === 503) {
        return t('ai.status.disabled');
      }
      if (failure.status === 0) {
        return t('ai.errors.network');
      }
      return failure.message || t('ai.errors.network');
    },
    [t]
  );

  const retryEntry = useCallback(
    (entry: AiSessionEntry) => {
      setDraftQuestion(entry.question);
      setDraftIncludeImages(entry.includeImages);
      if (entry.scope === 'page' && entry.pageId) {
        const node = workspace.collections.nodes.get(entry.pageId);
        if (node && node.type === 'page') {
          setDraftScope('page');
          setDraftIncludeSubpages(entry.includeSubpages);
          setScopeFallbackHint(null);
        } else {
          setDraftScope('workspace');
          setDraftIncludeSubpages(false);
          setScopeFallbackHint(t('ai.errors.pageMissingFallback'));
        }
      } else {
        setDraftScope('workspace');
        setDraftIncludeSubpages(false);
        setScopeFallbackHint(null);
      }
      setSelectedJobId(null);
      setIsOpenState(true);
    },
    [workspace.collections.nodes, t]
  );

  const showOutcomeToast = useCallback(
    (entry: AiSessionEntry) => {
      const viewingThisJob =
        isOpenRef.current && selectedJobIdRef.current === entry.jobId;
      if (viewingThisJob) {
        return;
      }

      const position = isMobileRef.current ? 'top-center' : 'bottom-right';
      if (entry.status === 'completed') {
        toast.success(t('ai.toast.completedTitle'), {
          position,
          duration: TOAST_DURATION_MS,
          description: entry.question,
          action: {
            label: t('ai.toast.completedAction'),
            onClick: () => {
              setSelectedJobId(entry.jobId);
              setIsOpenState(true);
            },
          },
        });
      } else if (entry.status === 'failed') {
        toast.error(t('ai.toast.failedTitle'), {
          position,
          duration: TOAST_DURATION_MS,
          description: entry.error || entry.question,
          action: {
            label: t('ai.toast.failedAction'),
            onClick: () => {
              retryEntry(entry);
            },
          },
        });
      }
    },
    [retryEntry, t]
  );

  const refreshStatus = useCallback(async () => {
    setIsCheckingStatus(true);
    try {
      const result = await window.colanode.executeMutation({
        type: 'ai.status',
        userId: workspace.userId,
      });
      if (unmountedRef.current) {
        return;
      }
      if (result.success && result.output.ok) {
        setStatus(result.output.data);
      } else {
        setStatus({
          enabled: true,
          available: false,
          reason: 'offline',
          queueLength: 0,
          maxImages: 0,
        });
      }
    } catch {
      if (!unmountedRef.current) {
        setStatus({
          enabled: true,
          available: false,
          reason: 'offline',
          queueLength: 0,
          maxImages: 0,
        });
      }
    } finally {
      if (!unmountedRef.current) {
        setIsCheckingStatus(false);
      }
    }
  }, [workspace.userId]);

  const pollJobOnceRef = useRef<(jobId: string) => Promise<void>>(
    async () => {}
  );

  const scheduleNextPoll = useCallback(
    (jobId: string) => {
      if (unmountedRef.current) {
        return;
      }
      const existing = pollTimersRef.current.get(jobId);
      if (existing !== undefined) {
        window.clearTimeout(existing);
      }

      const startedAt = pollStartedAtRef.current.get(jobId) ?? Date.now();
      pollStartedAtRef.current.set(jobId, startedAt);
      const elapsed = Date.now() - startedAt;
      const delay = elapsed < FAST_POLL_WINDOW_MS ? FAST_POLL_MS : SLOW_POLL_MS;

      const timer = window.setTimeout(() => {
        void pollJobOnceRef.current(jobId);
      }, delay);
      pollTimersRef.current.set(jobId, timer);
    },
    []
  );

  pollJobOnceRef.current = async (jobId: string) => {
    if (unmountedRef.current) {
      return;
    }

    try {
      const result = await window.colanode.executeMutation({
        type: 'ai.job.get',
        userId: workspace.userId,
        jobId,
      });

      if (unmountedRef.current) {
        return;
      }

      if (!result.success) {
        scheduleNextPoll(jobId);
        return;
      }

      if (!result.output.ok) {
        const failure = result.output;
        if (
          failure.status === 401 ||
          failure.status === 403 ||
          failure.status === 404 ||
          failure.status === 503
        ) {
          stopPolling(jobId);
          removeStoredJob(workspace.workspaceId, jobId);

          if (failure.status === 503) {
            setStatus({
              enabled: false,
              available: false,
              reason: 'disabled',
              queueLength: 0,
              maxImages: 0,
            });
          }

          const message = mapFailureMessage(failure);
          let updatedEntry: AiSessionEntry | null = null;
          setEntries((prev) =>
            prev.map((entry) => {
              if (entry.jobId !== jobId) {
                return entry;
              }
              updatedEntry = {
                ...entry,
                status: 'failed',
                position: 0,
                error: message,
                isCancelling: false,
              };
              return updatedEntry;
            })
          );
          if (updatedEntry) {
            showOutcomeToast(updatedEntry);
          }
          return;
        }

        scheduleNextPoll(jobId);
        return;
      }

      const data = result.output.data;
      let terminalEntry: AiSessionEntry | null = null;

      setEntries((prev) =>
        prev.map((entry) => {
          if (entry.jobId !== jobId) {
            return entry;
          }
          const next: AiSessionEntry = {
            ...entry,
            status: data.status,
            position: data.position,
            queueLength: data.queueLength,
            answer: data.answer,
            sources: data.sources,
            sourceCount: data.sourceCount,
            imageCount: data.imageCount ?? 0,
            elapsedMs: data.elapsedMs,
            error: data.error,
            isCancelling:
              isTerminalStatus(data.status) ? false : entry.isCancelling,
          };
          if (isTerminalStatus(data.status)) {
            terminalEntry = next;
          }
          return next;
        })
      );

      if (isTerminalStatus(data.status)) {
        stopPolling(jobId);
        removeStoredJob(workspace.workspaceId, jobId);
        if (terminalEntry) {
          showOutcomeToast(terminalEntry);
        }
        return;
      }

      scheduleNextPoll(jobId);
    } catch {
      if (!unmountedRef.current) {
        scheduleNextPoll(jobId);
      }
    }
  };

  // Mount / unmount lifecycle: preserve sessionStorage on workspace switch, clear timers only.
  useEffect(() => {
    unmountedRef.current = false;
    void refreshStatus();

    const restored = readStoredJobs(workspace.workspaceId);
    for (const job of restored) {
      pollStartedAtRef.current.set(job.jobId, job.createdAt);
      void pollJobOnceRef.current(job.jobId);
    }

    return () => {
      unmountedRef.current = true;
      stopAllPolling();
    };
  }, [workspace.workspaceId, refreshStatus, stopAllPolling]);

  // Refresh status when drawer opens (no background status polling).
  useEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      void refreshStatus();
    }
    wasOpenRef.current = isOpen;
  }, [isOpen, refreshStatus]);

  const activeJobsCount = useMemo(
    () =>
      entries.filter(
        (entry) => entry.status === 'queued' || entry.status === 'processing'
      ).length,
    [entries]
  );

  // Warn before closing tab only while active jobs are running.
  useEffect(() => {
    if (activeJobsCount === 0) {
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
  }, [activeJobsCount]);

  const submitQuestion = useCallback(async () => {
    const question = draftQuestion.trim();
    if (!question || isSubmitting) {
      return;
    }

    const lockedScope: AiScope =
      draftScope === 'page' && currentPage ? 'page' : 'workspace';
    const lockedPageId = lockedScope === 'page' ? currentPage?.id : undefined;
    const lockedPageTitle =
      lockedScope === 'page' ? currentPage?.name : undefined;
    const lockedIncludeSubpages =
      lockedScope === 'page' ? draftIncludeSubpages : false;
    const lockedIncludeImages = draftIncludeImages;

    setIsSubmitting(true);
    try {
      const result = await window.colanode.executeMutation({
        type: 'ai.ask',
        userId: workspace.userId,
        question,
        locale,
        languageLabel: getLocaleLabel(locale),
        nodeId: lockedPageId,
        includeSubpages: lockedPageId ? lockedIncludeSubpages : undefined,
        includeImages: lockedIncludeImages,
      });

      if (unmountedRef.current) {
        return;
      }

      if (!result.success) {
        toast.error(t('ai.errors.network'));
        return;
      }

      if (!result.output.ok) {
        const failure = result.output;
        if (failure.status === 503) {
          setStatus({
            enabled: false,
            available: false,
            reason: 'disabled',
            queueLength: 0,
            maxImages: 0,
          });
        }
        toast.error(mapFailureMessage(failure));
        return;
      }

      const data = result.output.data;
      const now = Date.now();
      const entry: AiSessionEntry = {
        jobId: data.jobId,
        question,
        scope: lockedScope,
        pageId: lockedPageId,
        pageTitle: lockedPageTitle,
        includeSubpages: lockedIncludeSubpages,
        includeImages: lockedIncludeImages,
        status: data.status,
        position: data.position,
        queueLength: data.queueLength,
        answer: null,
        sources: [],
        sourceCount: 0,
        imageCount: 0,
        elapsedMs: null,
        error: null,
        isCancelling: false,
        createdAt: now,
      };

      upsertStoredJob(workspace.workspaceId, {
        jobId: entry.jobId,
        question: entry.question,
        scope: entry.scope,
        pageId: entry.pageId,
        pageTitle: entry.pageTitle,
        includeSubpages: entry.includeSubpages,
        includeImages: entry.includeImages,
        createdAt: now,
      });

      setEntries((prev) =>
        [entry, ...prev.filter((item) => item.jobId !== entry.jobId)].slice(
          0,
          MAX_HISTORY_ENTRIES
        )
      );
      setSelectedJobId(entry.jobId);
      setDraftQuestion('');
      setScopeFallbackHint(null);

      pollStartedAtRef.current.set(entry.jobId, now);
      scheduleNextPoll(entry.jobId);
    } catch {
      if (!unmountedRef.current) {
        toast.error(t('ai.errors.network'));
      }
    } finally {
      if (!unmountedRef.current) {
        setIsSubmitting(false);
      }
    }
  }, [
    draftQuestion,
    isSubmitting,
    draftScope,
    currentPage,
    draftIncludeSubpages,
    draftIncludeImages,
    workspace.userId,
    workspace.workspaceId,
    locale,
    t,
    mapFailureMessage,
    scheduleNextPoll,
  ]);

  const cancelJob = useCallback(
    async (jobId: string) => {
      const target = entriesRef.current.find((entry) => entry.jobId === jobId);
      if (
        !target ||
        target.isCancelling ||
        isTerminalStatus(target.status)
      ) {
        return;
      }

      setEntries((prev) =>
        prev.map((entry) =>
          entry.jobId === jobId ? { ...entry, isCancelling: true } : entry
        )
      );

      try {
        const result = await window.colanode.executeMutation({
          type: 'ai.job.cancel',
          userId: workspace.userId,
          jobId,
        });

        if (unmountedRef.current) {
          return;
        }

        stopPolling(jobId);
        removeStoredJob(workspace.workspaceId, jobId);

        if (result.success && result.output.ok) {
          const nextStatus = result.output.data.status;
          setEntries((prev) =>
            prev.map((entry) =>
              entry.jobId === jobId
                ? {
                    ...entry,
                    status: nextStatus,
                    position: 0,
                    isCancelling: false,
                  }
                : entry
            )
          );
          return;
        }

        setEntries((prev) =>
          prev.map((entry) =>
            entry.jobId === jobId
              ? {
                  ...entry,
                  status: 'cancelled',
                  position: 0,
                  isCancelling: false,
                }
              : entry
          )
        );
      } catch {
        if (!unmountedRef.current) {
          setEntries((prev) =>
            prev.map((entry) =>
              entry.jobId === jobId ? { ...entry, isCancelling: false } : entry
            )
          );
          toast.error(t('ai.errors.network'));
        }
      }
    },
    [workspace.userId, workspace.workspaceId, stopPolling, t]
  );

  const value = useMemo<LocalAiContextValue>(
    () => ({
      isOpen,
      openPanel,
      closePanel,
      setOpen,
      status,
      isCheckingStatus,
      refreshStatus,
      currentPage,
      hasUnsyncedChanges,
      entries,
      selectedJobId,
      selectJob,
      activeJobsCount,
      draftQuestion,
      setDraftQuestion,
      draftScope,
      setDraftScope,
      draftIncludeSubpages,
      setDraftIncludeSubpages,
      draftIncludeImages,
      setDraftIncludeImages,
      scopeFallbackHint,
      clearScopeFallbackHint,
      isSubmitting,
      submitQuestion,
      cancelJob,
      retryEntry,
      clearWorkspaceStorage,
    }),
    [
      isOpen,
      openPanel,
      closePanel,
      setOpen,
      status,
      isCheckingStatus,
      refreshStatus,
      currentPage,
      hasUnsyncedChanges,
      entries,
      selectedJobId,
      selectJob,
      activeJobsCount,
      draftQuestion,
      draftScope,
      draftIncludeSubpages,
      scopeFallbackHint,
      clearScopeFallbackHint,
      isSubmitting,
      submitQuestion,
      cancelJob,
      retryEntry,
      clearWorkspaceStorage,
    ]
  );

  return (
    <LocalAiContext.Provider value={value}>{children}</LocalAiContext.Provider>
  );
};

export const useLocalAi = (): LocalAiContextValue => {
  const ctx = useContext(LocalAiContext);
  if (!ctx) {
    throw new Error('useLocalAi must be used within a LocalAiProvider.');
  }
  return ctx;
};

export const useLocalAiOptional = (): LocalAiContextValue | null => {
  return useContext(LocalAiContext);
};
