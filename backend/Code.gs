/**
 * Бэкенд для сайта «Моя ссылка и QR-код».
 * Создайте скрипт из Google-таблицы: Расширения → Apps Script.
 *
 * Секреты НЕ хранятся в коде. Задайте в Project Settings → Script properties:
 *   ADMIN_PASSWORD  — пароль преподавателя (обязательно)
 *   SPREADSHEET_ID  — ID таблицы из её адреса (между /d/ и /edit) (рекомендуется)
 *
 * Колонки листа: A ID | B ФИО | C Группа | D Локация | E Длинная ссылка | F Короткая ссылка | G QR-код | H Пароль
 */
const DEFAULT_PASSWORD = '12345';
const SHEET_NAME = 'Ученики';   // если листа с таким именем нет — берётся первый

// ---------- HTTP API (вызывается сайтом) ----------
const API_ = { getRoster, login, changePassword, adminList, adminSave, adminDelete };

function doPost(e) {
  let out;
  try {
    const q = JSON.parse(e.postData.contents);
    const fn = API_[q.fn];
    if (!fn) throw new Error('Неизвестная функция');
    out = { ok: true, data: fn.apply(null, q.args || []) };
  } catch (err) {
    out = { ok: false, error: String(err && err.message || err) };
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

function doGet() {   // проверка в браузере: адрес /exec должен показать «ok»
  return ContentService.createTextOutput(JSON.stringify({ ok: true, status: 'API работает' }))
    .setMimeType(ContentService.MimeType.JSON);
}

// ---------- Меню в таблице ----------
function onOpen() {
  SpreadsheetApp.getUi().createMenu('Ссылки')
    .addItem('Сократить недостающие ссылки + QR', 'fillMissing')
    .addItem('Включить автосокращение при вставке', 'installTrigger')
    .addToUi();
}
function installTrigger() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'onEditAuto').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('onEditAuto').forSpreadsheet(ss_()).onEdit().create();
  SpreadsheetApp.getUi().alert('Готово: новые длинные ссылки в колонке E теперь сокращаются сами.');
}
function onEditAuto(e) {   // правка/вставка длинной ссылки прямо в таблице
  const s = e.range.getSheet(); if (s.getName() !== sh_().getName()) return;
  if (e.range.getColumn() > 5 || e.range.getLastColumn() < 5) return;
  for (let r = Math.max(2, e.range.getRow()); r <= e.range.getLastRow(); r++) fillRow_(s, r, true);
}
function fillMissing() {
  const s = sh_(); let n = 0;
  for (let r = 2; r <= s.getLastRow(); r++) if (fillRow_(s, r, false)) n++;
  SpreadsheetApp.getActive().toast('Обработано строк: ' + n);
}
function fillRow_(s, r, force) {
  const v = s.getRange(r, 1, 1, 8).getValues()[0];
  let did = false;
  if (!v[0]) { s.getRange(r, 1).setValue(Utilities.getUuid().slice(0, 8)); did = true; }
  const long = String(v[4]).trim();
  if (long && (force || !v[5])) { const sh = shorten_(long); if (sh) { s.getRange(r, 6).setValue(sh); did = true; } }
  if (String(v[7]) === '') { s.getRange(r, 8).setNumberFormat('@').setValue(DEFAULT_PASSWORD); did = true; }
  setQr_(s, r); s.setRowHeight(r, 84);
  return did;
}
function setQr_(s, r) {
  try {
    s.getRange(r, 7).setFormula('=IF(F' + r + '="","",IMAGE("https://quickchart.io/qr?text="&ENCODEURL(F' + r + ')))');
  } catch (err) { /* QR не должен ломать сохранение */ }
}
function shorten_(url) {   // clck.ru — бесплатный сокращатель Яндекса
  try {
    const res = UrlFetchApp.fetch('https://clck.ru/--?url=' + encodeURIComponent(url), { muteHttpExceptions: true });
    const t = res.getContentText().trim();
    return res.getResponseCode() === 200 && /^https?:\/\/clck\.ru\//.test(t) ? t : '';
  } catch (err) { return ''; }
}

