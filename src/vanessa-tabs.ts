import * as dom from 'monaco-editor/esm/vs/base/browser/dom';
import { ActionManager } from './actions';
import { VanessaEditor } from "./vanessa-editor";
import { VanessaDiffEditor } from "./vanessa-diff-editor";
import { IVanessaEditor, createModel, VanessaEditorEvent, EventsManager, disposeModel, WhitespaceType, VAEditorType } from "./common";
import { StandaloneServices } from 'monaco-editor/esm/vs/editor/standalone/browser/standaloneServices';
import { IModelService } from 'monaco-editor/esm/vs/editor/common/services/model';
import { VanessaViwer } from './vanessa-viewer';
import { version } from '../version.json'
import { StyleManager } from './style';

const $ = dom.$;

// Преобразует файловый путь в Uri. Для абсолютных путей (включая пути с @,
// кириллицей и пробелами) использует Uri.file; memory:/file:// и относительные
// ключи разбирает через Uri.parse, чтобы сохранить совместимость старых ключей.
export function pathToUri(path: string): monaco.Uri {
  if (!path) return monaco.Uri.parse(path);
  const isWindowsPath = /^[a-zA-Z]:[\\/]/.test(path);
  const hasScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(path);
  if (hasScheme && !isWindowsPath) return monaco.Uri.parse(path);
  if (isWindowsPath || path.charAt(0) === "/") return monaco.Uri.file(path);
  return monaco.Uri.parse(path);
}

class TabEventData {
  tab: VanessaTabItem;
  filename: string;
  encoding: number;
  accept: Function;
  get title() { return this.tab.title; }
  get editor() { return this.tab.editor; }
  get model() { return this.tab.model; }
  get modified() { return this.tab.model?.isModified() }
  get value() { return this.tab.model?.getValue() }
  constructor(
    tab: VanessaTabItem,
    filename: string,
    encoding: number,
    accept: Function
  ) {
    this.tab = tab;
    this.filename = filename;
    this.encoding = encoding;
    this.accept = accept;
  }
}

class VanessaTabItem {
  public editor: IVanessaEditor;
  private filename: string;
  private encoding: number;
  private owner: VanessaTabs;
  private domNode: HTMLElement;
  private domItem: HTMLElement;
  private domTitle: HTMLElement;
  private domClose: HTMLElement;

  constructor(
    owner: VanessaTabs,
    editor: IVanessaEditor,
    title: string,
    filename: string,
    encoding: number,
  ) {
    this.owner = owner;
    this.editor = editor;
    this.encoding = encoding;
    this.filename = filename;
    this.domNode = $(".vanessa-tab-box", {},
      this.domItem = $(".vanessa-tab-item", { title: title },
        this.domTitle = $(".vanessa-tab-title"),
        this.domClose = $(".vanessa-tab-close.codicon-close", { title: "Close" }),
      ));
    this.domItem.addEventListener("click", this.onClick.bind(this), true);
    this.domItem.addEventListener("mouseup", this.onMouseUp.bind(this), true);
    this.domTitle.innerText = title;
    this.owner.domTabPanel.appendChild(this.domNode);
    this.registerOnDidChangeContent();
    this.select();
  }

  public open(
    editor: IVanessaEditor,
    title: string,
    filename: string,
    encoding: number,
  ): VanessaTabItem {
    if (this.onChangeHandler) this.onChangeHandler.dispose();
    this.owner.hideEditor(this.editor);
    this.editor = editor;
    this.encoding = encoding;
    this.filename = filename;
    this.domTitle.innerText = title;
    this.domItem.setAttribute("title", title);
    this.registerOnDidChangeContent();
    this.showEditor();
    return this;
  }

  private onChangeHandler: monaco.IDisposable;

  private registerOnDidChangeContent() {
    setTimeout(() => {
      if (this.model) this.onChangeHandler = this.model.onDidChangeContent(() => this.onModified());
      this.onModified();
    }, 500);
  }

