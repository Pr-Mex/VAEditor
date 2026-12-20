import { VanessaTabs, pathToUri } from '../../src/vanessa-tabs';
import { EventsManager } from '../../src/common';
let expect = require('chai').expect;

//@ts-ignore
const tabs = window.VanessaTabs as VanessaTabs;

// 0.52.2: DiffEditorWidget монтирует свой корень прямо в переданный элемент,
// а getContainerDomNode() возвращает сам переданный элемент (в 0.30 виджет
// создавал собственный div и отдавал его). Если domNode() diff-редактора —
// общий #VanessaEditorContainer, закрытие diff-вкладки вешает на него
// vanessa-hidden и прячет все редакторы: вместо редактора остаётся пустое
// поле. Тесты фиксируют контракт: у diff-редактора собственный узел, после
// закрытия diff-вкладки предыдущий редактор снова видим.
describe('Diff-вкладка: закрытие возвращает предыдущий редактор', function () {
  this.timeout(15000); // создание diff-редактора + таймеры showEditor: WebKit 1С медленный
  const container = () => document.getElementById('VanessaEditorContainer');

  before((done) => {
    tabs.edit('Функционал: тест вкладок', 'tabs-close.feature', 'tabs-close.feature', 'Тест вкладок', 0, false, true);
    tabs.diff('старый текст', 'diff-old.json', 'diff-old.json', 'новый текст', 'diff-new.json', 'diff-new.json', 'Сравнение', 0, true, true);
    setTimeout(done, 400); // дать отработать таймерам showEditor (100/300 мс)
  });

  after(() => {
    //@ts-ignore
    tabs.findTab(t => t.title === 'Сравнение')?.close();
    //@ts-ignore
    tabs.findTab(t => t.title === 'Тест вкладок')?.close();
  });

  it('domNode() diff-редактора — собственный узел внутри контейнера', () => {
    expect(tabs.isDiffEditor).to.equal(true);
    const node = tabs.diffEditor.domNode();
    expect(node).to.not.equal(container());
    expect(node.parentElement).to.equal(container());
  });

  it('закрытие diff-вкладки не прячет общий контейнер', (done) => {
    //@ts-ignore
    tabs.current.close();
    expect(container().classList.contains('vanessa-hidden')).to.equal(false);
    setTimeout(() => {
      expect(tabs.isCodeEditor).to.equal(true);
      const node = tabs.editor.domNode();
      expect(node.parentElement).to.equal(container());
      expect(getComputedStyle(node).display).to.not.equal('none');
      expect(getComputedStyle(container()).display).to.not.equal('none');
      done();
    }, 400);
  });
});

