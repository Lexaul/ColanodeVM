import { UserPlus } from 'lucide-react';
import { useState } from 'react';

import { LocalSpaceNode } from '@colanode/client/types';
import { NodeRole, hasNodeRole, hasWorkspaceRole } from '@colanode/core';
import { NodeCollaborators } from '@colanode/ui/components/collaborators/node-collaborators';
import { SpaceDelete } from '@colanode/ui/components/spaces/space-delete';
import {
  SpaceForm,
  SpaceFormValues,
} from '@colanode/ui/components/spaces/space-form';
import { SpaceInvitationDialog } from '@colanode/ui/components/spaces/space-invitation-dialog';
import { Button } from '@colanode/ui/components/ui/button';
import { Separator } from '@colanode/ui/components/ui/separator';
import { useI18n } from '@colanode/ui/contexts/i18n';
import { useWorkspace } from '@colanode/ui/contexts/workspace';

interface SpaceContainerProps {
  space: LocalSpaceNode;
  role: NodeRole;
}

export const SpaceContainer = ({ space, role }: SpaceContainerProps) => {
  const workspace = useWorkspace();
  const { t } = useI18n();

  const [openInviteDialog, setOpenInviteDialog] = useState(false);
  const canEdit = hasNodeRole(role, 'admin');
  const canDelete = hasNodeRole(role, 'admin');
  const canInviteGuest =
    hasNodeRole(role, 'admin') && hasWorkspaceRole(workspace.role, 'admin');

  const handleSubmit = (values: SpaceFormValues) => {
    const nodes = workspace.collections.nodes;
    if (!nodes.has(space.id)) {
      return;
    }

    nodes.update(space.id, (draft) => {
      if (draft.type !== 'space') {
        return;
      }

      draft.name = values.name;
      draft.description = values.description;
      draft.avatar = values.avatar;
    });
  };

  return (
    <div className="max-w-4xl space-y-8 w-full pb-10">
      <div className="space-y-6">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight">
            {t('common.general')}
          </h2>
          <Separator className="mt-3" />
        </div>
        <SpaceForm
          values={{
            name: space.name,
            description: space.description ?? '',
            avatar: space.avatar ?? null,
          }}
          readOnly={!canEdit}
          onSubmit={handleSubmit}
          submitText={t('common.update')}
        />
      </div>

      <div className="space-y-6">
        <div>
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <h2 className="text-2xl font-semibold tracking-tight">
              {t('common.collaborators')}
            </h2>
            {canInviteGuest && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="gap-1.5"
                onClick={() => setOpenInviteDialog(true)}
              >
                <UserPlus className="size-4" />
                {t('spaceInvitations.title')}
              </Button>
            )}
          </div>
          <Separator className="mt-3" />
        </div>
        <NodeCollaborators node={space} nodes={[space]} role={role} />
      </div>

      {openInviteDialog && (
        <SpaceInvitationDialog
          spaceId={space.id}
          onClose={() => setOpenInviteDialog(false)}
        />
      )}

      {canDelete && (
        <div className="space-y-6">
          <div>
            <h2 className="text-2xl font-semibold tracking-tight">
              {t('common.dangerZone')}
            </h2>
            <Separator className="mt-3" />
          </div>
          <SpaceDelete spaceId={space.id} />
        </div>
      )}
    </div>
  );
};
