// Kugel-Werkstatt: 3D-Generator + Laser-Generator in EINER Seite, ohne Backoffice.
// Name + Motiv eingeben -> 3MF / STL (3D-Druck) und SVG (LightBurn), beliebig viele Kugeln.
// Die Berechnung ist 1:1 die aus ../generator/ und ../laser/ (nichts neu erfunden).
// Wird mit bauen.mjs zu EINER HTML-Datei zusammengepackt (werkstatt/kugel-werkstatt.html).

import { schriftAusPuffer, schriftLaden, schriftSpeichern } from '../generator/js/schrift.js?v=8';
import { baueKugel } from '../generator/js/kugel.js?v=8';
import { vorschauSvg } from '../generator/js/vorschau.js?v=8';
import { platte3mf, stl, passtAufPlatte } from '../generator/js/export.js?v=9';
import { MOTIVE, STANDARD } from '../generator/js/einstellungen.js?v=8';
import * as G from '../generator/js/geo.js?v=8';
import { baueGravur } from '../laser/js/gravur.js?v=1';
import { laserSvg, vorschau as laserVorschau } from '../laser/js/svg.js?v=1';
import TEILE from '../generator/vorlagen/teile.json';

if (typeof document === 'undefined') hintergrundRechner(); else oberflaeche();

// =====================================================================
// Hintergrund-Rechner (Web Worker) – dieselbe Datei, nur ohne Oberfläche
// =====================================================================
function hintergrundRechner() {
  let font = null;
  self.onmessage = e => {
    const m = e.data;
    if (m.typ === 'init') { font = schriftAusPuffer(m.schrift); self.postMessage({ typ: 'bereit' }); return; }
    try { self.postMessage({ id: m.id, ergebnis: rechneAuftrag(font, m) }); }
    catch (err) { self.postMessage({ id: m.id, fehler: err.message || String(err) }); }
  };
}

function rechneAuftrag(font, a) {
  if (a.typ === 'gravur') return baueGravur({ font, teileDaten: TEILE, ...a.p });
  return baueKugel({ font, teileDaten: TEILE, ...a.p });
}

