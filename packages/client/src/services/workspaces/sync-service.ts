import { eventBus } from '@colanode/client/lib/event-bus';
import { Synchronizer } from '@colanode/client/services/workspaces/synchronizer';
import { WorkspaceService } from '@colanode/client/services/workspaces/workspace-service';
import { Event } from '@colanode/client/types/events';
import {
  createDebugger,
  SyncCollaborationsInput,
  SyncUsersInput,
  SyncNodeUpdatesInput,
  SyncNodeInteractionsInput,
  SyncNodeReactionsInput,
  SyncNodeTombstonesInput,
  SyncNodeInteractionData,
  SyncNodeReactionData,
  SyncNodeTombstoneData,
  SyncNodeUpdateData,
  SyncUserData,
  SyncCollaborationData,
  SyncDocumentUpdatesInput,
  SyncDocumentUpdateData,
} from '@colanode/core';

interface RootSynchronizers {
  nodeUpdates: Synchronizer<SyncNodeUpdatesInput>;
  nodeInteractions: Synchronizer<SyncNodeInteractionsInput>;
  nodeReactions: Synchronizer<SyncNodeReactionsInput>;
  nodeTombstones: Synchronizer<SyncNodeTombstonesInput>;
  documentUpdates: Synchronizer<SyncDocumentUpdatesInput>;
}

type SyncHandlers = {
  users: (data: SyncUserData) => Promise<void>;
  collaborations: (data: SyncCollaborationData) => Promise<void>;
  nodeUpdates: (data: SyncNodeUpdateData) => Promise<void>;
  nodeInteractions: (data: SyncNodeInteractionData) => Promise<void>;
  nodeReactions: (data: SyncNodeReactionData) => Promise<void>;
  nodeTombstones: (data: SyncNodeTombstoneData) => Promise<void>;
  documentUpdates: (data: SyncDocumentUpdateData) => Promise<void>;
};

const debug = createDebugger('desktop:service:sync');

export class SyncService {
  private readonly workspace: WorkspaceService;

  private readonly rootSynchronizers: Map<string, RootSynchronizers> =
    new Map();
  private readonly initializingRoots: Set<string> = new Set();
  private readonly pendingDeferredTimers: Map<
    string,
    ReturnType<typeof setTimeout>
  > = new Map();

  private readonly syncHandlers: SyncHandlers;

  private userSynchronizer: Synchronizer<SyncUsersInput> | undefined;
  private collaborationSynchronizer:
    | Synchronizer<SyncCollaborationsInput>
    | undefined;

  constructor(workspaceService: WorkspaceService) {
    this.workspace = workspaceService;
    this.syncHandlers = {
      users: this.workspace.users.syncServerUser.bind(this.workspace.users),
      collaborations:
        this.workspace.collaborations.syncServerCollaboration.bind(
          this.workspace.collaborations
        ),
      nodeUpdates: this.workspace.nodes.syncServerNodeUpdate.bind(
        this.workspace.nodes
      ),
      nodeInteractions:
        this.workspace.nodeInteractions.syncServerNodeInteraction.bind(
          this.workspace.nodes
        ),
      nodeReactions: this.workspace.nodeReactions.syncServerNodeReaction.bind(
        this.workspace.nodes
      ),
      nodeTombstones: this.workspace.nodes.syncServerNodeDelete.bind(
        this.workspace.nodes
      ),
      documentUpdates: this.workspace.documents.syncServerDocumentUpdate.bind(
        this.workspace.documents
      ),
    };
    eventBus.subscribe(this.handleEvent.bind(this));
  }

  private handleEvent(event: Event): void {
    if (
      event.type === 'collaboration.created' &&
      event.workspace.userId === this.workspace.userId
    ) {
      this.initRootSynchronizers(event.nodeId);
    } else if (
      event.type === 'collaboration.deleted' &&
      event.workspace.userId === this.workspace.userId
    ) {
      this.removeRootSynchronizers(event.nodeId);
    }
  }

  public async init() {
    debug(
      `Initializing sync service for workspace ${this.workspace.workspaceId}`
    );

    if (!this.userSynchronizer) {
      this.userSynchronizer = new Synchronizer(
        this.workspace,
        { type: 'users' },
        'users',
        this.syncHandlers.users
      );

      await this.userSynchronizer.init();
    }

    if (!this.collaborationSynchronizer) {
      this.collaborationSynchronizer = new Synchronizer(
        this.workspace,
        { type: 'collaborations' },
        'collaborations',
        this.syncHandlers.collaborations
      );

      await this.collaborationSynchronizer.init();
    }

    const collaborations =
      this.workspace.collaborations.getActiveCollaborations();

    for (const collaboration of collaborations) {
      await this.initRootSynchronizers(collaboration.node_id);
    }
  }

  public destroy(): void {
    this.userSynchronizer?.destroy();
    this.collaborationSynchronizer?.destroy();

    for (const timer of this.pendingDeferredTimers.values()) {
      clearTimeout(timer);
    }
    this.pendingDeferredTimers.clear();

    for (const rootSynchronizers of this.rootSynchronizers.values()) {
      this.destroyRootSynchronizers(rootSynchronizers);
    }
  }