  private onModified() {
    if (this.modified) {
      this.domClose.classList.remove('codicon-close');
      this.domClose.classList.add('codicon-circle-filled');
    } else {
      this.domClose.classList.remove('codicon-circle-filled');
      this.domClose.classList.add('codicon-close');
    }
  }

  private onClick(event: MouseEvent) {
    if (event.target === this.domClose) {
      this.onClose();
    } else {
      this.onSelect();
    }
  }

  private onMouseUp(event: MouseEvent) {
    if (event.button === 1) {
      this.onClose();
    }
  }

  public onSelect() {
    this.select();
  }

  public onClose() {
    this.fireEvent(VanessaEditorEvent.ON_TAB_CLOSING, () => this.close());
  }

  public onEscapePress() {
    this.fireEvent(VanessaEditorEvent.PRESS_ESCAPE);
  }

  public onFileSave() {
    this.fireEvent(VanessaEditorEvent.PRESS_CTRL_S, () => this.model.resetModified());
  }

  private showEditor() {
    clearTimeout(this.owner.timer);
    let node = this.editor.domNode();
    let show = () => {
      if (node.nextSibling)
        node.parentElement.appendChild(node);
      this.editor?.focus();
      if (this.editor instanceof VanessaViwer) {
        this.editor.restoreScroll();
      }
    }
    setTimeout(() => show(), 100);
    this.owner.timer = setTimeout(() => show(), 300);
  };

  public select = () => {
    this.owner.saveViewScroll();
    const className = "vanessa-tab-select";
    let tabDomElement = this.domNode.parentElement.firstElementChild;
    while (tabDomElement) {
      tabDomElement.classList.remove(className);
      tabDomElement = tabDomElement.nextElementSibling;
    }
    this.domNode.classList.add(className);
    this.owner.hideTabList();
    this.owner.revealTab(this.domNode);
    const index = this.owner.tabStack.indexOf(this);
    if (index >= 0) this.owner.tabStack.splice(index, 1);
    this.owner.tabStack.push(this);
    this.showEditor();
    this.fireEvent(VanessaEditorEvent.ON_TAB_SELECT);
    return this.editor;
  }

  public close = () => {
    const index = this.owner.tabStack.indexOf(this);
    if (index >= 0) this.owner.tabStack.splice(index, 1);
    const next = this.owner.tabStack.pop();
    if (next) next.select();
    this.dispose();
  }

  dispose() {
    try { this.owner.hideEditor(this.editor) } catch (e) { console.error(e) }
    try { if (this.onChangeHandler) this.onChangeHandler.dispose() } catch (e) { console.error(e) }
    try { if (this.owner.tabStack.length == 0) this.owner.disposeHidden() } catch (e) { console.error(e) }
    if (this.owner && this.owner.lastEditor === this.editor) this.owner.lastEditor = null;
    this.owner.hideTabList();
    this.domNode.remove();
    this.editor = null;
    this.owner = null;
  }

  private fireEvent(event: VanessaEditorEvent, accept: Function = undefined) {
    const data = new TabEventData(this, this.filename, this.encoding, accept);
    try {
      EventsManager.fireEvent(this.editor, event, data);
    } catch (e) {
      console.error("VanessaEditor: event handler failed", event, e);
      if (this.owner) this.owner.lastError = e && (e as Error).stack ? (e as Error).stack : String(e);
    }
  }

  public get model() { return this.editor?.getModel(); }
  public get modified(): boolean { return this.model?.isModified(); }
  public get uri(): string { return this.model?.uri; }
  public get key(): string { return this.model?.uri.toString(); }

  public get type(): VAEditorType { return this.editor.type; }
  public get isDiffEditor(): boolean { return this.type === VAEditorType.DiffEditor; }
  public get isCodeEditor(): boolean { return this.type === VAEditorType.CodeEditor; }
  public get isMarkdownViwer(): boolean { return this.type === VAEditorType.MarkdownViwer; }