// =====================================================================
// Oberfläche
// =====================================================================
function oberflaeche() {
  const $ = s => document.querySelector(s);
  const $$ = s => [...document.querySelectorAll(s)];
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const lies = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d; } catch (e) { return d; } };
  const merke = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { } };

  const D_ORIGINAL = 2 * 48.988; // Breite der 3D-Kugel bei 100 %
  const D_GRENZEN = { gravur: [40, 200], schnitt: [90, 200] };
  const ERSTES_MOTIV = Object.keys(MOTIVE)[0];

  const z = {
    font: null, puffer: null, schriftName: '',
    kugeln: lies('kw.ws.kugeln', []).filter(k => k && typeof k.name === 'string'),
    ergebnisse: new Map(),
    modus: lies('kw.ws.modus', 'beides'),            // '3d' | 'laser' | 'beides'
    hoehe: lies('kw.ws.hoehe', STANDARD.hoehe),
    groesse: lies('kw.ws.groesse', 1),
    farbig: lies('kw.ws.farbig', false),
    art: lies('kw.ws.art', 'gravur'),                // 'gravur' | 'schnitt'
    form: lies('kw.ws.form', 'kreis'),               // 'kreis' | 'kugel'
    dGravur: lies('kw.ws.dGravur', 80),
    dSchnitt: lies('kw.ws.dSchnitt', 98),
    mitMotiv: lies('kw.ws.mitMotiv', true),
    ausschneiden: lies('kw.ws.ausschneiden', false),
  };
  for (const k of z.kugeln) if (!MOTIVE[k.motiv]) k.motiv = ERSTES_MOTIV;
  if (!z.kugeln.length) z.kugeln = [{ name: '', motiv: 'schneeflocken' }];
  const mit3d = () => z.modus !== 'laser';
  const mitLaser = () => z.modus !== '3d';
  const merkeKugeln = () => merke('kw.ws.kugeln', z.kugeln);

  // ---------- Start ----------
  async function start() {
    zeigeEinstellungen();
    zeileListe();
    try {
      const s = await schriftLaden();
      if (s) Object.assign(z, { font: s.font, schriftName: s.name, puffer: s.puffer });
    } catch (e) { console.warn('Schrift-Speicher nicht verfügbar', e); }
    zeigeSchrift();
    rechne();
  }

  function zeigeSchrift() {
    $('#ohneSchrift').hidden = !!z.font;
    $('#schriftKnopf').textContent = z.font ? 'Schrift ✓' : 'Schrift fehlt';
    $('#schriftKnopf').title = z.font ? `${z.schriftName} – klicken zum Ändern` : 'Schrift-Datei wählen';
    $('#schriftKnopf').classList.toggle('on', !!z.font);
    $('#schriftKnopf').classList.toggle('off', !z.font);
  }

  async function schriftGewaehlt(e) {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    let buf;
    try { buf = await f.arrayBuffer(); z.font = schriftAusPuffer(buf); }
    catch (err) { alert('Diese Datei konnte nicht gelesen werden. Bitte die .otf- oder .ttf-Datei von Heartland Script wählen.'); return; }
    z.puffer = buf; z.schriftName = f.name;
    try { await schriftSpeichern(f); } catch (err) { console.warn('Schrift nur für diese Sitzung geladen', err); }
    rechnerBeenden();
    z.ergebnisse.clear();
    zeigeSchrift();
    rechne();
  }

  // ---------- Einstellungen ----------
  const dLaser = () => (z.art === 'gravur' ? z.dGravur : z.dSchnitt);

  function zeigeEinstellungen() {
    const seg = (attr, wert) => $$(`[data-${attr}]`).forEach(b => { const on = b.dataset[attr] === wert; b.classList.toggle('on', on); b.setAttribute('aria-checked', on); });
    seg('modus', z.modus); seg('art', z.art); seg('form', z.form);
    $('#gruppe3d').hidden = !mit3d();
    $('#gruppeLaser').hidden = !mitLaser();
    $('#groesse').value = Math.round(z.groesse * 100);
    $('#groesseWert').textContent = `${Math.round(z.groesse * 100)} % · ${Math.round(98 * z.groesse)} mm`;
    $('#hoehe').value = z.hoehe;
    $('#farbig').checked = z.farbig;
    const g = z.art === 'gravur';
    $('#formWahl').hidden = !g;
    $('#mitMotivBox').hidden = !g;
    $('#ausschneidenBox').hidden = !g;
    $('#mitMotiv').checked = z.mitMotiv;
    $('#ausschneiden').checked = z.ausschneiden;
    const [min, max] = D_GRENZEN[z.art];
    Object.assign($('#durchmesser'), { min, max, value: dLaser() });
    $('#erklaerung').innerHTML = g
      ? `Name ${z.mitMotiv ? 'und Motive werden' : 'wird'} auf eine fertige Holzscheibe <b>graviert</b> (schwarz). ${z.ausschneiden ? 'Die Scheibe wird zusätzlich ausgeschnitten (rot).' : 'Der Umriss der Scheibe ist nur eine Hilfslinie zum Ausrichten (blau, nicht lasern).'} Größe = Breite der Scheibe.`
      : 'Die ganze Kugel wird wie beim 3D-Druck aus Holz <b>ausgeschnitten</b> (rot): Ring, Name und Motive hängen zusammen. Größe = Breite der Kugel (mind. 90 mm, damit die feinen Verbindungen halten).';
    $('#kleinHinweis').hidden = z.groesse >= 0.75;
  }

  // ---------- Namen-Liste ----------
  const motivOptionen = m => Object.entries(MOTIVE).map(([k, v]) => `<option value="${k}" ${k === m ? 'selected' : ''}>${v.titel}</option>`).join('');

  function zeileListe() {
    $('#zeilen').innerHTML = z.kugeln.map((k, i) => `
      <div class="zeile" data-i="${i}">
        <span class="nr">#${i + 1}</span>
        <input class="input" data-name value="${esc(k.name)}" placeholder="Name" autocomplete="off" spellcheck="false" maxlength="20" aria-label="Name ${i + 1}">
        <select data-motiv aria-label="Motiv ${i + 1}">${motivOptionen(k.motiv)}</select>
        <button class="weg" data-weg type="button" title="Entfernen" aria-label="Kugel ${i + 1} entfernen">×</button>
      </div>`).join('');
    const n = z.kugeln.filter(k => k.name.trim()).length;
    $('#anzahl').textContent = n ? `${n} ${n === 1 ? 'Kugel' : 'Kugeln'}` : '';
  }

  let timer;
  function eingabe(e) {
    const row = e.target.closest('.zeile');
    if (!row) return;
    const k = z.kugeln[+row.dataset.i];
    if (e.target.matches('[data-name]')) k.name = e.target.value;
    if (e.target.matches('[data-motiv]')) k.motiv = e.target.value;
    merkeKugeln();
    const n = z.kugeln.filter(x => x.name.trim()).length;
    $('#anzahl').textContent = n ? `${n} ${n === 1 ? 'Kugel' : 'Kugeln'}` : '';
    clearTimeout(timer); timer = setTimeout(rechne, 450);
  }

  // „Emma“ oder „Emma, Herzen“ – eine Zeile pro Kugel
  function motivAusText(t) {
    const s = t.trim().toLowerCase();
    if (!s) return null;
    return Object.keys(MOTIVE).find(k => k === s || MOTIVE[k].titel.toLowerCase() === s || MOTIVE[k].titel.toLowerCase().startsWith(s)) || null;
  }
  function listeUebernehmen() {
    const standard = $('#listeMotiv').value;
    const neu = $('#liste').value.split(/\r?\n/).map(zeile => {
      const [name, motiv] = zeile.split(/[,;\t]/);
      return { name: (name || '').trim().slice(0, 20), motiv: motivAusText(motiv || '') || standard };
    }).filter(k => k.name);
    if (!neu.length) return;
    z.kugeln = z.kugeln.filter(k => k.name.trim()).concat(neu);
    $('#liste').value = '';
    $('#listeBox').open = false;
    merkeKugeln(); zeileListe(); rechne();
  }

  // =====================================================================
  // Berechnen – parallel im Hintergrund (Web Worker), Notlösung direkt hier
  // =====================================================================
  const auftrag3d = (k, groesse) => ({
    key: `k|${k.name.trim()}|${k.motiv}|${groesse}`, typ: 'kugel',
    p: { name: k.name.trim(), motiv: k.motiv, einstellungen: { hoehe: z.hoehe, groesse } },
  });
  const auftragGravur = k => ({
    key: `g|${k.name.trim()}|${k.motiv}|${z.form}|${z.dGravur}|${z.mitMotiv}`, typ: 'gravur',
    p: { name: k.name, motiv: k.motiv, form: z.form, durchmesser: z.dGravur, mitMotiv: z.mitMotiv },
  });
  const auftragLaser = k => (z.art === 'gravur' ? auftragGravur(k) : auftrag3d(k, 1));

  function benoetigt() {
    const liste = [];
    for (const k of z.kugeln) {
      if (!k.name.trim()) continue;
      if (mit3d()) liste.push(auftrag3d(k, z.groesse));
      if (mitLaser()) liste.push(auftragLaser(k));
    }
    return liste;
  }

  let rechner = [];          // { w, frei, bereit, key }
  let warteschlange = [];
  let ohneWorker = false, direktLaeuft = false;
  const laeuft = () => new Set(rechner.filter(r => !r.frei && r.key).map(r => r.key));

  function rechnerBeenden() { rechner.forEach(r => r.w.terminate()); rechner = []; warteschlange = []; }

  let codeUrl = null;
  function workerCode() {
    if (!codeUrl) {
      const teile = ['lib-clipper', 'lib-opentype', 'lib-earcut', 'app-code'].map(id => document.getElementById(id).textContent);
      codeUrl = URL.createObjectURL(new Blob([teile.join('\n;\n')], { type: 'text/javascript' }));
    }
    return codeUrl;
  }

  function aufNotloesung(grund) {
    if (ohneWorker) return;
    console.warn('Hintergrund-Rechner geht nicht – rechne direkt.', grund);
    ohneWorker = true;
    rechnerBeenden();
    rechne();
  }

  function rechnerHolen() {
    let r = rechner.find(x => x.frei);
    const max = Math.min(4, Math.max(1, (navigator.hardwareConcurrency || 2) - 1));
    if (!r && rechner.length < max) {
      let w;
      try { w = new Worker(workerCode()); } catch (e) { aufNotloesung(e); return null; }
      r = { w, frei: true, bereit: false, key: null };
      w.onmessage = e => {
        const d = e.data;
        if (d.typ === 'bereit') { r.bereit = true; return; }
        r.frei = true;
        z.ergebnisse.set(d.id, d.fehler ? { fehler: d.fehler } : d.ergebnis);
        r.key = null;
        zeigeKarten(); verteile();
      };
      w.onerror = e => { e.preventDefault?.(); if (!r.bereit) aufNotloesung(e.message || e); else console.error(e); };
      w.postMessage({ typ: 'init', schrift: z.puffer.slice(0) });
      rechner.push(r);
    }
    return r;
  }

  function verteile() {
    if (ohneWorker) return direktRechnen();
    while (warteschlange.length) {
      const r = rechnerHolen();
      if (!r || !r.frei) return;
      const a = warteschlange.shift();
      if (z.ergebnisse.has(a.key) || laeuft().has(a.key)) continue;
      r.frei = false; r.key = a.key;
      r.w.postMessage({ id: a.key, typ: a.typ, p: a.p });
    }
  }

  async function direktRechnen() {
    if (direktLaeuft) return;
    direktLaeuft = true;
    while (warteschlange.length) {
      const a = warteschlange.shift();
      if (z.ergebnisse.has(a.key)) continue;
      await new Promise(ok => setTimeout(ok, 30)); // Seite kurz atmen lassen
      try { z.ergebnisse.set(a.key, rechneAuftrag(z.font, a)); }
      catch (err) { z.ergebnisse.set(a.key, { fehler: err.message || String(err) }); }
      zeigeKarten();
    }
    direktLaeuft = false;
  }

  function rechne() {
    if (z.font) {
      const aktiv = laeuft(), drin = new Set();
      warteschlange = benoetigt().filter(a => {
        if (z.ergebnisse.has(a.key) || aktiv.has(a.key) || drin.has(a.key)) return false;
        drin.add(a.key); return true;
      });
      if (!ohneWorker && (!z.puffer || typeof Worker === 'undefined')) ohneWorker = true;
      verteile();
    }
    zeigeKarten();
  }

  // ---------- Ergebnisse holen ----------
  const erg3d = k => z.ergebnisse.get(auftrag3d(k, z.groesse).key);
  function ergLaser(k) {
    const e = z.ergebnisse.get(auftragLaser(k).key);
    if (!e || e.fehler || z.art === 'gravur') return e;
    return { ...e, art: 'schnitt', gesamt: G.skaliere(e.gesamt, z.dSchnitt / D_ORIGINAL) };
  }
  const laserOpt = () => ({ ausschneiden: z.art === 'gravur' && z.ausschneiden });

  // Vorschau-Bilder merken (sonst wird bei jeder fertigen Kugel alles neu gezeichnet)
  const bildSpeicher = new WeakMap();
  function bild(e, art, opt) {
    const sig = art + JSON.stringify(opt);
    let m = bildSpeicher.get(e);
    if (!m) bildSpeicher.set(e, (m = new Map()));
    if (!m.has(sig)) m.set(sig, art === '3d' ? vorschauSvg(e, { breite: 400, farben: opt.farben, titel: false }) : laserVorschau(e, opt));
    return m.get(sig);
  }
  const laserBildCache = new Map(); // skalierte Schnitt-Ergebnisse sind jedes Mal neue Objekte -> nach Schlüssel merken
  function laserBild(k, e) {
    if (z.art === 'gravur') return bild(e, 'laser', laserOpt());
    const sig = `${auftragLaser(k).key}|${z.dSchnitt}`;
    if (!laserBildCache.has(sig)) laserBildCache.set(sig, laserVorschau(e, laserOpt()));
    return laserBildCache.get(sig);
  }

  function status(e, okText) {
    if (!e) return `<div class="status rechnet"><span class="lade"></span> wird berechnet …</div>`;
    if (e.fehler) return `<div class="status fehler">✗ ${esc(e.fehler)}</div>`;
    const p = e.pruefung;
    return p.ok
      ? `<div class="status ok">✓ ${okText}${p.hinweise.length ? ' · ' + esc(p.hinweise.join(' · ')) : ''}</div>`
      : `<div class="status fehler">✗ ${esc(p.fehler.join(' · '))}</div>`;
  }

  function karteHtml(k, i) {
    const titel = `<div class="kopf"><span class="nr">#${i + 1}</span> ${esc(k.name || '–')} <small>${esc(MOTIVE[k.motiv]?.titel || '')}</small></div>`;
    if (!z.font) return `<div class="karte">${titel}<div class="status fehler">Schrift fehlt</div></div>`;
    const teile = [], knoepfe = [], protokoll = [];
    if (mit3d()) {
      const e = erg3d(k);
      const ok = e && !e.fehler;
      teile.push(`<figure><figcaption>3D-Druck · ${Math.round(98 * z.groesse)} mm</figcaption>${ok ? bild(e, '3d', { farben: z.farbig }) : '<div class="leer"></div>'}${status(e, 'Druckbereit')}</figure>`);
      if (ok) {
        knoepfe.push(`<button class="btn secondary small" type="button" data-einzeln="stl" data-i="${i}">STL</button>`,
          `<button class="btn secondary small" type="button" data-einzeln="3mf" data-i="${i}">3MF</button>`);
        protokoll.push(...e.protokoll.map(x => (mitLaser() ? '3D: ' : '') + x));
      }
    }
    if (mitLaser()) {
      const e = ergLaser(k);
      const ok = e && !e.fehler;
      const was = z.art === 'gravur' ? 'Gravur' : 'Ausschneiden';
      teile.push(`<figure><figcaption>Laser · ${was} · ${dLaser()} mm</figcaption>${ok ? laserBild(k, e) : '<div class="leer"></div>'}${status(e, 'Bereit zum Lasern')}</figure>`);
      if (ok) {
        knoepfe.push(`<button class="btn secondary small" type="button" data-einzeln="svg" data-i="${i}">SVG</button>`);
        if (z.art === 'gravur') protokoll.push(...e.protokoll.map(x => (mit3d() ? 'Laser: ' : '') + x));
      }
    }
    return `<div class="karte${teile.length > 1 ? ' doppelt' : ''}">${titel}<div class="bilder">${teile.join('')}</div>
      ${protokoll.length ? `<details><summary>Was wurde gemacht?</summary><ul>${protokoll.map(x => `<li>${esc(x)}</li>`).join('')}</ul></details>` : ''}
      ${knoepfe.length ? `<div class="einzeln">${knoepfe.join('')}</div>` : ''}</div>`;
  }

  // Nur geänderte Karten neu zeichnen
  let kartenAlt = [];
  function zeigeKarten() {
    const liste = z.kugeln.map((k, i) => ({ k, i })).filter(x => x.k.name.trim());
    const box = $('#karten');
    const neu = liste.map(({ k, i }) => karteHtml(k, i));
    if (neu.length !== kartenAlt.length) { box.innerHTML = neu.join(''); }
    else neu.forEach((h, j) => { if (h !== kartenAlt[j]) box.children[j].outerHTML = h; });
    kartenAlt = neu;
    $('#leer').hidden = liste.length > 0;
    zeigeLeiste(liste);
  }

  function zustandListe(liste) {
    let fertig = 0, offen = 0;
    for (const { k } of liste) {
      const es = [];
      if (mit3d()) es.push(erg3d(k));
      if (mitLaser()) es.push(z.ergebnisse.get(auftragLaser(k).key));
      if (es.every(e => e)) fertig++; else offen++;
    }
    return { fertig, offen };
  }

  function zeigeLeiste(liste) {
    const { fertig, offen } = zustandListe(liste);
    const n = liste.length;
    const bereit = z.font && n > 0 && offen === 0;
    $('#leisteText').innerHTML = !z.font ? 'Erst die Schrift wählen'
      : !n ? 'Noch keine Namen'
        : offen ? `<span class="lade"></span> ${fertig} von ${n} berechnet …`
          : `${n} ${n === 1 ? 'Kugel' : 'Kugeln'} fertig`;
    $('#laden3mf').hidden = $('#ladenStl').hidden = !mit3d();
    $('#ladenSvg').hidden = !mitLaser();
    for (const id of ['#ladenAlles', '#laden3mf', '#ladenStl', '#ladenSvg']) $(id).disabled = !bereit || beschaeftigt;
    if (bereit && mit3d()) {
      const p = plattenAnzahl();
      $('#laden3mf').textContent = p > 1 ? `3MF (${p} Platten)` : '3MF';
    } else $('#laden3mf').textContent = '3MF';
  }

  // =====================================================================
  // Herunterladen
  // =====================================================================
  const dateiName = s => s.replace(/[^\p{L}\p{N}#_-]+/gu, '-').replace(/^-|-$/g, '') || 'Kugel';
  const nr = i => String(i + 1).padStart(2, '0');
  const fertige = () => z.kugeln.map((k, i) => ({ k, i })).filter(x => x.k.name.trim());

  function speichern(daten, name, typ) {
    const url = URL.createObjectURL(daten instanceof Blob ? daten : new Blob([daten], { type: typ }));
    const a = Object.assign(document.createElement('a'), { href: url, download: name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  // --- 3D ---
  const gut3d = () => fertige().map(x => ({ ...x, e: erg3d(x.k) })).filter(x => x.e && !x.e.fehler);
  const plattenEintrag = ({ k, i, e }) => ({ titel: `#${i + 1} ${k.name.trim()}`, gesamt: e.gesamt, hoehe: z.hoehe });
  const druckGroesse = e => G.grenzen(G.spiegleX(e.gesamt));

  // so viele Kugeln wie auf eine P1S-Platte passen, dann nächste Platte
  function platten() {
    const gruppen = []; let akt = [];
    for (const x of gut3d()) {
      const probe = akt.concat(x);
      if (akt.length && !passtAufPlatte(probe.map(y => druckGroesse(y.e)))) { gruppen.push(akt); akt = [x]; }
      else akt = probe;
    }
    if (akt.length) gruppen.push(akt);
    return gruppen;
  }
  let plattenSig = '', plattenZahl = 0;
  function plattenAnzahl() {
    const sig = gut3d().map(x => auftrag3d(x.k, z.groesse).key).join('/');
    if (sig !== plattenSig) { plattenSig = sig; plattenZahl = platten().length; }
    return plattenZahl;
  }
  const plattenName = (gruppe, p, anzahl) => `${anzahl > 1 ? `Platte-${p + 1}_` : ''}${gruppe.map(x => dateiName(x.k.name.trim())).join('_')}`.slice(0, 120);
  function dateien3mf() {
    const gr = platten();
    return gr.map((g, p) => [`${plattenName(g, p, gr.length)}.3mf`, platte3mf(g.map(plattenEintrag))]);
  }
  const dateiStl = ({ k, i, e }) => [`${nr(i)}_${dateiName(k.name.trim())}_${k.motiv}.stl`, stl(e.gesamt, z.hoehe)];

  // --- Laser ---
  const artName = () => (z.art === 'gravur' ? 'Gravur' : 'Schnitt');
  const gutLaser = () => fertige().map(x => ({ ...x, e: ergLaser(x.k) })).filter(x => x.e && !x.e.fehler);
  const svgEintrag = ({ k, i, e }) => ({ titel: `#${i + 1} ${k.name.trim()}`, e, opt: laserOpt() });
  const enc = new TextEncoder();
  function dateiSvgAlle() {
    const liste = gutLaser();
    const n = liste.length;
    return [`${artName()}_${n === 1 ? dateiName(liste[0].k.name.trim()) : `alle-${n}-Kugeln`}.svg`, enc.encode(laserSvg(liste.map(svgEintrag)))];
  }
  const dateiSvg = x => [`${nr(x.i)}_${artName()}_${dateiName(x.k.name.trim())}_${x.k.motiv}.svg`, enc.encode(laserSvg([svgEintrag(x)]))];

  const fehlerHinweis = (liste, was) => {
    const weg = fertige().length - liste.length;
    if (weg > 0) zeigeToast(`${weg} ${weg === 1 ? 'Kugel hat' : 'Kugeln haben'} einen Fehler und ${weg === 1 ? 'ist' : 'sind'} nicht in der ${was}-Datei.`);
  };

  let beschaeftigt = false;
  async function mitWarten(knopf, arbeit) {
    if (beschaeftigt) return;
    beschaeftigt = true;
    const alt = knopf.innerHTML;
    knopf.innerHTML = '<span class="lade hell"></span> wird gepackt …';
    zeigeLeiste(fertige());
    await new Promise(ok => setTimeout(ok, 40));
    try { await arbeit(); }
    catch (e) { console.error(e); alert('Die Datei konnte nicht erstellt werden: ' + (e.message || e)); }
    finally { knopf.innerHTML = alt; beschaeftigt = false; zeigeLeiste(fertige()); }
  }

  const ZIP_NAME = () => `Kugeln_${new Date().toISOString().slice(0, 10)}`;

  async function lade3mf() {
    const d = dateien3mf();
    fehlerHinweis(gut3d(), '3MF');
    if (d.length === 1) speichern(d[0][1], d[0][0], 'model/3mf');
    else speichern(await zipDatei(d), `${ZIP_NAME()}_3MF-${d.length}-Platten.zip`, 'application/zip');
  }
  async function ladeStl() {
    const d = gut3d().map(dateiStl);
    fehlerHinweis(d, 'STL');
    if (d.length === 1) speichern(d[0][1], d[0][0], 'model/stl');
    else speichern(await zipDatei(d), `${ZIP_NAME()}_STL.zip`, 'application/zip');
  }
  function ladeSvg() {
    fehlerHinweis(gutLaser(), 'SVG');
    const [name, daten] = dateiSvgAlle();
    speichern(daten, name, 'image/svg+xml');
  }
  async function ladeAlles() {
    const d = [];
    if (mit3d()) {
      for (const [n, x] of dateien3mf()) d.push([`3D-Druck/3MF für Bambu Studio/${n}`, x]);
      for (const x of gut3d()) { const [n, b] = dateiStl(x); d.push([`3D-Druck/STL/${n}`, b]); }
    }
    if (mitLaser() && gutLaser().length) {
      const [n, x] = dateiSvgAlle();
      d.push([`Laser/${n}`, x]);
      for (const x of gutLaser()) { const [m, b] = dateiSvg(x); d.push([`Laser/einzeln/${m}`, b]); }
    }
    d.push(['LIES-MICH.txt', enc.encode(liesMich())]);
    speichern(await zipDatei(d), `${ZIP_NAME()}.zip`, 'application/zip');
  }

  function liesMich() {
    const zeilen = ['Namenskugeln – Druck- und Laser-Dateien', ''];
    zeilen.push('Kugeln:', ...fertige().map(({ k, i }) => `  #${i + 1}  ${k.name.trim()}  (${MOTIVE[k.motiv]?.titel || k.motiv})`), '');
    if (mit3d()) zeilen.push(
      '3D-Druck (Ordner „3D-Druck“)',
      `  Größe ${Math.round(z.groesse * 100)} % (ca. ${Math.round(98 * z.groesse)} mm breit), Dicke ${String(z.hoehe).replace('.', ',')} mm.`,
      '  3MF: eine Datei pro Druckplatte (Bambu Lab P1S, 256 × 256 mm). In Bambu Studio öffnen → slicen → drucken.',
      '  STL: jede Kugel einzeln, für jeden anderen Slicer.',
      '  Alle Kugeln liegen UMGEDREHT (Schauseite unten auf der Platte) – das ist richtig so.',
      '  Empfohlen: Düse 0,4 mm, Schicht 0,2 mm.', '');
    if (mitLaser()) zeilen.push(
      `Laser (Ordner „Laser“) – ${z.art === 'gravur' ? 'Gravieren' : 'Ausschneiden'}, ${dLaser()} mm`,
      '  SVG für LightBurn: Datei → Importieren. Die Größe stimmt schon (Millimeter).',
      '  Schwarz = Gravieren (Modus „Füllen“) · Rot = Ausschneiden (Modus „Linie“) · Blau = nur Hilfslinie (Ausgabe aus).',
      '  Die Schrift ist schon in Linien umgewandelt – sie muss nicht installiert sein.', '');
    return zeilen.join('\r\n');
  }

  function ladeEinzeln(was, i) {
    const k = z.kugeln[i];
    if (was === 'stl') { const [n, d] = dateiStl({ k, i, e: erg3d(k) }); speichern(d, n, 'model/stl'); }
    if (was === '3mf') speichern(platte3mf([plattenEintrag({ k, i, e: erg3d(k) })]), `${nr(i)}_${dateiName(k.name.trim())}_${k.motiv}.3mf`, 'model/3mf');
    if (was === 'svg') { const [n, d] = dateiSvg({ k, i, e: ergLaser(k) }); speichern(d, n, 'image/svg+xml'); }
  }

  // ---------- ZIP (mit Kompression, wenn der Browser es kann; Umlaute im Dateinamen ok) ----------
  const CRC = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
    return t;
  })();
  function crc32(d) { let c = 0xffffffff; for (let i = 0; i < d.length; i++) c = CRC[(c ^ d[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
  async function packen(daten) {
    if (typeof CompressionStream === 'undefined') return null;
    try {
      const s = new Blob([daten]).stream().pipeThrough(new CompressionStream('deflate-raw'));
      return new Uint8Array(await new Response(s).arrayBuffer());
    } catch (e) { return null; }
  }
  async function zipDatei(dateien) {
    const jetzt = new Date();
    const zeit = (jetzt.getHours() << 11) | (jetzt.getMinutes() << 5) | (jetzt.getSeconds() >> 1);
    const datum = ((jetzt.getFullYear() - 1980) << 9) | ((jetzt.getMonth() + 1) << 5) | jetzt.getDate();
    const teile = [], zentral = [];
    let off = 0;
    for (const [name, roh] of dateien) {
      const nb = enc.encode(name), crc = crc32(roh);
      const klein = await packen(roh);
      const gepackt = klein && klein.length < roh.length;
      const daten = gepackt ? klein : roh, methode = gepackt ? 8 : 0;
      const h = new DataView(new ArrayBuffer(30));
      h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, methode, true);
      h.setUint16(10, zeit, true); h.setUint16(12, datum, true);
      h.setUint32(14, crc, true); h.setUint32(18, daten.length, true); h.setUint32(22, roh.length, true);
      h.setUint16(26, nb.length, true);
      teile.push(new Uint8Array(h.buffer), nb, daten);
      const c = new DataView(new ArrayBuffer(46));
      c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, methode, true);
      c.setUint16(12, zeit, true); c.setUint16(14, datum, true);
      c.setUint32(16, crc, true); c.setUint32(20, daten.length, true); c.setUint32(24, roh.length, true);
      c.setUint16(28, nb.length, true); c.setUint32(42, off, true);
      zentral.push(new Uint8Array(c.buffer), nb);
      off += 30 + nb.length + daten.length;
    }
    const zl = zentral.reduce((s, x) => s + x.length, 0);
    const e = new DataView(new ArrayBuffer(22));
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, dateien.length, true); e.setUint16(10, dateien.length, true);
    e.setUint32(12, zl, true); e.setUint32(16, off, true);
    return new Blob([...teile, ...zentral, new Uint8Array(e.buffer)], { type: 'application/zip' });
  }

  // ---------- kleine Meldung ----------
  let toastTimer;
  function zeigeToast(text) {
    const t = $('#toast');
    t.textContent = text; t.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 5000);
  }

  // =====================================================================
  // Ereignisse
  // =====================================================================
  $('#zeilen').addEventListener('input', eingabe);
  $('#zeilen').addEventListener('change', eingabe);
  $('#zeilen').addEventListener('keydown', e => {
    if (e.key !== 'Enter' || !e.target.matches('[data-name]')) return;
    const i = +e.target.closest('.zeile').dataset.i;
    if (i === z.kugeln.length - 1) $('#plus').click();
    else $(`#zeilen .zeile[data-i="${i + 1}"] [data-name]`).focus();
  });
  $('#zeilen').addEventListener('click', e => {
    if (!e.target.closest('[data-weg]')) return;
    z.kugeln.splice(+e.target.closest('.zeile').dataset.i, 1);
    if (!z.kugeln.length) z.kugeln.push({ name: '', motiv: 'schneeflocken' });
    merkeKugeln(); zeileListe(); rechne();
  });
  $('#plus').addEventListener('click', () => {
    z.kugeln.push({ name: '', motiv: z.kugeln.at(-1)?.motiv || 'schneeflocken' });
    merkeKugeln(); zeileListe();
    $('#zeilen .zeile:last-child [data-name]').focus();
  });
  $('#alleWeg').addEventListener('click', () => {
    if (z.kugeln.some(k => k.name.trim()) && !confirm('Alle Namen aus der Liste löschen?')) return;
    z.kugeln = [{ name: '', motiv: z.kugeln[0]?.motiv || 'schneeflocken' }];
    merkeKugeln(); zeileListe(); rechne();
  });
  $('#motivAlle').innerHTML = '<option value="">Motiv für alle …</option>' + motivOptionen('');
  $('#motivAlle').addEventListener('change', e => {
    if (!e.target.value) return;
    z.kugeln.forEach(k => { k.motiv = e.target.value; });
    e.target.value = '';
    merkeKugeln(); zeileListe(); rechne();
  });
  $('#listeMotiv').innerHTML = motivOptionen('schneeflocken');
  $('#listeOk').addEventListener('click', listeUebernehmen);

  $('#karten').addEventListener('click', e => { const b = e.target.closest('[data-einzeln]'); if (b) ladeEinzeln(b.dataset.einzeln, +b.dataset.i); });
  $('#ladenAlles').addEventListener('click', e => mitWarten(e.currentTarget, ladeAlles));
  $('#laden3mf').addEventListener('click', e => mitWarten(e.currentTarget, lade3mf));
  $('#ladenStl').addEventListener('click', e => mitWarten(e.currentTarget, ladeStl));
  $('#ladenSvg').addEventListener('click', e => mitWarten(e.currentTarget, ladeSvg));

  const neu = () => { zeigeEinstellungen(); rechne(); };
  const setze = (feld, wert) => { z[feld] = wert; merke('kw.ws.' + feld, wert); neu(); };
  $$('[data-modus]').forEach(b => b.addEventListener('click', () => setze('modus', b.dataset.modus)));
  $$('[data-art]').forEach(b => b.addEventListener('click', () => setze('art', b.dataset.art)));
  $$('[data-form]').forEach(b => b.addEventListener('click', () => setze('form', b.dataset.form)));
  $('#mitMotiv').addEventListener('change', e => setze('mitMotiv', e.target.checked));
  $('#ausschneiden').addEventListener('change', e => setze('ausschneiden', e.target.checked));
  $('#farbig').addEventListener('change', e => setze('farbig', e.target.checked));
  $('#durchmesser').addEventListener('change', e => {
    const [min, max] = D_GRENZEN[z.art];
    const v = Math.round(Math.min(max, Math.max(min, parseFloat(String(e.target.value).replace(',', '.')) || dLaser())));
    setze(z.art === 'gravur' ? 'dGravur' : 'dSchnitt', v);
  });
  $('#hoehe').addEventListener('change', e => {
    const v = Math.min(10, Math.max(2, parseFloat(String(e.target.value).replace(',', '.')) || STANDARD.hoehe));
    setze('hoehe', v); // gilt beim Herunterladen
  });
  $('#groesse').addEventListener('input', e => {
    z.groesse = Math.max(STANDARD.minGroesse, (+e.target.value || 100) / 100);
    $('#groesseWert').textContent = `${Math.round(z.groesse * 100)} % · ${Math.round(98 * z.groesse)} mm`;
  });
  $('#groesse').addEventListener('change', () => setze('groesse', z.groesse));
  $('#schriftKnopf').addEventListener('click', () => $('#schriftDatei').click());
  $('#schriftWaehlen').addEventListener('click', () => $('#schriftDatei').click());
  $('#schriftDatei').addEventListener('change', schriftGewaehlt);

  start();
}
