import { useLiveQuery } from '@tanstack/react-db';
import { createRoute } from '@tanstack/react-router';
import { useState } from 'react';

import { collections } from '@colanode/ui/collections';
import { Button } from '@colanode/ui/components/ui/button';
import { useI18n } from '@colanode/ui/contexts/i18n';
import { rootRoute } from '@colanode/ui/routes/root';

const SpaceInvitePage = () => {
  const { t } = useI18n();
  const invitation = new URLSearchParams(window.location.hash.slice(1));
  const token = invitation.get('token');
  const server = invitation.get('server');
  const accounts = useLiveQuery((query) =>
    query.from({ account: collections.accounts })
  ).data;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const accept = async (accountId: string) => {
    if (!token || !server) return;
    setBusy(true);
    setError('');
    try {
      const result = await window.colanode.executeMutation({
        type: 'space.invitation.accept',
        accountId,
        token,
        server,
      });
      if (!result.success) throw new Error(result.error.message);
      const { userId, spaceId } = result.output;
      window.location.replace(`/workspace/${userId}/${spaceId}`);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : t('spaceInvitations.acceptError')
      );
      setBusy(false);
    }
  };

  const matchingAccounts = server
    ? accounts.filter((account) => account.server === server)
    : [];

  return (
    <main className="mx-auto max-w-md space-y-4 p-8 pt-16">
      <h1 className="text-2xl font-semibold">
        {t('spaceInvitations.invitePageTitle')}
      </h1>
      {!token || !server ? (
        <p role="alert" className="text-sm text-destructive">
          {t('spaceInvitations.incompleteLink')}
        </p>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            {t('spaceInvitations.invitePageHint')}
          </p>
          {matchingAccounts.map((account) => (
            <Button
              key={account.id}
              variant="outline"
              className="w-full"
              disabled={busy}
              onClick={() => void accept(account.id)}
            >
              {t('spaceInvitations.acceptAs', { email: account.email })}
            </Button>
          ))}
          <div>
            <a
              className="inline-block text-sm underline text-muted-foreground hover:text-foreground"
              href="/auth/login"
              target="_blank"
              rel="noreferrer"
            >
              {t('spaceInvitations.signInInNewTab')}
            </a>
          </div>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </>
      )}
    </main>
  );
};

export const spaceInviteRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/space-invite',
  component: SpaceInvitePage,
});
