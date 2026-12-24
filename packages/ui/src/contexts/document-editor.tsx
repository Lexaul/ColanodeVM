import { Editor } from '@tiptap/core';
import {
  createContext,
  ReactNode,
  useCallback,
  useContext,
  useMemo,
  useState,
} from 'react';

import { EditorContext } from '@colanode/client/types';

export interface ActiveDocumentEditor {
  editor: Editor;
  context: EditorContext;
  canEdit: boolean;
}

interface DocumentEditorRegistryValue {
  activeEditor: ActiveDocumentEditor | null;
  registerEditor: (entry: ActiveDocumentEditor) => void;
  unregisterEditor: (editor: Editor) => void;
}

const DocumentEditorRegistryContext =
  createContext<DocumentEditorRegistryValue | null>(null);

export const DocumentEditorProvider = ({
  children,
}: {
  children: ReactNode;
}) => {
  const [activeEditor, setActiveEditor] =
    useState<ActiveDocumentEditor | null>(null);

  const registerEditor = useCallback((entry: ActiveDocumentEditor) => {
    setActiveEditor(entry);
  }, []);

  const unregisterEditor = useCallback((editor: Editor) => {
    setActiveEditor((current) => (current?.editor === editor ? null : current));
  }, []);

  const value = useMemo(
    () => ({
      activeEditor,
      registerEditor,
      unregisterEditor,
    }),
    [activeEditor, registerEditor, unregisterEditor]
  );

  return (
    <DocumentEditorRegistryContext.Provider value={value}>
      {children}
    </DocumentEditorRegistryContext.Provider>
  );
};

export const useDocumentEditorRegistry = () => {
  return useContext(DocumentEditorRegistryContext);
};
