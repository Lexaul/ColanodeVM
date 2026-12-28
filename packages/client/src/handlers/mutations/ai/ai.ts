import { HTTPError, TimeoutError } from 'ky';

import type { MutationHandler } from '@colanode/client/lib/types';
import type {
  AiAskData,
  AiAskMutationInput,
  AiAskMutationOutput,
  AiCancelData,
  AiJobCancelMutationInput,
  AiJobCancelMutationOutput,
  AiJobData,
  AiJobGetMutationInput,
  AiJobGetMutationOutput,
  AiMutationFailure,
  AiStatusData,
  AiStatusMutationInput,
  AiStatusMutationOutput,
} from '@colanode/client/mutations';
import { AppService } from '@colanode/client/services/app-service';
import type { WorkspaceService } from '@colanode/client/services/workspaces/workspace-service';

const toAiFailure = async (error: unknown): Promise<AiMutationFailure> => {
  if (error instanceof HTTPError) {
    const status = error.response.status;
    try {
      const payload = (await error.response.json()) as {
        code?: unknown;
        message?: unknown;
      };
      return {
        ok: false,
        status,
        code: typeof payload.code === 'string' ? payload.code : 'http_error',
        message:
          typeof payload.message === 'string'
            ? payload.message
            : error.message || `Request failed with HTTP ${status}.`,
      };
    } catch {
      return {
        ok: false,
        status,
        code: 'http_error',
        message: error.message || `Request failed with HTTP ${status}.`,
      };
    }
  }

  if (error instanceof TimeoutError) {
    return {
      ok: false,
      status: 0,
      code: 'timeout',
      message: 'The request timed out.',
    };
  }

  return {
    ok: false,
    status: 0,
    code: 'network_error',
    message:
      error instanceof Error && error.message
        ? error.message
        : 'A network error occurred.',
  };
};

const getReadableWorkspace = (
  app: AppService,
  userId: string
): { workspace: WorkspaceService } | { failure: AiMutationFailure } => {
  const workspace = app.getWorkspace(userId);
  if (!workspace) {
    return {
      failure: {
        ok: false,
        status: 404,
        code: 'workspace_not_found',
        message: 'Workspace not found or has been deleted.',
      },
    };
  }

  return { workspace };
};

export class AiStatusMutationHandler
  implements MutationHandler<AiStatusMutationInput>
{
  constructor(private readonly app: AppService) {}

  async handleMutation(
    input: AiStatusMutationInput
  ): Promise<AiStatusMutationOutput> {
    const lookup = getReadableWorkspace(this.app, input.userId);
    if ('failure' in lookup) {
      return lookup.failure;
    }

    const { workspace } = lookup;
    try {
      const data = await workspace.account.client
        .get(`v1/workspaces/${workspace.workspaceId}/ai/status`, {
          timeout: 5000,
          retry: 0,
        })
        .json<AiStatusData>();
      return { ok: true, data };
    } catch (error) {
      return toAiFailure(error);
    }
  }
}

export class AiAskMutationHandler
  implements MutationHandler<AiAskMutationInput>
{
  constructor(private readonly app: AppService) {}

  async handleMutation(
    input: AiAskMutationInput
  ): Promise<AiAskMutationOutput> {
    const lookup = getReadableWorkspace(this.app, input.userId);
    if ('failure' in lookup) {
      return lookup.failure;
    }

    const { workspace } = lookup;
    const body: Record<string, unknown> = {
      question: input.question,
    };
    if (input.locale !== undefined) {
      body.locale = input.locale;
    }
    if (input.languageLabel !== undefined) {
      body.languageLabel = input.languageLabel;
    }
    if (input.spaceId !== undefined) {
      body.spaceId = input.spaceId;
    }
    if (input.nodeId !== undefined) {
      body.nodeId = input.nodeId;
    }
    if (input.includeSubpages !== undefined) {
      body.includeSubpages = input.includeSubpages;
    }
    if (input.includeImages !== undefined) {
      body.includeImages = input.includeImages;
    }

    try {
      const data = await workspace.account.client
        .post(`v1/workspaces/${workspace.workspaceId}/ai/ask`, {
          json: body,
          timeout: 15000,
          retry: 0,
        })
        .json<AiAskData>();
      return { ok: true, data };
    } catch (error) {
      return toAiFailure(error);
    }
  }
}

export class AiJobGetMutationHandler
  implements MutationHandler<AiJobGetMutationInput>
{
  constructor(private readonly app: AppService) {}

  async handleMutation(
    input: AiJobGetMutationInput
  ): Promise<AiJobGetMutationOutput> {
    const lookup = getReadableWorkspace(this.app, input.userId);
    if ('failure' in lookup) {
      return lookup.failure;
    }

    const { workspace } = lookup;
    try {
      const data = await workspace.account.client
        .get(
          `v1/workspaces/${workspace.workspaceId}/ai/jobs/${encodeURIComponent(input.jobId)}`,
          {
            timeout: 10000,
            retry: 0,
          }
        )
        .json<AiJobData>();
      return { ok: true, data };
    } catch (error) {
      return toAiFailure(error);
    }
  }
}

export class AiJobCancelMutationHandler
  implements MutationHandler<AiJobCancelMutationInput>
{
  constructor(private readonly app: AppService) {}

  async handleMutation(
    input: AiJobCancelMutationInput
  ): Promise<AiJobCancelMutationOutput> {
    const lookup = getReadableWorkspace(this.app, input.userId);
    if ('failure' in lookup) {
      return lookup.failure;
    }

    const { workspace } = lookup;
    try {
      const data = await workspace.account.client
        .delete(
          `v1/workspaces/${workspace.workspaceId}/ai/jobs/${encodeURIComponent(input.jobId)}`,
          {
            timeout: 10000,
            retry: 0,
          }
        )
        .json<AiCancelData>();
      return { ok: true, data };
    } catch (error) {
      return toAiFailure(error);
    }
  }
}
