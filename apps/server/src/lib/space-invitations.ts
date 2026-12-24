import { cloneDeep } from 'lodash-es';
import type { Transaction } from 'kysely';

import {
  AccountStatus,
  generateId,
  hasWorkspaceRole,
  IdType,
  type NodeAttributes,
  type NodeRole,
  spaceAttributesSchema,
  UserStatus,
  WorkspaceStatus,
} from '@colanode/core';
import { YDoc } from '@colanode/crdt';
import { database } from '@colanode/server/data/database';
import type {
  DatabaseSchema,
  SelectCollaboration,
  SelectNode,
} from '@colanode/server/data/schema';
import {
  applyCollaboratorUpdates,
  checkCollaboratorChanges,
} from '@colanode/server/lib/collaborations';
import { eventBus } from '@colanode/server/lib/event-bus';
import {
  createGuestInvitation,
  findInviteeMembership,
  type GuestInvitationRole,
  hashInvitationToken,
  joinWorkspaceAsGuest,
  publishGuestJoined,
} from '@colanode/server/lib/guest-invitations';
import { fetchNodeUpdates } from '@colanode/server/lib/nodes';

const ROLE_RANK: Record<NodeRole, number> = {
  viewer: 1,
  collaborator: 2,
  editor: 3,
  admin: 4,
};

const strongestRole = (existing: NodeRole | undefined, next: NodeRole): NodeRole => {
  if (!existing) {
    return next;
  }
  return ROLE_RANK[existing] >= ROLE_RANK[next] ? existing : next;
};

type SpaceUpdatePublication = {
  nodeId: string;
  rootId: string;
  workspaceId: string;
  createdCollaborations: SelectCollaboration[];
  updatedCollaborations: SelectCollaboration[];
};

const publishSpaceUpdate = (pub: SpaceUpdatePublication) => {
  eventBus.publish({
    type: 'node.updated',
    nodeId: pub.nodeId,
    rootId: pub.rootId,
    workspaceId: pub.workspaceId,
  });

  for (const created of pub.createdCollaborations) {
    eventBus.publish({
      type: 'collaboration.created',
      collaboratorId: created.collaborator_id,
      nodeId: pub.nodeId,
      workspaceId: pub.workspaceId,
    });
  }

  for (const updated of pub.updatedCollaborations) {
    eventBus.publish({
      type: 'collaboration.updated',
      collaboratorId: updated.collaborator_id,
      nodeId: pub.nodeId,
      workspaceId: pub.workspaceId,
    });
  }
};

const lockManagedSpace = async (
  trx: Transaction<DatabaseSchema>,
  spaceId: string,
  workspaceId: string,
  inviterId: string
) => {
  const space = await trx
    .selectFrom('nodes')
    .selectAll()
    .where('id', '=', spaceId)
    .where('workspace_id', '=', workspaceId)
    .where('type', '=', 'space')
    .where('parent_id', 'is', null)
    .forUpdate()
    .executeTakeFirst();

  if (
    !space ||
    space.root_id !== spaceId ||
    space.attributes.type !== 'space' ||
    space.attributes.collaborators[inviterId] !== 'admin'
  ) {
    return null;
  }

  const inviter = await trx
    .selectFrom('users')
    .innerJoin('workspaces', 'workspaces.id', 'users.workspace_id')
    .innerJoin('accounts', 'accounts.id', 'users.account_id')
    .select([
      'users.role',
      'users.account_id',
      'users.status',
      'workspaces.status as workspace_status',
      'accounts.status as account_status',
    ])
    .where('users.id', '=', inviterId)
    .where('users.workspace_id', '=', workspaceId)
    .forShare(['users', 'workspaces', 'accounts'])
    .executeTakeFirst();

  if (
    !inviter ||
    inviter.status !== UserStatus.Active ||
    inviter.workspace_status !== WorkspaceStatus.Active ||
    inviter.account_status !== AccountStatus.Active ||
    !hasWorkspaceRole(inviter.role, 'admin')
  ) {
    return null;
  }

  return { space, inviter };
};

