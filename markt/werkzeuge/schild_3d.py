#!/usr/bin/env python3
"""Einmalig: 3D-Druckdateien für den Stand (Bambu Lab P1S + AMS, Weiß + Oliv).

1) Leuchtschild „Deine Weihnachtskugel“ (ca. 10 x 12,7 x 3 cm, im Fuß ca. 13,5 cm hoch):
   - Front (Weiß + Oliv): unten eine durchgehende weiße Platte (1,2 mm, lässt Licht durch, keine Lichtlücken),
     oben drauf 0,4 mm Oliv (QR-Code, Text, Rand) -> nur ein Farbwechsel. Fenster an allen 4 Ecken gefast.
   Unter dem QR: 1 scannen & bestellen · 2 an der Kasse bezahlen · 3 hier am Stand abholen.
   - Gehäuse (Oliv), Deckel (Oliv), Rückwand (Weiß, reflektiert das Licht, 15 Haken für die Lichterkette).
   Alles ohne Stützmaterial druckbar. Front + Rückwand werden von oben eingeschoben, Deckel steckt oben drauf.
   Fuß (Oliv): Gehäuse hineindrücken (Klemmrippen, Rand hinten 16 mm) -> 10° nach hinten geneigt, Stütze hinten.
   Spiel 0,2 mm pro Seite, Außenkanten gefast.
2) Kassen-Karte (1,6 mm Weiß + 0,4 mm Oliv oben) mit dem Kassen-QR – nur wenn der Code übergeben wird (NIE ins Repo!).
3) Leucht-Schale für die Kassen-Karte (Oliv): liegt flach, Karte wird oben in die Nut geschoben, Lichterkette darunter.

Aufruf:  python3 markt/werkzeuge/schild_3d.py [ausgabe-ordner] [kassen-code]
Braucht: pip install manifold3d shapely fonttools brotli qrcode numpy
"""
import math, os, sys, zipfile

import numpy as np
import qrcode
from fontTools.pens.basePen import BasePen
from fontTools.ttLib import TTFont
from manifold3d import CrossSection, Manifold
from shapely import affinity
from shapely.geometry import MultiPolygon, Point, Polygon, box
from shapely.geometry.polygon import orient
from shapely.ops import unary_union

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
SHOP = 'https://joelrxcreator.github.io/kugelwerk/'

# ------------------------------------------------------------------ Maße Leuchtschild (mm)
W, D, H = 100.0, 30.0, 124.0       # Gehäuse außen (Breite, Tiefe, Höhe ohne Deckel)
WAND = 2.4                         # Wandstärke
FASE = 2.0                         # Fase an den senkrechten Außenkanten
FASE_KANTE = 0.8                   # Fase an Unter-/Oberkanten
RAHMEN = 6.0                       # Rahmenbreite vorne (Fenster = W - 2*RAHMEN)
SCHLITZ = 2.0                      # Schlitzbreite für Front/Rückwand (Platten 1,6 mm + 2 x 0,2 mm)
RIPPE = 2.0                        # Halterippen hinter dem Schlitz
SPIEL = 0.2                        # Spiel pro Seite (P1S druckt genau)
WEISS_DICKE = 1.2                  # weiße Platte, durchgehend (lässt Licht durch, keine Lücken)
OLIV_DICKE = 1.6                   # Gesamtdicke Front: Oliv liegt als 0,4-mm-Schicht OBEN auf dem Weiß
DECKEL = 3.0
STECK = 6.0                        # Steck-Tiefe Deckel / Höhe Blende

# ------------------------------------------------------------------ Schrift -> Flächen
class _Pen(BasePen):
    def __init__(self, gs, schritte=10):
        super().__init__(gs); self.k = []; self.akt = None; self.n = schritte
    def _moveTo(self, p): self.akt = [p]; self.k.append(self.akt)
    def _lineTo(self, p): self.akt.append(p)
    def _curveToOne(self, a, b, c):
        p0 = self.akt[-1]
        for i in range(1, self.n + 1):
            t = i / self.n; u = 1 - t
            self.akt.append((u**3*p0[0]+3*u*u*t*a[0]+3*u*t*t*b[0]+t**3*c[0], u**3*p0[1]+3*u*u*t*a[1]+3*u*t*t*b[1]+t**3*c[1]))
    def _qCurveToOne(self, a, b):
        p0 = self.akt[-1]
        for i in range(1, self.n + 1):
            t = i / self.n; u = 1 - t
            self.akt.append((u*u*p0[0]+2*u*t*a[0]+t*t*b[0], u*u*p0[1]+2*u*t*a[1]+t*t*b[1]))
    def _closePath(self): pass
    _endPath = _closePath


