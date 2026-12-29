import { randomUUID } from 'node:crypto';

import {
  ColanodePluginClient,
  type FetchLike,
} from './colanode-client.js';
import { type AiPluginConfig, isAiConfigured } from './config.js';
import { buildSystemPrompt, callLlm, isAbortError } from './llm.js';
import {
  type AiSource,
  formatLocalDate,
  getShortCircuitMessage,
  resolveLanguage,
  retrieveNotesAndImages,
} from './retrieval.js';

const JOB_TTL_MS = 10 * 60 * 1000;
const CLEANUP_INTERVAL_MS = 60 * 1000;

export type AiJobStatus =
  | 'queued'
  | 'processing'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface AiJobView {
  jobId: string;
  status: AiJobStatus;
  position: number;
  queueLength: number;
  answer: string | null;
  sources: AiSource[];
  sourceCount: number;
  imageCount: number;
  elapsedMs: number | null;
  error: string | null;
}

export interface SubmitAiJobInput {
  workspaceId: string;
  userId: string;
  apiUrl: string;
  pluginToken: string;
  question: string;
  locale?: string;
  nodeId?: string;
  includeSubpages: boolean;
  includeImages: boolean;
}

export type SubmitAiJobResult =
  | {
      ok: true;
      jobId: string;
      status: 'queued' | 'processing';
      position: number;
      queueLength: number;
    }
  | {
      ok: false;
      status: 400 | 429 | 503;
      code: string;
      message: string;
    };

interface JobRecord {
  jobId: string;
  workspaceId: string;
  userId: string;
  apiUrl: string;
  pluginToken: string | null;
  question: string;
  locale: string;
  nodeId?: string;
  includeSubpages: boolean;
  includeImages: boolean;
  status: AiJobStatus;
  answer: string | null;
  sources: AiSource[];
  imageCount: number;
  elapsedMs: number | null;
  error: string | null;
  createdAt: number;
  startedAt: number | null;
  finishedAt: number | null;
}

export class AiJobManager {
  private readonly config: AiPluginConfig;
  private readonly fetchFn: FetchLike;
  private readonly jobs = new Map<string, JobRecord>();
  private readonly queue: string[] = [];
  private readonly controllers = new Map<string, AbortController>();
  private activeCount = 0;
  private readonly cleanupTimer: NodeJS.Timeout;

  constructor(config: AiPluginConfig, fetchFn: FetchLike = fetch) {
    this.config = config;
    this.fetchFn = fetchFn;
    this.cleanupTimer = setInterval(() => this.pruneExpired(), CLEANUP_INTERVAL_MS);
    this.cleanupTimer.unref?.();
  }

  dispose(): void {
    clearInterval(this.cleanupTimer);
    for (const controller of this.controllers.values()) {
      controller.abort();
    }
    this.controllers.clear();
  }

  getQueueLength(): number {
    return this.queue.length;
  }

  private pruneExpired(): void {
    const now = Date.now();
    for (const [id, job] of this.jobs) {
      if (job.finishedAt !== null && now - job.finishedAt > JOB_TTL_MS) {
        this.jobs.delete(id);
      }
    }
  }

  private countActiveForUser(workspaceId: string, userId: string): number {
    let count = 0;
    for (const job of this.jobs.values()) {
      if (
        job.workspaceId === workspaceId &&
        job.userId === userId &&
        (job.status === 'queued' || job.status === 'processing')
      ) {
        count++;
      }
    }
    return count;
  }

  submitJob(input: SubmitAiJobInput): SubmitAiJobResult {
    this.pruneExpired();

    if (!isAiConfigured(this.config)) {
      return {
        ok: false,
        status: 503,
        code: 'ai_not_configured',
        message: 'AI provider is not configured on this plugin.',
      };
    }

    if (this.queue.length >= this.config.maxQueueSize) {
      return {
        ok: false,
        status: 429,
        code: 'ai_queue_full',
        message: 'AI request queue is full. Please try again shortly.',
      };
    }

    if (
      this.countActiveForUser(input.workspaceId, input.userId) >=
      this.config.maxJobsPerUser
    ) {
      return {
        ok: false,
        status: 429,
        code: 'ai_user_limit',
        message: 'Too many active AI requests. Please wait for them to finish.',
      };
    }

    const jobId = randomUUID();
    const record: JobRecord = {
      jobId,
      workspaceId: input.workspaceId,
      userId: input.userId,
      apiUrl: input.apiUrl,
      pluginToken: input.pluginToken,
      question: input.question,
      locale: input.locale ?? 'en',
      nodeId: input.nodeId,
      includeSubpages: input.includeSubpages,
      includeImages: input.includeImages,
      status: 'queued',
      answer: null,
      sources: [],
      imageCount: 0,
      elapsedMs: null,
      error: null,
      createdAt: Date.now(),
      startedAt: null,
      finishedAt: null,
    };

    this.jobs.set(jobId, record);
    this.queue.push(jobId);
    this.drain();

    const position = this.queue.indexOf(jobId);
    return {
      ok: true,
      jobId,
      status: record.status === 'processing' ? 'processing' : 'queued',
      position: position >= 0 ? position + 1 : 0,
      queueLength: this.queue.length,
    };
  }