  public get title(): string { return this.domTitle.innerText; }
  public set title(value: string) { this.domTitle.innerText = value; }

  public getVersionId = () => {
    return this.model?.getVersionId();
  }

  public resetModified = () => {
    const model = this.model as any;
    if (model && typeof model.resetModified === 'function') model.resetModified();
    this.onModified();
  }

  private rewriteModel(model: any) {
    // 1-й арг — beforeCursorState: Selection[]|null (строка попадала в
    // undo-stack как мусорный cursor-state).
    model.pushEditOperations(null, [{
      text: this.editor.getModel().getValue(),
      range: model.getFullModelRange(),
      forceMoveMarkers: true,
    }]);
    model.pushStackElement();
  }

  public doSaveAs = (filepath: string, title: string) => {
    this.domTitle.innerText = title;
    const uri = pathToUri(filepath);
    const oldKey = this.editor.getModel().uri.toString();
    const newKey = uri.toString();
    this.resetModified();
    if (oldKey === newKey) return;
    const tab = this.owner.findTab((tab: VanessaTabItem) =>
      tab !== this && tab.type === VAEditorType.CodeEditor
      && tab.editor.editor.getModel().uri.toString() === newKey
    );
    if (tab) {
      this.rewriteModel(tab.editor.getModel());
      tab.encoding = this.encoding;
      tab.resetModified();
      tab.select();
      this.close();
      return;
    }
    const model = monaco.editor.getModel(uri);
    if (model) {
      this.rewriteModel(model);
      const oldModel = this.editor.getModel();
      this.editor.editor.setModel(model);
      disposeModel(oldModel);
    } else {
      this.editor.getModel()._associatedResource = uri;
      const service = StandaloneServices.get(IModelService);
      const data = service._models[oldKey];
      delete service._models[oldKey];
      service._models[newKey] = data;
    }
    this.filename = filepath;
    this.resetModified();
  }

  public get dom(): HTMLElement {
    return this.domNode;
  }

  public getOption(key: string): string {
    const id = monaco.editor.EditorOption[key];
    return JSON.stringify(this.editor.editor.getOption(id));
  }

  public get options(): string | undefined {
    if (this.editor.type !== VAEditorType.CodeEditor) return undefined;
    const result = {};
    const reg: any = monaco.editor.EditorOptions;
    // monaco 0.52+: реестр EditorOptions и enum EditorOption расходятся в именах
    // для части опций (реестр `unicodeHighlight` ↔ enum `unicodeHighlighting` и др.).
    // Геттер схемы (VanessaTabs.options) перечисляет реестр и ключует по ключу
    // реестра, поэтому и текущие значения кладём под ключом реестра, доставая
    // значение по числовому reg[key].id. Иначе форма 1С НастройкаРедактора берёт
    // current-значение объектной опции по ключу реестра, получает Неопределено и
    // валится в рекурсии по schema («Значение не является значением объектного
    // типа (Получить)») на namespaced-опции без верхнеуровневого type/anyOf.
    Object.keys(reg).forEach(key => {
      result[key] = this.editor.editor.getOption(reg[key].id);
    });
    return JSON.stringify(result);
  }

  public set options(value: string) {
    if (this.editor.type === VAEditorType.CodeEditor) {
      this.editor.editor.updateOptions(JSON.parse(value));
    }
  }
}

export class VanessaTabs {

  private static standaloneInstance: VanessaTabs;
  public domContainer: HTMLElement;
  public domTabPanel: HTMLElement;
  public domListButton: HTMLElement;
  private domTabList: HTMLElement = null;
  /** Сколько пикселей соседней вкладки оставлять видимыми при докрутке к выбранной. */
  public static revealPeek = 40;
  public tabStack: Array<VanessaTabItem> = [];
  private editorOptions: monaco.editor.IEditorOptions = { glyphMargin: true };
  private hiddenEditors: Array<IVanessaEditor> = [];
  private checkSyntax: boolean = true;
  public timer: NodeJS.Timeout;
  public lastEditor: IVanessaEditor = null;
  public lastError: string = null;

