// Laser-Generator: Name + Motiv -> SVG für LightBurn (gravieren oder ausschneiden).
// Aufruf aus dem Backoffice wie der 3D-Generator: laser/?titel=…&kugeln=[{"nr":"#07","name":"Emma","motiv":"herzen"}]
// Schrift, Motive und die 3D-Kugel-Berechnung kommen aus ../generator/ (nichts doppelt).

import { schriftLaden, schriftSpeichern } from '../generator/js/schrift.js?v=6';
import { MOTIVE } from '../generator/js/einstellungen.js?v=6';
import * as G from '../generator/js/geo.js?v=6';
import { baueGravur } from './js/gravur.js?v=1';
import { laserSvg, vorschau } from './js/svg.js?v=1';

const MAX = 8; // so viele Kugeln auf einmal (Alex: 5–8 Namen gehen)
const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const lies = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d; } catch (e) { return d; } };
const merke = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { } };

const z = {
  font: null, teileDaten: null, puffer: null, titel: '',
  kugeln: [],
  ergebnisse: new Map(),
  art: lies('kw.laser.art', 'gravur'),          // 'gravur' | 'schnitt'
  form: lies('kw.laser.form', 'kreis'),         // 'kreis' | 'kugel'
  dGravur: lies('kw.laser.dGravur', 80),
  dSchnitt: lies('kw.laser.dSchnitt', 98),
  mitMotiv: lies('kw.laser.mitMotiv', true),
  ausschneiden: lies('kw.laser.ausschneiden', false),
};
const D_ORIGINAL = 2 * 48.988; // Breite der 3D-Kugel
const D_GRENZEN = { gravur: [40, 200], schnitt: [90, 200] };

// ---------- Start ----------
async function start() {
  const p = new URLSearchParams(location.search);
  z.titel = p.get('titel') || '';
  try { z.kugeln = JSON.parse(p.get('kugeln') || '[]').slice(0, MAX); } catch (e) { z.kugeln = []; }
  if (!z.kugeln.length) z.kugeln = [{ nr: '', name: '', motiv: 'schneeflocken' }];
  if (z.titel) $('#untertitel').textContent = z.titel;
  z.teileDaten = await (await fetch('../generator/vorlagen/teile.json?v=1')).json();
  try { const s = await schriftLaden(); if (s) Object.assign(z, { font: s.font, schriftName: s.name, puffer: s.puffer }); }
  catch (e) { console.warn(e); }
  zeigeSchrift(); zeigeOptionen(); zeileListe(); rechne();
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
  if (!f) return;
  try {
    z.schriftName = await schriftSpeichern(f);
    const neu = await schriftLaden();
    Object.assign(z, { font: neu.font, puffer: neu.puffer });
    rechnerBeenden(); z.ergebnisse.clear(); zeigeSchrift(); rechne();
  } catch (err) { alert('Diese Datei konnte nicht gelesen werden. Bitte die .otf- oder .ttf-Datei von Heartland Script wählen.'); }
  e.target.value = '';
}

// ---------- Optionen ----------
const dAktuell = () => (z.art === 'gravur' ? z.dGravur : z.dSchnitt);

function zeigeOptionen() {
  document.querySelectorAll('[data-art]').forEach(b => { b.classList.toggle('on', b.dataset.art === z.art); b.setAttribute('aria-checked', b.dataset.art === z.art); });
  document.querySelectorAll('[data-form]').forEach(b => { b.classList.toggle('on', b.dataset.form === z.form); b.setAttribute('aria-checked', b.dataset.form === z.form); });
  const g = z.art === 'gravur';
  $('#formWahl').hidden = !g;
  $('#mitMotivBox').hidden = !g;
  $('#ausschneidenBox').hidden = !g;
  $('#mitMotiv').checked = z.mitMotiv;
  $('#ausschneiden').checked = z.ausschneiden;
  const [min, max] = D_GRENZEN[z.art];
  Object.assign($('#durchmesser'), { min, max, value: dAktuell() });
  $('#erklaerung').innerHTML = g
    ? `Name ${z.mitMotiv ? 'und Motive werden' : 'wird'} auf eine fertige Holzscheibe <b>graviert</b> (schwarz). ${z.ausschneiden ? 'Die Scheibe wird zusätzlich ausgeschnitten (rot).' : 'Der Umriss der Scheibe ist nur eine Hilfslinie zum Ausrichten (blau, nicht lasern).'} Größe = Breite der Scheibe.`
    : 'Die ganze Kugel wird wie beim 3D-Druck aus Holz <b>ausgeschnitten</b> (rot): Ring, Name und Motive hängen zusammen. Größe = Breite der Kugel (mind. 90 mm, damit die feinen Verbindungen halten).';
}

