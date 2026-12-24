import { useI18n } from '@colanode/ui/contexts/i18n';

export const TableViewEmptyPlaceholder = () => {
  const { t } = useI18n();
  return (
    <div className="flex w-full flex-col items-center justify-center border-b p-10 text-sm text-muted-foreground">
      <p>{t('databases.noRecords')}</p>
    </div>
  );
};