  public static createStandalone() {
    if (this.standaloneInstance) return this.standaloneInstance;
    VanessaEditor.disposeStandalone();
    VanessaDiffEditor.disposeStandalone();
    return this.standaloneInstance = new VanessaTabs;
  }

  public static getStandalone() { return this.standaloneInstance; }

  public static disposeStandalone() {
    if (this.standaloneInstance) {
      this.standaloneInstance.dispose();
      this.standaloneInstance = null;
    }
  }

  private constructor() {
    this.domContainer = document.getElementById("VanessaTabsContainer");
    this.domContainer.classList.remove("vanessa-hidden");
    this.domTabPanel = $("div.vanessa-tab-panel");
    this.domContainer.appendChild(this.domTabPanel);
    this.domListButton = $("div.vanessa-tab-list-button", { title: "Open tabs" });
    this.domContainer.appendChild(this.domListButton);
    this.domListButton.addEventListener("click", this.onListButtonClick, false);
    // старый WebKit 1С не знает события wheel — шлёт устаревший mousewheel
    const wheel = "onwheel" in this.domTabPanel ? "wheel" : "mousewheel";
    this.domTabPanel.addEventListener(wheel, this.onTabPanelWheel, false);
  }

  public dispose() {
    if (VanessaTabs.standaloneInstance === this) VanessaTabs.standaloneInstance = null;
    while (this.tabStack.length) this.tabStack.pop().dispose();
    this.lastEditor = null;
    this.hideTabList();
    this.domContainer.classList.add("vanessa-hidden");
    this.domListButton.remove();
    this.domTabPanel.remove();
    this.disposeHidden();
  }

  public findTab(callback: (t: VanessaTabItem) => boolean) {
    let index = -1;
    this.tabStack.forEach((t, i) => { if (callback(t)) index = i; });
    if (index < 0) return undefined;
    return this.tabStack[index];
  }

  public get current() {
    if (this.tabStack.length) return this.tabStack[this.tabStack.length - 1];
    return undefined;
  }

  public currentTab = (): VanessaTabItem => {
    return this.tabStack.length ? this.tabStack[this.tabStack.length - 1] : undefined;
  }

  public get lastErrorText(): string {
    return this.lastError || "";
  }

  public get lastEditorType(): string {
    return this.lastEditor ? "object" : "null";
  }

  private key(original: string, modified: string = undefined) {
    return modified ? original + "\n" + modified : original;
  }

  public hideEditor(editor: IVanessaEditor) {
    editor.resetModel();
    this.hiddenEditors.push(editor);
    const domEditor = editor.domNode();
    domEditor.classList.add("vanessa-hidden");
  }

  public disposeHidden() {
    while (this.hiddenEditors.length) {
      this.hiddenEditors.pop().dispose();
    }
  }

  public find = (
    original: string = "",
    modified: string = "",
  ): IVanessaEditor | undefined => {
    const key = this.key(original, modified);
    let tab = this.findTab(t => t.key === key);
    if (tab) return tab.select();
    return undefined;
  }

  private open(
    editor: IVanessaEditor,
    title: string,
    filepath: string,
    encoding: number,
    newTab: boolean,
  ): IVanessaEditor {
    if (newTab || !this.current || this.current.modified) {
      new VanessaTabItem(this, editor, title, filepath, encoding);
    } else {
      this.current.open(editor, title, filepath, encoding);
    }
    return editor;
  }

  public saveViewScroll() {
    if (this.current && this.current.editor instanceof VanessaViwer) {
      this.current.editor.saveScroll();
    }
  }

