#!/usr/bin/env python3
"""Plakat A3 hoch für den Stand – als 2 x A4 quer (oben/unten zusammenkleben) und als 1 x A3.

Aufruf:  python3 markt/werkzeuge/plakat.py [preis_einzel] [preis_menge] [menge_ab]   (Standard: 5 4 3)
Ergebnis: markt/plakat-2xA4.pdf, markt/plakat-A3.pdf
"""
import io, math, os, sys

from PIL import Image
from reportlab.lib.colors import HexColor, white
from reportlab.lib.pagesizes import A3, A4, landscape
from reportlab.lib.units import mm
from reportlab.lib.utils import ImageReader
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfgen import canvas

sys.path.insert(0, os.path.dirname(__file__))
import bestellzettel as bz  # Schriften, Logo, Motive, Farben

REPO = bz.REPO
OLIV, OLIV_HELL, BEIGE, BEIGE_HELL = bz.OLIV, bz.OLIV_HELL, bz.BEIGE, bz.BEIGE_HELL
CREME = HexColor('#fffbf3')
PW, PH = A3                      # 297 x 420 mm
M = 12 * mm                      # Rand (Drucker druckt nicht bis zur Kante)
NAHT = PH / 2                    # hier werden die beiden A4-Blätter aneinandergeklebt
FREI = 9 * mm                    # um die Naht herum bleibt alles frei


def Y(von_oben):                 # mm von oben -> PDF-Koordinate
    return PH - von_oben * mm


def breite(s, font, size, sperren=0):
    return pdfmetrics.stringWidth(s, font, size) + sperren * max(0, len(s) - 1)


def passend(s, font, max_w, max_size, sperren=0):
    size = max_size
    while breite(s, font, size, sperren) > max_w and size > 6:
        size -= 0.5
    return size


def runde_box(c, x, y, w, h, r, farbe, rahmen=None):
    c.setFillColor(farbe)
    if rahmen:
        c.setStrokeColor(rahmen); c.setLineWidth(1.2)
    c.roundRect(x, y, w, h, r, stroke=1 if rahmen else 0, fill=1)


def herz(c, cx, cy, s, farbe):
    """Einfaches Herz (Linien-Icon-Stil, gefüllt), Größe s = Breite."""
    c.saveState(); c.translate(cx, cy); c.scale(s / 24, s / 24)
    p = c.beginPath()
    p.moveTo(0, -9)
    p.curveTo(-6, -4, -12, 0, -12, 5)
    p.curveTo(-12, 9.5, -8.5, 12, -6, 12)
    p.curveTo(-3, 12, -1, 10.5, 0, 8)
    p.curveTo(1, 10.5, 3, 12, 6, 12)
    p.curveTo(8.5, 12, 12, 9.5, 12, 5)
    p.curveTo(12, 0, 6, -4, 0, -9)
    p.close()
    c.setFillColor(farbe); c.drawPath(p, stroke=0, fill=1)
    c.restoreState()


def uhr(c, cx, cy, r, farbe):
    c.saveState(); c.setStrokeColor(farbe); c.setLineWidth(r * 0.18); c.setLineCap(1)
    c.circle(cx, cy, r, stroke=1, fill=0)
    c.line(cx, cy, cx, cy + r * 0.6); c.line(cx, cy, cx + r * 0.45, cy - r * 0.25)
    c.restoreState()


def nummer(c, cx, cy, r, n):
    c.setFillColor(OLIV); c.circle(cx, cy, r, stroke=0, fill=1)
    bz.text(c, str(n), cx, cy - r * 0.42, 'Josefin-Bold', r * 1.25, white, 'c')


def foto(c, x, y, w, h, r):
    """hero.jpg mittig zugeschnitten, mit runden Ecken."""
    im = Image.open(os.path.join(REPO, 'img', 'hero.jpg')).convert('RGB')
    iw, ih = im.size
    ziel = w / h
    if iw / ih > ziel:
        nw = ih * ziel; box = ((iw - nw) / 2, 0, (iw + nw) / 2, ih)
    else:
        nh = iw / ziel; oben = (ih - nh) * 0.6; box = (0, oben, iw, oben + nh)
    im = im.crop(tuple(int(round(v)) for v in box))
    buf = io.BytesIO(); im.save(buf, 'JPEG', quality=90); buf.seek(0)
    c.saveState()
    p = c.beginPath(); p.roundRect(x, y, w, h, r); c.clipPath(p, stroke=0, fill=0)
    c.drawImage(ImageReader(buf), x, y, w, h)
    c.restoreState()