describe('Устойчивость вкладок и API для 1С', function () {
  this.timeout(15000); // создание редактора: WebKit 1С медленный

  afterEach(() => {
    tabs.closeAll();
  });

  it('pathToUri сохраняет файловые пути с @ и кириллицей, memory: не ломает', () => {
    const posix = pathToUri('/home/admin1c_ai@zargaz.ru/testSmoke3SED/файл.feature');
    expect(posix.scheme).to.equal('file');
    expect(posix.path).to.contain('@zargaz.ru');

    const windows = pathToUri('C:\\Commons\\rep\\vanessa-automation\\temp\\файл.feature');
    expect(windows.scheme).to.equal('file');

    expect(pathToUri('memory:welcome').toString()).to.equal('memory:welcome');
  });

  it('edit заполняет currentTab, lastEditorType и lastErrorText', () => {
    const path = '/home/admin1c_ai@zargaz.ru/testSmoke3SED/092_РегистрыСведений.feature';
    const editor = tabs.edit('Функционал: тест', '092_РегистрыСведений.feature', path, 'Тест', 0, false, true);

    expect(editor).to.not.equal(null);
    expect(editor).to.not.equal(undefined);
    expect(tabs.count()).to.equal(1);
    expect(tabs.currentTab()).to.equal(tabs.current);
    expect(tabs.lastEditorType).to.equal('object');
    expect(tabs.lastErrorText).to.equal('');

    const same = tabs.edit('Функционал: тест', '092_РегистрыСведений.feature', path, 'Тест', 0, false, true);
    expect(same).to.equal(editor);
    expect(tabs.count()).to.equal(1);
  });

  it('edit возвращает null и пишет lastErrorText при JS-исключении', () => {
    const originalFindTab = tabs.findTab;
    //@ts-ignore
    tabs.findTab = () => { throw new Error('boom findTab'); };
    let editor;
    try {
      editor = tabs.edit('текст', 'fail.feature', 'C:\\temp\\fail.feature', 'Fail', 0, false, true);
    } finally {
      //@ts-ignore
      tabs.findTab = originalFindTab;
    }

    expect(editor).to.equal(null);
    expect(tabs.lastEditorType).to.equal('null');
    expect(tabs.lastErrorText).to.contain('boom findTab');
    expect(tabs.count()).to.equal(0);
  });

  it('ошибка события ON_TAB_SELECT не разматывает edit', () => {
    const originalFireEvent = EventsManager.fireEvent;
    //@ts-ignore
    EventsManager.fireEvent = () => { throw new Error('boom event'); };
    let editor;
    try {
      editor = tabs.edit('текст', 'event-fail.feature', 'C:\\temp\\event-fail.feature', 'EventFail', 0, false, true);
    } finally {
      EventsManager.fireEvent = originalFireEvent;
    }

    expect(editor).to.not.equal(null);
    expect(tabs.count()).to.equal(1);
    expect(tabs.currentTab()).to.equal(tabs.current);
    expect(tabs.lastErrorText).to.contain('boom event');
  });

  it('resetModified на редакторе и вкладке сбрасывает modified', () => {
    const editor: any = tabs.edit('Функционал: тест', 'modified.feature', 'C:\\temp\\modified.feature', 'Modified', 0, false, true);
    editor.setContent('Функционал: изменено');
    expect(editor.getModel().isModified()).to.equal(true);

    expect(typeof editor.resetModified).to.equal('function');
    editor.resetModified();
    expect(editor.getModel().isModified()).to.equal(false);

    editor.setContent('Функционал: изменено ещё раз');
    expect(tabs.currentTab().modified).to.equal(true);
    tabs.currentTab().resetModified();
    expect(editor.getModel().isModified()).to.equal(false);
  });

  it('currentTab возвращает предыдущую вкладку после close и undefined после closeAll', () => {
    tabs.edit('Функционал: A', 'a.feature', 'C:\\temp\\a.feature', 'A', 0, false, true);
    tabs.edit('Функционал: B', 'b.feature', 'C:\\temp\\b.feature', 'B', 0, false, true);

    expect(tabs.count()).to.equal(2);
    expect(tabs.currentTab().title).to.equal('B');

    tabs.currentTab().close();
    expect(tabs.count()).to.equal(1);
    expect(tabs.currentTab().title).to.equal('A');

    tabs.closeAll();
    expect(tabs.currentTab()).to.equal(undefined);
    expect(tabs.lastEditorType).to.equal('null');
  });

  it('resetModified вкладки не падает на модели без resetModified (viewer)', () => {
    tabs.view('', 'Viewer', 'memory:viewer-reset-test', '**текст**');
    expect(tabs.currentTab().type).to.equal(2);
    expect(() => tabs.currentTab().resetModified()).to.not.throw();
  });

  it('edit возвращает редактор существующей вкладки при ошибке select', () => {
    const path = 'C:\\temp\\existing-select.feature';
    const first = tabs.edit('Функционал: тест', 'existing-select.feature', path, 'ExistingSelect', 0, false, true);
    const tab = tabs.currentTab();
    const originalSelect = tab.select;
    //@ts-ignore
    tab.select = () => { throw new Error('boom select'); };
    let second;
    try {
      second = tabs.edit('Функционал: тест', 'existing-select.feature', path, 'ExistingSelect', 0, false, true);
    } finally {
      //@ts-ignore
      tab.select = originalSelect;
    }

    expect(second).to.equal(first);
    expect(tabs.lastEditorType).to.equal('object');
    expect(tabs.lastErrorText).to.contain('boom select');
  });
});