  public edit = (
    content: string,
    filename: string,
    filepath: string,
    title: string,
    encoding: number = 0,
    readOnly: boolean = false,
    newTab: boolean = true,
  ): IVanessaEditor | null => {
    this.lastError = null;
    this.lastEditor = null;
    try {
      const uri = pathToUri(filepath);
      const key = uri.toString();
      const tab = this.findTab((tab: VanessaTabItem) =>
        tab.key === key && tab.type === VAEditorType.CodeEditor
      );
      if (tab) {
        this.lastEditor = tab.editor;
        return tab.select();
      }
      this.saveViewScroll();
      let model = monaco.editor.getModel(uri);
      if (!model) model = createModel(content, filename, uri);
      this.disposeHidden();
      const editor = new VanessaEditor(model, readOnly, this.checkSyntax, this.editorOptions, filepath);
      this.lastEditor = editor;
      return this.open(editor, title, filepath, encoding, newTab);
    } catch (e) {
      this.lastError = e && (e as Error).stack ? (e as Error).stack : String(e);
      if (this.lastEditor && !this.tabStack.some(t => t.editor === this.lastEditor)) {
        this.lastEditor = null;
      }
      return this.lastEditor || null;
    }
  }

  public diff = (
    oldContent: string,
    oldFileName: string,
    oldFilePath: string,
    newContent: string,
    newFileName: string,
    newFilePath: string,
    title: string,
    encoding: number = 0,
    readOnly: boolean = false,
    newTab: boolean = true,
  ) => {
    const originalKey = pathToUri(oldFilePath).toString();
    const modifiedKey = pathToUri(newFilePath).toString();
    const tab = this.findTab((tab: VanessaTabItem) =>
      tab.type === VAEditorType.DiffEditor
      && tab.editor.editor.getModel().original.uri.toString() === originalKey
      && tab.editor.editor.getModel().modified.uri.toString() === modifiedKey
    );
    if (tab) return tab.select();
    this.saveViewScroll();
    const uriOriginal = pathToUri(oldFilePath);
    const uriModified = pathToUri(newFilePath);
    const diff: monaco.editor.IDiffEditorModel = {
      original: monaco.editor.getModel(uriOriginal),
      modified: monaco.editor.getModel(uriModified),
    };
    if (!diff.original) diff.original = createModel(oldContent, oldFileName, uriOriginal);
    if (!diff.modified) diff.modified = createModel(newContent, newFileName, uriModified);
    this.disposeHidden();
    const editor = new VanessaDiffEditor(diff, readOnly);
    editor.editor.updateOptions({ renderWhitespace: this.renderWhitespace });
    editor.editor.updateOptions(this.editorOptions);
    return this.open(editor, title, newFilePath, encoding, newTab);
  }

  public view = (
    dummy: string,
    title: string,
    url: string,
    src: string,
    newTab: boolean = true,
  ): IVanessaEditor => {
    const caption = title.normalize();
    const uri = pathToUri(url).toString();
    const key = uri;
    const tab = this.findTab(tab => tab.key === key && tab.type === VAEditorType.MarkdownViwer);
    if (tab) return tab.select();
    this.saveViewScroll();
    const editor = new VanessaViwer(uri, src);
    return this.open(editor, caption, url, 0, newTab);
  }

  public welcome = (
    title: string,
    src: string,
    newTab: boolean = true,
  ): IVanessaEditor => {
    const url = "memory:welcome";
    const key = monaco.Uri.parse(url).toString();
    this.findTab(tab => tab.key === key && tab.type === VAEditorType.MarkdownViwer)?.close();
    const editor = new VanessaViwer(url, src, false);
    return this.open(editor, title, url, 0, newTab);
  }