def plakat(c, pe, pm, ab):
    cx = PW / 2
    c.setFillColor(white); c.rect(0, 0, PW, PH, stroke=0, fill=1)

    # ---------------- obere Hälfte: Logo, Überschrift, Motive (kein Foto – die echten Kugeln hängen daneben am Baum)
    bz.logo(c, M, Y(12 + 13), 13 * mm)
    k = 'PERSONALISIERT  ·  3D-GEDRUCKT  ·  LIVE HIER AM STAND'
    bz.text(c, k, cx, Y(46), 'Josefin-SemiBold', 13, OLIV_HELL, 'c', 2.2)
    t1 = 'Weihnachtskugeln'
    s1 = passend(t1, 'Italiana', PW - 2 * M - 10 * mm, 120)
    bz.text(c, t1, cx, Y(80), 'Italiana', s1, OLIV, 'c')
    # Pinselstrich hinter der Unterzeile
    t2 = 'MIT EUREN NAMEN'
    s2 = 34; w2 = breite(t2, 'Josefin-Bold', s2, 5)
    c.drawImage(os.path.join(REPO, 'img', 'brush.png'), cx - w2 / 2 - 10 * mm, Y(103), w2 + 20 * mm, 17 * mm, mask='auto')
    bz.text(c, t2, cx, Y(96), 'Josefin-Bold', s2, OLIV, 'c', 5)
    # Motive groß
    ym = 128
    bz.text(c, 'WÄHLE DEIN MOTIV', cx, Y(ym), 'Josefin-Bold', 15, OLIV_HELL, 'c', 4)
    mp = (PW - 2 * M) / 5
    for i, (_, label, teile) in enumerate(bz.MOTIVE):
        mx = M + mp * i + mp / 2
        c.setFillColor(BEIGE_HELL); c.setStrokeColor(BEIGE); c.setLineWidth(1.2)
        c.circle(mx, Y(ym + 26), 20 * mm, stroke=1, fill=1)
        bz.motiv(c, teile[0], mx, Y(ym + 26), 24 * mm)
        bz.text(c, label, mx, Y(ym + 58), 'Josefin-SemiBold', 17, OLIV, 'c')
    bz.text(c, 'leicht & robust  ·  mit Öse zum Aufhängen  ·  jede Kugel ein Einzelstück', cx, Y(ym + 69),
            'Josefin-SemiBold', 14, OLIV_HELL, 'c', 0.5)

    # ---------------- untere Hälfte
    oben = (PH - NAHT + FREI) / mm          # mm von oben, wo die untere Hälfte anfängt
    # Preis (links) + Spende (rechts) in einer Reihe
    bx, bw = M, 112 * mm
    bh = 58 * mm; by = Y(oben + 58)
    runde_box(c, bx, by, bw, bh, 5 * mm, OLIV)
    bz.text(c, '%s €' % pe, bx + bw / 2, by + 30 * mm, 'Josefin-Bold', 84, white, 'c')
    bz.text(c, 'PRO KUGEL', bx + bw / 2, by + 21.5 * mm, 'Josefin-SemiBold', 14, BEIGE, 'c', 3)
    c.setStrokeColor(HexColor('#6b6d52')); c.setLineWidth(0.8)
    c.line(bx + 12 * mm, by + 18 * mm, bx + bw - 12 * mm, by + 18 * mm)
    bz.text(c, 'FÜR DIE GANZE FAMILIE', bx + bw / 2, by + 11.5 * mm, 'Josefin-SemiBold', 12, BEIGE, 'c', 2.5)
    bz.text(c, 'ab %d Kugeln nur %s € je Kugel' % (ab, pm), bx + bw / 2, by + 4.5 * mm, 'Josefin-Bold', 16, white, 'c')

    # Pfeil Preis -> Spende
    sx = bx + bw + 17 * mm; sw = PW - M - sx
    ay = by + bh / 2
    c.setFillColor(OLIV)
    p = c.beginPath()
    p.moveTo(bx + bw + 3 * mm, ay + 2.2 * mm); p.lineTo(sx - 8 * mm, ay + 2.2 * mm); p.lineTo(sx - 8 * mm, ay + 5.5 * mm)
    p.lineTo(sx - 2.5 * mm, ay); p.lineTo(sx - 8 * mm, ay - 5.5 * mm); p.lineTo(sx - 8 * mm, ay - 2.2 * mm)
    p.lineTo(bx + bw + 3 * mm, ay - 2.2 * mm); p.close(); c.drawPath(p, stroke=0, fill=1)
    runde_box(c, sx, by, sw, bh, 5 * mm, BEIGE)
    herz(c, sx + 15 * mm, by + bh - 13 * mm, 14 * mm, OLIV)
    bz.text(c, 'JEDE KUGEL HILFT', sx + 25 * mm, by + bh - 15.5 * mm, 'Josefin-Bold', 15, OLIV, 'l', 3)
    zeilen = ['Der gesamte Gewinn', 'geht an eine', 'Mädchenstation in Kenia.']
    g = min(passend(z, 'Josefin-Bold', sw - 14 * mm, 25) for z in zeilen)
    yy = by + bh - 28 * mm
    for z in zeilen:
        bz.text(c, z, sx + 7 * mm, yy, 'Josefin-Bold', g, OLIV, 'l')
        yy -= 9.5 * mm

    # So geht's – 3 Schritte
    ys = oben + 58 + 14
    bz.text(c, 'SO GEHT ES', cx, Y(ys), 'Josefin-Bold', 15, OLIV_HELL, 'c', 4)
    schritte = [
        ('Bestellen', ['QR-Code scannen –', 'ohne App & Anmeldung –', 'oder Bestellzettel', 'ausfüllen']),
        ('Bezahlen', ['an der Kasse –', 'bar oder mit Karte', '']),
        ('Abholen', ['Schau dich in Ruhe um –', 'dein Handy zeigt dir,', 'wann deine Kugel', 'fertig ist']),
    ]
    sp = (PW - 2 * M) / 3
    for i, (titel, unter) in enumerate(schritte):
        mx = M + sp * i + sp / 2
        nummer(c, mx, Y(ys + 13), 7 * mm, i + 1)
        bz.text(c, titel, mx, Y(ys + 29), 'Josefin-Bold', 24, OLIV, 'c')
        for j, u in enumerate(unter):
            bz.text(c, u, mx, Y(ys + 37 + j * 6.5), 'Josefin', 15, OLIV, 'c')
        if i < 2:
            c.setStrokeColor(BEIGE); c.setLineWidth(1.5)
            c.line(M + sp * (i + 1) - 6 * mm, Y(ys + 13), M + sp * (i + 1) + 6 * mm, Y(ys + 13))

    # Wartezeit (mittel)
    yw = ys + 72
    t = 'Druckzeit: ca. 20 Min. für 1 Kugel  ·  ca. 50 Min. für 4 Kugeln'
    g = 15; w = breite(t, 'Josefin-SemiBold', g)
    runde_box(c, cx - w / 2 - 16 * mm, Y(yw + 6), w + 26 * mm, 12 * mm, 6 * mm, white, BEIGE)
    uhr(c, cx - w / 2 - 7 * mm, Y(yw), 3 * mm, OLIV)
    bz.text(c, t, cx + 3 * mm, Y(yw + 1.8), 'Josefin-SemiBold', g, OLIV, 'c')

    # kleine Hinweise
    hinweise = [
        'Bei vielen Bestellungen kann es etwas länger dauern – die aktuelle Wartezeit siehst du nach dem Scannen.',
        'Ein Name pro Kugel (bis 16 Zeichen) · Den Status deiner Bestellung siehst du live auf dem Handy.',
    ]
    bz.text(c, 'Eine Aktion der MBG Lohmar', cx, Y(PH / mm - M / mm - 16), 'Josefin-SemiBold', 13, OLIV, 'c', 1)
    for j, h in enumerate(hinweise):
        bz.text(c, h, cx, Y(PH / mm - M / mm - 9 + j * 6), 'Josefin', passend(h, 'Josefin', PW - 2 * M, 12), OLIV_HELL, 'c')


