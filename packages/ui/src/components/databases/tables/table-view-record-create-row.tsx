import { Plus } from 'lucide-react';

import { useDatabase } from '@colanode/ui/contexts/database';
import { useDatabaseView } from '@colanode/ui/contexts/database-view';
import { useI18n } from '@colanode/ui/contexts/i18n';

export const TableViewRecordCreateRow = () => {
  const { t } = useI18n();
  const database = useDatabase();
  const view = useDatabaseView();

  if (!database.canCreateRecord) {
    return null;
  }

  return (
    <button
      type="button"
      className="animate-fade-in flex h-8 w-full cursor-pointer flex-row items-center gap-1 border-b pl-2 text-muted-foreground hover:bg-accent"
      onClick={() => view.createRecord()}
    >
      <Plus className="size-4" />
      <span className="text-sm">{t('databases.addRecord')}</span>
    </button>
  );
};
