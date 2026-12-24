import { useMutation } from '@tanstack/react-query';
import { CircleFadingArrowUp } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@colanode/ui/components/ui/button';
import { useI18n } from '@colanode/ui/contexts/i18n';

export const AppReset = () => {
  const { t } = useI18n();
  const mutation = useMutation({
    mutationFn: () => {
      return window.colanode.reset();
    },
    onError: (error) => {
      toast.error(error.message);
    },
  });

  return (
    <div className="flex h-screen w-full items-center justify-center p-6">
      <div className="flex flex-col items-center gap-8 text-center w-lg">
        <CircleFadingArrowUp className="h-10 w-10 text-foreground" />
        <h2 className="text-4xl text-foreground">
          {t('appSettings.updatedTitle')}
        </h2>
        <div className="space-y-2">
          <p className="text-sm text-muted-foreground">
            {t('appSettings.updatedDesc1')}
          </p>
          <p className="text-sm text-muted-foreground">
            {t('appSettings.updatedDesc2')}
          </p>
        </div>
        <Button
          variant="outline"
          disabled={mutation.isPending}
          onClick={() => {
            if (mutation.isPending) {
              return;
            }

            mutation.mutate();
          }}
        >
          {t('common.continue')}
        </Button>
      </div>
    </div>
  );
};
