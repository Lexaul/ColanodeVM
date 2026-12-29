import { parseApiError } from '@colanode/client/lib/ky';
import type { MutationHandler } from '@colanode/client/lib/types';
import {
  MutationError,
  MutationErrorCode,
  type PluginsCatalogMutationInput,
  type PluginsCatalogMutationOutput,
  type PluginsListMutationInput,
  type PluginsListMutationOutput,
  type PluginsSessionCreateMutationInput,
  type PluginsSessionCreateMutationOutput,
  type PluginsToggleMutationInput,
  type PluginsToggleMutationOutput,
} from '@colanode/client/mutations';
import type { AppService } from '@colanode/client/services/app-service';
import type {
  WorkspacePluginCatalogOutput,
  WorkspacePluginOutput,
  WorkspacePluginsListOutput,
  WorkspacePluginSessionOutput,
} from '@colanode/core';

export class PluginsListMutationHandler
  implements MutationHandler<PluginsListMutationInput>
{
  private readonly app: AppService;

  constructor(app: AppService) {
    this.app = app;
  }

  async handleMutation(
    input: PluginsListMutationInput
  ): Promise<PluginsListMutationOutput> {
    const workspaceService = this.app.getWorkspace(input.userId);
    if (!workspaceService) {
      throw new MutationError(
        MutationErrorCode.WorkspaceNotFound,
        'Workspace not found.'
      );
    }

    try {
      const suffix = input.refresh ? '?refresh=1' : '';
      return await workspaceService.account.client
        .get(
          `v1/workspaces/${workspaceService.workspace.workspaceId}/plugins${suffix}`,
          { retry: 0 }
        )
        .json<WorkspacePluginsListOutput>();
    } catch (error) {
      const apiError = await parseApiError(error);
      throw new MutationError(MutationErrorCode.ApiError, apiError.message);
    }
  }
}

export class PluginsCatalogMutationHandler
  implements MutationHandler<PluginsCatalogMutationInput>
{
  private readonly app: AppService;

  constructor(app: AppService) {
    this.app = app;
  }

  async handleMutation(
    input: PluginsCatalogMutationInput
  ): Promise<PluginsCatalogMutationOutput> {
    const workspaceService = this.app.getWorkspace(input.userId);
    if (!workspaceService) {
      throw new MutationError(
        MutationErrorCode.WorkspaceNotFound,
        'Workspace not found.'
      );
    }

    try {
      const suffix = input.refresh ? '?refresh=1' : '';
      return await workspaceService.account.client
        .get(
          `v1/workspaces/${workspaceService.workspace.workspaceId}/plugins/catalog${suffix}`,
          { retry: 0 }
        )
        .json<WorkspacePluginCatalogOutput>();
    } catch (error) {
      const apiError = await parseApiError(error);
      throw new MutationError(MutationErrorCode.ApiError, apiError.message);
    }
  }
}

export class PluginsToggleMutationHandler
  implements MutationHandler<PluginsToggleMutationInput>
{
  private readonly app: AppService;

  constructor(app: AppService) {
    this.app = app;
  }

  async handleMutation(
    input: PluginsToggleMutationInput
  ): Promise<PluginsToggleMutationOutput> {
    const workspaceService = this.app.getWorkspace(input.userId);
    if (!workspaceService) {
      throw new MutationError(
        MutationErrorCode.WorkspaceNotFound,
        'Workspace not found.'
      );
    }

    try {
      return await workspaceService.account.client
        .patch(
          `v1/workspaces/${workspaceService.workspace.workspaceId}/plugins/${encodeURIComponent(input.pluginId)}`,
          {
            json: { enabled: input.enabled },
            retry: 0,
          }
        )
        .json<WorkspacePluginOutput>();
    } catch (error) {
      const apiError = await parseApiError(error);
      throw new MutationError(MutationErrorCode.ApiError, apiError.message);
    }
  }
}

export class PluginsSessionCreateMutationHandler
  implements MutationHandler<PluginsSessionCreateMutationInput>
{
  private readonly app: AppService;

  constructor(app: AppService) {
    this.app = app;
  }

  async handleMutation(
    input: PluginsSessionCreateMutationInput
  ): Promise<PluginsSessionCreateMutationOutput> {
    const workspaceService = this.app.getWorkspace(input.userId);
    if (!workspaceService) {
      throw new MutationError(
        MutationErrorCode.WorkspaceNotFound,
        'Workspace not found.'
      );
    }

    try {
      return await workspaceService.account.client
        .post(
          `v1/workspaces/${workspaceService.workspace.workspaceId}/plugins/${encodeURIComponent(input.pluginId)}/session`,
          {
            json: {
              locale: input.locale,
              activeNodeId: input.activeNodeId,
            },
            retry: 0,
          }
        )
        .json<WorkspacePluginSessionOutput>();
    } catch (error) {
      const apiError = await parseApiError(error);
      throw new MutationError(MutationErrorCode.ApiError, apiError.message);
    }
  }
}
