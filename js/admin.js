// Namenskugeln · Lohmarer Weihnachtsmarkt – Backoffice
(function () {
  'use strict';
  const { rpc } = window.KW_API;
  const I = window.KW_ICON;
  const $ = (s, el = document) => el.querySelector(s);
  const root = $('#root');

  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const eur = n => (+n || 0).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' });
  const hhmm = d => d ? new Date(d).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) : '–';
  const nr = n => n ? '#' + String(n).padStart(2, '0') : '–';
  const zno = z => 'Z' + z;
  // Nummer einer Bestellung: App-Bestellung #08, Zettel-Bestellung Z17
  const ono = o => o && o.slip ? zno(o.slip) : nr(o && o.number);
  const PAID_BY = { backoffice: 'manuell', zettel: 'Zettel', direkt: 'direkt', nachbestellt: 'Nachbestellung' };
  // Nachbestellung (nach dem Markt): Kontaktdaten zum Melden
  const isLate = o => o && o.paid_by === 'nachbestellt';
  const waNr = p => { let d = String(p || '').replace(/[^\d+]/g, ''); if (d.startsWith('+')) d = d.slice(1); else if (d.startsWith('00')) d = d.slice(2); else if (d.startsWith('0')) d = '49' + d.slice(1); return d; };
  const dayTime = d => new Date(d).toLocaleString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' });
  const contactHtml = (o, full = false) => {
    const c = o.contact; if (!c) return '';
    return `<div class="contact-line"><b>${esc(c.name || '–')}</b>${c.email ? `<a href="mailto:${esc(c.email)}?subject=${encodeURIComponent('Deine Namenskugel ' + ono(o))}">${I('mail')} ${esc(c.email)}</a>` : ''}${c.phone ? `<a href="tel:${esc(c.phone.replace(/[^\d+]/g, ''))}">${I('phone')} ${esc(c.phone)}</a><a href="https://wa.me/${esc(waNr(c.phone))}" target="_blank" rel="noopener">WhatsApp</a>` : ''}${c.note && full ? `<span class="contact-note">„${esc(c.note)}“</span>` : c.note ? `<span class="contact-note" title="${esc(c.note)}">„${esc(c.note.length > 70 ? c.note.slice(0, 68) + '…' : c.note)}“</span>` : ''}</div>`;
  };
  const orderNotes = o => ((S.data && S.data.notes) || []).filter(n => n.order_id === o.id);
  const msgChip = o => { const ns = orderNotes(o); if (!ns.length) return ''; const un = ns.filter(n => !n.seen).length;
    return ` <button class="stchip st-msg ${un ? 'unread' : ''}" data-msgs="${o.id}" title="${esc(ns[ns.length - 1].body)}">${I('pencil')} ${un ? `${un} neue Nachricht${un > 1 ? 'en' : ''}` : 'Nachricht'}</button>`; };
  // „Bitte melden“: Kunde sieht auf seiner Bestellseite, dass er sich melden soll
  const asked = o => !!(o && o.ask_contact_at);
  const answered = o => asked(o) && orderNotes(o).some(n => new Date(n.at) > new Date(o.ask_contact_at));
  const askOpen = o => ['unbezahlt', 'bezahlt', 'fertig'].includes(o.status);
  const askBtn = o => !askOpen(o) ? '' : asked(o)
    ? `<button class="btn small ask-btn on ${answered(o) ? 'ok' : ''}" data-ask="${o.id}" title="Kunde sieht „Bitte melde dich“. Klicken zum Ausschalten.">${I(answered(o) ? 'check' : 'bell')} ${answered(o) ? 'Hat sich gemeldet' : 'Melden angefragt'}</button>`
    : `<button class="btn secondary small ask-btn" data-ask="${o.id}" title="Kunde sieht auf seiner Bestellseite: Bitte melde dich bei mir">${I('bell')} Bitte melden</button>`;
  const collectChip = o => o.collect ? ` <span class="stchip st-collect">${I('wallet')} noch kassieren ${eur(o.total)}</span>` : '';
  const mins = ms => Math.round(ms / 60000);
  const ago = d => { const m = mins(Date.now() - new Date(d)); return m < 1 ? 'gerade eben' : m < 60 ? `vor ${m} Min.` : `vor ${Math.floor(m / 60)} Std. ${m % 60} Min.`; };
  const MOTIF_ICON = { herzen: 'heart', sterne: 'star', glanzsterne: 'sparkles', schneeflocken: 'snowflake', pfoten: 'paw' };
  const motifIco = k => `<span class="mot">${I(MOTIF_ICON[k] || 'star')}</span>`;
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { } },
    del(k) { try { localStorage.removeItem(k); } catch { } }
  };

  const S = {
    session: store.get('kw.admin', null),
    data: null,
    sel: new Set(),          // ausgewählte Kugel-IDs für die nächste Platte
    userTouchedSel: false,
    printer: 1,
    sound: store.get('kw.sound', true),
    seenPaid: null,          // IDs bezahlter Bestellungen (für Ton bei neuen)
    fresh: new Set(),        // frisch eingegangen (Markierung)
    lastOk: 0,
    showDone: false,
    showUnpaid: true,
    showLater: true,
    wake: false,
    busy: false
  };

  // ---------- Toast ----------
  let tt;
  function toast(m, err = false, undo = null) {
    const t = $('#toast'); t.textContent = m; t.classList.toggle('err', err); t.classList.add('show');
    if (undo) { const b = document.createElement('button'); b.className = 'toast-undo'; b.textContent = 'Rückgängig'; b.onclick = () => { t.classList.remove('show'); undo(); }; t.append(b); }
    clearTimeout(tt); tt = setTimeout(() => t.classList.remove('show'), undo ? 8000 : 3000);
  }
  function errMsg(e) {
    const c = (e && e.code) || '';
    if (c === 'offline') return 'Keine Verbindung zum Server.';
    if (c === 'wrong_password') return 'Passwort stimmt nicht.';
    if (c === 'too_many_attempts') return 'Zu viele Versuche – bitte 15 Minuten warten.';
    if (c === 'not_authorized') return 'Bitte neu anmelden.';
    if (c === 'too_short') return 'Mindestens 8 Zeichen.';
    if (c === 'no_items') return 'Diese Kugeln sind nicht mehr in der Warteschlange.';
    if (c === 'slip_taken') return 'Diese Zettel-Nummer ist schon eingetragen.';
    if (c === 'no_next_day') return 'Es gibt keinen weiteren Markttag (Einstellungen → Markttage).';
    if (c === 'bad_slip') return 'Zettel-Nummer ungültig (1–9999).';
    if (c.startsWith('bad_name')) return `Name ${c.split(':')[1] || ''} ist ungültig (nur Buchstaben, max. 16 Zeichen).`;
    return 'Fehler: ' + (e && e.message || 'unbekannt');
  }

  // ---------- Ton ----------
  let actx;
  function chime() {
    if (!S.sound) return;
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      const t = actx.currentTime;
      [880, 1318.5, 1760].forEach((f, i) => {
        const o = actx.createOscillator(), g = actx.createGain();
        o.type = 'sine'; o.frequency.value = f;
        g.gain.setValueAtTime(0, t + i * .12); g.gain.linearRampToValueAtTime(.18, t + i * .12 + .02);
        g.gain.exponentialRampToValueAtTime(.001, t + i * .12 + .6);
        o.connect(g).connect(actx.destination); o.start(t + i * .12); o.stop(t + i * .12 + .65);
      });
    } catch { }
  }

  // ---------- Dialoge ----------
  function dialog({ title, text = '', input = null, ok = 'OK', cancel = 'Abbrechen', danger = false }) {
    return new Promise(resolve => {
      const scrim = document.createElement('div'); scrim.className = 'modal-scrim dlg-scrim';
      const d = document.createElement('div'); d.className = 'dlg'; d.setAttribute('role', 'dialog');
      d.innerHTML = `<h3>${esc(title)}</h3>${text ? `<p>${text}</p>` : ''}
        ${input ? `<input class="input" id="dlgIn" type="${input.type || 'text'}" value="${esc(input.value || '')}" placeholder="${esc(input.placeholder || '')}" autocomplete="off">` : ''}
        <div class="acts">${cancel ? `<button class="btn secondary" data-a="0">${esc(cancel)}</button>` : ''}<button class="btn ${danger ? '' : 'pine'}" data-a="1">${esc(ok)}</button></div>`;
      document.body.append(scrim, d);
      requestAnimationFrame(() => { scrim.classList.add('show'); d.classList.add('show'); });
      const inp = $('#dlgIn', d);
      const done = v => { scrim.remove(); d.remove(); resolve(v); };
      d.querySelectorAll('[data-a]').forEach(b => b.onclick = () => done(b.dataset.a === '1' ? (inp ? inp.value : true) : null));
      scrim.onclick = () => done(null);
      d.onkeydown = e => { if (e.key === 'Enter') done(inp ? inp.value : true); if (e.key === 'Escape') done(null); };
      setTimeout(() => (inp || d.querySelector('[data-a="1"]')).focus(), 50);
    });
  }

  // ---------- Wartezeit-Rechner: wie lange dauert eine neue Bestellung mit 1–6 Kugeln? ----------
  async function openWaitCalc() {
    const n = Math.max(6, S.data.settings.max_per_plate || 4);
    let rows;
    try { rows = await Promise.all(Array.from({ length: n }, (_, k) => rpc('estimate', { p_count: k + 1 }))); }
    catch (e) { toast('Konnte die Zeiten nicht laden.', true); return; }
    const dur = m => m >= 60 ? `${Math.floor(m / 60)} Std. ${m % 60 ? (m % 60) + ' Min.' : ''}` : `${m} Min.`;
    const html = `<span class="wc-sub">Wenn jetzt jemand bestellt und bezahlt – inkl. aller Bestellungen davor.</span>
      <table class="wcalc"><thead><tr><th>Kugeln</th><th>Dauer</th><th>Abholbereit</th></tr></thead><tbody>${rows.map((r, k) => `<tr>
        <td><b>${k + 1}</b></td>
        ${r.too_late ? `<td colspan="2" class="late">${r.next_day ? `heute zu spät → ${esc(laterLbl({ pickup_from: r.next_open }))}` : 'heute nicht mehr machbar'}</td>`
          : `<td><b>ca. ${dur(r.minutes)}</b></td><td>gegen ${hhmm(r.eta)} Uhr</td>`}</tr>`).join('')}</tbody></table>`;
    dialog({ title: 'Wie lange dauert es?', text: html, ok: 'Schließen', cancel: null });
  }

  // ---------- Übersicht aller Markttage (nur lesen) ----------
  async function openDays() {
    let days;
    try { days = await rpc('admin_days', { p_session: S.session }); }
    catch (e) { toast('Konnte die Übersicht nicht laden.', true); return; }
    days = days || [];
    const dayName = d => new Date(d + 'T12:00:00').toLocaleDateString('de-DE', { weekday: 'long', day: '2-digit', month: '2-digit' });
    const sum = k => days.reduce((a, d) => a + (+d[k] || 0), 0);
    const motifs = d => Object.entries(d.motifs || {}).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${esc(label(k))} ${n}`).join(' · ');
    const html = `<span class="wc-sub">Bezahlte Bestellungen je Tag – mit dem Preis, der beim Bestellen galt.</span>
      ${days.length ? `<table class="wcalc"><thead><tr><th>Tag</th><th>Bestellungen</th><th>Kugeln</th><th>Umsatz</th></tr></thead><tbody>
        ${days.map(d => `<tr><td><b>${esc(dayName(d.day))}</b></td><td>${d.orders}</td><td>${d.items}</td><td><b>${eur(+d.revenue)}</b></td></tr>
          <tr class="sub"><td colspan="4">${d.online} online · ${d.paper} Papier-Zettel${d.manual ? ` · ${d.manual} von Hand` : ''} · ${d.picked} abgeholt${d.open ? ` · <b>${d.open} noch offen</b>` : ''}<br>${motifs(d)}</td></tr>`).join('')}
        ${days.length > 1 ? `<tr class="total"><td><b>Gesamt</b></td><td><b>${sum('orders')}</b></td><td><b>${sum('items')}</b></td><td><b>${eur(sum('revenue'))}</b></td></tr>` : ''}
      </tbody></table>` : '<p>Noch keine bezahlten Bestellungen.</p>'}`;
    dialog({ title: 'Übersicht Markttage', text: html, ok: 'Schließen', cancel: null });
  }

  // ---------- Hinweis für Kunden (erscheint oben auf der Bestellseite) ----------
  const NOTICE_PRESETS = [
    'Gerade ist sehr viel los – die Wartezeit ist länger als sonst. Danke für deine Geduld!',
    'Kurze Pause – in ca. 15 Minuten drucken wir weiter.',
    'Für heute sind nur noch wenige Druckplätze frei.'
  ];
  function openNotice() {
    const st = S.data.settings;
    let level = st.notice_level === 'info' ? 'info' : 'warn';
    const scrim = document.createElement('div'); scrim.className = 'modal-scrim dlg-scrim';
    const d = document.createElement('div'); d.className = 'dlg notice-dlg'; d.setAttribute('role', 'dialog');
    d.innerHTML = `<h3>Hinweis für Kunden</h3>
      <p>Erscheint sofort oben auf der Bestellseite – für alle, die gerade bestellen oder warten.</p>
      <textarea class="input" id="ntText" rows="3" maxlength="220" placeholder="z. B. Gerade ist viel los – die Wartezeit ist etwas länger.">${esc(st.notice || '')}</textarea>
      <div class="nt-count" id="ntCount"></div>
      <div class="nt-presets">${NOTICE_PRESETS.map((t, i) => `<button class="nt-chip" data-pre="${i}">${esc(t)}</button>`).join('')}</div>
      <div class="seg" role="radiogroup" aria-label="Art des Hinweises" style="margin-top:14px">
        <button role="radio" data-lv="warn" aria-checked="${level === 'warn'}">${I('alert')} Warnung</button>
        <button role="radio" data-lv="info" aria-checked="${level === 'info'}">${I('info')} Info</button></div>
      <div class="acts">${st.notice ? `<button class="btn secondary" data-a="off" style="margin-right:auto">Entfernen</button>` : ''}<button class="btn secondary" data-a="0">Abbrechen</button><button class="btn pine" data-a="1">Anzeigen</button></div>`;
    document.body.append(scrim, d);
    requestAnimationFrame(() => { scrim.classList.add('show'); d.classList.add('show'); });
    const ta = $('#ntText', d), cnt = $('#ntCount', d);
    const upd = () => { cnt.textContent = `${ta.value.length} / 220`; };
    ta.oninput = upd; upd();
    d.querySelectorAll('[data-pre]').forEach(b => b.onclick = () => { ta.value = NOTICE_PRESETS[+b.dataset.pre]; upd(); ta.focus(); });
    d.querySelectorAll('[data-lv]').forEach(b => b.onclick = () => { level = b.dataset.lv; d.querySelectorAll('[data-lv]').forEach(x => x.setAttribute('aria-checked', x === b)); });
    const close = () => { scrim.remove(); d.remove(); };
    scrim.onclick = close;
    d.onkeydown = e => { if (e.key === 'Escape') close(); };
    d.querySelectorAll('[data-a]').forEach(b => b.onclick = async () => {
      const a = b.dataset.a;
      if (a === '0') return close();
      const text = a === 'off' ? '' : ta.value.trim();
      if (a === '1' && !text) { ta.focus(); return; }
      if (await act('admin_update_settings', { p_patch: { notice: text, notice_level: level } }, text ? 'Hinweis wird angezeigt' : 'Hinweis entfernt')) close();
    });
    setTimeout(() => ta.focus(), 50);
  }

  // ---------- Login ----------
  function renderLogin(msg = '') {
    root.innerHTML = `<div class="login"><form class="login-card" id="lf">
      <img class="login-logo" src="img/mbg-logo.svg" alt="MBG Lohmar">
      <h1>Namenskugeln · Backoffice</h1>
      <p>Bitte mit dem Backoffice-Passwort anmelden.</p>
      <input class="input" id="pw" type="password" placeholder="Passwort" autocomplete="current-password" required>
      <button class="btn" type="submit" id="lb">Anmelden</button>
      <div class="err-line" id="le">${esc(msg)}</div>
    </form></div>`;
    $('#pw').focus();
    $('#lf').onsubmit = async e => {
      e.preventDefault();
      const b = $('#lb'); b.disabled = true; b.innerHTML = '<span class="spin"></span>';
      try {
        const tok = await rpc('admin_login', { p_password: $('#pw').value });
        S.session = tok; store.set('kw.admin', tok);
        start();
      } catch (er) { $('#le').textContent = errMsg(er); b.disabled = false; b.textContent = 'Anmelden'; }
    };
  }
  function logo() {
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="12" cy="14" r="7"/><circle cx="12" cy="4.6" r="1.6"/><path d="M12 6.2V7"/><path d="m12 11 .9 1.9 2 .2-1.5 1.4.4 2-1.8-1-1.8 1 .4-2-1.5-1.4 2-.2Z" fill="currentColor" stroke-width="1"/></svg>`;
  }

  // ---------- Daten ----------
  async function act(fn, args = {}, okMsg) {
    try {
      await rpc(fn, { p_session: S.session, ...args });
      if (okMsg) toast(okMsg);
      await load();
      return true;
    } catch (e) {
      if (e.code === 'not_authorized') return logout(true);
      toast(errMsg(e), true); return false;
    }
  }

  let loading = false;
  async function load() {
    if (loading) return; loading = true;
    try {
      const [d, notes] = await Promise.all([rpc('admin_state', { p_session: S.session }), rpc('admin_notes', { p_session: S.session }).catch(() => S.data && S.data.notes || [])]);
      d.notes = Array.isArray(notes) ? notes : [];
      const unseen = d.notes.filter(n => !n.seen).map(n => n.id);
      if (S.seenNotes && unseen.some(id => !S.seenNotes.has(id))) { chime(); toast('Neue Nachricht von einem Kunden', false, null); }
      S.seenNotes = new Set(unseen);
      const sig = JSON.stringify([d.orders, d.plates, d.settings, d.stats, d.wait_minutes, d.closing, d.notes]);
      const changed = sig !== S.sig; S.sig = sig;
      S.data = d; S.lastOk = Date.now();
      // neue bezahlte Bestellungen erkennen
      const paid = d.orders.filter(o => o.status === 'bezahlt').map(o => o.id);
      if (S.seenPaid) {
        const nw = paid.filter(id => !S.seenPaid.has(id));
        if (nw.length) { chime(); nw.forEach(id => S.fresh.add(id)); setTimeout(() => { nw.forEach(id => S.fresh.delete(id)); render(); }, 12000); }
      }
      S.seenPaid = new Set(paid);
      // Auswahl aufräumen
      const waitingIds = new Set(waiting().map(i => i.id));
      [...S.sel].forEach(id => { if (!waitingIds.has(id)) S.sel.delete(id); });
      if (!S.userTouchedSel || !S.sel.size) autoSelect();
      if (changed || !root.querySelector('.board')) render(); else tick();
    } catch (e) {
      if (e.code === 'not_authorized') return logout(true);
      tick();
    } finally { loading = false; }
  }

  function waiting() {
    if (!S.data) return [];
    const out = [];
    S.data.orders.filter(o => o.status === 'bezahlt').forEach(o => (o.items || []).forEach(i => { if (i.status === 'wartet') out.push({ ...i, order: o }); }));
    return out;
  }
  // heute abzuholen vs. erst am nächsten Markttag (pickup_later)
  const waitToday = () => waiting().filter(i => !i.order.pickup_later);
  const waitLater = () => waiting().filter(i => i.order.pickup_later);
  function autoSelect() {
    S.sel.clear(); S.userTouchedSel = false;
    const max = S.data ? S.data.settings.max_per_plate : 4;
    const t = waitToday();
    (t.length ? t : waitLater()).slice(0, max).forEach(i => S.sel.add(i.id));
  }
  // „So. ab 12:00“
  const wdShort = d => new Date(d).toLocaleDateString('de-DE', { weekday: 'short', timeZone: 'Europe/Berlin' }).replace('.', '') + '.';
  const laterLbl = o => o.pickup_from ? `${wdShort(o.pickup_from)} ab ${hhmm(o.pickup_from)}` : 'nächster Markttag';
  const plateMin = n => { const a = S.data.settings.plate_minutes || [19, 32, 45, 57]; return a[Math.min(Math.max(n, 1), a.length) - 1]; };

  async function logout(expired = false) {
    if (!expired && S.session) { try { await rpc('admin_logout', { p_session: S.session }); } catch { } }
    S.session = null; store.del('kw.admin'); S.data = null;
    renderLogin(expired ? 'Sitzung abgelaufen – bitte neu anmelden.' : '');
  }

  // ---------- Rendering ----------
  function render() {
    if (!S.session) return renderLogin();
    if (!S.data) { root.innerHTML = `<div class="login"><div class="login-card"><img class="login-logo" src="img/mbg-logo.svg" alt="MBG Lohmar"><p>Lade Bestellungen …</p></div></div>`; return; }
    const d = S.data, st = d.settings;
    const scrollY = window.scrollY;
    const unpaid = d.orders.filter(o => o.status === 'unbezahlt' || o.status === 'verfallen');
    const ready = d.orders.filter(o => o.status === 'fertig');
    const done = d.orders.filter(o => ['abgeholt', 'storniert'].includes(o.status)).sort((a, b) => new Date(b.picked_at || b.paid_at || b.created_at) - new Date(a.picked_at || a.paid_at || a.created_at));
    const w = waitToday(), wl = waitLater();
    const printing = d.plates.filter(p => p.status === 'druck');
    const stale = Date.now() - S.lastOk > 15000;
    document.title = (w.length ? `(${w.length}) ` : '') + 'Backoffice · Namenskugeln';
    const focusSearch = document.activeElement && document.activeElement.id === 'search' ? (document.activeElement.selectionStart ?? null) : null;

    root.innerHTML = `
    <header class="bar">
      <div class="title"><img class="bar-logo" src="img/mbg-logo.svg" alt="MBG Lohmar"><span>Namenskugeln <small>Backoffice</small></span></div>
      <button class="stat stat-btn" id="daysBtn" title="Übersicht aller Markttage (Umsatz, Kugeln, Bestellungen)"><small>Heute ${I('chevronRight')}</small><b>${d.stats.today_items} Kugeln · ${eur(d.stats.today_revenue)}</b></button>
      <button class="stat stat-btn" id="waitBtn" title="Wie lange dauert eine neue Bestellung? (1–6 Kugeln)"><small>Neue Wartezeit ${I('chevronRight')}</small><b>ca. ${d.wait_minutes} Min.</b></button>
      ${d.closing ? `<div class="stat"><small>Heute (bis ${hhmm(d.closing)} Uhr)</small><b class="${d.today_full ? 'danger' : ''}">${d.today_full ? (d.next_day ? 'voll – Neue für ' + wdShort(d.next_open) : 'ausgebucht') : 'noch frei'}</b></div>` : ''}
      <div class="spacer"></div>
      <button class="tbtn new-order" id="newBtn" title="Bestellung von Hand anlegen (z. B. vom Papier-Zettel)">${I('plus')} Bestellung</button>
      <div class="search"><span class="search-ico">${I('search')}</span><input id="search" type="search" placeholder="Nummer oder Name" autocomplete="off" value="${esc(S.q || '')}" aria-label="Bestellung suchen">${searchResults()}</div>
      <span class="live ${stale ? 'off' : ''}">${stale ? 'Keine Verbindung' : 'Live'}</span>
      ${(() => { const un = (d.notes || []).filter(n => !n.seen).length; return `<button class="tbtn ${un ? 'msg-on' : ''}" id="msgBtn" title="Nachrichten von Kunden">${I('bell')} Nachrichten${un ? ` <span class="msg-badge">${un}</span>` : ''}</button>`; })()}
      <button class="tbtn ${st.notice ? 'notice-on' : ''}" id="noticeBtn" title="Hinweis für Kunden auf der Bestellseite">${I(st.notice ? 'alert' : 'info')} ${st.notice ? 'Hinweis aktiv' : 'Hinweis'}</button>
      ${st.after_market ? `<button class="tbtn after-on" id="afterBtn" title="Nach dem Markt: Kunden können mit Kontaktdaten nachbestellen. Ausschalten in den Einstellungen.">${I('gift')} Nach dem Markt</button>` : ''}
      <button class="tbtn ${st.accepting ? 'on' : 'off'}" id="accBtn" title="Neue Bestellungen annehmen">${st.accepting ? 'Offen' : 'Pausiert'}</button>
      <div class="stepper" title="Zusätzliche Wartezeit für Kunden"><button id="exMinus" aria-label="5 Minuten weniger">−</button><span>${st.extra_minutes >= 0 ? '+' : ''}${st.extra_minutes} Min.</span><button id="exPlus" aria-label="5 Minuten mehr">+</button></div>
      <button class="tbtn icon" id="themeBtn" title="Hell / Dunkel umschalten">${I('moon')}</button>
      <button class="tbtn icon ${S.wake ? 'on' : ''}" id="wakeBtn" title="Bildschirm wach halten">${I('monitor')}</button>
      <button class="tbtn icon" id="sndBtn" title="Ton bei neuen Bestellungen">${I(S.sound ? 'bell' : 'bellOff')}</button>
      <button class="tbtn icon" id="setBtn" title="Einstellungen">${I('settings')}</button>
    </header>

    <main class="board">
      <section class="col">
        <div class="col-head"><h2>Warteschlange</h2><span class="count ${w.length ? 'red' : 'muted'}">${w.length}</span></div>
        ${w.length || wl.length ? plannerHtml(printing) : ''}
        ${queueHtml()}
        ${unpaid.length ? `
          <button class="sub-head ${S.showUnpaid ? 'open' : ''}" id="tglUnpaid">${I('chevronRight')} Nicht bezahlt / abgelaufen (${unpaid.length})</button>
          ${S.showUnpaid ? unpaid.map(o => unpaidHtml(o)).join('') : ''}` : ''}
      </section>

      <section class="col">
        <div class="col-head"><h2>Im Druck</h2><span class="count ${printing.length ? 'red' : 'muted'}">${printing.length}</span>
          <span class="gen-links"><a class="tbtn gen-link" href="generator/" target="kugelwerk-generator" title="3D-Generator öffnen – Namen selbst eintippen">${I('download')} 3D-Generator</a><a class="tbtn gen-link" href="laser/" target="kugelwerk-laser" title="Laser-Generator öffnen – Namen selbst eintippen">${I('download')} Laser</a></span></div>
        ${printersHtml(printing)}
      </section>

      <section class="col col-ready">
        <div class="col-head"><h2>Abholbereit</h2><span class="count ${ready.length ? 'pine' : 'muted'}">${ready.length}</span></div>
        ${ready.length ? ready.map(o => readyHtml(o)).join('') : `<div class="empty">Noch nichts fertig.</div>`}
        ${done.length ? `<button class="sub-head ${S.showDone ? 'open' : ''}" id="tglDone">${I('chevronRight')} Erledigt (${done.length})</button>
          ${S.showDone ? done.map(o => `<div class="done-row"><span class="no">${ono(o)}</span><span class="nm">${esc((o.items || []).map(i => i.name).join(', '))}</span><span class="stchip st-${o.status}">${o.status === 'storniert' ? 'storniert' : isLate(o) ? 'übergeben ' + dayTime(o.picked_at) : 'abgeholt ' + hhmm(o.picked_at)}</span><button class="btn secondary small" data-open="${o.id}">Details</button></div>`).join('') : ''}` : ''}
      </section>
    </main>`;
    window.scrollTo(0, scrollY);
    bind();
    if (focusSearch != null) { const si = $('#search'); si.focus(); si.setSelectionRange(focusSearch, focusSearch); }
  }

  function searchResults() {
    const q = (S.q || '').trim().toLowerCase().replace(/^#/, '');
    if (!q) return '';
    const zq = q.match(/^z\s*-?\s*(\d+)$/);
    const hits = S.data.orders.filter(o => zq ? o.slip === parseInt(zq[1], 10)
      : (o.number && String(o.number) === String(parseInt(q, 10))) || (o.slip && String(o.slip) === String(parseInt(q, 10))) || (o.items || []).some(i => i.name.toLowerCase().includes(q))
      || (o.contact && [o.contact.name, o.contact.email, o.contact.phone].some(v => v && v.toLowerCase().includes(q)))).slice(0, 8);
    return `<div class="search-pop">${hits.length ? hits.map(o => `<button class="hit" data-open="${o.id}"><span class="no">${ono(o)}</span><span class="nm">${esc((o.items || []).map(i => i.name).join(', '))}</span><span class="stchip st-${o.status}">${STATUS[o.status] || o.status}</span></button>`).join('') : '<div class="hit none">Nichts gefunden</div>'}</div>`;
  }

  function tick() {
    if (!S.data || !root.querySelector('.board')) return render();
    const stale = Date.now() - S.lastOk > 15000;
    const lv = root.querySelector('.live'); if (lv) { lv.classList.toggle('off', stale); lv.textContent = stale ? 'Keine Verbindung' : 'Live'; }
    root.querySelectorAll('.pcard[data-plate]').forEach(c => {
      const pl = S.data.plates.find(p => p.id === c.dataset.plate); if (!pl) return;
      const start = new Date(pl.started_at).getTime(), dur = pl.minutes * 60000, left = start + dur - Date.now(), over = left < 0;
      const bar = c.querySelector('.pbar i'); if (bar) bar.style.width = Math.min(100, Math.max(0, (Date.now() - start) / dur * 100)).toFixed(1) + '%';
      const t = c.querySelector('.ptime'); if (t) t.textContent = over ? `+${mins(-left)} Min.` : `noch ${Math.max(1, mins(left))} Min.`;
      const tag = c.querySelector('.ptag'); if (tag) { tag.classList.toggle('over', over); tag.textContent = over ? 'Zeit um – fertig?' : 'druckt'; }
    });
    root.querySelectorAll('[data-ago]').forEach(el => el.textContent = ago(el.dataset.ago));
    root.querySelectorAll('[data-expires]').forEach(el => { const l = S.data.settings.unpaid_ttl_min - mins(Date.now() - new Date(el.dataset.expires)); el.textContent = `verfällt in ${Math.max(0, l)} Min.`; });
  }

  function plannerHtml(printing) {
    const st = S.data.settings;
    const n = S.sel.size;
    const busy = new Set(printing.map(p => p.printer));
    const free = []; for (let i = 1; i <= st.printers; i++) if (!busy.has(i)) free.push(i);
    if (!free.includes(S.printer)) S.printer = free[0] || 1;
    const end = new Date(Date.now() + plateMin(n || 1) * 60000);
    return `<div class="planner">
      <div class="txt"><b>${n ? `Nächste Platte: ${n} ${n === 1 ? 'Kugel' : 'Kugeln'}` : 'Kugeln auswählen'}</b>
        <small>${n ? `ca. ${plateMin(n)} Min. · fertig gegen ${hhmm(end)} Uhr` : 'Tippe unten auf die Kugeln für die nächste Platte.'}${free.length ? '' : ' · startbar, sobald ein Drucker frei ist'}</small></div>
      ${st.printers > 1 ? `<select id="prSel" aria-label="Drucker">${Array.from({ length: st.printers }, (_, k) => k + 1).map(i => `<option value="${i}" ${i === S.printer ? 'selected' : ''}>Drucker ${i}${busy.has(i) ? ' (belegt)' : ''}</option>`).join('')}</select>` : ''}
      <button class="btn" id="startBtn" ${n && free.length ? '' : 'disabled'}>${I('printer')} ${free.length ? 'Druck starten' : 'Drucker belegt'}</button>
    </div>`;
  }

  function queueHtml() {
    const all = S.data.orders.filter(o => o.status === 'bezahlt' && (o.items || []).some(i => i.status === 'wartet'));
    const today = all.filter(o => !o.pickup_later), later = all.filter(o => o.pickup_later);
    const nLater = later.reduce((a, o) => a + o.items.filter(i => i.status === 'wartet').length, 0);
    return (today.length ? today.map(queueCard).join('') : `<div class="empty">Keine wartenden Kugeln${later.length ? ' für heute' : ''}. Neue Bestellungen erscheinen hier automatisch – mit Ton.</div>`)
      + (later.length ? `<button class="sub-head later-head ${S.showLater ? 'open' : ''}" id="tglLater">${I('chevronRight')} Für später · Abholung ${esc(laterLbl(later[0]))} (${nLater} ${nLater === 1 ? 'Kugel' : 'Kugeln'})</button>
        ${S.showLater ? `<p class="later-hint">Hinten angestellt – zählen nicht zur heutigen Wartezeit. Erst die Bestellungen für heute drucken, diese dann, wenn Zeit ist. Am Abholtag rücken sie automatisch nach vorne.</p>` + later.map(queueCard).join('') : ''}` : '');
  }
  function queueCard(o) {
    return `<article class="ocard ${S.fresh.has(o.id) ? 'new' : ''} ${o.pickup_later ? 'later' : ''}">
      <div class="ohead">${o.items.some(i => i.status === 'wartet') ? `<button class="ono ono-sel ${o.items.filter(i => i.status === 'wartet').every(i => S.sel.has(i.id)) ? 'on' : ''}" data-selall="${o.id}" title="Ganze Bestellung für die Platte auswählen">${ono(o)}</button>` : `<span class="ono">${ono(o)}</span>`}
        <div class="ometa">${isLate(o) ? `<b>nachbestellt ${dayTime(o.paid_at)}</b>${msgChip(o)} · ${o.item_count} ${o.item_count === 1 ? 'Kugel' : 'Kugeln'} · freiwillig${contactHtml(o)}</div>` : `<b>${o.collect ? 'bestellt' : 'bezahlt'} ${hhmm(o.paid_at)}</b>${collectChip(o)}${msgChip(o)} · ${o.item_count} ${o.item_count === 1 ? 'Kugel' : 'Kugeln'} · ${eur(o.total)}<br>${o.pickup_later ? `<span class="stchip st-later">Abholung ${esc(laterLbl(o))}</span>` : `Kunde sieht: fertig ca. ${hhmm(o.eta)}`}${o.paid_by === 'backoffice' ? ' · manuell angelegt/bezahlt' : o.paid_by === 'zettel' ? ' · Papier-Zettel' : ''}</div>`}
        <div class="ohead-btns">${askBtn(o)}<button class="btn secondary small" data-open="${o.id}" title="Alle Möglichkeiten zu dieser Bestellung">Details</button></div>
      </div>
      <div class="items">${o.items.map(i => i.status === 'wartet' ? `
        <div class="irow ${S.sel.has(i.id) ? 'sel' : ''}" data-sel="${i.id}">
          <span class="chk">${S.sel.has(i.id) ? I('check') : ''}</span>
          ${motifIco(i.variant)}
          <span class="nm">${esc(i.name)}</span>
          <button class="mini-btn" data-copy="${esc(i.name)}" title="Name kopieren (für Bambu Studio)">${I('copy')}</button>
          <span class="vchip">${esc(label(i.variant))}</span>
          <button class="mini-btn" data-edit="${i.id}" title="Name korrigieren">${I('pencil')}</button>
        </div>` : `
        <div class="irow static"><span class="chk" style="opacity:.3"></span>${motifIco(i.variant)}<span class="nm" style="opacity:.5">${esc(i.name)}</span><span class="st">${i.status === 'druck' ? 'im Druck' : 'fertig'}</span></div>`).join('')}
      </div></article>`;
  }

  function printersHtml(printing) {
    const st = S.data.settings;
    const out = [];
    for (let p = 1; p <= st.printers; p++) {
      const plate = printing.find(x => x.printer === p) || null;
      const label = st.printers > 1 ? `Drucker ${p}` : 'Drucker';
      if (!plate) { out.push(`<div class="pcard idle"><div class="ptop"><b>${label}</b><span class="ptag idle">frei</span></div><div style="color:var(--ink-3);font-size:14px">Wähle links Kugeln aus und starte den Druck.</div><div class="pactions"><button class="btn secondary small" data-own="${p}" title="Drucker ist belegt, aber ohne Bestellung (z. B. Testdruck) – zählt für die Wartezeit mit">${I('clock')} Eigener Druck läuft</button></div></div>`); continue; }
      out.push(plateHtml(plate, label));
    }
    // Platten auf Druckern, die es nicht mehr gibt
    printing.filter(x => x.printer > st.printers).forEach(pl => out.push(plateHtml(pl, `Drucker ${pl.printer}`)));
    return out.join('');
  }

  function plateHtml(pl, label) {
    const items = [];
    S.data.orders.forEach(o => (o.items || []).forEach(i => { if (i.plate_id === pl.id) items.push({ ...i, order: o }); }));
    const start = new Date(pl.started_at).getTime(), dur = pl.minutes * 60000;
    const left = start + dur - Date.now();
    const pct = Math.min(100, Math.max(0, (Date.now() - start) / dur * 100));
    const over = left < 0;
    return `<div class="pcard" data-plate="${pl.id}">
      <div class="ptop"><b>${label}</b><span class="ptag ${over ? 'over' : ''}">${over ? 'Zeit um – fertig?' : 'druckt'}</span>
        <span class="ptime num">${over ? `+${mins(-left)} Min.` : `noch ${Math.max(1, mins(left))} Min.`}</span></div>
      <div class="pbar"><i style="width:${pct.toFixed(1)}%"></i></div>
      ${items.length ? '' : `<div class="own-note">${esc(pl.note || 'Eigener Druck')} · ohne Bestellung</div>`}
      <div class="plist">${items.map(i => `<div><span class="no">${ono(i.order)}</span><span class="nm">${esc(i.name)}</span><span class="vchip">${esc(label2(i.variant))}</span><button class="mini-btn" data-copy="${esc(i.name)}" title="Name kopieren">${I('copy')}</button></div>`).join('')}</div>
      <div class="pactions">
        ${items.length ? `<a class="btn secondary" href="${genLink(label, items)}" target="kugelwerk-generator" title="Fertige 3MF-Datei für Bambu Studio erzeugen">${I('download')} 3D-Datei</a>
        <a class="btn secondary" href="${genLink(label, items, 'laser')}" target="kugelwerk-laser" title="SVG-Datei für den Laser (LightBurn) erzeugen">${I('download')} Laser</a>` : ''}
        <button class="btn pine" data-finish="${pl.id}">${I('check')} Druck fertig</button>
        <button class="btn secondary" data-time="${pl.id}" title="Restzeit anpassen">${I('clock')} Zeit ändern</button>
        <button class="btn secondary" data-abort="${pl.id}" title="Abbrechen – Kugeln zurück in die Warteschlange">${I('undo')}</button>
      </div>
    </div>`;
  }

  // Link zum 3D-Generator (generator/) mit den Kugeln dieser Platte
  function genLink(titel, items, ordner = 'generator') {
    const kugeln = items.map(i => ({ nr: ono(i.order), name: i.name, motiv: i.variant }));
    return `${ordner}/?titel=${encodeURIComponent(titel)}&kugeln=${encodeURIComponent(JSON.stringify(kugeln))}`;
  }

  function readyHtml(o) {
    if (isLate(o)) return `<article class="ocard"><div class="rcard">
      <span class="ono">${ono(o)}</span>
      <div class="names"><b>${esc((o.items || []).map(i => i.name).join(', '))}</b><small><span class="stchip st-fertig">fertig</span> <span class="stchip st-later">Nachbestellung</span>${msgChip(o)} seit ${dayTime(o.ready_at)} · melden &amp; Übergabe absprechen</small>${contactHtml(o)}</div>
      <div class="ractions">${askBtn(o)}<button class="btn secondary small" data-open="${o.id}">Details</button>
      <button class="btn pine small" data-pick="${o.id}">${I('check')} Übergeben</button></div>
    </div></article>`;
    return `<article class="ocard"><div class="rcard">
      <span class="ono">${ono(o)}</span>
      <div class="names"><b>${esc((o.items || []).map(i => i.name).join(', '))}</b><small><span class="stchip st-fertig">abholbereit</span>${collectChip(o)}${msgChip(o)}${o.pickup_later ? ` <span class="stchip st-later">holt ${esc(laterLbl(o))} ab</span>` : ''} seit ${hhmm(o.ready_at)} · ${eur(o.total)} · ${o.slip ? 'Abholschein ' + ono(o) + ' zeigen lassen' : 'Handy-Bestellseite zeigen lassen'}</small></div>
      <div class="ractions">${askBtn(o)}<button class="btn secondary small" data-open="${o.id}">Details</button>
      <button class="btn pine small" data-pick="${o.id}">${I('check')} ${o.collect ? 'Kassiert &amp; abgeholt' : 'Als abgeholt markieren'}</button></div>
    </div></article>`;
  }

  function unpaidHtml(o) {
    const left = S.data.settings.unpaid_ttl_min - mins(Date.now() - new Date(o.created_at));
    return `<article class="ocard" style="opacity:.88"><div class="rcard">
      <div class="names"><b class="plain">${esc((o.items || []).map(i => i.name).join(', '))}</b><small>${eur(o.total)} · vorgemerkt <span data-ago="${o.created_at}">${ago(o.created_at)}</span> · ${o.status === 'verfallen' ? '<span class="stchip st-verfallen">abgelaufen</span>' : `<span data-expires="${o.created_at}">verfällt in ${Math.max(0, left)} Min.</span>`}</small></div>
      <div class="ractions"><button class="btn secondary small" data-open="${o.id}">Details</button>
      <button class="btn secondary small" data-paid="${o.id}" title="Wenn der Kunde den Code nicht scannen kann">Als bezahlt markieren</button></div>
    </div></article>`;
  }

  const STATUS = { unbezahlt: 'nicht bezahlt', verfallen: 'abgelaufen', bezahlt: 'in Warteschlange', fertig: 'abholbereit', abgeholt: 'abgeholt', storniert: 'storniert' };
  const label = k => { const v = (S.data.settings.variants || []).find(v => v.key === k); return v ? v.label : k; };
  const label2 = label;

  // ---------- Events ----------
  function bind() {
    const on = (sel, fn) => root.querySelectorAll(sel).forEach(el => el.onclick = e => { e.stopPropagation(); fn(el, e); });
    on('#accBtn', () => act('admin_update_settings', { p_patch: { accepting: !S.data.settings.accepting } }, S.data.settings.accepting ? 'Bestellungen pausiert' : 'Bestellungen wieder offen'));
    on('#exPlus', () => act('admin_update_settings', { p_patch: { extra_minutes: S.data.settings.extra_minutes + 5 } }));
    on('#exMinus', () => act('admin_update_settings', { p_patch: { extra_minutes: Math.max(-60, S.data.settings.extra_minutes - 5) } }));
    on('#sndBtn', () => { S.sound = !S.sound; store.set('kw.sound', S.sound); if (S.sound) chime(); render(); });
    on('#setBtn', openSettings);
    on('#noticeBtn', openNotice);
    on('#afterBtn', openSettings);
    on('#msgBtn', openMessages);
    on('[data-msgs]', el => openOrder(el.dataset.msgs));
    on('[data-ask]', el => toggleAsk(el.dataset.ask));
    on('#waitBtn', openWaitCalc);
    on('#daysBtn', openDays);
    on('[data-selall]', el => {
      const o = S.data.orders.find(x => x.id === el.dataset.selall); if (!o) return;
      const ids = o.items.filter(i => i.status === 'wartet').map(i => i.id);
      if (!ids.length) return;
      const max = S.data.settings.max_per_plate || 4;
      if (!S.userTouchedSel) S.sel.clear();                    // automatische Auswahl ersetzen: nur diese Bestellung
      if (ids.some(id => S.sel.has(id))) ids.forEach(id => S.sel.delete(id));   // schon (teilweise) gewählt -> alle abwählen
      else {
        const platz = Math.max(0, max - S.sel.size), neu = ids.slice(0, platz);
        neu.forEach(id => S.sel.add(id));
        if (neu.length < ids.length) toast(neu.length ? `Nur ${neu.length} von ${ids.length} passen noch auf die Platte (max. ${max}). Nochmal tippen = abwählen.` : `Platte ist voll (max. ${max}). Erst andere abwählen.`, true);
      }
      S.userTouchedSel = true; render();
    });
    on('#newBtn', () => openNewOrder());
    on('#tglDone', () => { S.showDone = !S.showDone; render(); });
    on('#tglLater', () => { S.showLater = !S.showLater; render(); });
    on('#tglUnpaid', () => { S.showUnpaid = !S.showUnpaid; render(); });
    on('[data-sel]', el => {
      const id = el.dataset.sel;
      const max = S.data.settings.max_per_plate;
      if (S.sel.has(id)) S.sel.delete(id);
      else { if (S.sel.size >= max) { toast(`Maximal ${max} Kugeln pro Platte.`, true); return; } S.sel.add(id); }
      S.userTouchedSel = true; render();
    });
    const prSel = $('#prSel'); if (prSel) prSel.onchange = () => { S.printer = +prSel.value; };
    on('#startBtn', async el => {
      if (S.busy) return; S.busy = true; el.disabled = true;
      const ids = [...S.sel];
      const ok = await act('admin_start_plate', { p_item_ids: ids, p_printer: S.printer }, `Druck gestartet (${ids.length} ${ids.length === 1 ? 'Kugel' : 'Kugeln'})`);
      if (ok) autoSelect();
      S.busy = false; render();
    });
    on('[data-own]', async el => {
      const v = await dialog({ title: `Eigener Druck auf Drucker ${el.dataset.own}`, text: 'Der Drucker druckt etwas ohne Bestellung (z. B. Testdruck). Wie viele Minuten läuft er noch? Er zählt dann als belegt – die Wartezeiten passen sich an.', input: { type: 'number', value: 25 }, ok: 'Starten' });
      if (v != null && +v > 0) act('admin_start_own_plate', { p_printer: +el.dataset.own, p_minutes: Math.round(+v), p_note: 'Eigener Druck' }, `Drucker ${el.dataset.own}: eigener Druck, noch ${Math.round(+v)} Min.`);
    });
    on('[data-finish]', async el => {
      const id = el.dataset.finish;
      const own = !S.data.orders.some(o => (o.items || []).some(i => i.plate_id === id));
      if (own) { act('admin_finish_plate', { p_plate: id }, 'Drucker wieder frei'); return; }
      if (await act('admin_finish_plate', { p_plate: id })) toast('Platte fertig – Kunden sehen „Abholbereit“', false, () => act('admin_reopen_plate', { p_plate: id }, 'Zurück im Druck'));
    });
    on('[data-copy]', async el => {
      try { await navigator.clipboard.writeText(el.dataset.copy); toast(`„${el.dataset.copy}“ kopiert`); }
      catch { const r = document.createRange(); const n = el.previousElementSibling; r.selectNodeContents(n); getSelection().removeAllRanges(); getSelection().addRange(r); toast('Markiert – mit ⌘C kopieren'); }
    });
    on('#wakeBtn', toggleWake);
    on('[data-open]', el => { S.q = ''; openOrder(el.dataset.open); });
    const si = $('#search');
    if (si) {
      si.oninput = () => { S.q = si.value; const box = si.parentElement; const old = box.querySelector('.search-pop'); if (old) old.remove(); box.insertAdjacentHTML('beforeend', searchResults()); box.querySelectorAll('[data-open]').forEach(b => b.onclick = () => { S.q = ''; si.value = ''; b.closest('.search-pop').remove(); openOrder(b.dataset.open); }); };
      si.onkeydown = e => { if (e.key === 'Enter') { const f = si.parentElement.querySelector('[data-open]'); if (f) f.click(); } if (e.key === 'Escape') { si.value = ''; si.oninput(); si.blur(); } };
    }
    on('#themeBtn', () => {
      const t = getTheme(), dark = t === 'dark' || (t === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
      setTheme(dark ? 'light' : 'dark'); toast(dark ? 'Helles Design' : 'Dunkles Design');
    });
    on('[data-abort]', async el => {
      if (await dialog({ title: 'Druck abbrechen?', text: 'Die Kugeln kommen zurück in die Warteschlange.', ok: 'Abbrechen & zurücklegen', cancel: 'Weiter drucken', danger: true }))
        act('admin_cancel_plate', { p_plate: el.dataset.abort }, 'Zurück in der Warteschlange');
    });
    on('[data-time]', async el => {
      const pl = S.data.plates.find(p => p.id === el.dataset.time);
      // Restzeit eingeben (wie am Drucker angezeigt) – daraus wird die Gesamtdauer berechnet
      const elapsed = Math.max(0, (Date.now() - new Date(pl.started_at).getTime()) / 60000);
      const restNow = Math.max(1, Math.round(pl.minutes - elapsed));
      const v = await dialog({ title: 'Wie lange druckt sie noch?', text: `Restzeit in Minuten – so wie sie am Drucker steht. Läuft seit ${Math.round(elapsed)} Min. Die Abholzeiten der Kunden passen sich automatisch an.`, input: { type: 'number', value: restNow }, ok: 'Speichern' });
      if (v != null && v !== '' && +v >= 0) act('admin_set_plate_minutes', { p_plate: pl.id, p_minutes: Math.max(1, Math.round(elapsed + +v)) }, `Noch ${Math.round(+v)} Min. gespeichert`);
    });
    on('[data-pick]', async el => {
      const id = el.dataset.pick, o = S.data.orders.find(x => x.id === id);
      if (o && o.collect) return pickCollect(o);
      if (await act('admin_set_order_status', { p_order: id, p_status: 'abgeholt' })) toast('Als abgeholt markiert', false, () => act('admin_set_order_status', { p_order: id, p_status: 'zurueck' }, 'Rückgängig gemacht'));
    });
    on('[data-undo]', el => act('admin_set_order_status', { p_order: el.dataset.undo, p_status: 'zurueck' }, 'Rückgängig gemacht'));
    on('[data-paid]', async el => {
      if (await dialog({ title: 'Als bezahlt markieren?', text: 'Nur wenn an der Kasse wirklich bezahlt wurde. Die Bestellung bekommt dann eine Nummer und kommt in die Warteschlange.', ok: 'Ja, bezahlt' }))
        act('admin_set_order_status', { p_order: el.dataset.paid, p_status: 'bezahlt' }, 'Als bezahlt markiert');
    });
    on('[data-cancel]', async el => {
      if (await dialog({ title: 'Bestellung stornieren?', text: 'Sie verschwindet aus der Warteschlange. Unter „Erledigt“ kannst du das rückgängig machen.', ok: 'Stornieren', danger: true }))
        act('admin_set_order_status', { p_order: el.dataset.cancel, p_status: 'storniert' }, 'Storniert');
    });
    on('[data-edit]', el => editItem(el.dataset.edit));
  }

  // Direkt-Bestellung: erst kassieren, dann als abgeholt markieren
  async function pickCollect(o) {
    if (!await dialog({ title: `${eur(o.total)} kassiert?`, text: `${ono(o)} hat direkt bestellt und zahlt jetzt bei der Abholung: ${eur(o.total)} (${o.item_count} ${o.item_count === 1 ? 'Kugel' : 'Kugeln'}).`, ok: 'Ja, kassiert & abgeholt' })) return;
    if (!await act('admin_set_collect', { p_order: o.id, p_collect: false })) return;
    if (await act('admin_set_order_status', { p_order: o.id, p_status: 'abgeholt' }))
      toast(`${ono(o)}: kassiert & abgeholt`, false, async () => { await act('admin_set_order_status', { p_order: o.id, p_status: 'zurueck' }); act('admin_set_collect', { p_order: o.id, p_collect: true }, 'Rückgängig gemacht'); });
  }

  // ---------- Nachrichtenzentrale: Nachrichten von Kunden ----------
  async function markSeen(ids) {
    if (!ids.length) return;
    try { await rpc('admin_notes_seen', { p_session: S.session, p_ids: ids }); } catch (e) { return; }
    (S.data.notes || []).forEach(n => { if (ids.includes(n.id)) n.seen = true; });
    S.seenNotes = new Set((S.data.notes || []).filter(n => !n.seen).map(n => n.id));
    S.sig = ''; render();
  }
  function openMessages() {
    const notes = S.data.notes || [];
    const scrim = document.createElement('div'); scrim.className = 'modal-scrim';
    const dr = document.createElement('aside'); dr.className = 'drawer'; dr.setAttribute('role', 'dialog');
    const nrOf = n => n.slip ? 'Z' + n.slip : n.number ? '#' + n.number : '–';
    dr.innerHTML = `<div class="drawer-head"><h2>Nachrichten</h2><button class="tbtn icon" data-x>${I('x')}</button></div>
      <div class="drawer-body">
        ${notes.length ? `<p class="od-none" style="margin:0 0 10px">Von Kunden über ihre Bestellseite. Tippen öffnet die Bestellung.</p>
        <div class="msg-list">${notes.map(n => `<button class="msg-row ${n.seen ? '' : 'unread'}" data-go="${n.order_id}">
            <span class="ono">${nrOf(n)}</span>
            <span class="msg-txt"><b>${esc(n.names || '')}</b><span>${esc(n.body)}</span><small>${hhmm(n.at)} Uhr · ${STATUS[n.status] || n.status}${n.seen ? '' : ' · neu'}</small></span></button>`).join('')}</div>
        ${notes.some(n => !n.seen) ? `<button class="btn secondary" id="allSeen" style="margin-top:12px">${I('check')} Alle als gelesen markieren</button>` : ''}`
        : '<p class="od-none">Noch keine Nachrichten. Kunden können auf ihrer Bestellseite eine Nachricht an den Stand schicken – sie erscheint dann hier.</p>'}
      </div>`;
    document.body.append(scrim, dr);
    requestAnimationFrame(() => { scrim.classList.add('show'); dr.classList.add('show'); });
    const close = () => { scrim.classList.remove('show'); dr.classList.remove('show'); setTimeout(() => { scrim.remove(); dr.remove(); }, 350); };
    scrim.onclick = close; $('[data-x]', dr).onclick = close;
    dr.onkeydown = e => { if (e.key === 'Escape') close(); };
    dr.querySelectorAll('[data-go]').forEach(b => b.onclick = () => {
      const id = b.dataset.go; close();
      if (S.data.orders.some(o => o.id === id)) openOrder(id);
      else { toast('Bestellung ist nicht mehr in der Liste (schon länger erledigt).', true); markSeen(notes.filter(n => n.order_id === id && !n.seen).map(n => n.id)); }
    });
    const all = $('#allSeen', dr); if (all) all.onclick = () => { close(); markSeen(notes.filter(n => !n.seen).map(n => n.id)); };
  }

  async function toggleAsk(id) {
    const o = S.data.orders.find(x => x.id === id); if (!o) return;
    const on = !asked(o);
    await act('admin_set_ask_contact', { p_order: o.id, p_on: on }, on ? `${ono(o)}: Kunde sieht jetzt „Bitte melde dich“` : `${ono(o)}: „Bitte melden“ aus`);
  }

  // ---------- Bestellung: Details & alle Möglichkeiten ----------
  function openOrder(id) {
    const o = S.data.orders.find(x => x.id === id);
    if (!o) return toast('Bestellung nicht mehr in der Liste.', true);
    const scrim = document.createElement('div'); scrim.className = 'modal-scrim';
    const dr = document.createElement('aside'); dr.className = 'drawer'; dr.setAttribute('role', 'dialog');
    const ist = i => i.status === 'wartet' ? 'wartet' : i.status === 'druck' ? 'im Druck' : 'fertig';
    const A = [];   // [Beschriftung, Aktion, Art, Rückfrage]
    if (o.status === 'unbezahlt' || o.status === 'verfallen') A.push(['Als bezahlt markieren', 'bezahlt', 'pine', 'Nur wenn an der Kasse wirklich bezahlt wurde. Die Bestellung bekommt eine Nummer und kommt in die Warteschlange.']);
    if (o.status === 'bezahlt') A.push(['Als abholbereit markieren (ohne Druck)', 'fertig', 'secondary', 'Alle Kugeln dieser Bestellung gelten dann als fertig.']);
    if (o.collect && o.status !== 'storniert') A.push([`Als kassiert markieren (${eur(o.total)})`, 'kassiert', 'pine', 'Nur wenn der Kunde wirklich bezahlt hat.']);
    if (!o.collect && o.paid_by === 'direkt' && ['bezahlt', 'fertig'].includes(o.status)) A.push(['Doch noch nicht kassiert', 'unkassiert', 'secondary']);
    if (o.status === 'fertig') { A.push([o.collect ? `Kassiert & abgeholt (${eur(o.total)})` : isLate(o) ? 'Übergeben' : 'Als abgeholt markieren', 'abgeholt', 'pine']); A.push(['Zurück in die Warteschlange (nochmal drucken)', 'nachdrucken', 'secondary', 'Alle Kugeln dieser Bestellung kommen wieder in die Warteschlange.']); }
    if (o.status === 'abgeholt') A.push(['Zurück zu „Abholbereit“', 'zurueck', 'secondary']);
    if (o.status === 'storniert') A.push(['Wiederherstellen', 'zurueck', 'pine']);
    if (['unbezahlt', 'verfallen', 'bezahlt', 'fertig'].includes(o.status)) A.push(['Bestellung stornieren', 'storniert', 'danger-btn', 'Die Bestellung verschwindet aus den Listen. Unter „Erledigt“ kannst du sie wiederherstellen.']);
    dr.innerHTML = `
      <div class="drawer-head"><h2>${o.number || o.slip ? 'Bestellung ' + ono(o) : 'Bestellung (noch ohne Nummer)'}</h2><button class="tbtn icon" data-x>${I('x')}</button></div>
      <div class="drawer-body">
        <div class="od-status"><span class="stchip big st-${o.status}">${STATUS[o.status] || o.status}</span><b class="num">${eur(o.total)}</b></div>
        <div class="od-times">
          <div><small>${isLate(o) ? 'Nachbestellt' : 'Vorgemerkt'}</small><b>${isLate(o) ? dayTime(o.created_at) : hhmm(o.created_at)}</b></div>
          <div><small>Bezahlt</small><b>${o.paid_at ? hhmm(o.paid_at) + (PAID_BY[o.paid_by] ? ` (${PAID_BY[o.paid_by]})` : '') : '–'}</b></div>
          <div><small>${o.status === 'fertig' || o.status === 'abgeholt' ? 'Fertig' : 'Kunde sieht'}</small><b>${o.ready_at ? hhmm(o.ready_at) : o.eta ? 'ca. ' + hhmm(o.eta) : '–'}</b></div>
          <div><small>Abgeholt</small><b>${o.picked_at ? hhmm(o.picked_at) : '–'}</b></div>
        </div>
        ${!isLate(o) && ['unbezahlt', 'bezahlt', 'fertig'].includes(o.status) && (o.pickup_later || hasLaterDay()) ? `<div class="od-pickup">${I('gift')}<span>${o.pickup_later ? `Abholung <b>${esc(laterLbl(o))}</b>` : 'Abholung <b>heute</b>'}</span>
          <button class="btn secondary small" id="odPickup">${o.pickup_later ? 'Doch heute abholen' : 'Auf ' + esc(nextLbl()) + ' verschieben'}</button></div>` : ''}
        ${askOpen(o) ? `<div class="od-ask ${asked(o) ? 'on' : ''}"><div class="lbl"><b>${I('bell')} Kunde soll sich melden</b><small>${asked(o)
          ? (answered(o) ? 'Der Kunde hat danach eine Nachricht geschickt (siehe unten). Wenn alles geklärt ist: ausschalten.' : `Seit ${dayTime(o.ask_contact_at)} sieht der Kunde oben auf seiner Bestellseite „Bitte melde dich bei mir“.`)
          : 'Einschalten, wenn du keine Kontaktdaten hast: Der Kunde sieht auf seiner Bestellseite groß „Bitte melde dich bei mir“ – mit E-Mail und Nachrichtenfeld.'}</small></div>
          <button class="switch" role="switch" aria-checked="${asked(o)}" id="odAsk" aria-label="Kunde soll sich melden"></button></div>` : ''}
        ${o.contact ? `<div class="group-title">Kontakt${isLate(o) ? ' · Bezahlen freiwillig (Richtwert ' + eur(o.total) + ')' : ''}</div><div class="od-contact">${contactHtml(o, true)}</div>` : ''}
        ${orderNotes(o).length ? `<div class="group-title">Nachrichten vom Kunden</div>
          <div class="od-notes">${orderNotes(o).slice().reverse().map(n => `<div class="od-note ${n.seen ? '' : 'unread'}"><p>${esc(n.body)}</p><small>${hhmm(n.at)} Uhr</small></div>`).join('')}</div>` : ''}
        <div class="group-title">Kugeln</div>
        <div class="group">${(o.items || []).map(i => `<div class="row">${motifIco(i.variant)}<div class="lbl"><b class="od-name">${esc(i.name)}</b><small>${esc(label(i.variant))} · ${ist(i)}</small></div>
          <button class="mini-btn" data-copy="${esc(i.name)}" title="Name kopieren">${I('copy')}</button>
          <button class="mini-btn" data-edit="${i.id}" title="Name oder Motiv ändern">${I('pencil')}</button></div>`).join('')}</div>
        ${o.status === 'bezahlt' ? `<a class="btn secondary od-3d" href="${genLink(ono(o), (o.items || []).map(i => ({ ...i, order: o })))}" target="kugelwerk-generator">${I('download')} 3D-Datei für diese Bestellung</a>
          <a class="btn secondary od-3d od-laser" href="${genLink(ono(o), (o.items || []).map(i => ({ ...i, order: o })), 'laser')}" target="kugelwerk-laser">${I('download')} Laser-Datei für diese Bestellung</a>` : ''}
        <div class="group-title">Möglichkeiten</div>
        <div class="od-actions">${A.length ? A.map(([t, a, k, q], n) => `<button class="btn ${k}" data-act="${n}">${esc(t)}</button>`).join('') : '<p class="od-none">Keine weiteren Aktionen.</p>'}</div>
      </div>`;
    document.body.append(scrim, dr);
    requestAnimationFrame(() => { scrim.classList.add('show'); dr.classList.add('show'); });
    const close = () => { scrim.classList.remove('show'); dr.classList.remove('show'); setTimeout(() => { scrim.remove(); dr.remove(); }, 350); };
    scrim.onclick = close; $('[data-x]', dr).onclick = close;
    dr.onkeydown = e => { if (e.key === 'Escape') close(); };
    markSeen(orderNotes(o).filter(n => !n.seen).map(n => n.id));
    dr.querySelectorAll('[data-copy]').forEach(b => b.onclick = async () => { try { await navigator.clipboard.writeText(b.dataset.copy); toast(`„${b.dataset.copy}“ kopiert`); } catch { toast('Kopieren nicht möglich', true); } });
    dr.querySelectorAll('[data-edit]').forEach(b => b.onclick = () => { close(); editItem(b.dataset.edit); });
    const ak = $('#odAsk', dr);
    if (ak) ak.onclick = () => { close(); toggleAsk(o.id); };
    const pu = $('#odPickup', dr);
    if (pu) pu.onclick = async () => { close(); await act('admin_set_pickup', { p_order: o.id, p_next: !o.pickup_later }, o.pickup_later ? `${ono(o)}: Abholung heute` : `${ono(o)}: Abholung ${nextLbl()}`); };
    dr.querySelectorAll('[data-act]').forEach(b => b.onclick = async () => {
      const [t, a, , q] = A[+b.dataset.act];
      if (a === 'abgeholt' && o.collect) { close(); return pickCollect(o); }
      if (a === 'kassiert' || a === 'unkassiert') {
        if (q && !await dialog({ title: t + '?', text: q, ok: 'Ja' })) return;
        close(); return act('admin_set_collect', { p_order: o.id, p_collect: a === 'unkassiert' }, a === 'kassiert' ? `${ono(o)}: kassiert` : `${ono(o)}: noch kassieren`);
      }
      if (q && !await dialog({ title: t + '?', text: q, ok: t, danger: a === 'storniert' })) return;
      close();
      const prev = o.status;
      if (await act('admin_set_order_status', { p_order: o.id, p_status: a })) {
        const undoable = { abgeholt: 'zurueck', storniert: 'zurueck', fertig: 'nachdrucken' }[a];
        toast(`${ono(o)}: ${t}`, false, undoable && prev !== 'unbezahlt' && prev !== 'verfallen' ? () => act('admin_set_order_status', { p_order: o.id, p_status: undoable }, 'Rückgängig gemacht') : null);
      }
    });
  }

  // gibt es nach heute noch einen Markttag?
  function laterDays() {
    const td = S.data.today || new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Berlin' });
    return Object.keys(S.data.settings.closing || {}).filter(k => k > td).sort();
  }
  const hasLaterDay = () => laterDays().length > 0;
  function nextLbl() {
    if (S.data.next_open) return laterLbl({ pickup_from: S.data.next_open });
    const d = laterDays()[0]; if (!d) return 'morgen';
    const op = (S.data.settings.opening || {})[d];
    return `${wdShort(d + 'T12:00:00')}${op ? ' ab ' + op : ''}`;
  }

  // Name UND Motiv einer Kugel ändern (geht auch bei bezahlten / schon fertigen Bestellungen)
  function editItem(itemId) {
    let item; S.data.orders.forEach(o => (o.items || []).forEach(i => { if (i.id === itemId) item = i; }));
    if (!item) return;
    const vars = (S.data.settings.variants || []).filter(v => v.active || v.key === item.variant);
    let mot = item.variant;
    const scrim = document.createElement('div'); scrim.className = 'modal-scrim dlg-scrim';
    const d = document.createElement('div'); d.className = 'dlg'; d.setAttribute('role', 'dialog');
    d.innerHTML = `<h3>Kugel ändern</h3><p>Name genau so, wie er gedruckt werden soll.${item.status !== 'wartet' ? ' <b>Achtung:</b> diese Kugel ist schon im Druck/fertig.' : ''}</p>
      <input class="input" id="eiName" type="text" maxlength="24" autocomplete="off" spellcheck="false" value="${esc(item.name)}">
      <div class="no-mot ei-mot" role="radiogroup" aria-label="Motiv">${vars.map(v => `<button type="button" role="radio" aria-checked="${v.key === mot}" data-key="${v.key}">${I(MOTIF_ICON[v.key] || 'star')}<span>${esc(v.label)}</span></button>`).join('')}</div>
      <div class="acts"><button class="btn secondary" data-a="0">Abbrechen</button><button class="btn pine" data-a="1">Speichern</button></div>`;
    document.body.append(scrim, d);
    requestAnimationFrame(() => { scrim.classList.add('show'); d.classList.add('show'); });
    const close = () => { scrim.remove(); d.remove(); };
    d.querySelectorAll('[data-key]').forEach(b => b.onclick = () => { mot = b.dataset.key; d.querySelectorAll('[data-key]').forEach(x => x.setAttribute('aria-checked', String(x === b))); });
    const save = () => {
      const nm = $('#eiName', d).value.trim().replace(/\s+/g, ' ');
      if (!nm) return toast('Bitte einen Namen eingeben.', true);
      close();
      if (nm === item.name && mot === item.variant) return;
      act('admin_update_item', { p_item: item.id, p_name: nm, p_variant: mot }, mot !== item.variant ? (nm !== item.name ? 'Name & Motiv geändert' : `Motiv: ${label(mot)}`) : 'Name geändert');
    };
    d.querySelector('[data-a="0"]').onclick = close; d.querySelector('[data-a="1"]').onclick = save; scrim.onclick = close;
    d.onkeydown = e => { if (e.key === 'Enter') save(); if (e.key === 'Escape') close(); };
    setTimeout(() => $('#eiName', d).focus(), 50);
  }

  // ---------- Neue Bestellung (von Hand, z. B. vom Papier-Zettel) ----------
  const NAME_RE = /^[A-Za-zÀ-ÖØ-öø-ÿĀ-žẞ' .&-]+$/;
  function openNewOrder() {
    const st = S.data.settings;
    const vars = (st.variants || []).filter(v => v.active);
    const lastSlip = Math.max(0, ...S.data.orders.map(o => o.slip || 0), (S.data.next_slip || 1) - 1);
    const F = { next: false, paper: store.get('kw.newPaper', true), rows: [{ name: '', variant: vars[0] ? vars[0].key : 'herzen' }] };
    const scrim = document.createElement('div'); scrim.className = 'modal-scrim';
    const dr = document.createElement('aside'); dr.className = 'drawer'; dr.setAttribute('role', 'dialog');
    document.body.append(scrim, dr);
    const price = n => n * (n >= st.bulk_from ? +st.price_bulk : +st.price_single);
    const rowHtml = (r, k) => `<div class="no-row" data-row="${k}">
        <div class="no-top"><span class="no-k">${k + 1}</span>
          <input class="input no-name" data-name="${k}" type="text" maxlength="16" autocomplete="off" autocapitalize="words" spellcheck="false" placeholder="Name wie auf der Kugel" value="${esc(r.name)}">
          ${F.rows.length > 1 ? `<button class="mini-btn" data-del="${k}" title="Kugel entfernen">${I('x')}</button>` : ''}</div>
        <div class="no-mot" role="radiogroup" aria-label="Motiv für Kugel ${k + 1}">${vars.map(v => `<button role="radio" aria-checked="${r.variant === v.key}" data-mot="${k}" data-key="${v.key}">${I(MOTIF_ICON[v.key] || 'star')}<span>${esc(v.label)}</span></button>`).join('')}</div>
      </div>`;
    const draw = (focusIdx = null) => {
      const n = F.rows.length;
      dr.innerHTML = `
        <div class="drawer-head"><h2>Neue Bestellung</h2><button class="tbtn icon" data-x>${I('x')}</button></div>
        <div class="drawer-body">
          <div class="group-title">Woher?</div>
          <div class="group"><div class="row"><div class="seg" role="radiogroup" aria-label="Art der Bestellung" style="flex:1">
              <button role="radio" aria-checked="${F.paper}" data-paper="1">Papier-Zettel</button>
              <button role="radio" aria-checked="${!F.paper}" data-paper="0">Ohne Zettel</button></div></div>
            ${F.paper ? `<div class="row"><div class="lbl"><b>Zettel-Nummer</b><small>steht oben rechts auf dem Zettel${lastSlip ? ` · zuletzt eingetragen: ${zno(lastSlip)}` : ''}</small></div>
              <span class="z-pre">Z</span><input type="number" id="noSlip" min="1" max="9999" inputmode="numeric" placeholder="17" value="${esc(F.slip || '')}"></div>`
            : `<div class="row"><div class="lbl"><small>Die Bestellung bekommt automatisch die nächste #-Nummer – wie bei einer App-Bestellung.</small></div></div>`}
          </div>
          ${S.data.next_day ? `<div class="group-title">Abholung</div>
          <div class="group"><div class="row"><div class="seg" role="radiogroup" aria-label="Abholung" style="flex:1">
              <button role="radio" aria-checked="${!F.next}" data-next="0">Heute</button>
              <button role="radio" aria-checked="${F.next}" data-next="1">${esc(nextLbl())}</button></div></div>
            ${S.data.today_full ? `<div class="row"><div class="lbl"><small>Heute ist voll – die Bestellung wird automatisch für ${esc(nextLbl())} eingeplant.</small></div></div>` : ''}</div>` : ''}
          <div class="group-title">Kugeln</div>
          <div class="group no-rows">${F.rows.map(rowHtml).join('')}
            <div class="row"><button class="btn secondary small" id="noAdd" ${n >= 40 ? 'disabled' : ''}>${I('plus')} Weitere Kugel</button></div></div>
          <div class="no-sum"><span>${n} ${n === 1 ? 'Kugel' : 'Kugeln'}${n >= st.bulk_from ? ' · Mengenpreis' : ''}</span><b class="num">${eur(price(n))}</b></div>
          <p class="no-hint">Wird als <b>bezahlt</b> angelegt und kommt sofort in die Warteschlange. Namen genau so schreiben, wie sie gedruckt werden sollen (Groß-/Kleinschreibung).</p>
          <div class="err-line" id="noErr"></div>
          <button class="btn pine block" id="noSave">${I('check')} Bestellung anlegen</button>
        </div>`;
      bindForm();
      const fi = focusIdx != null ? $(`[data-name="${focusIdx}"]`, dr) : null;
      if (fi) { fi.focus(); fi.setSelectionRange(fi.value.length, fi.value.length); }
    };
    const close = () => { scrim.classList.remove('show'); dr.classList.remove('show'); setTimeout(() => { scrim.remove(); dr.remove(); }, 350); };
    const addRow = () => { if (F.rows.length >= 40) return; F.rows.push({ name: '', variant: F.rows.at(-1).variant }); draw(F.rows.length - 1); };
    function bindForm() {
      scrim.onclick = close; $('[data-x]', dr).onclick = close;
      dr.onkeydown = e => { if (e.key === 'Escape') close(); };
      dr.querySelectorAll('[data-next]').forEach(b => b.onclick = () => { F.next = b.dataset.next === '1'; draw(); });
      dr.querySelectorAll('[data-paper]').forEach(b => b.onclick = () => { F.paper = b.dataset.paper === '1'; store.set('kw.newPaper', F.paper); draw(); if (F.paper) $('#noSlip', dr).focus(); });
      const sl = $('#noSlip', dr); if (sl) sl.oninput = () => { F.slip = sl.value; };
      dr.querySelectorAll('[data-name]').forEach(inp => {
        inp.oninput = () => { F.rows[+inp.dataset.name].name = inp.value; inp.classList.remove('invalid'); };
        inp.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); const k = +inp.dataset.name; if (k === F.rows.length - 1) addRow(); else $(`[data-name="${k + 1}"]`, dr).focus(); } };
      });
      dr.querySelectorAll('[data-mot]').forEach(b => b.onclick = () => {
        F.rows[+b.dataset.mot].variant = b.dataset.key;
        b.parentElement.querySelectorAll('button').forEach(x => x.setAttribute('aria-checked', x === b));
      });
      dr.querySelectorAll('[data-del]').forEach(b => b.onclick = () => { F.rows.splice(+b.dataset.del, 1); draw(); });
      $('#noAdd', dr).onclick = addRow;
      $('#noSave', dr).onclick = save;
    }
    async function save() {
      const err = $('#noErr', dr);
      const rows = F.rows.map(r => ({ name: r.name.trim().replace(/\s+/g, ' '), variant: r.variant }));
      const bad = rows.findIndex(r => !r.name || r.name.length > 16 || !NAME_RE.test(r.name) || !/[A-Za-zÀ-ÿĀ-ž]/.test(r.name));
      if (bad >= 0) { err.textContent = `Bitte den Namen bei Kugel ${bad + 1} prüfen (nur Buchstaben, max. 16 Zeichen).`; const i = $(`[data-name="${bad}"]`, dr); i.classList.add('invalid'); i.focus(); return; }
      let slip = null;
      if (F.paper) {
        slip = parseInt(F.slip, 10);
        if (!(slip >= 1 && slip <= 9999)) { err.textContent = 'Bitte die Zettel-Nummer eintragen (oben rechts auf dem Zettel).'; $('#noSlip', dr).focus(); return; }
        if (S.data.orders.some(o => o.slip === slip && o.status !== 'storniert')) { err.textContent = `${zno(slip)} ist schon eingetragen.`; $('#noSlip', dr).focus(); return; }
      }
      const b = $('#noSave', dr); b.disabled = true; b.innerHTML = '<span class="spin"></span>';
      try {
        const args = { p_session: S.session, p_items: rows, p_slip: slip };
        if (F.next) args.p_next = true;
        const r = await rpc('admin_create_order', args);
        close();
        await load();
        const o = S.data.orders.find(x => x.id === r.id) || { slip: r.slip, number: r.number };
        const label = ono(o);
        const link = genLink(label, rows.map(x => ({ ...x, order: o })));
        afterCreate(label, rows.length, link);
      } catch (e) {
        if (e.code === 'not_authorized') { close(); return logout(true); }
        err.textContent = errMsg(e); b.disabled = false; b.innerHTML = `${I('check')} Bestellung anlegen`;
      }
    }
    draw(0);
    requestAnimationFrame(() => { scrim.classList.add('show'); dr.classList.add('show'); });
  }
  function afterCreate(label, n, link) {
    const scrim = document.createElement('div'); scrim.className = 'modal-scrim dlg-scrim';
    const d = document.createElement('div'); d.className = 'dlg'; d.setAttribute('role', 'dialog');
    d.innerHTML = `<h3>${esc(label)} angelegt</h3><p>${n} ${n === 1 ? 'Kugel ist' : 'Kugeln sind'} jetzt in der Warteschlange.</p>
      <div class="acts"><button class="btn secondary" data-a="new">Noch eine</button><a class="btn secondary" data-a="3d" href="${link}" target="kugelwerk-generator">${I('download')} 3D-Datei</a><button class="btn pine" data-a="ok">Fertig</button></div>`;
    document.body.append(scrim, d);
    requestAnimationFrame(() => { scrim.classList.add('show'); d.classList.add('show'); });
    const done = () => { scrim.remove(); d.remove(); };
    scrim.onclick = done;
    d.querySelector('[data-a="ok"]').onclick = done;
    d.querySelector('[data-a="3d"]').addEventListener('click', () => setTimeout(done, 50));
    d.querySelector('[data-a="new"]').onclick = () => { done(); openNewOrder(); };
    d.onkeydown = e => { if (e.key === 'Escape' || e.key === 'Enter') done(); };
    setTimeout(() => d.querySelector('[data-a="ok"]').focus(), 50);
  }

  // ---------- Einstellungen ----------
  function shopUrl() { return location.href.replace(/admin\.html.*$/, '').replace(/[?#].*$/, ''); }
  function qrMatrix(text) { const q = window.qrcode(0, 'M'); q.addData(text); q.make(); const n = q.getModuleCount(); return { n, dark: (r, c) => q.isDark(r, c) }; }
  // Ein einziger Pfad (gut für Bambu Studio), 4 Module Ruhezone
  function qrSvg(text) {
    const { n, dark } = qrMatrix(text), m = 4, size = n + 2 * m;
    let d = '';
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (dark(r, c)) d += `M${c + m} ${r + m}h1v1h-1z`;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size * 10}" height="${size * 10}" shape-rendering="crispEdges"><rect width="${size}" height="${size}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
  }
  function qrPng(text, name) {
    const { n, dark } = qrMatrix(text), m = 4, px = Math.max(10, Math.floor(1600 / (n + 2 * m)));
    const c = document.createElement('canvas'); c.width = c.height = (n + 2 * m) * px;
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.fillStyle = '#000';
    for (let r = 0; r < n; r++) for (let k = 0; k < n; k++) if (dark(r, k)) g.fillRect((k + m) * px, (r + m) * px, px, px);
    c.toBlob(b => {
      if (!b) return toast('PNG konnte nicht erzeugt werden.', true);
      const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = name;
      document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
      toast('PNG gespeichert (Downloads)');
    }, 'image/png');
  }
  function download(name, content, type) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([content], { type })); a.download = name;
    document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }
  function svgToPng(svg, name) {
    const img = new Image(); const size = 1200;
    img.onload = () => {
      const c = document.createElement('canvas'); c.width = c.height = size;
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, size, size); g.drawImage(img, 0, 0, size, size);
      c.toBlob(b => { const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = name; a.click(); }, 'image/png');
    };
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }

  function openSettings() {
    const st = S.data.settings;
    const scrim = document.createElement('div'); scrim.className = 'modal-scrim';
    const dr = document.createElement('aside'); dr.className = 'drawer'; dr.setAttribute('role', 'dialog');
    const shop = shopUrl(), payUrl = `${shop}?k=${st.pay_code}`;
    const pm = st.plate_minutes || [19, 32, 45, 57];
    dr.innerHTML = `
      <div class="drawer-head"><h2>Einstellungen</h2><button class="tbtn icon" data-x>${I('x')}</button></div>
      <div class="drawer-body">
        <div class="group-title">Nach dem Markt</div>
        <div class="group">
          <div class="row"><div class="lbl"><b>Nach dem Markt (Nachbestellen)</b><small>Kundenseite zeigt oben „Der Weihnachtsmarkt ist vorbei“ und deine E-Mail. Kunden können weiter bestellen, Pflicht ist nur der Name, E-Mail/Telefon/Nachricht freiwillig. Bezahlen ist freiwillig (Spendenbasis), keine Wartezeit, keine Kasse. Für den nächsten Markt einfach <b>ausschalten</b> – dann läuft alles wie gewohnt.</small></div><button class="switch" role="switch" aria-checked="${!!st.after_market}" id="sAfter" aria-label="Nach dem Markt"></button></div>
          <div class="row"><div class="lbl"><b>Kontakt-E-Mail auf der Kundenseite</b><small>Leer = E-Mail aus dem Impressum</small></div><input type="email" class="wide" id="sContact" value="${esc(st.contact_email || '')}" placeholder="wie im Impressum"></div>
        </div>
        <p style="color:var(--ink-3);font-size:13px;margin:8px 6px 0">„Offen/Pausiert“ oben gilt auch hier: Pausiert = keine Nachbestellungen, die E-Mail bleibt sichtbar.</p>

        <div class="group-title">Darstellung (nur Backoffice)</div>
        <div class="group"><div class="row"><div class="lbl"><b>Design</b><small>Die Kundenseite bleibt immer hell.</small></div>
          <div class="seg" role="radiogroup" aria-label="Design">${[['auto', 'Automatisch'], ['light', 'Hell'], ['dark', 'Dunkel']].map(([k, l]) => `<button role="radio" aria-checked="${getTheme() === k}" data-theme-set="${k}">${l}</button>`).join('')}</div></div></div>

        <div class="group-title">QR-Codes zum Drucken</div>
        <div class="group">
          <div class="qr-box"><div class="qr">${qrSvg(shop)}</div><div class="info"><b>Bestell-Code (für den Stand)</b><code>${esc(shop)}</code>
            <div class="btns"><button class="btn secondary small" data-dl="shop-svg">${I('download')} SVG</button><button class="btn secondary small" data-dl="shop-png">PNG</button></div></div></div>
          <div class="qr-box" style="border-top:1px solid var(--line)"><div class="qr">${qrSvg(payUrl)}</div><div class="info"><b>Kassen-Code (nur beim Bezahlen zeigen)</b>
            <div>Zahlencode: <span class="big-code">${esc(st.pay_code)}</span></div>
            <div class="btns"><button class="btn secondary small" data-dl="pay-svg">${I('download')} SVG</button><button class="btn secondary small" data-dl="pay-png">PNG</button><button class="btn secondary small" id="newCode">Neuer Code</button></div></div></div>
        </div>
        <p style="color:var(--ink-3);font-size:13px;margin:8px 6px 0">SVG lässt sich in Bambu Studio importieren und als 3D-Relief drucken. Nach „Neuer Code“ gilt der alte Kassen-Code nicht mehr – dann den neuen drucken.</p>

        <div class="group-title">Drucker & Zeiten</div>
        <div class="group">
          <div class="row"><div class="lbl"><b>Anzahl Drucker</b><small>Mehr Drucker = kürzere Wartezeit</small></div><input type="number" min="1" max="8" id="sPrinters" value="${st.printers}"><span class="unit"></span></div>
          <div class="row"><div class="lbl"><b>Max. Kugeln pro Platte</b></div><input type="number" min="1" max="12" id="sMax" value="${st.max_per_plate}"><span class="unit"></span></div>
          ${pm.map((m, i) => `<div class="row"><div class="lbl"><b>Druckzeit mit ${i + 1} ${i ? 'Kugeln' : 'Kugel'}</b></div><input type="number" min="1" max="600" data-pm="${i}" value="${m}"><span class="unit">Min.</span></div>`).join('')}
          <div class="row"><div class="lbl"><b>Puffer bis zur Abholung</b><small>Abkühlen, Ablösen, Einpacken</small></div><input type="number" min="0" max="120" id="sBuf" value="${st.buffer_minutes}"><span class="unit">Min.</span></div>
        </div>

        <div class="group-title">Preise & Bestellungen</div>
        <div class="group">
          <div class="row"><div class="lbl"><b>Preis pro Kugel</b></div><input type="number" step="0.10" min="0" id="sP1" value="${(+st.price_single).toFixed(2)}"><span class="unit">€</span></div>
          <div class="row"><div class="lbl"><b>Mengenpreis</b><small>pro Kugel</small></div><input type="number" step="0.10" min="0" id="sP2" value="${(+st.price_bulk).toFixed(2)}"><span class="unit">€</span></div>
          <div class="row"><div class="lbl"><b>Mengenpreis ab</b></div><input type="number" min="1" max="50" id="sBulk" value="${st.bulk_from}"><span class="unit">Stk.</span></div>
          <div class="row"><div class="lbl"><b>Max. Kugeln pro Bestellung</b></div><input type="number" min="1" max="40" id="sMaxItems" value="${st.max_items}"><span class="unit"></span></div>
          <div class="row"><div class="lbl"><b>Reservierung ohne Bezahlung</b><small>Danach verfällt die Bestellung</small></div><input type="number" min="5" max="240" id="sTtl" value="${st.unpaid_ttl_min}"><span class="unit">Min.</span></div>
        </div>
        <div class="group-title">Markttage (Öffnungszeiten)</div>
        <div class="group">
          ${closingRows(st.closing || {}, st.opening || {})}
          <div class="row"><div class="lbl"><small>„bis“ = Marktende: Bestellungen für heute nur, wenn sie bis dahin fertig sind. „ab“ = Marktbeginn (für „Abholung ab …“).</small></div><button class="btn secondary small" id="addDay">+ Tag</button></div>
          <div class="row"><div class="lbl"><b>Direkt bestellen (ohne Kassen-QR)</b><small>Kunden bestellen sofort, der Druck kommt gleich in die Warteschlange. Bezahlt wird bei der Abholung – im Backoffice steht dann „noch kassieren“. Kunden können zurücknehmen, solange der Druck nicht läuft.</small></div><button class="switch" role="switch" aria-checked="${!!st.direct_order}" id="sDirect" aria-label="Direkt bestellen"></button></div>
          <div class="row"><div class="lbl"><b>Abholung am nächsten Markttag</b><small>Am Samstag können Kunden „morgen abholen“ wählen. Ist heute voll, werden neue Bestellungen automatisch für morgen eingeplant.</small></div><button class="switch" role="switch" aria-checked="${st.next_day !== false}" id="sNextDay" aria-label="Abholung am nächsten Markttag"></button></div>
        </div>

        <div class="group-title">Motive</div>
        <div class="group">${(st.variants || []).map((v, i) => `<div class="row">${motifIco(v.key)}<div class="lbl"><b>${esc(v.label)}</b><small>${v.active ? 'wird angeboten' : 'ausgeblendet'}</small></div><button class="switch" role="switch" aria-checked="${!!v.active}" data-var="${i}" aria-label="${esc(v.label)} anbieten"></button></div>`).join('')}</div>

        <div style="display:flex;gap:10px;margin-top:18px"><button class="btn pine" id="saveSet" style="flex:1">Speichern</button></div>

        <div class="group-title">Sicherheit & Datenschutz</div>
        <div class="group">
          <div class="row"><div class="lbl"><b>Passwort ändern</b></div><button class="btn secondary small" id="chPw">Ändern</button></div>
          <div class="row"><div class="lbl"><b class="danger">Erledigte Bestellungen löschen</b><small>Abgeholte, stornierte und verfallene endgültig entfernen (z. B. nach dem Markt)</small></div><button class="btn small danger-btn" id="purge">Löschen</button></div>
          <div class="row"><div class="lbl"><b>Abholnummern neu starten</b><small>Die nächste bezahlte Bestellung bekommt wieder #01 (z. B. nach dem Testen). Laufen noch offene Bestellungen, geht es nach deren höchster Nummer weiter.</small></div><button class="btn small secondary" id="resetNr">Bei #1 starten</button></div>
          <div class="row"><div class="lbl"><b>Abmelden</b><small>auf diesem Gerät</small></div><button class="btn secondary small" id="lo">${I('logout')}</button></div>
        </div>
      </div>`;
    document.body.append(scrim, dr);
    requestAnimationFrame(() => { scrim.classList.add('show'); dr.classList.add('show'); });
    const close = () => { scrim.classList.remove('show'); dr.classList.remove('show'); setTimeout(() => { scrim.remove(); dr.remove(); }, 350); };
    scrim.onclick = close; $('[data-x]', dr).onclick = close;
    const vars = (st.variants || []).map(v => ({ ...v }));
    dr.querySelectorAll('[data-var]').forEach(b => b.onclick = () => {
      const v = vars[+b.dataset.var]; v.active = !v.active;
      if (!vars.some(x => x.active)) { v.active = true; toast('Mindestens ein Motiv muss aktiv sein.', true); }
      b.setAttribute('aria-checked', v.active); b.previousElementSibling.querySelector('small').textContent = v.active ? 'wird angeboten' : 'ausgeblendet';
    });
    dr.querySelectorAll('[data-dl]').forEach(b => b.onclick = () => {
      const [which, fmt] = b.dataset.dl.split('-');
      const url = which === 'shop' ? shop : payUrl;
      const name = which === 'shop' ? 'qr-bestellseite' : 'qr-kasse-' + st.pay_code;
      if (fmt === 'svg') { download(name + '.svg', qrSvg(url), 'image/svg+xml'); toast('SVG gespeichert (Downloads)'); } else qrPng(url, name + '.png');
    });
    $('#newCode', dr).onclick = async () => {
      if (!await dialog({ title: 'Neuen Kassen-Code erzeugen?', text: 'Der alte QR-Code an der Kasse funktioniert danach <b>nicht mehr</b>. Nur machen, wenn jemand den Code missbraucht.', ok: 'Neuen Code erzeugen', danger: true })) return;
      const code = String(Math.floor(1000 + Math.random() * 9000));
      if (await act('admin_update_settings', { p_patch: { pay_code: code } }, 'Neuer Kassen-Code: ' + code)) { close(); setTimeout(openSettings, 400); }
    };
    dr.querySelectorAll('[data-theme-set]').forEach(b => b.onclick = () => {
      setTheme(b.dataset.themeSet);
      dr.querySelectorAll('[data-theme-set]').forEach(x => x.setAttribute('aria-checked', x === b));
    });
    const bindClosing = () => dr.querySelectorAll('[data-cdel]').forEach(b => b.onclick = () => b.closest('.closing-row').remove());
    bindClosing();
    $('#addDay', dr).onclick = () => { const last = [...dr.querySelectorAll('.closing-row')].pop(); last.insertAdjacentHTML('afterend', closingRows({ '': '' }, {})); bindClosing(); };
    let nextDay = st.next_day !== false;
    $('#sNextDay', dr).onclick = e => { nextDay = !nextDay; e.currentTarget.setAttribute('aria-checked', nextDay); };
    let directOrd = !!st.direct_order;
    let afterMk = !!st.after_market;
    $('#sAfter', dr).onclick = e => { afterMk = !afterMk; e.currentTarget.setAttribute('aria-checked', afterMk); };
    $('#sDirect', dr).onclick = e => { directOrd = !directOrd; e.currentTarget.setAttribute('aria-checked', directOrd); };
    $('#saveSet', dr).onclick = async () => {
      const num = (id, d) => { const v = parseFloat($(id, dr).value); return isFinite(v) ? v : d; };
      const patch = {
        printers: Math.round(Math.min(8, Math.max(1, num('#sPrinters', st.printers)))),
        max_per_plate: Math.round(Math.min(12, Math.max(1, num('#sMax', st.max_per_plate)))),
        plate_minutes: [...dr.querySelectorAll('[data-pm]')].map(i => Math.max(1, Math.round(+i.value || 1))),
        buffer_minutes: Math.round(Math.max(0, num('#sBuf', st.buffer_minutes))),
        price_single: Math.max(0, num('#sP1', st.price_single)),
        price_bulk: Math.max(0, num('#sP2', st.price_bulk)),
        bulk_from: Math.round(Math.max(1, num('#sBulk', st.bulk_from))),
        max_items: Math.round(Math.min(40, Math.max(1, num('#sMaxItems', st.max_items)))),
        unpaid_ttl_min: Math.round(Math.min(240, Math.max(5, num('#sTtl', st.unpaid_ttl_min)))),
        closing: readClosing(dr),
        opening: readClosing(dr, '[data-otime]'),
        next_day: nextDay,
        direct_order: directOrd,
        after_market: afterMk,
        contact_email: $('#sContact', dr).value.trim(),
        variants: vars
      };
      // Druckzeiten-Liste an "max pro Platte" anpassen
      while (patch.plate_minutes.length < patch.max_per_plate) {
        const a = patch.plate_minutes, step = a.length > 1 ? a[a.length - 1] - a[a.length - 2] : 13;
        a.push(a[a.length - 1] + Math.max(1, step));
      }
      patch.plate_minutes = patch.plate_minutes.slice(0, patch.max_per_plate);
      if (await act('admin_update_settings', { p_patch: patch }, 'Gespeichert')) close();
    };
    $('#chPw', dr).onclick = async () => {
      const old = await dialog({ title: 'Aktuelles Passwort', input: { type: 'password' }, ok: 'Weiter' }); if (old == null) return;
      const nw = await dialog({ title: 'Neues Passwort', text: 'Mindestens 8 Zeichen. Andere Geräte werden abgemeldet.', input: { type: 'password' }, ok: 'Speichern' }); if (nw == null) return;
      act('admin_change_password', { p_old: old, p_new: nw }, 'Passwort geändert');
    };
    $('#purge', dr).onclick = async () => {
      const v = await dialog({ title: 'Endgültig löschen?', text: 'Alle abgeholten, stornierten und verfallenen Bestellungen werden gelöscht. Zur Bestätigung <b>LÖSCHEN</b> eintippen.', input: { placeholder: 'LÖSCHEN' }, ok: 'Endgültig löschen', danger: true });
      if (v == null) return;
      if (v.trim().toUpperCase() !== 'LÖSCHEN') return toast('Abgebrochen – Wort stimmte nicht.', true);
      try { const n = await rpc('admin_purge', { p_session: S.session }); toast(`${n} Bestellungen gelöscht`); load(); } catch (e) { toast(errMsg(e), true); }
    };
    $('#resetNr', dr).onclick = async () => {
      if (!await dialog({ title: 'Nummern neu starten?', text: 'Die nächste bezahlte Bestellung bekommt wieder eine niedrige Nummer (#01). Bestehende Bestellungen behalten ihre Nummer. Tipp: vorher „Erledigte Bestellungen löschen“.', ok: 'Neu starten' })) return;
      try { const n = await rpc('admin_reset_numbers', { p_session: S.session }); toast(`Nächste Abholnummer: #${String(n).padStart(2, '0')}`); load(); } catch (e) { toast(errMsg(e), true); }
    };
    $('#lo', dr).onclick = () => { close(); logout(); };
  }

  // ---------- Start ----------
  let timer;
  function closingRows(c, op = {}) {
    const days = [...new Set([...Object.keys(c), ...Object.keys(op)])].sort();
    if (!days.length) days.push('');
    return days.map(d => `<div class="row closing-row"><input type="date" class="wide" data-cday value="${esc(d)}" aria-label="Markttag"><span class="unit">ab</span><input type="time" data-otime value="${esc(op[d] || '')}" aria-label="Marktbeginn"><span class="unit">bis</span><input type="time" data-ctime value="${esc(c[d] || '')}" aria-label="Marktende"><button class="mini-btn" data-cdel title="Tag entfernen">${I('x')}</button></div>`).join('');
  }
  function readClosing(dr, sel = '[data-ctime]') {
    const out = {};
    dr.querySelectorAll('.closing-row').forEach(r => {
      const d = r.querySelector('[data-cday]').value, t = r.querySelector(sel).value;
      if (/^\d{4}-\d{2}-\d{2}$/.test(d) && /^\d{1,2}:\d{2}$/.test(t)) out[d] = t;
    });
    return out;
  }
  function getTheme() { return store.get('kw.theme', 'auto'); }
  function setTheme(t) {
    store.set('kw.theme', t);
    document.documentElement.setAttribute('data-theme', t);
    syncThemeColor();
  }
  function syncThemeColor() {
    const t = getTheme(), dark = t === 'dark' || (t === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
    const m = document.querySelector('meta[name="theme-color"]'); if (m) m.content = dark ? '#14150f' : '#fffbf3';
  }
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', syncThemeColor);
  syncThemeColor();

  let wakeLock = null;
  async function toggleWake() {
    try {
      if (wakeLock) { await wakeLock.release(); wakeLock = null; S.wake = false; toast('Bildschirm darf wieder ausgehen'); }
      else { wakeLock = await navigator.wakeLock.request('screen'); S.wake = true; toast('Bildschirm bleibt an'); wakeLock.addEventListener('release', () => { if (S.wake && document.visibilityState === 'visible') return; }); }
    } catch { toast('Dieser Browser kann den Bildschirm nicht wach halten – in den Mac-Einstellungen „Bildschirm aus“ auf „Nie“ stellen.', true); }
    render();
  }
  document.addEventListener('visibilitychange', async () => { if (S.wake && document.visibilityState === 'visible') { try { wakeLock = await navigator.wakeLock.request('screen'); } catch { } } });

  function start() {
    render(); load();
    clearInterval(timer);
    timer = setInterval(() => { if (document.visibilityState === 'visible') load(); else if (Date.now() - S.lastOk > 20000) load(); }, 3000);
    // Fortschrittsbalken jede 20 s neu zeichnen, auch ohne neue Daten
    setInterval(() => { if (S.data) tick(); }, 15000);
    // Ton freischalten (Browser erlauben Audio erst nach einer Interaktion)
    document.addEventListener('click', () => { try { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); actx.resume(); } catch { } }, { once: true });
  }
  if (S.session) start(); else renderLogin();
})();