// ---------- Eingabe ----------
function zeileListe() {
  const opt = m => Object.entries(MOTIVE).map(([k, v]) => `<option value="${k}" ${k === m ? 'selected' : ''}>${v.titel}</option>`).join('');
  $('#zeilen').innerHTML = z.kugeln.map((k, i) => `
    <div class="zeile" data-i="${i}">
      <span class="nr">${esc(k.nr || '#' + (i + 1))}</span>
      <input class="input" data-name value="${esc(k.name)}" placeholder="Name" autocomplete="off" spellcheck="false" maxlength="24">
      <select data-motiv>${opt(k.motiv)}</select>
      <button class="weg" data-weg title="Entfernen" aria-label="Entfernen">×</button>
    </div>`).join('');
  $('#plus').hidden = z.kugeln.length >= MAX;
}

let timer;
function eingabe(e) {
  const row = e.target.closest('.zeile');
  if (!row) return;
  const k = z.kugeln[+row.dataset.i];
  if (e.target.matches('[data-name]')) k.name = e.target.value;
  if (e.target.matches('[data-motiv]')) k.motiv = e.target.value;
  clearTimeout(timer); timer = setTimeout(rechne, 400);
}

// ---------- Berechnen ----------
// Gravieren: schnell, direkt hier. Ausschneiden: die 3D-Kugel-Berechnung im Hintergrund (Rechner aus ../generator/).
const schluessel = k => z.art === 'gravur'
  ? `g|${k.name.trim()}|${k.motiv}|${z.form}|${z.dGravur}|${z.mitMotiv}`
  : `s|${k.name.trim()}|${k.motiv}`;

const VERSION = 6;
let rechner = [];
const unterwegs = new Set(), warteschlange = [];
function rechnerBeenden() { rechner.forEach(r => r.w.terminate()); rechner = []; unterwegs.clear(); warteschlange.length = 0; }
function rechnerHolen() {
  let r = rechner.find(x => x.frei);
  const max = Math.min(4, Math.max(1, (navigator.hardwareConcurrency || 2) - 1));
  if (!r && rechner.length < max) {
    const w = new Worker(`../generator/js/rechner.js?v=${VERSION}`, { type: 'module' });
    w.postMessage({ typ: 'init', schrift: z.puffer.slice(0), teile: z.teileDaten, version: VERSION });
    r = { w, frei: true };
    w.onmessage = e => {
      r.frei = true;
      z.ergebnisse.set(r.key, e.data.fehler ? { fehler: e.data.fehler } : { ...e.data.ergebnis, art: 'schnitt' });
      unterwegs.delete(r.key); zeigeKarten(); verteile();
    };
    w.onerror = e => console.error(e);
    rechner.push(r);
  }
  return r;
}
function verteile() {
  while (warteschlange.length) {
    const r = rechnerHolen();
    if (!r || !r.frei) return;
    const k = warteschlange.shift();
    r.frei = false; r.key = k.key;
    r.w.postMessage({ typ: 'kugel', id: k.key, name: k.name.trim(), motiv: k.motiv, einstellungen: {} });
  }
}

function rechne() {
  if (z.font) for (const k of z.kugeln) {
    const key = schluessel(k);
    if (!k.name.trim() || z.ergebnisse.has(key) || unterwegs.has(key)) continue;
    if (z.art === 'gravur') {
      try { z.ergebnisse.set(key, baueGravur({ font: z.font, teileDaten: z.teileDaten, name: k.name, motiv: k.motiv, form: z.form, durchmesser: z.dGravur, mitMotiv: z.mitMotiv })); }
      catch (err) { z.ergebnisse.set(key, { fehler: err.message || String(err) }); }
    } else { unterwegs.add(key); warteschlange.push({ ...k, key }); }
  }
  verteile();
  zeigeKarten();
}

// Ergebnis in der gewünschten Größe (Ausschneiden: 3D-Kugel auf die Größe skalieren)
function fertigesErgebnis(k) {
  const e = z.ergebnisse.get(schluessel(k));
  if (!e || e.fehler || e.art !== 'schnitt') return e;
  const s = z.dSchnitt / D_ORIGINAL;
  return { ...e, gesamt: G.skaliere(e.gesamt, s) };
}
const optionen = () => ({ ausschneiden: z.art === 'gravur' && z.ausschneiden });