  /**
   * Докрутить полосу к вкладке: она видна целиком плюс кусочек соседней (revealPeek).
   * scrollIntoView() не годится — WebKit 1С частично видимую вкладку не докручивает.
   */
  public revealTab(node: HTMLElement) {
    const panel = this.domTabPanel;
    const width = panel.clientWidth;
    if (!width || node.parentElement !== panel) return;
    const left = node.offsetLeft;
    const right = left + node.offsetWidth;
    // кусочек не больше половины свободного места полосы
    const peek = Math.max(0, Math.min(VanessaTabs.revealPeek, (width - node.offsetWidth) / 2));
    const peekLeft = node.previousElementSibling ? peek : 0;
    const peekRight = node.nextElementSibling ? peek : 0;
    const view = panel.scrollLeft;
    if (left - peekLeft < view) {
      // крайняя — строго к краю: при дробном масштабе доля пикселя иначе не докрутится
      panel.scrollLeft = node.previousElementSibling ? left - peekLeft : 0;
    } else if (right + peekRight > view + width) {
      if (node.offsetWidth > width) panel.scrollLeft = left; // шире полосы — показываем начало
      else panel.scrollLeft = node.nextElementSibling ? right + peekRight - width : panel.scrollWidth; // последняя — до конца
    }
  }

  private onTabPanelWheel = (event: any) => {
    const panel = this.domTabPanel;
    const max = panel.scrollWidth - panel.clientWidth;
    if (max <= 0) return;
    let delta: number;
    if (typeof event.deltaY === "number") {
      delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
      if (event.deltaMode === 1) delta *= 20; // DOM_DELTA_LINE
      else if (event.deltaMode === 2) delta *= panel.clientWidth; // DOM_DELTA_PAGE
    } else {
      delta = -(event.wheelDeltaX || event.wheelDelta || 0); // mousewheel
    }
    event.preventDefault();
    event.stopPropagation();
    if (delta) panel.scrollLeft = Math.max(0, Math.min(max, panel.scrollLeft + delta));
  }

  private onListButtonClick = (event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    if (this.domTabList) this.hideTabList();
    else this.showTabList();
  }

  private onDocumentMouseDown = (event: MouseEvent) => {
    const target = event.target as Node;
    if (this.domTabList && this.domTabList.contains(target)) return;
    if (this.domListButton.contains(target)) return; // кнопка сама переключает список
    this.hideTabList();
  }

  public showTabList = () => {
    this.hideTabList();
    if (this.tabStack.length === 0) return;
    const current = this.current;
    const list = $("div.vanessa-tab-list");
    let active: HTMLElement = null;
    Array.prototype.forEach.call(this.domTabPanel.children, (node: HTMLElement) => {
      const tab = this.findTab((t: VanessaTabItem) => t.dom === node);
      if (!tab) return;
      const title = $("span.vanessa-tab-list-title");
      title.textContent = tab.title;
      const item = $("div.vanessa-tab-list-item", { title: tab.title }, title);
      if (tab.modified) item.classList.add("vanessa-tab-list-modified");
      if (tab === current) {
        item.classList.add("vanessa-tab-list-current");
        active = item;
      }
      item.addEventListener("click", (event: MouseEvent) => {
        event.preventDefault();
        event.stopPropagation();
        this.hideTabList();
        tab.select();
      }, false);
      list.appendChild(item);
    });
    document.body.appendChild(list);
    const rect = this.domListButton.getBoundingClientRect();
    list.style.top = rect.bottom + "px";
    list.style.right = Math.max(0, window.innerWidth - rect.right) + "px";
    list.style.maxHeight = Math.max(60, window.innerHeight - rect.bottom - 8) + "px";
    // полоса прокрутки отнимает ширину у пунктов — компенсируем, иначе названия обрезаются;
    // запас 2px: offsetWidth/clientWidth целые, при дробном масштабе ширина полосы занижена
    const scrollbar = list.offsetWidth - list.clientWidth - 2 * list.clientLeft;
    if (scrollbar > 0) {
      const outer = list.getBoundingClientRect().width;
      list.style.width = Math.ceil(outer - 2 * list.clientLeft + scrollbar) + 2 + "px";
    }
    if (active) list.scrollTop = active.offsetTop - (list.clientHeight - active.offsetHeight) / 2;
    this.domTabList = list;
    this.domListButton.classList.add("vanessa-tab-list-open");
    document.addEventListener("mousedown", this.onDocumentMouseDown, true);
    window.addEventListener("blur", this.hideTabList, false);
    window.addEventListener("resize", this.hideTabList, false);
  }