class Schrift:
    def __init__(self, woff2):
        self.f = TTFont(woff2); self.f.flavor = None
        self.gs = self.f.getGlyphSet(); self.cmap = self.f.getBestCmap()
        self.upm = self.f['head'].unitsPerEm
        self.cap = getattr(self.f['OS/2'], 'sCapHeight', 0) or 0.7 * self.upm
        self.hmtx = self.f['hmtx']

    def glyph(self, name):
        pen = _Pen(self.gs); self.gs[name].draw(pen)
        aussen, loecher = [], []
        for k in pen.k:
            if len(k) < 3: continue
            p = Polygon(k).buffer(0)
            if p.is_empty: continue
            a = sum(k[i][0]*k[(i+1) % len(k)][1] - k[(i+1) % len(k)][0]*k[i][1] for i in range(len(k)))
            (aussen if a < 0 else loecher).append(p)   # TrueType: außen im Uhrzeigersinn
        if not aussen:  # falls umgekehrt orientiert (CFF)
            aussen, loecher = loecher, aussen
        return unary_union(aussen).difference(unary_union(loecher)) if loecher else unary_union(aussen)

    def text(self, s, kappe_mm, sperren_mm=0.0):
        """Text als Fläche, Grundlinie y=0, links x=0, Höhe der Großbuchstaben = kappe_mm."""
        sk = kappe_mm / self.cap
        x, teile = 0.0, []
        for ch in s:
            g = self.cmap.get(ord(ch))
            if g is None: continue
            if ch != ' ':
                f = self.glyph(g)
                if not f.is_empty:
                    teile.append(affinity.translate(affinity.scale(f, sk, sk, origin=(0, 0)), x, 0))
            x += self.hmtx[g][0] * sk + sperren_mm
        return unary_union(teile), x - sperren_mm


def zentriert(form, breite, cx, grundlinie):
    return affinity.translate(form, cx - breite / 2, grundlinie)


# ------------------------------------------------------------------ Geometrie-Helfer
def rund_rechteck(x0, y0, x1, y1, r):
    return box(x0 + r, y0 + r, x1 - r, y1 - r).buffer(r, quad_segs=12) if r > 0 else box(x0, y0, x1, y1)


def fase_rechteck(x0, y0, x1, y1, c):
    """Rechteck mit abgeschrägten (gefasten) Ecken."""
    return box(x0 + c, y0 + c, x1 - c, y1 - c).buffer(c, join_style=3) if c > 0 else box(x0, y0, x1, y1)


def fasen_koerper(form, z0, z1, unten=0.0, oben=0.0):
    """Konvexe Grundform hochziehen, Unter-/Oberkante 45° gefast."""
    teile = [hoch(form, z0 + unten, z1 - oben)]
    if unten: teile.append(hoch(form.buffer(-unten, join_style=2), z0, z0 + 0.01))
    if oben: teile.append(hoch(form.buffer(-oben, join_style=2), z1 - 0.01, z1))
    return Manifold.batch_hull(teile)


def zu_cs(form):
    if form.is_empty: return CrossSection()
    polys = list(form.geoms) if isinstance(form, MultiPolygon) else [form]
    ringe = []
    for p in polys:
        p = orient(p, 1.0)
        ringe.append(list(p.exterior.coords)[:-1])
        for i in p.interiors: ringe.append(list(i.coords)[:-1])
    return CrossSection(ringe, fillrule=__import__('manifold3d').FillRule.EvenOdd)


def hoch(form, z0, z1):
    return Manifold.extrude(zu_cs(form), z1 - z0).translate((0, 0, z0))


def qr_form(text, modul, x0, y0, ecc=qrcode.constants.ERROR_CORRECT_M):
    q = qrcode.QRCode(error_correction=ecc, border=0); q.add_data(text); q.make(fit=True)
    m = q.get_matrix(); n = len(m)
    rechtecke = []
    for r in range(n):                      # Zeilen zu Streifen zusammenfassen
        k = 0
        while k < n:
            if m[r][k]:
                s = k
                while k < n and m[r][k]: k += 1
                rechtecke.append(box(x0 + s * modul, y0 + (n - 1 - r) * modul, x0 + k * modul, y0 + (n - r) * modul))
            else:
                k += 1
    return unary_union(rechtecke).buffer(0.001, join_style=2).buffer(-0.001, join_style=2), n


