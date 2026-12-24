import { Check, ChevronDown } from 'lucide-react';

import { NodeRole } from '@colanode/core';
import { useI18n } from '@colanode/ui/contexts/i18n';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@colanode/ui/components/ui/dropdown-menu';

interface NodeCollaboratorRole {
  nameKey: string;
  value: NodeRole;
  descriptionKey: string;
  enabled: boolean;
}

const roles: NodeCollaboratorRole[] = [
  {
    nameKey: 'collaborators.roles.admin',
    value: 'admin',
    descriptionKey: 'collaborators.roles.adminDesc',
    enabled: true,
  },
  {
    nameKey: 'collaborators.roles.editor',
    value: 'editor',
    descriptionKey: 'collaborators.roles.editorDesc',
    enabled: true,
  },
  {
    nameKey: 'collaborators.roles.collaborator',
    value: 'collaborator',
    descriptionKey: 'collaborators.roles.collaboratorDesc',
    enabled: true,
  },
  {
    nameKey: 'collaborators.roles.viewer',
    value: 'viewer',
    descriptionKey: 'collaborators.roles.viewerDesc',
    enabled: true,
  },
];

interface NodeCollaboratorRoleDropdownProps {
  value: NodeRole;
  onChange: (value: NodeRole) => void;
  canEdit: boolean;
}

export const NodeCollaboratorRoleDropdown = ({
  value,
  onChange,
  canEdit,
}: NodeCollaboratorRoleDropdownProps) => {
  const { t } = useI18n();
  const currentRole = roles.find((role) => role.value === value);

  if (!canEdit) {
    return (
      <p className="p-1 text-sm text-muted-foreground">
        {currentRole ? t(currentRole.nameKey) : ''}
      </p>
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <p className="flex cursor-pointer flex-row items-center p-1 text-sm text-muted-foreground hover:bg-accent">
          {currentRole ? t(currentRole.nameKey) : ''}
          <ChevronDown className="ml-2 size-4 text-muted-foreground" />
        </p>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        {roles.map((role) => (
          <DropdownMenuItem
            key={role.value}
            onSelect={() => {
              onChange(role.value);
            }}
          >
            <div className="flex w-full flex-row items-center justify-between">
              <div className="flex w-full flex-col">
                <p className="mb-1 text-sm font-medium leading-none">
                  {t(role.nameKey)}
                </p>
                <p className="text-sm text-muted-foreground">
                  {t(role.descriptionKey)}
                </p>
              </div>
              {value === role.value && <Check className="mr-2 size-4" />}
            </div>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};
