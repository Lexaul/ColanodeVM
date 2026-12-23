import { eventBus } from '@colanode/client/lib/event-bus';
import { mapAccount, mapWorkspace } from '@colanode/client/lib/mappers';
import { MutationError, MutationErrorCode } from '@colanode/client/mutations';
import { AppService } from '@colanode/client/services/app-service';
import { ServerService } from '@colanode/client/services/server-service';
import { LoginSuccessOutput } from '@colanode/core';

export abstract class AuthMutationHandlerBase {
  protected readonly app: AppService;

  constructor(app: AppService) {
    this.app = app;
  }

  protected async handleLoginSuccess(
    login: LoginSuccessOutput,
    server: ServerService
  ): Promise<void> {
    const tStart = performance.now();
    const { createdAccount, createdWorkspaces } = await this.app.database
      .transaction()
      .execute(async (trx) => {
        await trx
          .deleteFrom('accounts')
          .where('id', '=', login.account.id)
          .execute();

        const createdAccount = await trx
          .insertInto('accounts')
          .returningAll()
          .values({
            id: login.account.id,
            email: login.account.email,
            name: login.account.name,
            server: server.domain,
            token: login.token,
            device_id: login.deviceId,
            avatar: login.account.avatar,
            created_at: new Date().toISOString(),
          })
          .executeTakeFirst();

        if (!createdAccount) {
          throw new MutationError(
            MutationErrorCode.AccountLoginFailed,
            'Account login failed, please try again.'
          );
        }

        const createdWorkspaces = [];
        if (login.workspaces.length > 0) {
          for (const workspace of login.workspaces) {
            await trx
              .deleteFrom('workspaces')
              .where('user_id', '=', workspace.user.id)
              .execute();

            const createdWorkspace = await trx
              .insertInto('workspaces')
              .returningAll()
              .values({
                workspace_id: workspace.id,
                name: workspace.name,
                user_id: workspace.user.id,
                account_id: createdAccount.id,
                role: workspace.user.role,
                max_file_size: workspace.maxFileSize ?? undefined,
                avatar: workspace.avatar,
                description: workspace.description,
                created_at: new Date().toISOString(),
                status: workspace.status,
              })
              .executeTakeFirst();

            if (createdWorkspace) {
              createdWorkspaces.push(createdWorkspace);
            }
          }
        }

        return { createdAccount, createdWorkspaces };
      });

    const tDb = performance.now();
    console.info(
      `[LoginTiming] handleLoginSuccess DB tx: ${Math.round(tDb - tStart)}ms (${createdWorkspaces.length} workspaces)`
    );

    const account = mapAccount(createdAccount);
    const deferSocket = createdWorkspaces.length > 0;
    const accountService = await this.app.initAccount(account, {
      deferSocket,
    });
    const tAccount = performance.now();
    console.info(
      `[LoginTiming] handleLoginSuccess initAccount: ${Math.round(tAccount - tDb)}ms (deferSocket=${deferSocket})`
    );

    eventBus.publish({
      type: 'account.created',
      account: account,
    });

    let socketStarted = !deferSocket;
    const ensureSocketStarted = () => {
      if (socketStarted) {
        return;
      }
      socketStarted = true;
      if (this.app.getAccount(account.id)) {
        accountService.socket.init();
      }
    };

    const [firstWorkspace, ...remainingWorkspaces] = createdWorkspaces;
    if (firstWorkspace) {
      const tWs0 = performance.now();
      await this.app.initWorkspace(firstWorkspace);
      console.info(
        `[LoginTiming] handleLoginSuccess initWorkspace[0] (${firstWorkspace.name}): ${Math.round(performance.now() - tWs0)}ms`
      );
      eventBus.publish({
        type: 'workspace.created',
        workspace: mapWorkspace(firstWorkspace),
      });
    }

    if (remainingWorkspaces.length === 0) {
      ensureSocketStarted();
      return;
    }

    // Hold WebSocket sync briefly (max 1.5s) while remaining workspace DBs run local
    // migrations so OPFS/SQLite isn't flooded by the first workspace's initial sync.
    const socketFallbackTimer = setTimeout(() => {
      console.info(
        `[LoginTiming] socket fallback timer fired (1500ms); starting socket while remaining workspaces finish`
      );
      ensureSocketStarted();
    }, 1500);

    void (async () => {
      try {
        for (let i = 0; i < remainingWorkspaces.length; i++) {
          const workspace = remainingWorkspaces[i]!;
          if (!this.app.getAccount(account.id)) {
            console.info(
              `[LoginTiming] skipping background initWorkspace[${i + 1}] (${workspace.name}): account logged out`
            );
            return;
          }

          try {
            const tWs = performance.now();
            await this.app.initWorkspace(workspace);
            console.info(
              `[LoginTiming] background initWorkspace[${i + 1}] (${workspace.name}): ${Math.round(performance.now() - tWs)}ms`
            );
            if (this.app.getAccount(account.id)) {
              eventBus.publish({
                type: 'workspace.created',
                workspace: mapWorkspace(workspace),
              });
            }
          } catch (error) {
            console.error(
              `Failed to initialize background workspace ${workspace.workspace_id}:`,
              error
            );
          }
        }
      } finally {
        clearTimeout(socketFallbackTimer);
        ensureSocketStarted();
      }
    })();
  }
}