def main():
    pe, pm, ab = (sys.argv[1:4] + ['5', '4', '3'][len(sys.argv[1:4]):])
    ab = int(ab)
    bz.schriften()
    ziel = os.path.join(REPO, 'markt')

    # 1 x A3
    c = canvas.Canvas(os.path.join(ziel, 'plakat-A3.pdf'), pagesize=A3)
    c.setTitle('Plakat Weihnachtskugeln (A3)')
    plakat(c, pe, pm, ab); c.showPage(); c.save()

    # 2 x A4 quer: Seite 1 = obere Hälfte, Seite 2 = untere Hälfte
    c = canvas.Canvas(os.path.join(ziel, 'plakat-2xA4.pdf'), pagesize=landscape(A4))
    c.setTitle('Plakat Weihnachtskugeln (2 x A4 zum Zusammenkleben)')
    for haelfte in (0, 1):
        c.saveState()
        c.translate(0, -NAHT if haelfte == 0 else 0)
        p = c.beginPath(); p.rect(0, NAHT if haelfte == 0 else 0, PW, NAHT); c.clipPath(p, stroke=0, fill=0)
        plakat(c, pe, pm, ab)
        c.restoreState()
        # kleiner Hinweis in der Ecke, welche Seite oben/unten ist
        bz.text(c, 'oben' if haelfte == 0 else 'unten', PW - 6 * mm, 5 * mm if haelfte == 0 else PH / 2 - 8 * mm,
                'Josefin', 6, OLIV_HELL, 'r')
        c.showPage()
    c.save()
    print('gespeichert: markt/plakat-A3.pdf, markt/plakat-2xA4.pdf')


if __name__ == '__main__':
    main()
