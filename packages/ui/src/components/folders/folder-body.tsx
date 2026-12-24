import {
  Check,
  Filter,
  GalleryVertical,
  LayoutGrid,
  List,
  Upload,
} from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';

import { LocalFolderNode, FolderLayoutType } from '@colanode/client/types';
import { NodeRole } from '@colanode/core';
import { FolderFiles } from '@colanode/ui/components/folders/folder-files';
import { Button } from '@colanode/ui/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@colanode/ui/components/ui/dropdown-menu';
import { Dropzone } from '@colanode/ui/components/ui/dropzone';
import { useI18n } from '@colanode/ui/contexts/i18n';
import { useWorkspace } from '@colanode/ui/contexts/workspace';
import { openFileDialog } from '@colanode/ui/lib/files';

export type FolderLayoutOption = {
  value: FolderLayoutType;
  nameKey: string;
  descriptionKey: string;
  icon: React.FC<React.SVGProps<SVGSVGElement>>;
  enabled: boolean;
};

export const folderLayouts: FolderLayoutOption[] = [
  {
    nameKey: 'folders.grid',
    value: 'grid',
    descriptionKey: 'folders.gridDesc',
    icon: LayoutGrid,
    enabled: true,
  },
  {
    nameKey: 'folders.list',
    value: 'list',
    descriptionKey: 'folders.listDesc',
    icon: List,
    enabled: false,
  },
  {
    nameKey: 'folders.gallery',
    value: 'gallery',
    descriptionKey: 'folders.galleryDesc',
    icon: GalleryVertical,
    enabled: false,
  },
];

interface FolderBodyProps {
  folder: LocalFolderNode;
  role: NodeRole;
}

export const FolderBody = ({ folder }: FolderBodyProps) => {
  const { t } = useI18n();
  const workspace = useWorkspace();

  const [layout, setLayout] = useState<FolderLayoutType>('grid');

  const currentLayout =
    folderLayouts.find((l) => l.value === layout) ?? folderLayouts[0];

  const handleUploadClick = async () => {
    const result = await openFileDialog();

    if (result.type === 'success') {
      result.files.forEach((tempFile) => {
        window.colanode
          .executeMutation({
            type: 'file.create',
            userId: workspace.userId,
            tempFileId: tempFile.id,
            parentId: folder.id,
          })
          .then((result) => {
            if (!result.success) {
              toast.error(result.error.message);
            }
          });
      });
    } else if (result.type === 'error') {
      toast.error(result.error);
    }
  };

  return (
    <Dropzone
      text={t('folders.dropFilesHint')}
      onDrop={(files) => {
        files.forEach((file) => console.log(file));
      }}
    >
      <div className="flex h-full max-h-full flex-col gap-4 overflow-y-auto">
        <div className="flex flex-row justify-between">
          <div className="flex flex-row gap-2">
            <Button type="button" variant="outline" onClick={handleUploadClick}>
              <Upload className="mr-2 size-4" /> {t('common.upload')}
            </Button>
          </div>
          <div className="flex flex-row gap-2">
            <Button type="button" variant="outline" size="icon" disabled>
              <Filter className="size-4" />
            </Button>

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="outline" size="icon">
                  {currentLayout && <currentLayout.icon className="size-4" />}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent className="mr-5 w-56">
                <DropdownMenuLabel>{t('folders.layout')}</DropdownMenuLabel>
                <DropdownMenuSeparator />
                {folderLayouts.map((item) => (
                  <DropdownMenuItem
                    key={item.value}
                    onClick={() => setLayout(item.value)}
                    disabled={!item.enabled}
                  >
                    <div className="flex w-full flex-row items-center gap-2">
                      <item.icon className="size-4" />
                      <p className="grow">{t(item.nameKey)}</p>
                      {layout === item.value && <Check className="size-4" />}
                    </div>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
        <FolderFiles id={folder.id} name="Folder" layout={layout} />
      </div>
    </Dropzone>
  );
};