const grantSpaceAccess = async (
  trx: Transaction<DatabaseSchema>,
  space: SelectNode,
  actorId: string,
  collaboratorId: string,
  role: GuestInvitationRole
): Promise<SpaceUpdatePublication | null> => {
  if (space.attributes.type !== 'space') {
    return null;
  }

  const currentRole = space.attributes.collaborators[collaboratorId];
  const nextRole = strongestRole(currentRole, role);
  if (currentRole === nextRole) {
    return null;
  }

  const nodeUpdates = await fetchNodeUpdates(space.id);
  const ydoc = new YDoc();
  for (const nodeUpdate of nodeUpdates) {
    ydoc.applyUpdate(nodeUpdate.data);
  }

  const currentAttributes = ydoc.getObject<NodeAttributes>();
  if (currentAttributes.type !== 'space') {
    return null;
  }

  const updatedAttributes = cloneDeep(currentAttributes);
  updatedAttributes.collaborators = {
    ...updatedAttributes.collaborators,
    [collaboratorId]: nextRole,
  };

  const update = ydoc.update(spaceAttributesSchema, updatedAttributes);
  if (!update) {
    throw new Error('Failed to build Space collaborator update');
  }

  const attributes = ydoc.getObject<NodeAttributes>();
  const date = new Date();
  const updateId = generateId(IdType.Update);

  const createdNodeUpdate = await trx
    .insertInto('node_updates')
    .returningAll()
    .values({
      id: updateId,
      node_id: space.id,
      root_id: space.root_id,
      workspace_id: space.workspace_id,
      data: update,
      created_at: date,
      created_by: actorId,
    })
    .executeTakeFirst();

  if (!createdNodeUpdate) {
    throw new Error('Failed to create Space node update');
  }

  const updatedNode = await trx
    .updateTable('nodes')
    .returningAll()
    .set({
      attributes: JSON.stringify(attributes),
      updated_at: date,
      updated_by: actorId,
      revision: createdNodeUpdate.revision,
    })
    .where('id', '=', space.id)
    .where('revision', '=', space.revision)
    .executeTakeFirst();

  if (!updatedNode) {
    throw new Error('Space revision conflict while granting access');
  }

  const changes = checkCollaboratorChanges(space.attributes, attributes);
  const { createdCollaborations, updatedCollaborations } =
    await applyCollaboratorUpdates(
      trx,
      space.id,
      actorId,
      space.workspace_id,
      changes
    );

  return {
    nodeId: space.id,
    rootId: space.root_id,
    workspaceId: space.workspace_id,
    createdCollaborations,
    updatedCollaborations,
  };
};

export const listSpaceInvitations = async ({
  workspaceId,
  spaceId,
  inviterId,
}: {
  workspaceId: string;
  spaceId: string;
  inviterId: string;
}) => {
  return database.transaction().execute(async (trx) => {
    const target = await lockManagedSpace(trx, spaceId, workspaceId, inviterId);
    if (!target) {
      return null;
    }

    const rows = await trx
      .selectFrom('space_invitations')
      .select(['email', 'role', 'expires_at'])
      .where('space_id', '=', spaceId)
      .where('expires_at', '>', new Date())
      .orderBy('expires_at', 'desc')
      .execute();

    return rows.map((row) => ({
      email: row.email,
      role: row.role,
      expiresAt: row.expires_at.toISOString(),
    }));
  });
};