  public hideTabList = (): boolean => {
    if (!this.domTabList) return false;
    document.removeEventListener("mousedown", this.onDocumentMouseDown, true);
    window.removeEventListener("blur", this.hideTabList, false);
    window.removeEventListener("resize", this.hideTabList, false);
    this.domTabList.remove();
    this.domTabList = null;
    this.domListButton.classList.remove("vanessa-tab-list-open");
    return true;
  }

  public get isTabListVisible(): boolean { return !!this.domTabList; }

  public onPageNext = (forward: boolean) => {
    const count = this.tabStack.length;
    if (count === 0) return;
    let index = 0;
    const delta = forward ? 1 : - 1;
    const selected = this.current.dom;
    this.domTabPanel.childNodes.forEach((n, i) => {
      if (n === selected) index = (i + delta + count) % count;
    });
    let next = undefined;
    this.domTabPanel.childNodes.forEach((n, i) => {
      if (index === i) next = n;
    });
    this.findTab((tab: VanessaTabItem) => tab.dom === next).select();
  }

  public onPageNumber = (page: number) => {
    if (this.tabStack.length === 0) return;
    const node = this.domTabPanel.childNodes[page];
    this.findTab((tab: VanessaTabItem) => tab.dom === node).select();
  }

  public onEscapePress() {
    if (this.hideTabList()) return;
    const tab = this.current;
    if (tab) tab.onEscapePress();
  }

  public onFileSave = () => {
    const tab = this.current;
    if (tab) tab.onFileSave();
  }

  public static useDebugger = (value: boolean) => {
    VanessaEditor.editors.forEach(e => e.useDebugger(value));
    VanessaEditor.useDebuggerDefault = value;
  }

  public closeAll = () => {
    while (this.tabStack.length) this.tabStack.pop().dispose();
    this.lastEditor = null;
    this.disposeHidden();
  }

  public close = () => {
    this.current?.onClose();
  }

  public get enableSyntaxCheck(): boolean { return this.checkSyntax; }
  public set enableSyntaxCheck(value: boolean) {
    VanessaEditor.editors.forEach(e => { e.enableSyntaxCheck = value });
    this.checkSyntax = value;
  }

  public get renderWhitespace(): WhitespaceType {
    return this.editorOptions.renderWhitespace as WhitespaceType || "none";
  }
  public set renderWhitespace(value: WhitespaceType) {
    this.editorOptions.renderWhitespace = value;
    VanessaEditor.editors.forEach(e => e.editor.updateOptions({ renderWhitespace: value }));
  }

  public get showMinimap(): boolean {
    return this.editorOptions.minimap && this.editorOptions.minimap.enabled ? true : false;
  }
  public set showMinimap(value: boolean) {
    try {
      if (this.editorOptions.minimap == undefined) this.editorOptions.minimap = {};
      this.editorOptions.minimap.enabled = value;
      VanessaEditor.editors.forEach(e => e.editor.updateOptions({ minimap: { enabled: value } }));
    } catch (e) {
      this.lastError = e && (e as Error).stack ? (e as Error).stack : String(e);
    }
  }

  public showContextMenu = () => {
    if (this.current) {
      const editor = this.current.editor.editor;
      editor.updateOptions({ contextmenu: true });
      editor.trigger("", "editor.action.showContextMenu", undefined);
      editor.updateOptions({ contextmenu: false });
    }
  }

  public trigger = (source: string, handlerId: string, payload: any = undefined) => {
    this.current?.editor.focus();
    this.current?.editor.trigger(source, handlerId, payload);
  }

