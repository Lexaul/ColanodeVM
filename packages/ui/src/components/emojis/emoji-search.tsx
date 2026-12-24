import { EmojiPickerItem } from '@colanode/ui/components/emojis/emoji-picker-item';
import {
  ScrollArea,
  ScrollViewport,
  ScrollBar,
} from '@colanode/ui/components/ui/scroll-area';
import { useQuery } from '@colanode/ui/hooks/use-query';
import { useI18n } from '@colanode/ui/contexts/i18n';

interface EmojiSearchProps {
  query: string;
}

export const EmojiSearch = ({ query }: EmojiSearchProps) => {
  const { t } = useI18n();
  const emojiSearchQuery = useQuery({
    type: 'emoji.search',
    query,
    count: 100,
  });

  const emojis = emojiSearchQuery.data ?? [];

  return (
    <ScrollArea className="h-full overflow-auto">
      <ScrollViewport>
        <div className="grid w-full min-w-full grid-cols-10 gap-1">
          <div className="col-span-full flex items-center py-1 pl-1 text-sm text-muted-foreground">
            <p>{t('pickers.searchResults', { query })}</p>
          </div>
          {emojis.map((emoji) => (
            <EmojiPickerItem key={emoji.id} emoji={emoji} />
          ))}
        </div>
      </ScrollViewport>
      <ScrollBar orientation="vertical" />
    </ScrollArea>
  );
};
