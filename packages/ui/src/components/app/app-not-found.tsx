import { useNavigate } from '@tanstack/react-router';
import { FileX } from 'lucide-react';

import { Button } from '@colanode/ui/components/ui/button';
import { useI18n } from '@colanode/ui/contexts/i18n';

export const AppNotFound = () => {
  const { t } = useI18n();
  const navigate = useNavigate();

  return (
    <div className="flex flex-col items-center justify-center h-full p-6 text-center">
      <FileX className="size-12 mb-4 text-muted-foreground" />
      <h1 className="text-2xl font-semibold tracking-tight mb-2">
        {t('appSettings.pageNotFoundTitle')}
      </h1>
      <p className="text-sm text-muted-foreground mb-6 max-w-md">
        {t('appSettings.pageNotFoundDesc')}
      </p>
      <Button
        onClick={() => {
          navigate({
            to: '/',
            replace: true,
          });
        }}
      >
        {t('common.goBackHome')}
      </Button>
    </div>
  );
};