  getJob(jobId: string, workspaceId: string, userId: string): AiJobView | null {
    this.pruneExpired();
    const job = this.jobs.get(jobId);
    if (!job || job.workspaceId !== workspaceId || job.userId !== userId) {
      return null;
    }

    const queueIndex = this.queue.indexOf(jobId);
    return {
      jobId: job.jobId,
      status: job.status,
      position: queueIndex >= 0 ? queueIndex + 1 : 0,
      queueLength: this.queue.length,
      answer: job.answer,
      sources: job.sources,
      sourceCount: job.sources.length,
      imageCount: job.imageCount,
      elapsedMs: job.elapsedMs,
      error: job.error,
    };
  }

  cancelJob(
    jobId: string,
    workspaceId: string,
    userId: string
  ): { jobId: string; status: AiJobStatus } | null {
    const job = this.jobs.get(jobId);
    if (!job || job.workspaceId !== workspaceId || job.userId !== userId) {
      return null;
    }

    if (job.status === 'queued') {
      job.status = 'cancelled';
      job.pluginToken = null;
      job.finishedAt = Date.now();
      job.elapsedMs = 0;
      const idx = this.queue.indexOf(jobId);
      if (idx >= 0) {
        this.queue.splice(idx, 1);
      }
    } else if (job.status === 'processing') {
      job.status = 'cancelled';
      job.pluginToken = null;
      job.finishedAt = Date.now();
      job.elapsedMs = job.startedAt ? Date.now() - job.startedAt : 0;
      this.controllers.get(jobId)?.abort();
    }

    return { jobId: job.jobId, status: job.status };
  }

  private drain(): void {
    while (this.activeCount < this.config.concurrency && this.queue.length > 0) {
      const jobId = this.queue.shift()!;
      const job = this.jobs.get(jobId);
      if (!job || job.status !== 'queued') {
        continue;
      }

      this.activeCount++;
      job.status = 'processing';
      job.startedAt = Date.now();

      void this.runJob(job).finally(() => {
        this.controllers.delete(job.jobId);
        this.activeCount--;
        this.drain();
      });
    }
  }

  private isCancelled(job: JobRecord, signal: AbortSignal): boolean {
    return signal.aborted || job.status === 'cancelled';
  }

  private async runJob(job: JobRecord): Promise<void> {
    const controller = new AbortController();
    this.controllers.set(job.jobId, controller);
    const { signal } = controller;

    try {
      const token = job.pluginToken;
      if (!token) {
        throw new Error('Missing plugin access token.');
      }

      const client = new ColanodePluginClient({
        apiUrl: job.apiUrl,
        token,
        fetchFn: this.fetchFn,
      });

      const retrieval = await retrieveNotesAndImages({
        client,
        question: job.question,
        nodeId: job.nodeId,
        includeSubpages: job.includeSubpages,
        includeImages: job.includeImages,
        config: this.config,
        signal,
        fetchFn: this.fetchFn,
      });

      // Drop token from memory immediately after retrieval completes.
      job.pluginToken = null;

      if (this.isCancelled(job, signal)) {
        return;
      }

      if (!retrieval.ok) {
        job.status = 'failed';
        job.error = retrieval.error;
        job.finishedAt = Date.now();
        job.elapsedMs = job.startedAt ? Date.now() - job.startedAt : 0;
        return;
      }

      const lang = resolveLanguage(job.locale, job.question);

      if (retrieval.kind !== 'notes') {
        job.status = 'completed';
        job.answer = getShortCircuitMessage(
          retrieval.kind,
          lang.isTraditionalChinese,
          retrieval.accessibleCount ?? 0
        );
        job.sources = [];
        job.imageCount = 0;
        job.finishedAt = Date.now();
        job.elapsedMs = job.startedAt ? Date.now() - job.startedAt : 0;
        return;
      }

      job.sources = retrieval.sources;
      job.imageCount = retrieval.images.length;

      const systemPrompt = buildSystemPrompt(
        lang.targetLanguage,
        lang.locale,
        formatLocalDate(new Date()),
        retrieval.images.length
      );
      const userPrompt = [
        'Notes:',
        retrieval.formattedNotes,
        '',
        `Question: ${job.question}`,
      ].join('\n');

      const answer = await callLlm({
        config: this.config,
        systemPrompt,
        userPrompt,
        images: retrieval.images,
        signal,
        fetchFn: this.fetchFn,
      });

      if (this.isCancelled(job, signal)) {
        return;
      }

      job.status = 'completed';
      job.answer = answer;
      job.finishedAt = Date.now();
      job.elapsedMs = job.startedAt ? Date.now() - job.startedAt : 0;
    } catch (error) {
      job.pluginToken = null;
      if (this.isCancelled(job, signal)) {
        return;
      }

      job.status = 'failed';
      job.error = isAbortError(error)
        ? 'AI request timed out.'
        : error instanceof Error
          ? error.message
          : 'AI request failed.';
      job.finishedAt = Date.now();
      job.elapsedMs = job.startedAt ? Date.now() - job.startedAt : 0;
    }
  }
}
