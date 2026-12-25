/** VS Code's own editor (Monaco), in Codeville's colours. Loaded when the first file opens, so the window starts fast. */
import * as monaco from 'monaco-editor';
import EditorWorker from 'monaco-editor/editor/editor.worker.js?worker';
import CssWorker from 'monaco-editor/language/css/css.worker.js?worker';
import HtmlWorker from 'monaco-editor/language/html/html.worker.js?worker';
import JsonWorker from 'monaco-editor/language/json/json.worker.js?worker';
import TsWorker from 'monaco-editor/language/typescript/ts.worker.js?worker';
import { api } from './api.js';
import { prefs, work } from './work.js';

self.MonacoEnvironment = {
  getWorker: (_id, label) =>
    label === 'json' ? new JsonWorker()
    : label === 'css' || label === 'scss' || label === 'less' ? new CssWorker()
    : label === 'html' || label === 'handlebars' || label === 'razor' ? new HtmlWorker()
    : label === 'typescript' || label === 'javascript' ? new TsWorker()
    : new EditorWorker(),
};

// Only open files are known here, not the installed packages: type errors would be wrong, so just the syntax is checked.
for (const d of [monaco.typescript.typescriptDefaults, monaco.typescript.javascriptDefaults]) {
  d.setDiagnosticsOptions({ noSemanticValidation: true, noSuggestionDiagnostics: true });
  d.setCompilerOptions({ target: monaco.typescript.ScriptTarget.ESNext, allowNonTsExtensions: true, allowJs: true, jsx: monaco.typescript.JsxEmit.Preserve, moduleResolution: monaco.typescript.ModuleResolutionKind.NodeJs });
}
monaco.json.jsonDefaults.setDiagnosticsOptions({ validate: true, allowComments: true, trailingCommas: 'ignore', enableSchemaRequest: false });

type Rules = [string, string][];
const rules = (r: Rules): monaco.editor.ITokenThemeRule[] => r.map(([token, foreground]) => ({ token, foreground }));

