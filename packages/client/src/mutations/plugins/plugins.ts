import type {
  WorkspacePluginOutput,
  WorkspacePluginsListOutput,
  WorkspacePluginSessionOutput,
} from '@colanode/core';

export type PluginsListMutationInput = {
  type: 'plugins.list';
  userId: string;
};

export type PluginsListMutationOutput = WorkspacePluginsListOutput;

export type PluginsToggleMutationInput = {
  type: 'plugins.toggle';
  userId: string;
  pluginId: string;
  enabled: boolean;
};

export type PluginsToggleMutationOutput = WorkspacePluginOutput;

export type PluginsSessionCreateMutationInput = {
  type: 'plugins.session.create';
  userId: string;
  pluginId: string;
  locale?: string;
  activeNodeId?: string;
};

export type PluginsSessionCreateMutationOutput = WorkspacePluginSessionOutput;

declare module '@colanode/client/mutations' {
  interface MutationMap {
    'plugins.list': {
      input: PluginsListMutationInput;
      output: PluginsListMutationOutput;
    };
    'plugins.toggle': {
      input: PluginsToggleMutationInput;
      output: PluginsToggleMutationOutput;
    };
    'plugins.session.create': {
      input: PluginsSessionCreateMutationInput;
      output: PluginsSessionCreateMutationOutput;
    };
  }
}