export const inviteToSpace = async ({
  workspaceId,
  spaceId,
  inviterId,
  email,
  role,
}: {
  workspaceId: string;
  spaceId: string;
  inviterId: string;
  email: string;
  role: GuestInvitationRole;
}) => {
  const normalizedEmail = email.trim().toLowerCase();

  const result = await database.transaction().execute(async (trx) => {
    const target = await lockManagedSpace(trx, spaceId, workspaceId, inviterId);
    if (!target) {
      return null;
    }

    const existingMember = await findInviteeMembership(
      trx,
      workspaceId,
      normalizedEmail
    );

    if (
      existingMember &&
      existingMember.status === UserStatus.Active &&
      existingMember.account_status === AccountStatus.Active &&
      existingMember.role !== 'none'
    ) {
      const update = await grantSpaceAccess(
        trx,
        target.space,
        inviterId,
        existingMember.id,
        role
      );

      await trx
        .deleteFrom('space_invitations')
        .where('space_id', '=', spaceId)
        .where('email', '=', normalizedEmail)
        .execute();

      return { token: undefined as string | undefined, update };
    }

    const { token, invitation } = createGuestInvitation(inviterId, role);

    await trx
      .insertInto('space_invitations')
      .values({
        space_id: spaceId,
        email: normalizedEmail,
        ...invitation,
      })
      .onConflict((oc) =>
        oc.columns(['space_id', 'email']).doUpdateSet(invitation)
      )
      .execute();

    return { token, update: null as SpaceUpdatePublication | null };
  });

  if (!result) {
    return null;
  }

  if (result.update) {
    publishSpaceUpdate(result.update);
  }

  return result.token ? { token: result.token } : {};
};

export const cancelSpaceInvitation = async ({
  workspaceId,
  spaceId,
  inviterId,
  email,
}: {
  workspaceId: string;
  spaceId: string;
  inviterId: string;
  email: string;
}) => {
  const normalizedEmail = email.trim().toLowerCase();

  return database.transaction().execute(async (trx) => {
    const target = await lockManagedSpace(trx, spaceId, workspaceId, inviterId);
    if (!target) {
      return false;
    }

    const deleted = await trx
      .deleteFrom('space_invitations')
      .where('space_id', '=', spaceId)
      .where('email', '=', normalizedEmail)
      .executeTakeFirst();

    return Number(deleted.numDeletedRows) > 0;
  });
};

export const acceptSpaceInvitation = async (
  accountId: string,
  token: string
) => {
  const result = await database.transaction().execute(async (trx) => {
    const account = await trx
      .selectFrom('accounts')
      .select(['id', 'email', 'name', 'avatar'])
      .where('id', '=', accountId)
      .where('status', '=', AccountStatus.Active)
      .executeTakeFirst();

    if (!account) {
      return null;
    }

    const tokenHash = hashInvitationToken(token);
    const normalizedEmail = account.email.toLowerCase();

    const pending = await trx
      .selectFrom('space_invitations as invite')
      .innerJoin('nodes as space', 'space.id', 'invite.space_id')
      .select(['invite.space_id', 'invite.inviter_id', 'space.workspace_id'])
      .where('invite.token_hash', '=', tokenHash)
      .where('invite.email', '=', normalizedEmail)
      .where('invite.expires_at', '>', new Date())
      .executeTakeFirst();

    if (!pending) {
      return null;
    }

    const target = await lockManagedSpace(
      trx,
      pending.space_id,
      pending.workspace_id,
      pending.inviter_id
    );

    if (!target) {
      return null;
    }

    const invitation = await trx
      .selectFrom('space_invitations')
      .select('role')
      .where('space_id', '=', pending.space_id)
      .where('token_hash', '=', tokenHash)
      .where('email', '=', normalizedEmail)
      .where('expires_at', '>', new Date())
      .forUpdate()
      .executeTakeFirst();

    if (!invitation) {
      return null;
    }

    const member = await joinWorkspaceAsGuest(
      trx,
      pending.workspace_id,
      account,
      target.inviter.account_id
    );

    if (!member) {
      return null;
    }

    const update = await grantSpaceAccess(
      trx,
      target.space,
      pending.inviter_id,
      member.userId,
      invitation.role
    );

    await trx
      .deleteFrom('space_invitations')
      .where('token_hash', '=', tokenHash)
      .execute();

    return {
      workspaceId: pending.workspace_id,
      spaceId: pending.space_id,
      ...member,
      update,
    };
  });

  if (!result) {
    return null;
  }

  publishGuestJoined(accountId, result);
  if (result.update) {
    publishSpaceUpdate(result.update);
  }

  return {
    workspaceId: result.workspaceId,
    spaceId: result.spaceId,
    userId: result.userId,
  };
};