monaco.editor.defineTheme('cv-dark', {
  base: 'vs-dark',
  inherit: true,
  rules: rules([
    ['', 'dfe2e8'], ['comment', '8a92a2'], ['keyword', 'c4a1f5'], ['string', '9ed3a3'], ['string.key.json', '86b6ff'], ['string.value.json', '9ed3a3'], ['number', 'e9b680'], ['regexp', 'f09a9a'],
    ['type', '78ccd4'], ['type.identifier', '78ccd4'], ['tag', '86b6ff'], ['attribute.name', 'c4a1f5'], ['attribute.value', '9ed3a3'], ['delimiter', 'aab0bd'], ['variable', 'dfe2e8'], ['annotation', 'e9b680'], ['metatag', 'c4a1f5'],
  ]),
  colors: {
    'editor.background': '#1b1d22', 'editor.foreground': '#dfe2e8', 'editorLineNumber.foreground': '#929aa9', 'editorLineNumber.dimmedForeground': '#929aa9', 'editorLineNumber.activeForeground': '#c5cad4', 'editor.lineHighlightBackground': '#22252b', 'editor.lineHighlightBorder': '#00000000',
    'editor.selectionBackground': '#2c4a73', 'editor.inactiveSelectionBackground': '#2a3a52', 'editorCursor.foreground': '#6cb0ff', 'editorWidget.background': '#23262d', 'editorWidget.border': '#3d424d', 'editorSuggestWidget.selectedBackground': '#2c4a73',
    'editorIndentGuide.background1': '#2a2e36', 'editorIndentGuide.activeBackground1': '#4a505d', 'editorStickyScroll.background': '#1b1d22', 'editorStickyScrollHover.background': '#23262d', 'editorOverviewRuler.border': '#00000000', 'editorGutter.background': '#1b1d22', 'minimap.background': '#1b1d22',
    'input.background': '#22252b', 'input.border': '#6b7180', 'focusBorder': '#3f94f5', 'diffEditor.insertedTextBackground': '#4cc38a26', 'diffEditor.removedTextBackground': '#f47a742e', 'diffEditor.insertedLineBackground': '#4cc38a14', 'diffEditor.removedLineBackground': '#f47a7414', 'scrollbar.shadow': '#00000000',
    'editorGhostText.foreground': '#8a92a2', 'menu.background': '#23262d', 'menu.selectionBackground': '#2c4a73', 'quickInput.background': '#23262d', 'quickInputList.focusBackground': '#2c4a73',
  },
});
monaco.editor.defineTheme('cv-light', {
  base: 'vs',
  inherit: true,
  rules: rules([
    ['', '1d2026'], ['comment', '656c7a'], ['keyword', '7a35c9'], ['string', '1c7239'], ['string.key.json', '1b5bb8'], ['string.value.json', '1c7239'], ['number', '97520a'], ['regexp', 'b3261e'],
    ['type', '0c6c77'], ['type.identifier', '0c6c77'], ['tag', '1b5bb8'], ['attribute.name', '7a35c9'], ['attribute.value', '1c7239'], ['delimiter', '555b68'], ['variable', '1d2026'], ['annotation', '97520a'], ['metatag', '7a35c9'],
  ]),
  colors: {
    'editor.background': '#ffffff', 'editor.foreground': '#1d2026', 'editorLineNumber.foreground': '#606775', 'editorLineNumber.dimmedForeground': '#606775', 'editorLineNumber.activeForeground': '#3a3f4a', 'editor.lineHighlightBackground': '#f4f6f9', 'editor.lineHighlightBorder': '#00000000',
    'editor.selectionBackground': '#c8ddf8', 'editor.inactiveSelectionBackground': '#e0eaf7', 'editorCursor.foreground': '#0b62c4', 'editorWidget.background': '#ffffff', 'editorWidget.border': '#c9ced8', 'editorSuggestWidget.selectedBackground': '#dbe8fa', 'editorSuggestWidget.selectedForeground': '#1d2026',
    'editorIndentGuide.background1': '#e6e9ee', 'editorIndentGuide.activeBackground1': '#b4bac6', 'editorOverviewRuler.border': '#00000000', 'focusBorder': '#0b62c4',
    'diffEditor.insertedTextBackground': '#1c72391f', 'diffEditor.removedTextBackground': '#b9232b24', 'diffEditor.insertedLineBackground': '#1c72390f', 'diffEditor.removedLineBackground': '#b9232b0f', 'scrollbar.shadow': '#00000000',
    'editorGhostText.foreground': '#656c7a', 'quickInputList.focusBackground': '#dbe8fa', 'quickInputList.focusForeground': '#1d2026',
  },
});
const paint = (): void => monaco.editor.setTheme(document.documentElement.dataset.theme === 'light' ? 'cv-light' : 'cv-dark');
paint();
new MutationObserver(paint).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

// ---------- what the AI would type next ----------
monaco.languages.registerInlineCompletionsProvider('*', {
  debounceDelayMs: 350,
  provideInlineCompletions: async (model, pos, _ctx, token) => {
    const path = work.pathOf(model);
    if (!prefs.get().suggest || !path) return { items: [] };
    const at = model.getOffsetAt(pos);
    const text = model.getValue();
    if (!text.slice(0, at).trim()) return { items: [] };
    try {
      const r = await api<{ text: string }>('/api/ai/complete', { path: work.get().root, file: path, before: text.slice(Math.max(0, at - 6000), at), after: text.slice(at, at + 2000) });
      work.put({ suggestError: '' });
      return token.isCancellationRequested || !r.text ? { items: [] } : { items: [{ insertText: r.text, range: new monaco.Range(pos.lineNumber, pos.column, pos.lineNumber, pos.column) }] };
    } catch (err) {
      work.put({ suggestError: err instanceof Error ? err.message : 'The model did not answer' });
      return { items: [] };
    }
  },
  disposeInlineCompletions: () => undefined,
});

export { monaco };
