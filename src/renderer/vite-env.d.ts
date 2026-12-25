/// <reference types="vite/client" />

declare module 'monaco-editor/editor/common/services/inMemoryTextModelService.js' {
  import type { editor, Uri } from 'monaco-editor';
  interface Ref { object: { textEditorModel: editor.ITextModel }; dispose(): void }
  export class InMemoryTextModelService { createModelReference(uri: Uri): Promise<Ref> }
}