// ---------- Данные ----------
function prop_(k) { return PropertiesService.getScriptProperties().getProperty(k) || ''; }
function ss_() {
  const id = prop_('SPREADSHEET_ID');
  const ss = id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActive();
  if (!ss) throw new Error('Не найдена таблица: задайте SPREADSHEET_ID в Script properties');
  return ss;
}
function sh_() { const ss = ss_(); return ss.getSheetByName(SHEET_NAME) || ss.getSheets()[0]; }

function rows_() {
  const s = sh_(), n = s.getLastRow() - 1;
  if (n < 1) return [];
  const v = s.getRange(2, 1, n, 8).getValues();
  const ids = [], pw = []; let ch = false;
  v.forEach(x => {
    if (!x[0]) { x[0] = Utilities.getUuid().slice(0, 8); ch = true; }
    if (String(x[7]) === '') { x[7] = DEFAULT_PASSWORD; ch = true; }
    ids.push([x[0]]); pw.push([x[7]]);
  });
  if (ch) { s.getRange(2, 1, n, 1).setValues(ids); s.getRange(2, 8, n, 1).setNumberFormat('@').setValues(pw); }
  return v.map((x, i) => ({ row: i + 2, id: String(x[0]), name: String(x[1]), group: String(x[2]), loc: String(x[3]),
    long: String(x[4]), short: String(x[5]), pass: String(x[7]) }));
}

function link_(l) { l = String(l || '').trim(); return l && !/^https?:\/\//i.test(l) ? 'https://' + l : l; }
function checkAdmin_(p) {
  const real = prop_('ADMIN_PASSWORD');
  if (!real) throw new Error('На сервере не задан ADMIN_PASSWORD (Script properties)');
  if (String(p) !== real) throw new Error('Неверный пароль преподавателя');
}
function withLock_(fn) {
  const lock = LockService.getScriptLock(); lock.waitLock(20000);
  try { return fn(); } finally { lock.releaseLock(); }
}

// ---------- Ученик ----------
function getRoster() {
  return rows_().map(r => ({ id: r.id, name: r.name, group: r.group, loc: r.loc }));
}

function login(id, pass) {
  const r = rows_().find(x => x.id === id);
  if (!r || r.pass !== String(pass)) throw new Error('Неверный пароль');
  return { name: r.name, group: r.group, loc: r.loc, link: r.short || r.long, isDefault: r.pass === DEFAULT_PASSWORD };
}

function changePassword(id, oldPass, newPass) {
  newPass = String(newPass || '').trim();
  if (newPass.length < 4) throw new Error('Новый пароль — минимум 4 символа');
  return withLock_(() => {
    const r = rows_().find(x => x.id === id);
    if (!r || r.pass !== String(oldPass)) throw new Error('Старый пароль неверный');
    sh_().getRange(r.row, 8).setNumberFormat('@').setValue(newPass);
    return true;
  });
}

// ---------- Преподаватель ----------
function adminList(ap) { checkAdmin_(ap); return rows_(); }

function adminSave(ap, d) {   // d: {id?, name, group, loc, long, pass}
  checkAdmin_(ap);
  if (!String(d.name || '').trim()) throw new Error('Укажите ФИО');
  return withLock_(() => {
    const s = sh_(), old = d.id ? rows_().find(x => x.id === d.id) : null;
    const long = link_(d.long);
    let short = old ? old.short : '';
    if (long && (!old || old.long !== long || !short)) short = shorten_(long);   // автосокращение
    if (!long) short = '';
    const row = old ? old.row : s.getLastRow() + 1;
    if (!old) s.getRange(row, 1).setValue(Utilities.getUuid().slice(0, 8));
    s.getRange(row, 2, 1, 5).setNumberFormat('@').setValues([[d.name.trim(), String(d.group || '').trim(),
      String(d.loc || '').trim(), long, short]]);
    s.getRange(row, 8).setNumberFormat('@').setValue(String(d.pass || DEFAULT_PASSWORD));
    setQr_(s, row); s.setRowHeight(row, 84);
    return rows_();
  });
}

function adminDelete(ap, id) {
  checkAdmin_(ap);
  return withLock_(() => {
    const r = rows_().find(x => x.id === id);
    if (r) sh_().deleteRow(r.row);
    return rows_();
  });
}
