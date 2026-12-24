import { Copy } from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';
import { toast } from 'sonner';

import type {
  SpaceInvitation,
  SpaceInvitationInput,
} from '@colanode/client/mutations';
import { collections } from '@colanode/ui/collections';
import { Button } from '@colanode/ui/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@colanode/ui/components/ui/dialog';
import { Input } from '@colanode/ui/components/ui/input';
import { useI18n } from '@colanode/ui/contexts/i18n';
import { useWorkspace } from '@colanode/ui/contexts/workspace';

export const SpaceInvitationDialog = ({
  spaceId,
  onClose,
}: {
  spaceId: string;
  onClose: () => void;
}) => {
  const { accountId, userId } = useWorkspace();
  const { t } = useI18n();
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<SpaceInvitation['role']>('viewer');
  const [inviteLink, setInviteLink] = useState('');
  const [invitations, setInvitations] = useState<SpaceInvitation[]>([]);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');

  const roleLabel: Record<SpaceInvitation['role'], string> = {
    viewer: t('spaceInvitations.canView'),
    editor: t('spaceInvitations.canEdit'),
  };

  const refresh = async () => {
    const result = await window.colanode.executeMutation({
      type: 'space.invitation',
      action: 'list',
      userId,
      spaceId,
    });
    if (!result.success) throw new Error(result.error.message);
    if (result.output.action === 'list') {
      setInvitations(result.output.invitations);
    }
  };

  useEffect(() => {
    void refresh()
      .catch((cause: unknown) =>
        setError(
          cause instanceof Error
            ? cause.message
            : t('spaceInvitations.loadError')
        )
      )
      .finally(() => setBusy(false));
  }, [spaceId, userId]);

  const submit = async (input: SpaceInvitationInput) => {
    setBusy(true);
    setError('');
    setInviteLink('');
    try {
      const server = collections.accounts.get(accountId)?.server;
      if (!server && input.action === 'invite') {
        throw new Error(t('spaceInvitations.serverError'));
      }
      const result = await window.colanode.executeMutation(input);
      if (!result.success) throw new Error(result.error.message);
      if (result.output.action === 'invite') {
        if (result.output.token && server) {
          const url = new URL('/space-invite', window.location.origin);
          url.hash = new URLSearchParams({
            token: result.output.token,
            server,
          }).toString();
          setInviteLink(url.href);
        } else {
          toast.success(t('spaceInvitations.accessUpdated'));
        }
        setEmail('');
      }
      await refresh();
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : t('spaceInvitations.updateError')
      );
    } finally {
      setBusy(false);
    }
  };

  const invite = (event: FormEvent) => {
    event.preventDefault();
    if (!email.trim() || busy) return;
    void submit({
      type: 'space.invitation',
      action: 'invite',
      userId,
      spaceId,
      email: email.trim(),
      role,
    });
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(inviteLink);
      toast.success(t('spaceInvitations.linkCopied'));
    } catch {
      toast.error(t('spaceInvitations.copyError'));
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('spaceInvitations.title')}</DialogTitle>
          <DialogDescription>
            {t('spaceInvitations.description')}
          </DialogDescription>
        </DialogHeader>
        <form className="flex flex-wrap gap-2" onSubmit={invite}>
          <Input
            type="email"
            aria-label={t('spaceInvitations.emailLabel')}
            placeholder={t('spaceInvitations.emailPlaceholder')}
            className="min-w-40 flex-1"
            maxLength={256}
            required
            disabled={busy}
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
          <select
            className="h-9 rounded-md border bg-background px-2 text-sm"
            aria-label={t('spaceInvitations.roleLabel')}
            disabled={busy}
            value={role}
            onChange={(event) =>
              setRole(event.target.value === 'editor' ? 'editor' : 'viewer')
            }
          >
            <option value="viewer">{t('spaceInvitations.canView')}</option>
            <option value="editor">{t('spaceInvitations.canEdit')}</option>
          </select>
          <Button type="submit" disabled={busy || !email.trim()}>
            {t('spaceInvitations.inviteButton')}
          </Button>
        </form>
        {inviteLink && (
          <div className="space-y-1.5">
            <p className="text-xs text-muted-foreground">
              {t('spaceInvitations.linkReadyHint')}
            </p>
            <div className="flex gap-2">
              <Input
                aria-label={t('spaceInvitations.linkLabel')}
                value={inviteLink}
                readOnly
                onFocus={(event) => event.currentTarget.select()}
              />
              <Button
                type="button"
                variant="outline"
                className="gap-1.5 shrink-0"
                onClick={() => void copy()}
              >
                <Copy className="size-4" />
                {t('spaceInvitations.copyLink')}
              </Button>
            </div>
          </div>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        {invitations.length > 0 && (
          <div className="max-h-60 overflow-y-auto pt-1">
            <h3 className="text-sm font-medium mb-1">
              {t('spaceInvitations.pendingTitle')}
            </h3>
            <ul className="divide-y">
              {invitations.map((pending) => (
                <li
                  key={pending.email}
                  className="flex items-center justify-between gap-2 py-2 text-sm"
                >
                  <div className="min-w-0">
                    <p className="truncate">{pending.email}</p>
                    <p className="text-xs text-muted-foreground">
                      {roleLabel[pending.role]} ·{' '}
                      {t('spaceInvitations.expiresOn', {
                        date: new Date(pending.expiresAt).toLocaleDateString(),
                      })}
                    </p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() =>
                      void submit({
                        type: 'space.invitation',
                        action: 'cancel',
                        userId,
                        spaceId,
                        email: pending.email,
                      })
                    }
                  >
                    {t('common.cancel')}
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
};
