import { AvatarUpload } from '@colanode/ui/components/avatars/avatar-upload';
import { EmojiPicker } from '@colanode/ui/components/emojis/emoji-picker';
import { IconPicker } from '@colanode/ui/components/icons/icon-picker';
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@colanode/ui/components/ui/tabs';
import { useI18n } from '@colanode/ui/contexts/i18n';

interface AvatarPickerProps {
  onPick: (avatar: string) => void;
}

export const AvatarPicker = ({ onPick }: AvatarPickerProps) => {
  const { t } = useI18n();
  return (
    <Tabs defaultValue="emojis" className="p-1">
      <TabsList className="grid w-full grid-cols-3">
        <TabsTrigger value="emojis">{t('pickers.emojis')}</TabsTrigger>
        <TabsTrigger value="icons">{t('pickers.icons')}</TabsTrigger>
        <TabsTrigger value="custom">{t('pickers.custom')}</TabsTrigger>
      </TabsList>
      <TabsContent value="emojis">
        <EmojiPicker
          onPick={(emoji, skinTone) => {
            const skin = emoji.skins[skinTone];
            if (skin) {
              onPick(skin.id);
            }
          }}
        />
      </TabsContent>
      <TabsContent value="icons">
        <IconPicker
          onPick={(icon) => {
            onPick(icon.id);
          }}
        />
      </TabsContent>
      <TabsContent value="custom">
        <AvatarUpload
          onUpload={(id) => {
            onPick(id);
          }}
        />
      </TabsContent>
    </Tabs>
  );
};
