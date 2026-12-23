import { ImagePlus, Plus } from 'lucide-react';
import { Fragment, useRef } from 'react';

import { EditorCommand } from '@colanode/client/types';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@colanode/ui/components/ui/dropdown-menu';
import { useDocumentEditorRegistry } from '@colanode/ui/contexts/document-editor';
import {
  BlockquoteCommand,
  BulletListCommand,
  CodeBlockCommand,
  DatabaseCommand,
  DatabaseInlineCommand,
  DividerCommand,
  FileCommand,
  FolderCommand,
  Heading1Command,
  Heading2Command,
  Heading3Command,
  OrderedListCommand,
  PageCommand,
  ParagraphCommand,
  TableCommand,
  TodoCommand,
} from '@colanode/ui/editor/commands';
import { uploadAndInsertFiles } from '@colanode/ui/editor/commands/file';

interface CommandSection {
  label: string;
  commands: EditorCommand[];
}

const COMMAND_SECTIONS: CommandSection[] = [
  {
    label: 'Blocks',
    commands: [TodoCommand, CodeBlockCommand, TableCommand, DividerCommand],
  },
  {
    label: 'Text & Lists',
    commands: [
      Heading1Command,
      Heading2Command,
      Heading3Command,
      BulletListCommand,
      OrderedListCommand,
      BlockquoteCommand,
      ParagraphCommand,
    ],
  },
  {
    label: 'Nested',
    commands: [
      PageCommand,
      DatabaseInlineCommand,
      DatabaseCommand,
      FolderCommand,
    ],
  },
];

export const DocumentInsertMenu = () => {
  const registry = useDocumentEditorRegistry();
  const activeEditor = registry?.activeEditor ?? null;
  const preventCloseFocusRef = useRef(false);

  if (!activeEditor || !activeEditor.canEdit) {
    return null;
  }

  const getInsertRange = () => {
    const pos = activeEditor.editor.state.selection.to;
    return { from: pos, to: pos };
  };

  const handleUploadPhotos = () => {
    preventCloseFocusRef.current = true;
    void uploadAndInsertFiles({
      editor: activeEditor.editor,
      range: getInsertRange(),
      context: activeEditor.context,
      accept: 'image/*',
      multiple: true,
    });
  };

  const handleUploadFiles = () => {
    preventCloseFocusRef.current = true;
    void uploadAndInsertFiles({
      editor: activeEditor.editor,
      range: getInsertRange(),
      context: activeEditor.context,
      multiple: true,
    });
  };

  const handleRunCommand = (command: EditorCommand) => {
    preventCloseFocusRef.current = true;
    void command.handler({
      editor: activeEditor.editor,
      range: getInsertRange(),
      context: activeEditor.context,
    });
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label="Insert block or image"
          title="Insert block or image"
          className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer"
        >
          <Plus className="size-4" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side="bottom"
        align="end"
        className="w-64 max-w-[calc(100vw-2rem)] max-h-[70dvh] overflow-y-auto"
        onCloseAutoFocus={(event) => {
          if (preventCloseFocusRef.current) {
            event.preventDefault();
            preventCloseFocusRef.current = false;
          }
        }}
      >
        <DropdownMenuLabel>Media &amp; Files</DropdownMenuLabel>
        <DropdownMenuItem
          className="flex items-center gap-2.5 py-2 cursor-pointer"
          onSelect={handleUploadPhotos}
        >
          <ImagePlus className="size-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0">
            <div className="text-sm font-medium leading-tight">
              Upload Photo
            </div>
            <div className="text-xs text-muted-foreground truncate">
              Choose from Photo Library
            </div>
          </div>
        </DropdownMenuItem>
        <DropdownMenuItem
          className="flex items-center gap-2.5 py-2 cursor-pointer"
          onSelect={handleUploadFiles}
        >
          <FileCommand.icon className="size-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0">
            <div className="text-sm font-medium leading-tight">Upload File</div>
            <div className="text-xs text-muted-foreground truncate">
              {FileCommand.description}
            </div>
          </div>
        </DropdownMenuItem>

        {COMMAND_SECTIONS.map((section) => (
          <Fragment key={section.label}>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>{section.label}</DropdownMenuLabel>
            {section.commands.map((command) => {
              const Icon = command.icon;
              return (
                <DropdownMenuItem
                  key={command.key}
                  disabled={command.disabled}
                  className="flex items-center gap-2.5 py-2 cursor-pointer"
                  onSelect={() => handleRunCommand(command)}
                >
                  <Icon className="size-4 shrink-0 text-muted-foreground" />
                  <div className="min-w-0">
                    <div className="text-sm font-medium leading-tight">
                      {command.name}
                    </div>
                    <div className="text-xs text-muted-foreground truncate">
                      {command.description}
                    </div>
                  </div>
                </DropdownMenuItem>
              );
            })}
          </Fragment>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};