function zeigeKarten() {
  let fertig = 0;
  $('#karten').innerHTML = z.kugeln.map((k, i) => {
    const titel = `<div class="kopf">${esc(k.nr || '#' + (i + 1))} ${esc(k.name || '–')} <small>${esc(MOTIVE[k.motiv]?.titel || '')}</small></div>`;
    if (!k.name.trim()) return `<div class="karte">${titel}<div class="status rechnet">Name eingeben</div></div>`;
    if (!z.font) return `<div class="karte">${titel}<div class="status fehler">Schrift fehlt</div></div>`;
    const e = fertigesErgebnis(k);
    if (!e) return `<div class="karte">${titel}<div class="status rechnet">wird berechnet …</div></div>`;
    if (e.fehler) return `<div class="karte">${titel}<div class="status fehler">${esc(e.fehler)}</div></div>`;
    fertig++;
    const p = e.pruefung;
    const status = p.ok
      ? `<div class="status ok">✓ Bereit zum Lasern${p.hinweise.length ? ' · ' + esc(p.hinweise.join(' · ')) : ''}</div>`
      : `<div class="status fehler">✗ ${esc(p.fehler.join(' · '))}</div>`;
    return `<div class="karte">${titel}${vorschau(e, optionen())}${status}
      <details><summary>Was wurde gemacht?</summary><ul>${e.protokoll.map(x => `<li>${esc(x)}</li>`).join('')}</ul></details>
      <button class="btn secondary small stl" data-einzeln="${i}">SVG einzeln</button></div>`;
  }).join('');
  const alle = z.kugeln.filter(k => k.name.trim());
  $('#ladenSvg').disabled = !alle.length || fertig !== alle.length;
  $('#ladenSvg').textContent = `SVG für LightBurn herunterladen (${alle.length} ${alle.length === 1 ? 'Kugel' : 'Kugeln'})`;
}

// ---------- Herunterladen ----------
function speichern(text, name) {
  const url = URL.createObjectURL(new Blob([text], { type: 'image/svg+xml' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
const dateiName = s => s.replace(/[^\p{L}\p{N}#_-]+/gu, '-').replace(/^-|-$/g, '');
const eintrag = (k, i) => ({ titel: `${k.nr || '#' + (i + 1)} ${k.name.trim()}`, e: fertigesErgebnis(k), opt: optionen() });
const artName = () => (z.art === 'gravur' ? 'Gravur' : 'Schnitt');

function ladeAlle() {
  const liste = z.kugeln.filter(k => k.name.trim()).map(eintrag);
  const name = [artName(), z.titel && dateiName(z.titel), ...liste.map(x => dateiName(x.titel.split(' ').slice(1).join(' ')))].filter(Boolean).join('_');
  speichern(laserSvg(liste), name + '.svg');
}
function ladeEinzeln(i) {
  const k = z.kugeln[i];
  speichern(laserSvg([eintrag(k, i)]), dateiName(`${artName()}_${k.name.trim()}_${k.motiv}`) + '.svg');
}

// ---------- Ereignisse ----------
$('#zeilen').addEventListener('input', eingabe);
$('#zeilen').addEventListener('change', eingabe);
$('#zeilen').addEventListener('click', e => {
  if (!e.target.closest('[data-weg]')) return;
  z.kugeln.splice(+e.target.closest('.zeile').dataset.i, 1);
  if (!z.kugeln.length) z.kugeln.push({ nr: '', name: '', motiv: 'schneeflocken' });
  zeileListe(); rechne();
});
$('#plus').addEventListener('click', () => {
  if (z.kugeln.length >= MAX) return;
  z.kugeln.push({ nr: '', name: '', motiv: z.kugeln.at(-1)?.motiv || 'schneeflocken' });
  zeileListe(); $('#zeilen .zeile:last-child [data-name]').focus(); zeigeKarten();
});
$('#karten').addEventListener('click', e => { const b = e.target.closest('[data-einzeln]'); if (b) ladeEinzeln(+b.dataset.einzeln); });
$('#ladenSvg').addEventListener('click', ladeAlle);

const neu = () => { zeigeOptionen(); rechne(); };
document.querySelectorAll('[data-art]').forEach(b => b.addEventListener('click', () => { z.art = b.dataset.art; merke('kw.laser.art', z.art); neu(); }));
document.querySelectorAll('[data-form]').forEach(b => b.addEventListener('click', () => { z.form = b.dataset.form; merke('kw.laser.form', z.form); neu(); }));
$('#mitMotiv').addEventListener('change', e => { z.mitMotiv = e.target.checked; merke('kw.laser.mitMotiv', z.mitMotiv); neu(); });
$('#ausschneiden').addEventListener('change', e => { z.ausschneiden = e.target.checked; merke('kw.laser.ausschneiden', z.ausschneiden); neu(); });
$('#durchmesser').addEventListener('change', e => {
  const [min, max] = D_GRENZEN[z.art];
  const v = Math.round(Math.min(max, Math.max(min, parseFloat(String(e.target.value).replace(',', '.')) || dAktuell())));
  e.target.value = v;
  if (z.art === 'gravur') { z.dGravur = v; merke('kw.laser.dGravur', v); } else { z.dSchnitt = v; merke('kw.laser.dSchnitt', v); }
  neu();
});
$('#schriftKnopf').addEventListener('click', () => $('#schriftDatei').click());
$('#schriftWaehlen').addEventListener('click', () => $('#schriftDatei').click());
$('#schriftDatei').addEventListener('change', schriftGewaehlt);
$('#zurueck').addEventListener('click', e => {
  try { if (window.opener && !window.opener.closed) { e.preventDefault(); window.opener.focus(); window.close(); } } catch (err) { }
});

start();
