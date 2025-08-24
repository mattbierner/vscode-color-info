import * as vscode from 'vscode';

import { ColorExtractor } from './color_extractor';
import { ColorDisplay } from './color_info_display';
import { LanguagesConfiguration } from './configuration';
import ColorInfoHoverProvider from './hover_provider';

let decorationType: vscode.TextEditorDecorationType | undefined;

/**
 * Main extension activation.
 */
export function activate(context: vscode.ExtensionContext) {
  function reload() {
    for (const existing of providerRegistrations) {
      existing.dispose();
    }

    providerRegistrations = [];
    const workspaceConfig = vscode.workspace.getConfiguration("colorInfo");
    const display = new ColorDisplay(workspaceConfig);

    const languageConfig = LanguagesConfiguration.load(workspaceConfig);
    for (const lang of languageConfig.languages) {
      const hoverProvider = new ColorInfoHoverProvider(
        new ColorExtractor(lang.colorExtractors),
        display
      );
      const registration = vscode.languages.registerHoverProvider(
        lang.selector,
        hoverProvider
      );
      providerRegistrations.push(registration);
    }

    // Dispose existing decoration
    if (decorationType) {
      decorationType.dispose();
    }

    // Create a single decoration type for all
    decorationType = vscode.window.createTextEditorDecorationType({
      isWholeLine: false,
    });
  }

  let providerRegistrations: vscode.Disposable[] = [];
  context.subscriptions.push(
    new vscode.Disposable(() => {
      vscode.Disposable.from(...providerRegistrations).dispose();
      providerRegistrations = [];
      if (decorationType) {
        decorationType.dispose();
      }
    })
  );

  function updateDecorations(editor: vscode.TextEditor | undefined) {
    if (!editor || !decorationType) return;

    const document = editor.document;
    const workspaceConfig = vscode.workspace.getConfiguration("colorInfo");
    const languageConfig = LanguagesConfiguration.load(workspaceConfig);

    let matchingLang = null;
    for (const lang of languageConfig.languages) {
      if (vscode.languages.match(lang.selector, document) > 0) {
        matchingLang = lang;
        break;
      }
    }

    if (!matchingLang) return;

    const extractor = new ColorExtractor(matchingLang.colorExtractors);
    const colors = extractor.getAllColors(document);

    const decorations: vscode.DecorationOptions[] = colors.map((match) => {
      const color = match.color;
      const rgba = color.toRgb();
      const bgColor = `rgba(${rgba.r}, ${rgba.g}, ${rgba.b}, ${rgba.a})`;

      return {
        range: match.span,
        renderOptions: {
          light: {
            after: {
              contentText: " ",
              backgroundColor: bgColor,
              border: "1px solid #000",
              width: "1em",
              height: "1em",
              margin: "0 0 0 0.5em",
            },
          },
          dark: {
            after: {
              contentText: " ",
              backgroundColor: bgColor,
              border: "1px solid #fff",
              width: "1em",
              height: "1em",
              margin: "0 0 0 0.5em",
            },
          },
        },
      };
    });

    editor.setDecorations(decorationType, decorations);
  }

  vscode.window.onDidChangeActiveTextEditor(
    (editor) => {
      updateDecorations(editor);
    },
    null,
    context.subscriptions
  );

  vscode.workspace.onDidChangeTextDocument(
    (event) => {
      if (
        vscode.window.activeTextEditor &&
        event.document === vscode.window.activeTextEditor.document
      ) {
        updateDecorations(vscode.window.activeTextEditor);
      }
    },
    null,
    context.subscriptions
  );

  vscode.workspace.onDidChangeConfiguration(() => {
    reload();
  });

  // Call reload first to initialize everything
  reload();

  // Then do initial update
  updateDecorations(vscode.window.activeTextEditor);
}
