import * as monaco from "monaco-editor";
import * as dom from 'monaco-editor/esm/vs/base/browser/dom';
import "./languages/bsl/contribution";
import "./languages/turbo-gherkin/contribution";
import { language as gherkin } from './languages/turbo-gherkin/configuration'
import { IVanessaEditor, EventsManager, createModel, VanessaEditorEvent, disposeModel, VAEditorType } from "./common";
import { VanessaEditor } from "./vanessa-editor";
import { VanessaTabs } from "./vanessa-tabs";

const $ = dom.$;

export class VanessaDiffEditor implements IVanessaEditor {

  static editors: Array<VanessaDiffEditor> = [];
  private static standaloneInstance: VanessaDiffEditor;
  // 0.45: IDiffNavigator/createDiffNavigator удалены из API. Навигация по диффам
  // теперь через методы самого редактора (goToDiff/getLineChanges) — см. ниже.
  public editor: monaco.editor.IStandaloneDiffEditor;
  public eventsManager: EventsManager;
  private _domNode: HTMLElement;

  public static createStandalone(
    original: string = "",
    modified: string = "",
    language: string = gherkin.id,
  ) {
    if (this.standaloneInstance) return this.standaloneInstance;
    VanessaEditor.disposeStandalone();
    VanessaTabs.disposeStandalone();
    const model = {
      original: monaco.editor.createModel(original, language),
      modified: monaco.editor.createModel(modified, language),
    };
    return this.standaloneInstance = new VanessaDiffEditor(model);
  }

  public static getStandalone() { return this.standaloneInstance; }

  public static disposeStandalone() {
    if (this.standaloneInstance) {
      this.standaloneInstance.dispose();
      this.standaloneInstance = null;
    }
  }

  constructor(model: monaco.editor.IDiffEditorModel, readOnly: boolean = false) {
    // 0.52.2: новый DiffEditorWidget монтирует свой корень прямо в переданный
    // элемент, а getContainerDomNode() возвращает сам переданный элемент —
    // не собственный div, как в 0.30. Если создавать виджет в общем
    // #VanessaEditorContainer, то domNode() == общий контейнер, и
    // hideEditor при закрытии diff-вкладки прячет ВСЕ редакторы (белое поле).
    // Поэтому diff живёт в собственной обёртке — как VanessaEditor/VanessaViwer.
    const container = document.getElementById("VanessaEditorContainer");
    this._domNode = $("div", { class: "vanessa-diff-editor" });
    container.appendChild(this._domNode);
    this.editor = monaco.editor.createDiffEditor(this._domNode, {
      contextmenu: false,
      originalEditable: false,
      scrollBeyondLastLine: false,
      glyphMargin: true,
      automaticLayout: true,
      readOnly: readOnly,
      useShadowDOM: false,
      // В gherkin color-декорации не нужны — выкл (см. vanessa-editor.ts).
      colorDecorators: false,
      // Не подсвечивать «неоднозначные» лат/кир-двойники (шум в русском gherkin).
      unicodeHighlight: {
        ambiguousCharacters: false,
        invisibleCharacters: false,
        nonBasicASCII: false,
      },
      // Как в vanessa-editor.ts: sticky scroll 0.52.2 включён по умолчанию —
      // держим прежний UX; drop извне в поле 1С не нужен (неогороженные API).
      stickyScroll: { enabled: false },
      dropIntoEditor: { enabled: false },
      // Как в vanessa-editor.ts: в WebKit 1С paste-as падает на clipboardData.items.
      pasteAs: { enabled: false },
    });
    this.editor.setModel(model);
    this.eventsManager = new EventsManager(this);
    VanessaDiffEditor.editors.push(this);
  }

  public dispose(): void {
    if (VanessaDiffEditor.standaloneInstance === this) VanessaDiffEditor.standaloneInstance = null;
    const index = VanessaDiffEditor.editors.indexOf(this);
    if (index >= 0) VanessaDiffEditor.editors.splice(index, 1);
    const oe = this.editor.getOriginalEditor();
    const me = this.editor.getModifiedEditor();
    const original = oe ? oe.getModel() : null;
    const modified = me ? me.getModel() : null;
    this.eventsManager.dispose();
    this.editor.dispose();
    disposeModel(original);
    disposeModel(modified);
    if (this._domNode) this._domNode.remove();
    this._domNode = null;
  }

  public resetModel() {
    const oe = this.editor.getOriginalEditor();
    const me = this.editor.getModifiedEditor();
    const original = oe ? oe.getModel() : null;
    const modified = me ? me.getModel() : null;
    this.editor.setModel({
      original: monaco.editor.createModel(''),
      modified: monaco.editor.createModel(''),
    });
    disposeModel(original);
    disposeModel(modified);
  };

  public setValue = (oldValue: string, oldFile: string, newValue: string, newFile: string) => {
    const oe = this.editor.getOriginalEditor();
    const me = this.editor.getModifiedEditor();
    const oldOriginal = oe ? oe.getModel() : null;
    const oldModified = me ? me.getModel() : null;
    this.editor.setModel({
      original: createModel(oldValue, oldFile),
      modified: createModel(newValue, newFile),
    });
    disposeModel(oldOriginal);
    disposeModel(oldModified);
  }

  public static findModel(model: monaco.editor.ITextModel): boolean {
    return this.editors.some(e => {
      const original = e.editor.getOriginalEditor();
      if (original && original.getModel() === model) return true;
      const modified = e.editor.getModifiedEditor();
      if (modified && modified.getModel() === model) return true;
      return false;
    });
  }

  public domNode = () => this._domNode;
  public onFileSave = () => this.fireEvent(VanessaEditorEvent.PRESS_CTRL_S, this.getModel());
  public fireEvent = (event: any, arg: any = undefined) => this.eventsManager.fireEvent(event, arg);
  public setReadOnly = (arg: boolean) => this.editor.updateOptions({ readOnly: arg });
  public setSideBySide = (value: boolean) => this.editor.updateOptions({ renderSideBySide: value });
  public setTheme = (theme: string) => monaco.editor.setTheme(theme);
  public getModel = () => this.editor.getModifiedEditor().getModel();
  // 0.45: навигация по диффам без IDiffNavigator.
  public canNavigate = () => { const c = this.editor.getLineChanges(); return !!(c && c.length); };
  public previous = () => this.editor.goToDiff('previous');
  public next = () => this.editor.goToDiff('next');
  // focus — собственное поле, а не метод прототипа: на части платформ
  // мост 1С↔JS не видит методы прототипа (Pr-Mex/vanessa-automation#2841).
  // Не переводить обратно в метод класса.
  public focus = () => this.editor.focus();
  public trigger = (source: string, handlerId: string, payload: any = undefined) => this.editor.trigger(source, handlerId, payload);
  public get type() { return VAEditorType.DiffEditor; }
}
