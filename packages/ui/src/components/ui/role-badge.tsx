import type { NodeRole, WorkspaceRole } from '@colanode/core';
import { useI18n } from '@colanode/ui/contexts/i18n';
import { cn } from '@colanode/ui/lib/utils';

type AnyRole = NodeRole | WorkspaceRole;

const ROLE_STYLES: Record<AnyRole, string> = {
  owner:
    'bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800',
  admin:
    'bg-blue-100 text-blue-800 border-blue-200 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-800',
  editor:
    'bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800',
  collaborator:
    'bg-teal-100 text-teal-800 border-teal-200 dark:bg-teal-950/60 dark:text-teal-300 dark:border-teal-800',
  viewer:
    'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
  guest:
    'bg-orange-100 text-orange-800 border-orange-200 dark:bg-orange-950/60 dark:text-orange-300 dark:border-orange-800',
  none: 'bg-muted text-muted-foreground border-border',
};

const ROLE_KEYS: Record<AnyRole, string> = {
  owner: 'permissions.roles.owner',
  admin: 'permissions.roles.admin',
  editor: 'permissions.roles.editor',
  collaborator: 'permissions.roles.collaborator',
  viewer: 'permissions.roles.viewer',
  guest: 'permissions.roles.guest',
  none: 'permissions.roles.none',
};

export const RoleBadge = ({
  role,
  className,
  title,
}: {
  role: AnyRole;
  className?: string;
  title?: string;
}) => {
  const { t } = useI18n();
  return (
    <span
      title={title}
      className={cn(
        'inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium leading-none shrink-0',
        ROLE_STYLES[role],
        className
      )}
    >
      {t(ROLE_KEYS[role])}
    </span>
  );
};
