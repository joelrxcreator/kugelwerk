// LightBurn-taugliche SVG-Datei (Maße in mm).
// Farben = Ebenen in LightBurn:
//   Schwarz #000000 (Ebene 00) = GRAVIEREN  (gefüllte Flächen, Modus „Füllen“)
//   Rot     #FF0000 (Ebene 02) = AUSSCHNEIDEN (Linie)
//   Blau    #0000FF (Ebene 01) = nur HILFSLINIE zum Ausrichten (Ausgabe aus)

import * as G from '../../generator/js/geo.js?v=6';

export const FARBE = { gravur: '#000000', schnitt: '#FF0000', hilfe: '#0000FF' };
const ABSTAND = 5; // mm zwischen den Kugeln

// Form (y oben, mm) -> SVG-Pfad (y unten), verschoben um (ox, oy)
const pfad = (form, ox, oy) => form.map(p => 'M' + p.map(([x, y]) => `${(x + ox).toFixed(3)} ${(oy - y).toFixed(3)}`).join(' L') + ' Z').join(' ');
const xml = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

// Was wird pro Kugel gelasert?  k = Ergebnis (gravur oder schnitt), opt.ausschneiden = Scheibe auch ausschneiden
export function ebenen(k, { ausschneiden = false } = {}) {
  if (k.art === 'schnitt') return { gravur: [], schnitt: k.gesamt, hilfe: [] };
  const rand = k.umriss.concat(k.loch);
  return ausschneiden ? { gravur: k.gravur, schnitt: rand, hilfe: [] } : { gravur: k.gravur, schnitt: [], hilfe: rand };
}

// Anordnung: Raster, möglichst quadratisch
export function anordnen(kugeln) {
  const bs = kugeln.map(k => { const e = ebenen(k.e, k.opt); return G.grenzen(e.gravur.concat(e.schnitt, e.hilfe)); });
  const n = kugeln.length, sp = Math.ceil(Math.sqrt(n));
  const zb = Math.max(...bs.map(b => b.b)), zh = Math.max(...bs.map(b => b.h));
  const pos = bs.map((b, i) => {
    const c = i % sp, r = Math.floor(i / sp);
    return [ABSTAND + c * (zb + ABSTAND) + zb / 2 - b.cx, ABSTAND + r * (zh + ABSTAND) + zh / 2 + b.cy];
  });
  const zeilen = Math.ceil(n / sp);
  return { pos, breite: 2 * ABSTAND + sp * zb + (sp - 1) * ABSTAND, hoehe: 2 * ABSTAND + zeilen * zh + (zeilen - 1) * ABSTAND };
}

// kugeln: [{ titel, e (Ergebnis), opt }]
export function laserSvg(kugeln) {
  const { pos, breite, hoehe } = anordnen(kugeln);
  const gruppen = kugeln.map((k, i) => {
    const [ox, oy] = pos[i], e = ebenen(k.e, k.opt);
    let g = `<g id="${xml(k.titel.replace(/\s+/g, '_'))}">`;
    if (e.hilfe.length) g += `<path d="${pfad(e.hilfe, ox, oy)}" fill="none" stroke="${FARBE.hilfe}" stroke-width="0.1"/>`;
    if (e.gravur.length) g += `<path d="${pfad(e.gravur, ox, oy)}" fill="${FARBE.gravur}" fill-rule="evenodd" stroke="none"/>`;
    if (e.schnitt.length) g += `<path d="${pfad(e.schnitt, ox, oy)}" fill="none" stroke="${FARBE.schnitt}" stroke-width="0.1"/>`;
    return g + '</g>';
  }).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!-- Namenskugeln · Laser-Generator. Schwarz = gravieren (Füllen), Rot = ausschneiden (Linie), Blau = nur Hilfslinie (nicht lasern). -->
<svg xmlns="http://www.w3.org/2000/svg" width="${breite.toFixed(2)}mm" height="${hoehe.toFixed(2)}mm" viewBox="0 0 ${breite.toFixed(3)} ${hoehe.toFixed(3)}">
${gruppen}
</svg>
`;
}

// Bildschirm-Vorschau: Holz-Scheibe, Gravur dunkel, Schnitt rot
export function vorschau(k, opt = {}) {
  const e = ebenen(k, opt);
  const alles = e.gravur.concat(e.schnitt, e.hilfe);
  const b = G.grenzen(alles), m = 3;
  const holz = k.art === 'schnitt' ? k.gesamt : k.umriss.concat(k.loch);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${(b.x0 - m).toFixed(2)} ${(-b.y1 - m).toFixed(2)} ${(b.b + 2 * m).toFixed(2)} ${(b.h + 2 * m).toFixed(2)}">
    <path d="${pfad(holz, 0, 0)}" fill="#e2c49c" fill-rule="evenodd"/>
    ${e.gravur.length ? `<path d="${pfad(e.gravur, 0, 0)}" fill="#5a3b22" fill-rule="evenodd"/>` : ''}
    ${e.schnitt.length ? `<path d="${pfad(e.schnitt, 0, 0)}" fill="none" stroke="#d62b1f" stroke-width="0.5"/>` : ''}
    ${e.hilfe.length ? `<path d="${pfad(e.hilfe, 0, 0)}" fill="none" stroke="#2b5bd6" stroke-width="0.4" stroke-dasharray="2 1.5"/>` : ''}
  </svg>`;
}
