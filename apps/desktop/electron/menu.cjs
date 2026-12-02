// Localized application menu. Document actions are forwarded to the renderer, which
// routes undo/redo to a focused text field or the document.
const LABELS = {
  tr: {about: 'PixelMend Hakkında', settings: 'Ayarlar…', hide: 'PixelMend’i Gizle', hideOthers: 'Diğerlerini Gizle', showAll: 'Tümünü Göster', quit: 'PixelMend’den Çık',
    file: 'Dosya', open: 'Görsel Aç…', openProject: 'Proje Aç…', save: 'Projeyi Kaydet', export: 'Dışa Aktar…', batch: 'Toplu İşlem…', recent: 'Son Kullanılanları Aç', clearRecent: 'Menüyü Temizle',
    edit: 'Düzen', undo: 'Geri al', redo: 'Yinele', cut: 'Kes', copy: 'Kopyala', paste: 'Yapıştır', selectAll: 'Tümünü Seç',
    view: 'Görünüm', zoomIn: 'Yakınlaştır', zoomOut: 'Uzaklaştır', fit: 'Pencereye Sığdır', actual: 'Gerçek Boyut', shortcuts: 'Klavye Kısayolları',
    window: 'Pencere', minimize: 'Küçült', zoom: 'Büyüt', front: 'Tümünü Öne Getir'},
  en: {about: 'About PixelMend', settings: 'Settings…', hide: 'Hide PixelMend', hideOthers: 'Hide Others', showAll: 'Show All', quit: 'Quit PixelMend',
    file: 'File', open: 'Open Image…', openProject: 'Open Project…', save: 'Save Project', export: 'Export…', batch: 'Batch Process…', recent: 'Open Recent', clearRecent: 'Clear Menu',
    edit: 'Edit', undo: 'Undo', redo: 'Redo', cut: 'Cut', copy: 'Copy', paste: 'Paste', selectAll: 'Select All',
    view: 'View', zoomIn: 'Zoom In', zoomOut: 'Zoom Out', fit: 'Fit to Window', actual: 'Actual Size', shortcuts: 'Keyboard Shortcuts',
    window: 'Window', minimize: 'Minimize', zoom: 'Zoom', front: 'Bring All to Front'},
};

function menuLanguage(preference, locale) {
  const value = preference && preference !== 'system' ? preference : locale;
  return String(value || '').toLowerCase().startsWith('tr') ? 'tr' : 'en';
}

function buildMenu({Menu, language, send, mac = process.platform === 'darwin'}) {
  const l = LABELS[language] || LABELS.en;
  const action = name => () => send(name);
  return Menu.buildFromTemplate([
    ...(mac ? [{label: 'PixelMend', submenu: [{role: 'about', label: l.about}, {type: 'separator'}, {label: l.settings, accelerator: 'CmdOrCtrl+,', click: action('settings')},
      {type: 'separator'}, {role: 'hide', label: l.hide}, {role: 'hideOthers', label: l.hideOthers}, {role: 'unhide', label: l.showAll}, {type: 'separator'}, {role: 'quit', label: l.quit}]}] : []),
    {label: l.file, submenu: [{label: l.open, accelerator: 'CmdOrCtrl+O', click: action('open-image')}, {label: l.openProject, accelerator: 'Shift+CmdOrCtrl+O', click: action('open-project')},
      ...(mac ? [{label: l.recent, role: 'recentDocuments', submenu: [{label: l.clearRecent, role: 'clearRecentDocuments'}]}] : []),
      {type: 'separator'}, {label: l.save, accelerator: 'CmdOrCtrl+S', click: action('save-project')}, {label: l.export, accelerator: 'Shift+CmdOrCtrl+E', click: action('export')}, {label: l.batch, accelerator: 'Alt+CmdOrCtrl+B', click: action('batch')},
      ...(mac ? [] : [{type: 'separator'}, {label: l.settings, accelerator: 'CmdOrCtrl+,', click: action('settings')}, {role: 'quit', label: l.quit}])]},
    {label: l.edit, submenu: [{label: l.undo, accelerator: 'CmdOrCtrl+Z', click: action('undo')}, {label: l.redo, accelerator: 'Shift+CmdOrCtrl+Z', click: action('redo')}, {type: 'separator'},
      {role: 'cut', label: l.cut}, {role: 'copy', label: l.copy}, {role: 'paste', label: l.paste}, {role: 'selectAll', label: l.selectAll}]},
    {label: l.view, submenu: [{label: l.zoomIn, accelerator: 'CmdOrCtrl+=', click: action('zoom-in')}, {label: l.zoomOut, accelerator: 'CmdOrCtrl+-', click: action('zoom-out')},
      {label: l.fit, accelerator: 'CmdOrCtrl+0', click: action('zoom-fit')}, {label: l.actual, accelerator: 'CmdOrCtrl+1', click: action('zoom-actual')}, {type: 'separator'},
      {label: l.shortcuts, accelerator: 'CmdOrCtrl+/', click: action('shortcuts')}]},
    {label: l.window, role: 'windowMenu', submenu: [{role: 'minimize', label: l.minimize}, {role: 'zoom', label: l.zoom}, ...(mac ? [{type: 'separator'}, {role: 'front', label: l.front}] : [])]},
  ]);
}
module.exports = {buildMenu, menuLanguage, LABELS};
