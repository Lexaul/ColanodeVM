import { parseApiError } from '@colanode/client/lib/ky';
import type { MutationHandler } from '@colanode/client/lib/types';
import {
  MutationError,
  MutationErrorCode,
  type SpaceInvitationAcceptInput,
  type SpaceInvitationAcceptOutput,
} from '@colanode/client/mutations';
import { AppService } from '@colanode/client/services/app-service';

export class SpaceInvitationAcceptHandler
  implements MutationHandler<SpaceInvitationAcceptInput>
{
  private readonly app: AppService;

  constructor(app: AppService) {
    this.app = app;
  }

  async handleMutation(
    input: SpaceInvitationAcceptInput
  ): Promise<SpaceInvitationAcceptOutput> {
    const account = this.app.getAccount(input.accountId);
    if (!account) {
      throw new MutationError(
        MutationErrorCode.AccountNotFound,
        'Account not found or has been logged out.'
      );
    }

    try {
      const result = await account.client
        .post('v1/accounts/space-invitations/accept', {
          json: { token: input.token },
        })
        .json<SpaceInvitationAcceptOutput>();

      await account.sync();
      return result;
    } catch (error) {
      const apiError = await parseApiError(error);
      throw new MutationError(MutationErrorCode.ApiError, apiError.message);
    }
  }
}
