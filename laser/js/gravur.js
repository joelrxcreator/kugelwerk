// Gravur-Kugel: Name (+ Motive) zum GRAVIEREN auf eine Holzscheibe / fertige Sperrholzkugel.
// Keine Brücken nötig (nichts wird ausgeschnitten) – der Name wird nur schön mittig gesetzt
// und die Motive sitzen diagonal am Rand (wie bei der 3D-Kugel).
// Alle Maße in mm, Mitte der Kugel = (0,0), y nach oben.

import * as G from '../../generator/js/geo.js?v=6';
import { nameZuForm } from '../../generator/js/schrift.js?v=6';
import { MOTIVE } from '../../generator/js/einstellungen.js?v=6';
import { teilForm } from '../../generator/js/kugel.js?v=6';

export const GRAVUR = {
  rand: 0.07,          // Abstand Inhalt -> Kugelrand (Anteil vom Durchmesser), mind. 3 mm
  motivGroesse: 0.72,  // Motive im Verhältnis zur 3D-Kugel (dort sitzen sie am Ring)
  luft: 1.2,           // Mindestabstand Name <-> Motiv in mm
  lochD: 4,            // Aufhänge-Loch (Kreis-Form), Durchmesser
  lochRand: 4,         // Abstand Loch-Rand -> Scheiben-Rand
  minKern: 7,          // Großbuchstaben kleiner als das -> Hinweis
};

const kreis = (r, cx = 0, cy = 0, n = 180) => {
  const p = [];
  for (let i = 0; i < n; i++) { const a = (i / n) * 2 * Math.PI; p.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); }
  return p;
};
const rad = g => g * Math.PI / 180;

// Umriss der Scheibe: 'kreis' oder 'kugel' (Weihnachtskugel-Form mit Kappe wie die 3D-Kugel)
export function scheibe(teileDaten, form, durchmesser) {
  const R = durchmesser / 2;
  if (form === 'kugel') {
    const r = teileDaten.ring, s = R / r.aussenRadius;
    const f = r.flaechen[0];
    // Loch = das kleinere der beiden Löcher (das große ist das Innere des Rings)
    const loch = f.loecher.slice().sort((a, b) => Math.abs(G.pfadFlaeche(a)) - Math.abs(G.pfadFlaeche(b)))[0];
    return { umriss: [G.skaliere([f.aussen], s)[0]], loch: loch ? G.skaliere([loch], s) : [], R };
  }
  const lr = GRAVUR.lochD / 2;
  return { umriss: [kreis(R)], loch: [kreis(lr, 0, R - GRAVUR.lochRand - lr, 64)], R };
}

export function baueGravur({ font, teileDaten, name, motiv, form = 'kreis', durchmesser = 80, mitMotiv = true }) {
  const protokoll = [], hinweise = [];
  const s0 = scheibe(teileDaten, form, durchmesser);
  const R = s0.R;
  const rIn = R - Math.max(3, GRAVUR.rand * durchmesser); // Inhalt bleibt innerhalb dieses Kreises

  const roh = G.vereinige(nameZuForm(font, name.trim()));
  if (!roh.length) throw new Error('Name ist leer');
  const kern = ((font.tables && font.tables.os2 && font.tables.os2.sCapHeight) || 700) * 1000 / (font.unitsPerEm || 1000); // in 1/1000 Geviert

  // Motive vorbereiten (Größe passend zur Scheibe)
  const def = MOTIVE[motiv];
  const motivS = (rIn / teileDaten.ring.innenRadius) * GRAVUR.motivGroesse;
  const stuecke = mitMotiv && def ? def.teile.map(t => {
    const f = G.skaliere(teilForm(teileDaten, t.teil).flat(), motivS);
    let r = 0; for (const p of f) for (const [x, y] of p) r = Math.max(r, Math.hypot(x, y));
    return { f, r, winkel: t.winkel, dreh: t.drehZiel || 0 };
  }) : [];

  // eine Diagonale ausprobieren: Motive an den Rand setzen, Name so groß wie möglich ohne Berührung
  function versuch(spiegeln) {
    const motive = stuecke.map(st => {
      const w = spiegeln ? 180 - st.winkel : st.winkel;
      const d = rIn - st.r;
      return G.verschiebe(G.drehe(st.f, spiegeln ? -st.dreh : st.dreh), Math.cos(rad(w)) * d, Math.sin(rad(w)) * d);
    });
    const sperre = motive.length ? G.versatz(G.vereinige(motive.flat()), GRAVUR.luft) : [];
    const b = G.grenzen(roh);
    // Startgröße: Breite <= 1,7·rIn, Höhe <= 0,9·rIn, alle Punkte im Kreis
    let s = Math.min((1.7 * rIn) / b.b, (0.9 * rIn) / b.h);
    let nf;
    for (let i = 0; i < 60; i++) {
      nf = G.skaliere(roh, s);
      const g = G.grenzen(nf), m = G.schwerpunkt(nf);
      nf = G.verschiebe(nf, -(0.5 * g.cx + 0.5 * m[0]), -(0.5 * g.cy + 0.5 * m[1]));
      let maxD = 0; for (const p of nf) for (const [x, y] of p) maxD = Math.max(maxD, Math.hypot(x, y));
      const frei = maxD <= rIn && !(sperre.length && G.schneide(nf, sperre).length);
      if (frei) break;
      s *= 0.96;
    }
    return { s, nameForm: nf, motive };
  }
  const a = versuch(false), b = stuecke.length ? versuch(true) : null;
  const best = b && b.s > a.s * 1.03 ? b : a;
  if (best === b) protokoll.push('Motive auf der anderen Diagonale – Name wird so größer');

  const capMm = kern * best.s;
  protokoll.push(`Name: ${G.grenzen(best.nameForm).b.toFixed(1)} × ${G.grenzen(best.nameForm).h.toFixed(1)} mm, Großbuchstaben ca. ${capMm.toFixed(1)} mm`);
  if (stuecke.length) protokoll.push(`${def.titel}: ${stuecke.length} Teile am Rand`);
  if (capMm < GRAVUR.minKern) hinweise.push('Langer Name – Schrift wird recht klein');

  // Gravur = alles vereinigt (wichtig für LightBurn: keine überlappenden Flächen)
  const gravur = G.vereinige(best.nameForm.concat(...best.motive));
  return { name, motiv, art: 'gravur', form, durchmesser, umriss: s0.umriss, loch: s0.loch, nameForm: best.nameForm, motive: best.motive, gravur, pruefung: { ok: true, fehler: [], hinweise }, protokoll };
}