# ------------------------------------------------------------------ 3MF schreiben
def netz(man):
    m = man.to_mesh()
    return np.asarray(m.vert_properties)[:, :3], np.asarray(m.tri_verts)


def schreibe_3mf(pfad, objekte):
    """objekte: [(name, [(teilname, manifold, filament 1|2), ...], (x, y))] – jedes Objekt = 1 Teil auf der Platte."""
    res, build, cfg = [], [], []
    oid = 1
    for name, teile, (px, py) in objekte:
        comp_ids = []
        for tname, man, fil in teile:
            v, t = netz(man)
            vs = ''.join(f'<vertex x="{a:.4f}" y="{b:.4f}" z="{c:.4f}"/>' for a, b, c in v)
            ts = ''.join(f'<triangle v1="{a}" v2="{b}" v3="{c}"/>' for a, b, c in t)
            res.append(f'<object id="{oid}" name="{tname}" type="model"><mesh><vertices>{vs}</vertices><triangles>{ts}</triangles></mesh></object>')
            comp_ids.append((oid, tname, fil)); oid += 1
        comps = ''.join(f'<component objectid="{i}"/>' for i, _, _ in comp_ids)
        res.append(f'<object id="{oid}" name="{name}" type="model"><components>{comps}</components></object>')
        build.append(f'<item objectid="{oid}" transform="1 0 0 0 1 0 0 0 1 {px:.3f} {py:.3f} 0" printable="1"/>')
        parts = ''.join(f'<part id="{i}" subtype="normal_part"><metadata key="name" value="{n}"/><metadata key="extruder" value="{f}"/></part>' for i, n, f in comp_ids)
        cfg.append(f'<object id="{oid}"><metadata key="name" value="{name}"/><metadata key="extruder" value="{comp_ids[0][2]}"/>{parts}</object>')
        oid += 1
    model = ('<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="de-DE" '
             'xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">'
             '<metadata name="Application">Kugelwerk-Stand</metadata>'
             f'<resources>{"".join(res)}</resources><build>{"".join(build)}</build></model>')
    with zipfile.ZipFile(pfad, 'w', zipfile.ZIP_DEFLATED) as z:
        z.writestr('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/><Default Extension="config" ContentType="text/xml"/></Types>')
        z.writestr('_rels/.rels', '<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>')
        z.writestr('3D/3dmodel.model', model)
        z.writestr('Metadata/model_settings.config', '<?xml version="1.0" encoding="UTF-8"?>\n<config>' + ''.join(cfg) + '</config>')


def schreibe_stl(pfad, man):
    v, t = netz(man)
    tri = v[t]
    n = np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0])
    n /= np.maximum(np.linalg.norm(n, axis=1), 1e-12)[:, None]
    data = np.zeros(len(t), dtype=[('n', '<f4', 3), ('v', '<f4', (3, 3)), ('a', '<u2')])
    data['n'] = n; data['v'] = tri
    with open(pfad, 'wb') as f:
        f.write(b'Kugelwerk Stand'.ljust(80, b' ')); f.write(np.uint32(len(t)).tobytes()); f.write(data.tobytes())


# ------------------------------------------------------------------ Leuchtschild: Teile
IN_X0, IN_X1 = WAND, W - WAND                       # Innenraum x
FR_Y0, FR_Y1 = WAND, WAND + SCHLITZ                 # Front-Schlitz (y)
RU_Y1 = D - WAND; RU_Y0 = RU_Y1 - SCHLITZ           # Rückwand-Schlitz (y)
PANEL_B = (IN_X1 - IN_X0) - 2 * SPIEL               # Breite Front/Rückwand
PANEL_H = H - WAND - 0.4                            # Höhe Front/Rückwand (steht auf dem Boden)
FENSTER = (RAHMEN, W - RAHMEN, RAHMEN, H - STECK)   # sichtbares Fenster vorne (x0, x1, z0, z1)


def gehaeuse():
    aussen = fasen_koerper(fase_rechteck(0, 0, W, D, FASE), 0, H, unten=FASE_KANTE)
    innen = Manifold.cube((IN_X1 - IN_X0, D - 2 * WAND, H)).translate((IN_X0, WAND, WAND))
    g = aussen - innen
    # Fenster vorne: oben offen (wird vom Deckel geschlossen -> keine Brücke beim Druck), untere Ecken gefast
    fx0, fx1, fz0, _ = FENSTER
    g = g - _xz_platte(_fenster_form(fx0, fx1, fz0, H + 20), -1, WAND + 0.01)
    # Rückwand geschlossen (mehr Licht nach vorne), nur ein Kabelloch unten – Spitzbogen statt Brücke
    cx = W / 2
    loch = Polygon([(cx - 5, 7), (cx + 5, 7), (cx + 5, 12), (cx, 17), (cx - 5, 12)])
    g = g - _xz_platte(loch, D - WAND - 0.01, D + 1)
    # Halterippen hinter dem Front-Schlitz und vor dem Rückwand-Schlitz
    for y0 in (FR_Y1, RU_Y0 - RIPPE):
        for x0 in (IN_X0, IN_X1 - 4):
            g = g + Manifold.cube((4, RIPPE, H - WAND)).translate((x0, y0, WAND))
        g = g + Manifold.cube((IN_X1 - IN_X0, RIPPE, 4)).translate((IN_X0, y0, WAND))
    return g


