//  ★ OYLIK CHIZIQLI GRAFIK (zavod qarori, 2026-12) — Savdo grafigi va
//  Ta'minot grafigi bir xil chiziladi: ikkalasi bitta ko'z bilan
//  o'qilishi kerak. Kutubxona yo'q — oddiy SVG.
//
//    Grafik.chiz(el, { oylar: ['2026-01', …], seriyalar: [
//      { nom: 'Savdo', rang: '#2b6fd6', chiziq: '', q: [..] }, … ] })
//    Grafik.kartalar(el, oylar, seriyalar)   — eng yuqori / eng past
//    Grafik.jadval(el, oylar, seriyalar, nisbat) — raqamlar jadvali
(function () {
  const OY = ['Yanvar', 'Fevral', 'Mart', 'Aprel', 'May', 'Iyun', 'Iyul',
              'Avgust', 'Sentyabr', 'Oktyabr', 'Noyabr', 'Dekabr'];
  const OYQ = ['Yan', 'Fev', 'Mar', 'Apr', 'May', 'Iyn', 'Iyl', 'Avg', 'Sen', 'Okt', 'Noy', 'Dek'];
  const oyNom = (m, qisqa) => (qisqa ? OYQ : OY)[Number(m.slice(5, 7)) - 1]
    + (qisqa ? ' ' + m.slice(2, 4) : '');
  const son = (v) => Math.round(Number(v) || 0).toLocaleString('ru-RU');
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  //  O'qdagi "chiroyli" qadam: 1, 2, 5 × 10^n
  function qadam(max, n) {
    const xom = max / n;
    const p = Math.pow(10, Math.floor(Math.log10(xom || 1)));
    const k = [1, 2, 2.5, 5, 10].find((x) => x * p >= xom) || 10;
    return k * p;
  }

  function chiz(el, { oylar, seriyalar }) {
    const W = 1000, L = 80, R = 24, B = 44;
    //  Afsona (legend) qatorlarga bo'linadi: nomlar ko'p bo'lsa o'ng chetda
    //  kesilib qolmasin (mijozlar grafigida 9 ta nom bir qatorga sig'mas edi).
    const afsona = [];
    let ax = L, ay = 22;
    seriyalar.forEach((sr) => {
      const en = 50 + String(sr.nom).length * 8;
      if (ax > L && ax + en > W - R) { ax = L; ay += 26; }
      afsona.push({ sr, x: ax, y: ay });
      ax += en;
    });
    const T = ay + 34, H = 440 + (ay - 22);
    const n = oylar.length;
    const hamma = seriyalar.flatMap((s) => s.q.map(Number));
    const max = Math.max(0, ...hamma), min = Math.min(0, ...hamma);
    const st = qadam(max - min || 1, 6);
    const yMax = Math.ceil(max / st) * st || st, yMin = Math.floor(min / st) * st;
    const x = (i) => n === 1 ? (L + W - R) / 2 : L + i * (W - L - R) / (n - 1);
    const y = (v) => T + (yMax - v) * (H - T - B) / (yMax - yMin || 1);
    const yozuv = n <= 13;   // ko'p oyda raqam yozilmaydi — ustiga bosilsa chiqadi

    let s = `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block" role="img">`;
    for (let v = yMin; v <= yMax + 1e-9; v += st) {
      s += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)" stroke-width="1"/>
        <text x="${L - 10}" y="${y(v) + 4}" text-anchor="end" font-size="12" fill="var(--muted)">${son(v)}</text>`;
    }
    oylar.forEach((m, i) => {
      s += `<line x1="${x(i)}" x2="${x(i)}" y1="${T}" y2="${H - B}" stroke="var(--line)" stroke-dasharray="2 4"/>
        <text x="${x(i)}" y="${H - B + 22}" text-anchor="middle" font-size="13" fill="var(--muted)">${oyNom(m, n > 12)}</text>`;
    });
    afsona.forEach(({ sr, x: lx, y: ly }) => {
      s += `<line x1="${lx}" x2="${lx + 28}" y1="${ly}" y2="${ly}" stroke="${sr.rang}" stroke-width="3" stroke-dasharray="${sr.chiziq || ''}"/>
        <circle cx="${lx + 14}" cy="${ly}" r="4" fill="${sr.rang}"/>
        <text x="${lx + 36}" y="${ly + 5}" font-size="14" fill="var(--text)">${esc(sr.nom)}</text>`;
    });
    seriyalar.forEach((sr) => {
      const pts = sr.q.map((v, i) => `${x(i)},${y(Number(v))}`).join(' ');
      s += `<polyline points="${pts}" fill="none" stroke="${sr.rang}" stroke-width="3"
        stroke-dasharray="${sr.chiziq || ''}" stroke-linejoin="round"/>`;
      sr.q.forEach((v, i) => {
        s += `<circle cx="${x(i)}" cy="${y(Number(v))}" r="5" fill="${sr.rang}" stroke="var(--surface)" stroke-width="2">
          <title>${esc(sr.nom)} · ${oyNom(oylar[i])}: ${son(v)}</title></circle>`;
      });
    });
    //  Raqamlar: bir oydagi yozuvlar bir-birining ustiga tushmasin —
    //  pastdagidan boshlab yuqoriga qarab, orasi kamida 16px qilinadi
    //  (oy nomlariga tushib qolmasin). Nol yozilmaydi — u shovqin.
    if (yozuv) {
      oylar.forEach((_, i) => {
        const yz = seriyalar.map((sr) => ({ sr, v: Number(sr.q[i]) || 0, yy: y(Number(sr.q[i]) || 0) - 10 }))
          .filter((z) => Math.round(z.v) !== 0)
          .sort((a, b) => b.yy - a.yy);
        if (yz.length) yz[0].yy = Math.min(yz[0].yy, H - B - 8);
        for (let k = 1; k < yz.length; k++)
          if (yz[k - 1].yy - yz[k].yy < 16) yz[k].yy = yz[k - 1].yy - 16;
        yz.forEach((z) => {
          s += `<text x="${x(i)}" y="${Math.max(z.yy, T - 22)}" text-anchor="middle" font-size="12" font-weight="600"
            fill="${z.sr.rang}" stroke="var(--surface)" stroke-width="3" paint-order="stroke">${son(z.v)}</text>`;
        });
      });
    }
    el.innerHTML = s + '</svg>';
  }

  function kartalar(el, oylar, seriyalar) {
    el.innerHTML = seriyalar.map((sr) => {
      if (!oylar.length) return '';
      let hi = 0, lo = 0;
      sr.q.forEach((v, i) => {
        if (Number(v) > Number(sr.q[hi])) hi = i;
        if (Number(v) < Number(sr.q[lo])) lo = i;
      });
      return `<div class="card">
        <h2 style="display:flex;align-items:center;gap:8px">
          <span style="width:14px;height:14px;border-radius:3px;background:${sr.rang}"></span>${esc(sr.nom)}</h2>
        <p style="color:var(--ok);font-size:13px;margin-top:10px">▲ Eng yuqori</p>
        <div style="font-size:20px;font-weight:600">${oyNom(oylar[hi], oylar.length > 12)} — ${son(sr.q[hi])}</div>
        <p style="color:var(--bad);font-size:13px;margin-top:10px">▼ Eng past</p>
        <div style="font-size:20px;font-weight:600">${oyNom(oylar[lo], oylar.length > 12)} — ${son(sr.q[lo])}</div>
      </div>`;
    }).join('');
  }

  //  `nisbat` — { nom, sur, mahraj }: masalan tushum ÷ savdo, %.
  //  `qoldiq` — jami o'rniga OXIRGI oy (qarz oyma-oy qo'shilmaydi).
  function jadval(el, oylar, seriyalar, nisbat) {
    const jami = (sr) => sr.qoldiq ? Number(sr.q[sr.q.length - 1]) || 0
      : sr.q.reduce((a, v) => a + (Number(v) || 0), 0);
    const fz = (a, b) => b ? (a / b * 100).toFixed(1).replace('.', ',') + '%' : '—';
    let h = `<div style="overflow-x:auto"><table><thead><tr><th>Ko'rsatkich</th>
      ${oylar.map((m) => `<th class="num">${oyNom(m, true)}</th>`).join('')}
      <th class="num">Jami</th></tr></thead><tbody>`;
    seriyalar.forEach((sr) => {
      h += `<tr><td><span style="display:inline-block;width:10px;height:10px;border-radius:2px;background:${sr.rang};margin-right:6px"></span>${esc(sr.nom)}</td>
        ${sr.q.map((v) => `<td class="num">${son(v)}</td>`).join('')}
        <td class="num"><b>${son(jami(sr))}</b>${sr.qoldiq ? '<div class="muted" style="font-size:11px">oxirgi oy</div>' : ''}</td></tr>`;
    });
    if (nisbat) {
      const a = seriyalar[nisbat.sur], b = seriyalar[nisbat.mahraj];
      h += `<tr><td>${esc(nisbat.nom)}</td>
        ${oylar.map((_, i) => `<td class="num">${fz(Number(a.q[i]), Number(b.q[i]))}</td>`).join('')}
        <td class="num"><b>${fz(jami(a), jami(b))}</b></td></tr>`;
    }
    el.innerHTML = h + '</tbody></table></div>';
  }

  window.Grafik = { chiz, kartalar, jadval, son, oyNom };
})();
