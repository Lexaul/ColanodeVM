export type AiMutationFailure = {
  ok: false;
  status: number;
  code: string;
  message: string;
};

export type AiMutationResult<T> =
  | {
      ok: true;
      data: T;
    }
  | AiMutationFailure;

export type AiStatusData = {
  enabled: boolean;
  available: boolean;
  reason: 'disabled' | 'offline' | null;
  queueLength: number;
  maxImages?: number;
};

export type AiJobStatus =
  | 'queued'
  | 'processing'
  | 'completed'
  | 'failed'
  | 'cancelled';

export type AiSource = {
  nodeId: string;
  title: string;
  spaceId: string;
  excerpt: string;
};

export type AiAskData = {
  jobId: string;
  status: 'queued' | 'processing';
  position: number;
  queueLength: number;
};

export type AiJobData = {
  jobId: string;
  status: AiJobStatus;
  position: number;
  queueLength: number;
  answer: string | null;
  sources: AiSource[];
  sourceCount: number;
  imageCount?: number;
  elapsedMs: number | null;
  error: string | null;
};

export type AiCancelData = {
  jobId: string;
  status: AiJobStatus;
};

export type AiStatusMutationInput = {
  type: 'ai.status';
  userId: string;
};

export type AiStatusMutationOutput = AiMutationResult<AiStatusData>;

export type AiAskMutationInput = {
  type: 'ai.ask';
  userId: string;
  question: string;
  locale?: string;
  languageLabel?: string;
  spaceId?: string;
  nodeId?: string;
  includeSubpages?: boolean;
  includeImages?: boolean;
};

export type AiAskMutationOutput = AiMutationResult<AiAskData>;

export type AiJobGetMutationInput = {
  type: 'ai.job.get';
  userId: string;
  jobId: string;
};

export type AiJobGetMutationOutput = AiMutationResult<AiJobData>;

export type AiJobCancelMutationInput = {
  type: 'ai.job.cancel';
  userId: string;
  jobId: string;
};

export type AiJobCancelMutationOutput = AiMutationResult<AiCancelData>;

declare module '@colanode/client/mutations' {
  interface MutationMap {
    'ai.status': {
      input: AiStatusMutationInput;
      output: AiStatusMutationOutput;
    };
    'ai.ask': {
      input: AiAskMutationInput;
      output: AiAskMutationOutput;
    };
    'ai.job.get': {
      input: AiJobGetMutationInput;
      output: AiJobGetMutationOutput;
    };
    'ai.job.cancel': {
      input: AiJobCancelMutationInput;
      output: AiJobCancelMutationOutput;
    };
  }
}
