import { Editor, Range } from '@tiptap/core';
import { FilePlus } from 'lucide-react';
import { toast } from 'sonner';

import { EditorCommand, EditorContext } from '@colanode/client/types';
import { openFileDialog } from '@colanode/ui/lib/files';

export interface UploadAndInsertFilesOptions {
  editor: Editor;
  range?: Range;
  context: EditorContext;
  accept?: string;
  multiple?: boolean;
}

export const uploadAndInsertFiles = async ({
  editor,
  range,
  context,
  accept,
  multiple = true,
}: UploadAndInsertFilesOptions) => {
  const { userId, documentId } = context;
  // Must be invoked synchronously before any await so iOS Safari allows the file picker.
  const result = await openFileDialog({ accept, multiple });

  if (result.type === 'success') {
    if (editor.isDestroyed) {
      return;
    }

    const nodesToInsert: Array<{ type: 'file'; attrs: { id: string } }> = [];
    for (const tempFile of result.files) {
      const output = await window.colanode.executeMutation({
        type: 'file.create',
        tempFileId: tempFile.id,
        userId,
        parentId: documentId,
      });

      if (!output.success) {
        toast.error(output.error.message);
        continue;
      }

      if (editor.isDestroyed) {
        return;
      }

      if (!output.output.id) {
        continue;
      }

      nodesToInsert.push({
        type: 'file',
        attrs: {
          id: output.output.id,
        },
      });
    }

    if (nodesToInsert.length === 0 || editor.isDestroyed) {
      return;
    }

    const chain = editor.chain().focus();
    if (range && range.from !== range.to) {
      chain.deleteRange(range);
    }

    chain.insertContent(nodesToInsert).run();
  } else if (result.type === 'error') {
    toast.error(result.error);
  }
};

export const FileCommand: EditorCommand = {
  key: 'file',
  name: 'File',
  description: 'Insert a nested file',
  keywords: ['file', 'image', 'video', 'audio'],
  icon: FilePlus,
  disabled: false,
  async handler({ editor, range, context }) {
    if (context == null) {
      return;
    }

    await uploadAndInsertFiles({
      editor,
      range,
      context,
      multiple: true,
    });
  },
};
