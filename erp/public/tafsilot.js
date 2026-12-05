//  ★ HISOBOT KATAGI — QACHON VA KIMGA (zavod qarori, 2026-12).
//  Pul oqimi va foyda-zararda raqam bosilsa o'sha katakning to'lovlari
//  oynada chiqadi: sana, hujjat, kimga (oylikda — xodimning ismi),
//  qaysi kassadan, summa, izoh va kim yozgani. Server shartni
//  hisobotning view'i bilan bir xil qiladi (`GET /api/cash/report-ops`).
//
//    Tafsilot.och({ basis: 'flow'|'pl', from, to, month, item_id, dir,
//                   side, sarlavha })
(function () {
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const usd = (v) => (Number(v) || 0).toLocaleString('ru-RU',
    { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const som = (v) => Math.round(Number(v) || 0).toLocaleString('ru-RU');
  const d8 = (v) => { const s = String(v || '').slice(0, 10);
    return s ? `${s.slice(8, 10)}.${s.slice(5, 7)}.${s.slice(0, 4)}` : ''; };
  const OY = ['Yan', 'Fev', 'Mar', 'Apr', 'May', 'Iyn', 'Iyl', 'Avg', 'Sen', 'Okt', 'Noy', 'Dek'];
  const oyNom = (m) => OY[Number(String(m).slice(5, 7)) - 1] + ' ' + String(m).slice(2, 4);

  function joy() {
    let r = document.getElementById('modalRoot');
    if (!r) { r = document.createElement('div'); r.id = 'modalRoot'; document.body.appendChild(r); }
    return r;
  }
  function yop() { joy().innerHTML = ''; }
  function chop() {
    document.body.classList.add('bosma');
    window.print();
    setTimeout(() => document.body.classList.remove('bosma'), 500);
  }

  async function och(f) {
    const oraliq = f.month ? oyNom(f.month)
      : (f.from === f.to ? oyNom(f.from) : `${oyNom(f.from)} — ${oyNom(f.to)}`);
    const sar = `<h3 style="margin:0 0 2px;font-size:17px">${esc(f.sarlavha || 'To\'lovlar')}</h3>
      <p class="muted" style="margin:0 0 14px;font-size:13px">${esc(oraliq)}${
        f.basis === 'pl' ? ' · foyda-zarar oyi bo\'yicha' : ' · to\'lov kuni bo\'yicha'}</p>`;
    const ram = (ich) => `<div class="overlay" onclick="if(event.target===this)Tafsilot.yop()">
      <div class="modal" style="max-width:1100px">
        <div class="row no-print" style="justify-content:flex-end;gap:8px;margin-bottom:4px">
          <button onclick="Tafsilot.chop()">Chop etish</button>
          <button onclick="Tafsilot.yop()">Yopish</button></div>
        ${sar}${ich}</div></div>`;
    joy().innerHTML = ram('<p class="muted">Yuklanmoqda…</p>');
    const q = new URLSearchParams();
    for (const k of ['basis', 'from', 'to', 'month', 'item_id', 'dir', 'side'])
      if (f[k] != null && f[k] !== '') q.set(k, f[k]);
    let d;
    try { d = await App.api('/api/cash/report-ops?' + q); }
    catch (e) { joy().innerHTML = ram(`<p class="late">${esc(e.message)}</p>`); return; }
    if (!d.rows.length) { joy().innerHTML = ram('<p class="muted">To\'lov yo\'q.</p>'); return; }
    const kimga = (r) => r.staff_name
      ? `<b>${esc(r.staff_name)}</b>` : esc(r.to_name || '');
    const plUstun = f.basis !== 'pl';   // pul oqimida — qaysi oyning harajati
    joy().innerHTML = ram(`<div class="tbox" style="overflow-x:auto"><table>
      <thead><tr><th>Sana</th><th>Hujjat</th>${plUstun ? '<th>F-Z oyi</th>' : ''}
        <th>Kimga / kimdan</th><th>Qayerdan</th><th>Modda</th>
        <th class="num">Summa</th><th class="num">$</th><th>Izoh</th><th>Kim yozdi</th></tr></thead>
      <tbody>${d.rows.map((r) => `<tr>
        <td>${d8(r.op_date)}</td><td>${esc(r.doc_no || '')}</td>
        ${plUstun ? `<td class="muted">${r.pl_month ? oyNom(r.pl_month) : ''}</td>` : ''}
        <td>${f.dir === 'in' ? esc(r.from_name || '') : kimga(r)}</td>
        <td class="muted">${esc(f.dir === 'in' ? r.to_name : r.from_name)}</td>
        <td class="muted">${esc(r.expense_item || '')}</td>
        <td class="num">${r.currency === 'UZS' ? som(r.amount) + ' <span class="muted">so\'m</span>'
          : usd(r.amount) + ' <span class="muted">$</span>'}</td>
        <td class="num"><b>${usd(r.amount_usd)}</b></td>
        <td class="muted" style="max-width:220px">${esc(r.note || '')}</td>
        <td class="muted">${esc(r.created_by_name || '')}</td></tr>`).join('')}
        <tr><td colspan="${plUstun ? 7 : 6}"><b>Jami</b> <span class="muted">· ${d.rows.length} ta to'lov</span></td>
          <td class="num"><b>${usd(d.jami)}</b></td><td colspan="2"></td></tr>
      </tbody></table></div>
      ${d.cheklangan ? '<p class="late" style="font-size:12px">Ro\'yxat 3000 qator bilan cheklangan — oraliqni qisqartiring.</p>' : ''}`);
  }

  window.Tafsilot = { och, yop, chop };
})();