def _fenster_form(x0, x1, z0, z1, c=3.0):
    """Fenster mit gefasten unteren Ecken (oben gerade)."""
    return Polygon([(x0 + c, z0), (x1 - c, z0), (x1, z0 + c), (x1, z1), (x0, z1), (x0, z0 + c)])


def _xz_platte(form2d, y0, y1):
    """2D-Form in der x/z-Ebene -> Körper von y0 bis y1."""
    m = Manifold.extrude(zu_cs(form2d), y1 - y0)       # Form in x/y, Höhe in z
    # Drehung um x um +90°: 2D-y wird Welt-z, Extrusion läuft nach -y
    m = m.rotate((90, 0, 0))
    return m.translate((0, y1, 0))


def deckel():
    platte = fasen_koerper(fase_rechteck(0, 0, W, D, FASE), H, H + DECKEL, oben=FASE_KANTE)
    # Steck-Rahmen nach unten (zwischen den Rippen), 1,6 mm Wand
    x0, x1 = IN_X0 + SPIEL, IN_X1 - SPIEL
    y0, y1 = FR_Y1 + RIPPE + SPIEL, RU_Y0 - RIPPE - SPIEL
    rahmen = hoch(box(x0, y0, x1, y1).difference(box(x0 + 1.6, y0 + 1.6, x1 - 1.6, y1 - 1.6)), H - STECK, H)
    # Blende vorne: schließt das Fenster oben bündig mit der Front
    blende = Manifold.cube((W - 2 * RAHMEN - 2 * SPIEL, WAND, STECK)).translate((RAHMEN + SPIEL, 0, H - STECK))
    return platte + rahmen + blende


HAKEN_SPALTEN = 3                  # Haken auf der Rückwand zum Aufwickeln der Lichterkette
HAKEN_REIHEN = 5
HAKEN_STIEL = 6.0                  # so weit steht der Stiel vor (Platz für das Kabel)
HAKEN_KOPF = 3.0                   # Kopf wächst 45° nach oben/unten -> druckbar ohne Stützen


def _haken(cx, cz, z0):
    """Pilz-/Klampen-Haken: Stiel 4 x 4 mm, Kopf 4 x 10 mm (45° Überhang), liegt beim Druck oben."""
    st = 2.0
    stiel = Manifold.cube((2 * st, 2 * st, HAKEN_STIEL)).translate((cx - st, cz - st, z0))
    z1 = z0 + HAKEN_STIEL
    kopf = Manifold.batch_hull([
        Manifold.cube((2 * st, 2 * st, 0.01)).translate((cx - st, cz - st, z1 - 0.01)),
        Manifold.cube((2 * st, 2 * (st + HAKEN_KOPF), 0.6)).translate((cx - st, cz - st - HAKEN_KOPF, z1 + HAKEN_KOPF))])
    return stiel + kopf


def haken_positionen():
    xs = [14.0, PANEL_B / 2, PANEL_B - 14.0]
    zs = [22.0 + i * 20.0 for i in range(HAKEN_REIHEN)]          # 22 … 102 (unter Deckel-Rahmen und Griffloch)
    return [(x, z) for z in zs for x in xs]


def rueckwand():
    """Weiß, reflektiert das Licht nach vorne. Kabel-Durchlass unten, Griffloch oben.
    Vorne 15 Haken (3 x 5): Lichterkette im Zickzack darum wickeln."""
    p = rund_rechteck(0, 0, PANEL_B, PANEL_H, 1.0)
    kabel = fase_rechteck(PANEL_B / 2 - 7, -3, PANEL_B / 2 + 7, 16, 2)
    griff = rund_rechteck(PANEL_B / 2 - 8, PANEL_H - 9, PANEL_B / 2 + 8, PANEL_H - 4, 2.5)
    m = hoch(p.difference(kabel).difference(griff), 0, OLIV_DICKE)
    for cx, cz in haken_positionen():
        m = m + _haken(cx, cz, OLIV_DICKE - 0.01)
    return m


