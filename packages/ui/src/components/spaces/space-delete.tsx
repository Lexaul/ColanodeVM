import { useState } from 'react';

import { NodeDeleteDialog } from '@colanode/ui/components/nodes/node-delete-dialog';
import { Button } from '@colanode/ui/components/ui/button';
import { useI18n } from '@colanode/ui/contexts/i18n';

interface SpaceDeleteProps {
  spaceId: string;
}

export const SpaceDelete = ({ spaceId }: SpaceDeleteProps) => {
  const { t } = useI18n();
  const [showDeleteModal, setShowDeleteModal] = useState(false);

  return (
    <>
      <div className="flex items-center justify-between gap-6">
        <div className="flex-1 space-y-2">
          <h3 className="font-semibold">{t('spaces.deleteSpace')}</h3>
          <p className="text-sm text-muted-foreground">
            {t('spaces.deleteSpaceWarning')}
          </p>
        </div>
        <div className="shrink-0">
          <Button
            variant="destructive"
            onClick={() => {
              setShowDeleteModal(true);
            }}
            className="w-20"
          >
            {t('common.delete')}
          </Button>
        </div>
      </div>
      <NodeDeleteDialog
        id={spaceId}
        title={t('spaces.deleteConfirmTitle')}
        description={t('spaces.deleteConfirmDesc')}
        open={showDeleteModal}
        onOpenChange={setShowDeleteModal}
      />
    </>
  );
};