  public getCoordinates = (
    lineNumber: number,
    column: number,
  ) => {
    if (!this.isCodeEditor) return undefined;
    const editor = this.current.editor.editor;
    const options = editor.getOptions();
    const layoutInfo = options.get(monaco.editor.EditorOption.layoutInfo);
    const lineHeight = options.get(monaco.editor.EditorOption.lineHeight);
    const top = editor.getTopForLineNumber(lineNumber)
      - editor.getScrollTop() + this.domContainer.offsetHeight;
    const left = editor.getOffsetForColumn(lineNumber, column)
      + layoutInfo.glyphMarginWidth
      + layoutInfo.lineNumbersWidth
      + layoutInfo.decorationsWidth
      - editor.getScrollLeft();
    const rect = document.body.getBoundingClientRect();
    return { left, top, lineHeight, windowWidth: rect.width, windowHeight: rect.height };
  }

  public getRectangle = (
    startLineNumber: number,
    startColumn: number,
    endLineNumber: number,
    endColumn: number,
  ) => {
    if (!this.isCodeEditor) return undefined;
    const x1 = Math.min(startColumn, endColumn);
    const x2 = Math.max(startColumn, endColumn);
    const y1 = Math.min(startLineNumber, endLineNumber);
    const y2 = Math.max(startLineNumber, endLineNumber);
    const c1 = this.getCoordinates(y1, x1);
    const c2 = this.getCoordinates(y2, x2);
    return {
      left: c1.left,
      top: c1.top,
      right: c2.left,
      bottom: c2.top,
      height: c2.top + c2.lineHeight - c1.top,
      width: c2.left - c1.left,
      windowWidth: c1.windowWidth,
      windowHeight: c1.windowHeight,
    };
  }

  public setSuggestWidgetWidth = (arg: any) => ActionManager.setSuggestWidgetWidth(arg);
  public get isDiffEditor(): boolean { return this.current ? this.current.type === VAEditorType.DiffEditor : false; }
  public get isCodeEditor(): boolean { return this.current ? this.current.type === VAEditorType.CodeEditor : false; }
  public get isMarkdownViwer(): boolean { return this.current ? this.current.type === VAEditorType.MarkdownViwer : false; }
  public get diffEditor(): VanessaDiffEditor { return this.current?.editor as VanessaDiffEditor; }
  public get editor(): IVanessaEditor { return this.current?.editor; }
  public canNavigateDiff = () => this.isDiffEditor ? this.diffEditor.canNavigate() : false;
  public previousDiff = () => this.diffEditor?.previous();
  public nextDiff = () => this.diffEditor?.next();
  public count = () => this.tabStack.length;
  public tab = (index: number) => this.tabStack[index];
  public select = (index: number) => this.tabStack[index].select();
  public set theme(arg: string) { StyleManager.theme = arg; }
  public get version(): string { return version }
  public get options(): string {
    const o = monaco.editor.EditorOptions;
    return JSON.stringify(Object.keys(o).map(k => {
      const opt: any = o[k];
      const schema = opt && opt.schema;
      // monaco 0.52+: wrappingIndent/wrappingStrategy описывают schema как
      // namespaced-обёртку { "editor.<name>": {...настоящая схема...} } — без
      // верхнеуровневого type/anyOf. Форма 1С НастройкаРедактора при этом уходит
      // в рекурсию по schema и валится на скалярном текущем значении опции
      // («Значение не является значением объектного типа»). Разворачиваем обёртку
      // к «голой» схеме (как у остальных enum-опций: type/enum/default напрямую).
      // Объектные опции (bracketPairColorization и т.п.) имеют ключи вида
      // editor.<name>.<subkey> — обёртка не разворачивается, рекурсия корректна.
      if (schema && typeof schema === 'object' && !schema.type && !schema.anyOf) {
        const inner = schema['editor.' + opt.name];
        if (inner && typeof inner === 'object') return [k, { ...opt, schema: inner }];
      }
      return [k, opt];
    }));
  }
  public set options(value: string) { VanessaEditor.editors.forEach(e => e.options = value); this.editorOptions = JSON.parse(value); }
}