NEIGUNG = 10.0                     # Grad, um die das Schild nach hinten geneigt steht
FUSS_RAND = 3.0                    # Rand um das Gehäuse
FUSS_HOEHE = 5.0                   # Rand vorne (verdeckt das Fenster nicht)
FUSS_HOEHE_HINTEN = 16.0           # Rand hinten/seitlich steigt bis hierhin an -> Gehäuse steckt tief und fest
KLEMM = 0.15                       # Klemmrippen drücken so weit ins Gehäuse (fester Presssitz)
STUETZE = 24.0                     # so weit ragt die Stütze hinten über den Fuß hinaus


def _fuss_kipp(m):
    return m.rotate((-NEIGUNG, 0, 0))                  # Oberseite kippt nach hinten (+y)


def fuss_z_min():
    aussen = fase_rechteck(0, 0, W, D, FASE).buffer(SPIEL + FUSS_RAND, join_style=2)
    return _fuss_kipp(hoch(aussen, -2.0, FUSS_HOEHE)).bounding_box()[2]


def _ebene(n_kipp, offset):
    """Schnittebene aus dem geneigten System in Welt-Koordinaten (Normale um -NEIGUNG um x gedreht)."""
    a, b = n_kipp[1], n_kipp[2]; t = math.radians(-NEIGUNG)
    n = np.array((0.0, a * math.cos(t) - b * math.sin(t), a * math.sin(t) + b * math.cos(t)))
    l = np.linalg.norm(n); return tuple(n / l), offset / l


def _rand_hoehe(y):
    """Randhöhe im geneigten System: vorne FUSS_HOEHE, steigt nach hinten auf FUSS_HOEHE_HINTEN."""
    y0, y1 = -SPIEL - FUSS_RAND, D + SPIEL + FUSS_RAND
    return FUSS_HOEHE + (FUSS_HOEHE_HINTEN - FUSS_HOEHE) * (y - y0) / (y1 - y0)


def _klemmrippe(x, y, nx, ny, oben):
    """Senkrechte Klemmrippe an der Taschenwand; (x, y) = Gehäuse-Außenfläche, (nx, ny) zeigt ins Gehäuse. Oben angeschrägt."""
    r = 0.8
    c = (x - nx * (r - KLEMM), y - ny * (r - KLEMM))          # innerster Punkt liegt KLEMM im Gehäuse
    unten = Manifold.cylinder(oben - 2.5, r, r, 24).translate((c[0], c[1], 1.0))
    rampe = Manifold.cylinder(0.01, r, r, 24).translate((c[0] - nx * (r + KLEMM), c[1] - ny * (r + KLEMM), oben - 0.5))
    return Manifold.batch_hull([unten, rampe])


def fuss():
    """Keil-Fuß (Oliv): Gehäuse wird hineingedrückt und steht dann um NEIGUNG nach hinten geneigt.
    Rand vorne niedrig (Fenster frei), seitlich/hinten hoch; Klemmrippen halten das Gehäuse fest.
    Im 'geneigten' System: Gehäuseboden liegt bei z=0, Gehäuse-Front bei y=0."""
    tasche = fase_rechteck(0, 0, W, D, FASE).buffer(SPIEL, join_style=2)
    aussen = tasche.buffer(FUSS_RAND, join_style=2)
    block = _fuss_kipp(hoch(aussen, -2.0, FUSS_HOEHE_HINTEN))
    z_min = _fuss_kipp(hoch(aussen, -2.0, FUSS_HOEHE)).bounding_box()[2]
    # senkrecht bis zum Tisch verlängern (Unterkante gefast), oben wieder schräg abschneiden
    proj = block.project()
    from manifold3d import JoinType
    prisma = Manifold.batch_hull([
        Manifold.extrude(proj.offset(-FASE_KANTE, JoinType.Miter), 0.01).translate((0, 0, z_min)),
        Manifold.extrude(proj, 60).translate((0, 0, z_min + FASE_KANTE))])
    # schräge Oberkante: z <= _rand_hoehe(y)  <=>  k*y - z >= -(FUSS_HOEHE - k*y0)
    y0, y1 = -SPIEL - FUSS_RAND, D + SPIEL + FUSS_RAND
    k = (FUSS_HOEHE_HINTEN - FUSS_HOEHE) / (y1 - y0)
    n, off = _ebene((0.0, k, -1.0), -(FUSS_HOEHE - k * y0))
    f = prisma.trim_by_plane(n, off)
    # kleine Stütze nach hinten (gegen Umkippen), flach, zur Spitze schmaler, Ecken gefast
    hy = f.bounding_box()[4]
    stuetze = Polygon([(W / 2 - 26, hy - 12), (W / 2 + 26, hy - 12), (W / 2 + 14, hy + STUETZE), (W / 2 - 14, hy + STUETZE)])
    stuetze = stuetze.buffer(-3, join_style=2).buffer(3, join_style=3)
    f = f + fasen_koerper(stuetze, z_min, z_min + 3.0, oben=0.6)
    # Kerbe hinten für das Kabel (Kabelloch im Gehäuse liegt 7–17 mm hoch)
    kerbe = _fuss_kipp(hoch(fase_rechteck(W / 2 - 8, D - 1, W / 2 + 8, D + 10, 1.0), FUSS_HOEHE, 80))
    f = f - _fuss_kipp(hoch(tasche, 0, 80)) - kerbe
    # Boden bleibt geschlossen (schwerer = steht stabiler)
    # Klemmrippen: je 2 links/rechts, 2 hinten (neben der Kabel-Kerbe)
    rippen = []
    for y in (9.0, 22.0):
        rippen += [_klemmrippe(0.0, y, 1, 0, _rand_hoehe(y)), _klemmrippe(W, y, -1, 0, _rand_hoehe(y))]
    for x in (22.0, W - 22.0):
        rippen.append(_klemmrippe(x, D, 0, -1, _rand_hoehe(D)))
    f = f + _fuss_kipp(sum(rippen[1:], rippen[0]))
    return f.translate((0, 0, -z_min))