  private destroyRootSynchronizers(rootSynchronizers: RootSynchronizers): void {
    rootSynchronizers.nodeUpdates.destroy();
    rootSynchronizers.nodeInteractions.destroy();
    rootSynchronizers.nodeReactions.destroy();
    rootSynchronizers.nodeTombstones.destroy();
    rootSynchronizers.documentUpdates.destroy();
  }

  private async initRootSynchronizers(rootId: string): Promise<void> {
    if (
      this.rootSynchronizers.has(rootId) ||
      this.initializingRoots.has(rootId)
    ) {
      return;
    }

    this.initializingRoots.add(rootId);
    try {
      // Self-heal stale cursors on startup/re-grant when collaboration is active
      // but the root node was previously purged locally.
      const existingRootNode = await this.workspace.database
        .selectFrom('nodes')
        .select('id')
        .where('id', '=', rootId)
        .executeTakeFirst();

      if (!existingRootNode) {
        await this.workspace.collaborations.clearRootCursors(rootId);
      }

      if (this.rootSynchronizers.has(rootId)) {
        return;
      }

      debug(
        `Initializing root synchronizers for root ${rootId} in workspace ${this.workspace.workspaceId}`
      );

      let deferredStarted = false;
      const startDeferredSynchronizers = () => {
        if (deferredStarted) {
          return;
        }
        deferredStarted = true;

        const timer = this.pendingDeferredTimers.get(rootId);
        if (timer) {
          clearTimeout(timer);
          this.pendingDeferredTimers.delete(rootId);
        }

        if (this.rootSynchronizers.get(rootId) !== rootSynchronizers) {
          return;
        }

        void Promise.all([
          rootSynchronizers.documentUpdates.init(),
          rootSynchronizers.nodeInteractions.init(),
          rootSynchronizers.nodeReactions.init(),
        ]).catch((error) => {
          debug(
            `Error initializing deferred synchronizers for root ${rootId}: ${error}`
          );
        });
      };

      const rootSynchronizers: RootSynchronizers = {
        nodeUpdates: new Synchronizer(
          this.workspace,
          { type: 'node.updates', rootId },
          `${rootId}.node.updates`,
          this.syncHandlers.nodeUpdates,
          {
            onBatchProcessed: (batchSize) => {
              // Server node.updates batch limit is 100; once caught up (<100),
              // start document bodies & secondary streams immediately.
              if (batchSize < 100) {
                startDeferredSynchronizers();
              }
            },
          }
        ),
        nodeInteractions: new Synchronizer(
          this.workspace,
          { type: 'node.interactions', rootId },
          `${rootId}.node.interactions`,
          this.syncHandlers.nodeInteractions
        ),
        nodeReactions: new Synchronizer(
          this.workspace,
          { type: 'node.reactions', rootId },
          `${rootId}.node.reactions`,
          this.syncHandlers.nodeReactions
        ),
        nodeTombstones: new Synchronizer(
          this.workspace,
          { type: 'node.tombstones', rootId },
          `${rootId}.node.tombstones`,
          this.syncHandlers.nodeTombstones
        ),
        documentUpdates: new Synchronizer(
          this.workspace,
          { type: 'document.updates', rootId },
          `${rootId}.document.updates`,
          this.syncHandlers.documentUpdates
        ),
      };

      this.rootSynchronizers.set(rootId, rootSynchronizers);

      // Always initialize structural tree streams first so spaces/folders/pages
      // appear in the sidebar without competing with heavy Yjs document payloads.
      await Promise.all([
        rootSynchronizers.nodeUpdates.init(),
        rootSynchronizers.nodeTombstones.init(),
      ]);

      const isInitialRootSync =
        !existingRootNode || rootSynchronizers.nodeUpdates.getCursor() === '0';

      if (!isInitialRootSync) {
        deferredStarted = true;
        await Promise.all([
          rootSynchronizers.documentUpdates.init(),
          rootSynchronizers.nodeInteractions.init(),
          rootSynchronizers.nodeReactions.init(),
        ]);
      } else {
        // Safety cap so document bodies still start within 1.5s even if a root
        // has no new node updates or spans multiple large batches.
        const fallbackTimer = setTimeout(() => {
          startDeferredSynchronizers();
        }, 1500);
        this.pendingDeferredTimers.set(rootId, fallbackTimer);
      }
    } finally {
      this.initializingRoots.delete(rootId);
    }
  }

  private removeRootSynchronizers(rootId: string): void {
    const timer = this.pendingDeferredTimers.get(rootId);
    if (timer) {
      clearTimeout(timer);
      this.pendingDeferredTimers.delete(rootId);
    }

    const rootSynchronizers = this.rootSynchronizers.get(rootId);
    if (!rootSynchronizers) {
      return;
    }

    this.destroyRootSynchronizers(rootSynchronizers);
    this.rootSynchronizers.delete(rootId);
  }
}
