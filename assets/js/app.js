'use strict';
const $ = id => document.getElementById(id);
const bare = u => String(u).replace(/^https?:\/\//, '');
const say = (el, t, cls) => { el.textContent = t; el.className = 'msg ' + (cls || ''); };
const cmp = (a, b) => String(a).localeCompare(String(b), 'ru', { numeric: true });
const uniq = arr => [...new Set(arr.filter(Boolean))].sort(cmp);

/* ---------- запросы к Apps Script ---------- */
async function run(fn, ...args) {
  const url = (window.APP_CONFIG || {}).API_URL || '';
  if (!/^https:\/\/script\.google(usercontent)?\.com\//.test(url))
    throw new Error('Не указан API_URL в assets/js/config.js');
  let res;
  try {   // без Content-Type — иначе браузер сделает preflight, а Apps Script его не поддерживает
    res = await fetch(url, { method: 'POST', body: JSON.stringify({ fn, args }) });
  } catch (e) { throw new Error('Нет связи с сервером. Проверьте интернет и адрес API_URL.'); }
  let j;
  try { j = await res.json(); } catch (e) { throw new Error('Сервер вернул не JSON. Проверьте, что Web app открыт для «Anyone».'); }
  if (!j.ok) throw new Error(j.error || 'Ошибка сервера');
  return j.data;
}

/* заполняет <select> безопасно (без innerHTML) */
function fill(sel, items, first, extra) {
  const cur = sel.value; sel.textContent = '';
  const add = (v, t) => { const o = document.createElement('option'); o.value = v; o.textContent = t; sel.appendChild(o); };
  if (first !== null) add('', first);
  items.forEach(i => (typeof i === 'string' ? add(i, i) : add(i.v, i.t)));
  if (extra) add('__new', extra);
  if ([...sel.options].some(o => o.value === cur)) sel.value = cur;
}

/* ---------- ученик ---------- */
let roster = [], me = null;
run('getRoster').then(r => {
  roster = r;
  fill($('loc'), uniq(r.map(x => x.loc)), '— выбери локацию —');
}).catch(e => { fill($('loc'), [], '— нет данных —'); say($('loginMsg'), e.message, 'err'); });

$('loc').onchange = () => {
  const gs = uniq(roster.filter(x => x.loc === $('loc').value).map(x => x.group));
  $('grp').disabled = !gs.length; $('grp').value = '';
  fill($('grp'), gs, '— выбери группу —');
  fill($('who'), [], null); $('who').disabled = true;
};
$('grp').onchange = () => {
  const list = roster.filter(x => x.loc === $('loc').value && x.group === $('grp').value)
    .sort((a, b) => cmp(a.name, b.name)).map(x => ({ v: x.id, t: x.name }));
  $('who').disabled = !list.length; $('who').value = '';
  fill($('who'), list, null);
};

async function doLogin() {
  const id = $('who').value; if (!id) return say($('loginMsg'), 'Выбери локацию, группу и имя', 'err');
  say($('loginMsg'), 'Проверяю…');
  try {
    const r = await run('login', id, $('pw').value);
    me = { id, pass: $('pw').value, ...r };
    showResult();
  } catch (e) { say($('loginMsg'), e.message, 'err'); }
}
$('goBtn').onclick = doLogin;
$('pw').onkeydown = e => { if (e.key === 'Enter') doLogin(); };

function showResult() {
  $('loginView').classList.add('hide'); $('resultView').classList.remove('hide');
  $('hello').textContent = `${me.name} · ${me.group}`;
  $('locInfo').textContent = me.loc ? 'Локация: ' + me.loc : '';
  const a = $('myLink'); a.href = me.link; a.textContent = bare(me.link);
  $('qr').textContent = '';
  if (me.link) new QRCode($('qr'), { text: me.link, width: 240, height: 240, correctLevel: QRCode.CorrectLevel.M });
  else $('qr').textContent = 'Для тебя пока нет ссылки — обратись к преподавателю.';
  $('defWarn').classList.toggle('hide', me.pass !== '12345');
  say($('copyMsg'), '', 'ok');
}
$('copyBtn').onclick = () => navigator.clipboard.writeText(me.link)
  .then(() => say($('copyMsg'), 'Ссылка скопирована', 'ok'))
  .catch(() => say($('copyMsg'), 'Выдели ссылку и скопируй вручную', 'err'));
$('dlBtn').onclick = () => {
  const c = $('qr').querySelector('canvas'); if (!c) return;
  const a = document.createElement('a'); a.href = c.toDataURL('image/png'); a.download = 'qr-' + me.name + '.png'; a.click();
};
$('outBtn').onclick = () => {
  me = null; $('pw').value = ''; $('resultView').classList.add('hide'); $('loginView').classList.remove('hide'); say($('loginMsg'), '');
};
$('chBtn').onclick = async () => {
  if ($('np1').value !== $('np2').value) return say($('chMsg'), 'Пароли не совпадают', 'err');
  try {
    await run('changePassword', me.id, me.pass, $('np1').value);
    me.pass = $('np1').value; $('np1').value = $('np2').value = '';
    $('defWarn').classList.add('hide'); say($('chMsg'), 'Пароль изменён. Запомни его!', 'ok');
  } catch (e) { say($('chMsg'), e.message, 'err'); }
};

/* ---------- переключение ---------- */
$('toAdmin').onclick = () => { $('student').classList.add('hide'); $('admin').classList.remove('hide'); };
$('toStudent').onclick = () => { $('admin').classList.add('hide'); $('student').classList.remove('hide'); };

/* ---------- преподаватель ---------- */
let AP = '', all = [], sk = 'loc', sd = 1;

$('aGo').onclick = async () => {
  say($('aMsg'), 'Проверяю…');
  try {
    all = await run('adminList', $('apw').value); AP = $('apw').value;
    $('aLogin').classList.add('hide'); $('aPanel').classList.remove('hide'); $('main').classList.add('wide'); draw();
  } catch (e) { say($('aMsg'), e.message, 'err'); }
};
$('apw').onkeydown = e => { if (e.key === 'Enter') $('aGo').click(); };

document.querySelectorAll('#th th[data-k]').forEach(th => th.onclick = () => {
  const k = th.dataset.k; if (sk === k) sd = -sd; else { sk = k; sd = 1; } draw();
});
$('q').oninput = $('gf').onchange = () => draw();
$('lf').onchange = () => { $('gf').value = ''; draw(); };

/* форма «Добавить ученика»: локация и группа выбираются из существующих */
const NEW = '— новая… —';
function fillAdd() {
  fill($('n_loc'), uniq(all.map(x => x.loc)), '— выбери локацию —', NEW);
  addGroups();
}
function addGroups() {
  const l = $('n_loc').value;
  const gs = l && l !== '__new' ? uniq(all.filter(x => x.loc === l).map(x => x.group)) : [];
  fill($('n_group'), gs, '— выбери группу —', NEW);
  toggleNew();
}
function toggleNew() {
  $('n_loc_new').classList.toggle('hide', $('n_loc').value !== '__new');
  $('n_group_new').classList.toggle('hide', $('n_group').value !== '__new');
}
const pick = (sel, nw) => (sel.value === '__new' ? nw.value.trim() : sel.value);
$('n_loc').onchange = addGroups;
$('n_group').onchange = toggleNew;

$('addBtn').onclick = async () => {
  const loc = pick($('n_loc'), $('n_loc_new')), group = pick($('n_group'), $('n_group_new'));
  if (!loc || !group) return say($('addMsg'), 'Выберите локацию и группу (или создайте новые)', 'err');
  try {
    say($('addMsg'), 'Добавляю…');
    all = await run('adminSave', AP, { name: $('n_name').value, group, loc, long: $('n_link').value, pass: $('n_pass').value || '12345' });
    say($('addMsg'), 'Ученик добавлен, короткая ссылка и QR созданы', 'ok');
    ['n_name', 'n_link', 'n_loc_new', 'n_group_new'].forEach(i => $(i).value = '');
    draw();
    $('n_loc').value = loc; addGroups(); $('n_group').value = group; toggleNew();
  } catch (e) { say($('addMsg'), e.message, 'err'); }
};

/* таблица */
function inp(v) { const i = document.createElement('input'); i.value = v; return i; }
function draw() {
  fillAdd();
  const lf = $('lf'), gf = $('gf');
  fill(lf, uniq(all.map(x => x.loc)), 'Все локации');
  fill(gf, uniq(all.filter(x => !lf.value || x.loc === lf.value).map(x => x.group)), 'Все группы');
  const q = $('q').value.toLowerCase();
  const list = all.filter(x => (!lf.value || x.loc === lf.value) && (!gf.value || x.group === gf.value) &&
    (!q || (x.name + ' ' + x.group + ' ' + x.loc + ' ' + x.long + ' ' + x.short).toLowerCase().includes(q)));
  list.sort((a, b) => sd * cmp(a[sk], b[sk]) || cmp(a.loc, b.loc) || cmp(a.group, b.group) || cmp(a.name, b.name));
  document.querySelectorAll('#th th[data-k]').forEach(th => {
    const on = th.dataset.k === sk; th.classList.toggle('act', on);
    th.textContent = th.textContent.replace(/[ \u25B2\u25BC]+$/, '') + (on ? (sd > 0 ? ' \u25B2' : ' \u25BC') : '');
  });
  $('cnt').textContent = `(${list.length} из ${all.length})`;
  const tb = $('tb'); tb.textContent = ''; let prev = null;
  list.forEach(x => {
    const tr = document.createElement('tr');
    if (sk === 'loc' && prev !== null && prev !== x.loc) tr.className = 'newloc';
    prev = x.loc;
    const f = { name: inp(x.name), group: inp(x.group), loc: inp(x.loc), long: inp(x.long), pass: inp(x.pass) };
    f.long.title = x.long; f.name.title = x.name;
    const cell = (label, node) => { const td = document.createElement('td'); td.dataset.l = label; td.appendChild(node); tr.appendChild(td); };
    cell('ФИО', f.name); cell('Группа', f.group); cell('Локация', f.loc); cell('Длинная ссылка', f.long);
    const a = document.createElement('a');
    if (x.short) { a.textContent = bare(x.short); a.href = x.short; a.target = '_blank'; a.rel = 'noopener'; a.title = x.short; }
    else a.textContent = 'создастся при сохранении';
    cell('Короткая ссылка', a); cell('Пароль', f.pass);
    const td = document.createElement('td'); td.className = 'act';
    const mk = (t, title, cls) => { const b = document.createElement('button'); b.textContent = t; b.title = title; b.className = 'sm ' + cls; return b; };
    const sv = mk('Сохранить', 'Сохранить изменения', ''), rs = mk('12345', 'Сбросить пароль на 12345', 'ghost'), dl = mk('\u2715', 'Удалить ученика', 'red');
    sv.onclick = async () => {
      try {
        all = await run('adminSave', AP, { id: x.id, name: f.name.value, group: f.group.value, loc: f.loc.value, long: f.long.value, pass: f.pass.value });
        const nx = all.find(z => z.id === x.id), bad = nx && nx.long && !nx.short;
        say($('tMsg'), bad ? 'Сохранено, но короткую ссылку получить не удалось — нажмите «Сохранить» ещё раз' : `Сохранено: ${f.name.value}`, bad ? 'err' : 'ok');
        draw();
      } catch (e) { say($('tMsg'), e.message, 'err'); }
    };
    rs.onclick = () => { f.pass.value = '12345'; sv.click(); };
    dl.onclick = async () => {
      if (!confirm(`Удалить ${x.name}?`)) return;
      try { all = await run('adminDelete', AP, x.id); say($('tMsg'), 'Удалено', 'ok'); draw(); }
      catch (e) { say($('tMsg'), e.message, 'err'); }
    };
    td.append(sv, rs, dl); tr.appendChild(td); tb.appendChild(tr);
  });
}