def front_inhalt(schrift_b, schrift_sb):
    """Front-Platte (in x/y, y nach oben). Gibt (weiß, oliv) als 2D-Flächen zurück."""
    platte = rund_rechteck(0, 0, PANEL_B, PANEL_H, 1.0)
    # Fenster auf der Platte (Plattenursprung: x = IN_X0 + SPIEL, z = WAND)
    ox, oz = IN_X0 + SPIEL, WAND
    fx0, fx1, fz0, fz1 = FENSTER
    fx0, fx1, fz0, fz1 = fx0 - ox, fx1 - ox, fz0 - oz, fz1 - oz
    fenster = fase_rechteck(fx0, fz0, fx1, fz1, 3.0)       # alle 4 Ecken gefast
    cx = (fx0 + fx1) / 2
    oliv = [platte.difference(fenster)]

    # Inhalt von oben nach unten
    TG = 4.9                                                # Titelgröße (passt mit Rand ins Fenster)
    titel, tb = schrift_b.text('Deine Weihnachtskugel', TG, 0.1)
    modul = 2.15
    qrf, n = qr_form(SHOP, modul, 0, 0)
    qs = n * modul
    # Drei Schritte unter dem QR-Code: klar, dass NICHT online bezahlt und NICHT geliefert wird
    SG, ZA = 4.0, 6.4                                       # Schriftgröße, Zeilenabstand
    schritte = [schrift_b.text(t, SG, 0.1) for t in ('scannen & bestellen', 'an der Kasse bezahlen', 'hier am Stand abholen')]
    breite = max(b for _, b in schritte) + 7.5
    unter = TG * 0.32                                       # Unterlänge (g) im Titel
    block = TG + unter + 2.2 * modul + qs + 2.2 * modul + SG + 2 * ZA
    y = fz0 + (fz1 - fz0 + block) / 2                       # oberer Rand des Blocks
    y -= TG; oliv.append(zentriert(titel, tb, cx, y))
    y -= unter + 2.2 * modul + qs
    oliv.append(affinity.translate(qrf, cx - qs / 2, y))
    y -= 2.2 * modul + SG
    x0 = cx - breite / 2
    for i, (form, b) in enumerate(schritte):
        yy = y - i * ZA
        mx, my = x0 + 2.7, yy + SG / 2                      # Kreis mit Zahl
        ring = Point(mx, my).buffer(2.9, quad_segs=16).difference(Point(mx, my).buffer(2.25, quad_segs=16))
        z, zb = schrift_b.text(str(i + 1), 3.0, 0)
        oliv.append(ring)
        oliv.append(affinity.translate(z, mx - zb / 2, my - 1.5))
        oliv.append(affinity.translate(form, x0 + 7.5, yy))
    # Eck-Berührungen (QR) vermeiden: Oliv minimal wachsen lassen -> saubere, geschlossene Körper
    o = unary_union(oliv).buffer(0.02, join_style=2).intersection(platte)
    w = platte                                              # Weiß: volle Platte (nur 1 Farbwechsel beim Druck)
    return w, o, (fx0, fx1, fz0, fz1)


