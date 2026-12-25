import { Check, ChevronDown } from 'lucide-react';
import { toast } from 'sonner';

import { WorkspaceRole } from '@colanode/core';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@colanode/ui/components/ui/dropdown-menu';
import { RoleBadge } from '@colanode/ui/components/ui/role-badge';
import { Spinner } from '@colanode/ui/components/ui/spinner';
import { useI18n } from '@colanode/ui/contexts/i18n';
import { useWorkspace } from '@colanode/ui/contexts/workspace';
import { useMutation } from '@colanode/ui/hooks/use-mutation';

interface WorkspaceRoleItem {
  nameKey: string;
  value: WorkspaceRole;
  descriptionKey: string;
  enabled: boolean;
}

const roles: WorkspaceRoleItem[] = [
  {
    nameKey: 'workspaces.roles.owner',
    value: 'owner',
    descriptionKey: 'workspaces.roles.ownerDesc',
    enabled: true,
  },
  {
    nameKey: 'workspaces.roles.admin',
    value: 'admin',
    descriptionKey: 'workspaces.roles.adminDesc',
    enabled: true,
  },
  {
    nameKey: 'workspaces.roles.collaborator',
    value: 'collaborator',
    descriptionKey: 'workspaces.roles.collaboratorDesc',
    enabled: true,
  },
  {
    nameKey: 'workspaces.roles.guest',
    value: 'guest',
    descriptionKey: 'workspaces.roles.guestDesc',
    enabled: true,
  },
  {
    nameKey: 'workspaces.roles.none',
    value: 'none',
    descriptionKey: 'workspaces.roles.noneDesc',
    enabled: true,
  },
];

interface WorkspaceUserRoleDropdownProps {
  userId: string;
  value: WorkspaceRole;
  canEdit: boolean;
}

export const WorkspaceUserRoleDropdown = ({
  userId,
  value,
  canEdit,
}: WorkspaceUserRoleDropdownProps) => {
  const workspace = useWorkspace();
  const { t } = useI18n();
  const { mutate, isPending } = useMutation();
  const currentRole = roles.find((role) => role.value === value);

  if (!canEdit) {
    return (
      <div className="p-1">
        <RoleBadge role={value} />
      </div>
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <p className="flex cursor-pointer flex-row items-center rounded-md p-1 text-sm text-muted-foreground hover:bg-accent">
          <RoleBadge role={value} />
          <span className="sr-only">
            {currentRole ? t(currentRole.nameKey) : ''}
          </span>
          {isPending ? (
            <Spinner className="ml-2 size-4 text-muted-foreground" />
          ) : (
            <ChevronDown className="ml-2 size-4 text-muted-foreground" />
          )}
        </p>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-56">
        {roles
          .filter((role) => role.enabled)
          .map((role) => (
            <DropdownMenuItem
              key={role.value}
              onSelect={() => {
                if (isPending) {
                  return;
                }

                if (role.value === value) {
                  return;
                }

                mutate({
                  input: {
                    type: 'user.role.update',
                    userId: workspace.userId,
                    targetUserId: userId,
                    role: role.value,
                  },
                  onError(error) {
                    toast.error(error.message);
                  },
                });
              }}
            >
              <div className="flex w-full flex-row items-center justify-between">
                <div className="flex flex-1 w-full flex-col">
                  <p className="mb-1 text-sm font-medium leading-none">
                    {t(role.nameKey)}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {t(role.descriptionKey)}
                  </p>
                </div>
                {value === role.value && <Check className="size-4" />}
              </div>
            </DropdownMenuItem>
          ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};