def front_teile(schrift_b, schrift_sb):
    w, o, _ = front_inhalt(schrift_b, schrift_sb)
    return hoch(w, 0, WEISS_DICKE), hoch(o, WEISS_DICKE, OLIV_DICKE)


# ------------------------------------------------------------------ Kassen-Karte + Ständer
K_B, K_H = 72.0, 98.0              # Karte
K_WEISS = 1.6                      # weiße Platte, durchgehend (etwas dicker als die Leuchtschild-Front -> leuchtet sanfter)
K_OLIV = 0.4                       # Oliv nur oben drauf (2 Schichten) -> nur ein Farbwechsel
K_D = K_WEISS + K_OLIV


def kassen_karte_2d(code, schrift_b, schrift_sb):
    karte = rund_rechteck(0, 0, K_B, K_H, 6)
    cx = K_B / 2
    modul = 1.6
    qrf, n = qr_form(f'{SHOP}?k={code}', modul, 0, 0)
    qs = n * modul
    rand = rund_rechteck(1.6, 1.6, K_B - 1.6, K_H - 1.6, 4.6).difference(rund_rechteck(3.2, 3.2, K_B - 3.2, K_H - 3.2, 3.2))
    t1, b1 = schrift_b.text('KASSE', 5.2, 0.9)
    t2, b2 = schrift_sb.text('nach dem Bezahlen', 3.3, 0.12)
    t3, b3 = schrift_sb.text('mit dem Handy scannen', 3.3, 0.12)
    qy = 15.0
    oliv = unary_union([
        rand,
        affinity.translate(qrf, cx - qs / 2, qy),
        zentriert(t1, b1, cx, qy + qs + 4.0),
        zentriert(t2, b2, cx, 9.4),
        zentriert(t3, b3, cx, 5.4),
    ]).buffer(0.02, join_style=2)
    return karte, oliv.intersection(karte)


def kassen_karte(code, schrift_b, schrift_sb):
    karte, oliv = kassen_karte_2d(code, schrift_b, schrift_sb)
    return hoch(karte, 0, K_WEISS), hoch(oliv, K_WEISS, K_D)


# Leucht-Schale: liegt flach auf/hinter der Theke, Karte wird von oben (offene Seite) in eine Nut geschoben,
# darunter Platz für eine Lichterkette. Wände links, rechts, unten; Seite oben offen (Kette + Kabel).
S_HOEHE = 20.0                     # Gesamthöhe der Schale
S_WAND = 2.0                       # Wand außen neben der Nut
S_BODEN = 2.0
S_LIPPE = 1.4                      # so weit greift die Kante über den Kartenrand (Rahmen beginnt erst bei 1,6 mm)
S_DECKE = 1.2                      # Materialstärke über der Nut
S_SPIEL = 0.3                      # Spiel seitlich
S_NUT = K_D + 0.25                 # Nut-Höhe (leicht stramm, Karte rutscht nicht)
S_UEBERSTAND = 3.0                 # Karte schaut oben 3 mm raus (zum Herausziehen)


def kassen_schale():
    """Koordinaten: Karte liegt bei x 0..K_B, y 0..K_H (y=0 = unten, Text-Seite), Oberseite Schale z=S_HOEHE."""
    x0, x1 = -S_SPIEL - S_WAND, K_B + S_SPIEL + S_WAND
    y0, y1 = -S_SPIEL - S_WAND, K_H - S_UEBERSTAND
    aussen = fasen_koerper(fase_rechteck(x0, y0, x1, y1 + 3, 2.0), 0, S_HOEHE, unten=0.6, oben=0.6)
    aussen = aussen - Manifold.cube((200, 20, 50)).translate((-50, y1, -5))           # offene Seite gerade abschneiden
    nz1 = S_HOEHE - S_DECKE; nz0 = nz1 - S_NUT
    nut = Manifold.cube((K_B + 2 * S_SPIEL, K_H, S_NUT)).translate((-S_SPIEL, -S_SPIEL, nz0))
    # Einführschräge an der offenen Seite
    mund = Manifold.batch_hull([
        Manifold.cube((K_B + 2 * S_SPIEL, 0.01, S_NUT)).translate((-S_SPIEL, y1 - 2.0, nz0)),
        Manifold.cube((K_B + 2 * S_SPIEL + 1.2, 0.01, S_NUT + 1.2)).translate((-S_SPIEL - 0.6, y1 + 0.01, nz0 - 0.6))])
    fenster = Manifold.cube((K_B - 2 * S_LIPPE, K_H, 10)).translate((S_LIPPE, S_LIPPE, nz1 - 0.01))
    kammer = Manifold.cube((K_B - 2 * S_LIPPE, K_H, nz0 - S_BODEN + 0.01)).translate((S_LIPPE, S_LIPPE, S_BODEN))
    return aussen - nut - mund - fenster - kammer


def kassen_lage():
    """Karte (Druck-Lage) -> Lage in der Schale."""
    return lambda m: m.translate((0, 0, S_HOEHE - S_DECKE - S_NUT + 0.125))


# ------------------------------------------------------------------ Ausgabe
def main():
    aus = sys.argv[1] if len(sys.argv) > 1 else os.path.join(REPO, 'markt', '3d')
    code = sys.argv[2] if len(sys.argv) > 2 else None
    os.makedirs(aus, exist_ok=True)
    sb = Schrift(os.path.join(REPO, 'fonts', 'josefin-latin-700.woff2'))
    ssb = Schrift(os.path.join(REPO, 'fonts', 'josefin-latin-600.woff2'))

    fw, fo = front_teile(sb, ssb)
    geh = gehaeuse()
    dk = deckel()
    # Deckel umgedreht drucken (Oberseite auf der Platte)
    dk_druck = dk.mirror((0, 0, 1)).translate((0, 0, H + DECKEL))
    rw = rueckwand()
    fu = fuss()
    for n, m in [('front-weiss', fw), ('front-oliv', fo), ('gehaeuse', geh), ('deckel', dk_druck), ('rueckwand', rw), ('fuss', fu)]:
        assert m.status().name == 'NoError' and not m.is_empty(), n
        schreibe_stl(os.path.join(aus, f'leuchtschild-{n}.stl'), m)

    # alles auf einer Druckplatte (256 x 256): Front + Rückwand liegen flach, Gehäuse steht, Deckel liegt umgedreht
    def an(m, x, y):                       # Teil mit seiner linken unteren Ecke an (x, y) setzen
        bb = m.bounding_box(); return (x - bb[0], y - bb[1])
    schreibe_3mf(os.path.join(aus, 'leuchtschild-komplett.3mf'), [
        ('Front (Weiß + Oliv)', [('Front weiß', fw, 1), ('Front oliv', fo, 2)], an(fo, 14, 110)),
        ('Rückwand (Weiß)', [('Rückwand', rw, 1)], an(rw, 14 + PANEL_B + 14, 110)),
        ('Gehäuse (Oliv)', [('Gehäuse', geh, 2)], an(geh, 14, 72)),
        ('Deckel (Oliv)', [('Deckel', dk_druck, 2)], an(dk_druck, 14 + W + 14, 72)),
        ('Fuß (Oliv)', [('Fuß', fu, 2)], an(fu, 14, 4)),
    ])
    schreibe_3mf(os.path.join(aus, 'leuchtschild-front.3mf'), [
        ('Front (Weiß + Oliv)', [('Front weiß', fw, 1), ('Front oliv', fo, 2)], (80, 67))])
    schreibe_3mf(os.path.join(aus, 'leuchtschild-fuss.3mf'), [('Fuß (Oliv)', [('Fuß', fu, 2)], an(fu, 76, 98))])
    schreibe_3mf(os.path.join(aus, 'leuchtschild-rueckwand.3mf'), [('Rückwand (Weiß)', [('Rückwand', rw, 1)], an(rw, 80, 67))])

    sc = kassen_schale()
    assert sc.status().name == 'NoError' and not sc.is_empty()
    schreibe_stl(os.path.join(aus, 'kasse-schale.stl'), sc)
    schreibe_3mf(os.path.join(aus, 'kasse-schale.3mf'), [('Leucht-Schale (Oliv)', [('Schale', sc, 2)], an(sc, 88, 80))])

    if code:
        kw, ko = kassen_karte(code, sb, ssb)
        schreibe_3mf(os.path.join(aus, f'kasse-karte-{code}.3mf'), [
            ('Kassen-Karte (Weiß + Oliv)', [('Karte weiß', kw, 1), ('Karte oliv', ko, 2)], (92, 79)),
        ])
        schreibe_stl(os.path.join(aus, f'kasse-karte-{code}-weiss.stl'), kw)
        schreibe_stl(os.path.join(aus, f'kasse-karte-{code}-oliv.stl'), ko)
    print('fertig:', aus)


if __name__ == '__main__':
    main()
