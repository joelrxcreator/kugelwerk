#!/usr/bin/env python3
"""Papier-Bestellzettel (A5 hoch) mit abtrennbarem Abholschein – je 2 Zettel auf A4 quer.

Jeder Zettel hat eine eigene Nummer (Z001, Z002 …). Oben bleibt beim Stand (Namen fürs Backoffice),
unten ist der Abholschein für den Kunden – mit derselben Nummer und einem QR-Code zum Live-Status.

Aufruf:  python3 markt/werkzeuge/bestellzettel.py [von] [bis]      (Standard: 1 200)
Braucht: pip install reportlab svglib fonttools brotli qrcode
"""
import io, json, os, sys, tempfile

import qrcode
from fontTools.ttLib import TTFont
from reportlab.graphics import renderPDF
from reportlab.lib.colors import HexColor, white
from reportlab.lib.pagesizes import A4, landscape
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont as RLTTFont
from reportlab.pdfgen import canvas
from svglib.svglib import svg2rlg

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
SHOP = 'https://joelrxcreator.github.io/kugelwerk/'
PREIS_EINZEL, PREIS_MENGE, MENGE_AB = '4,50', '3,50', 3   # wie in den Backoffice-Einstellungen
KUGELN_PRO_ZETTEL = 4

OLIV = HexColor('#4c4e34')
OLIV_HELL = HexColor('#9a9b85')
BEIGE = HexColor('#e7c3a4')
BEIGE_HELL = HexColor('#f6ece1')

MOTIVE = [  # (Schlüssel, Beschriftung, Teile aus generator/vorlagen/teile.json)
    ('herzen', 'Herzen', ['herz-paar']),
    ('sterne', 'Sterne', ['stern-voll']),
    ('glanzsterne', 'Glanzsterne', ['glanz-gross']),
    ('schneeflocken', 'Schneeflocken', ['schneeflocke']),
    ('pfoten', 'Pfoten', ['pfote']),
]


# ---------------------------------------------------------------- Schriften
def schriften():
    tmp = tempfile.mkdtemp()
    for name, datei in [('Italiana', 'italiana-latin'), ('Josefin', 'josefin-latin-400'),
                        ('Josefin-SemiBold', 'josefin-latin-600'), ('Josefin-Bold', 'josefin-latin-700')]:
        f = TTFont(os.path.join(REPO, 'fonts', datei + '.woff2'))
        f.flavor = None
        ziel = os.path.join(tmp, datei + '.ttf')
        f.save(ziel)
        pdfmetrics.registerFont(RLTTFont(name, ziel))


# ---------------------------------------------------------------- Motiv-Umrisse (echte Teile)
TEILE = json.load(open(os.path.join(REPO, 'generator', 'vorlagen', 'teile.json')))


def motiv(c, teil, cx, cy, groesse, farbe=OLIV):
    """Zeichnet ein Motiv-Teil zentriert in ein Quadrat der Kantenlänge `groesse` (pt).
    Jedes Motiv wird nur einmal in die PDF geschrieben und danach wiederverwendet."""
    name = 'motiv_%s_%s' % (teil, farbe.hexval()[2:])
    da = c.__dict__.setdefault('_motive_da', set())
    if name not in da:
        c.beginForm(name, 0, 0, 100, 100)
        _motiv_pfad(c, teil, 50, 50, 100, farbe)
        c.endForm()
        da.add(name)
    c.saveState()
    c.translate(cx - groesse / 2, cy - groesse / 2)
    c.scale(groesse / 100, groesse / 100)
    c.doForm(name)
    c.restoreState()


def _motiv_pfad(c, teil, cx, cy, groesse, farbe):
    t = TEILE[teil]
    pts = [p for f in t['flaechen'] for ring in [f['aussen']] + f.get('loecher', []) for p in ring]
    xs, ys = [p[0] for p in pts], [p[1] for p in pts]
    w, h = max(xs) - min(xs), max(ys) - min(ys)
    s = groesse / max(w, h)
    mx, my = (max(xs) + min(xs)) / 2, (max(ys) + min(ys)) / 2
    p = c.beginPath()
    for f in t['flaechen']:
        for ring in [f['aussen']] + f.get('loecher', []):
            for i, (x, y) in enumerate(ring):
                X, Y = cx + (x - mx) * s, cy + (y - my) * s
                p.moveTo(X, Y) if i == 0 else p.lineTo(X, Y)
            p.close()
    c.setFillColor(farbe)
    c.drawPath(p, stroke=0, fill=1, fillMode=0)  # even-odd: Löcher bleiben frei


# ---------------------------------------------------------------- Hilfen
LOGO = svg2rlg(os.path.join(REPO, 'img', 'mbg-logo.svg'))


def _faerben(node):
    for k in getattr(node, 'contents', []):
        _faerben(k)
    if getattr(node, 'fillColor', None) is not None:
        node.fillColor = OLIV
    if getattr(node, 'strokeColor', None) is not None:
        node.strokeColor = OLIV


_faerben(LOGO)


def logo(c, x, y, hoehe):
    # Logo nur einmal in die PDF schreiben und danach wiederverwenden (sonst wird die Datei riesig)
    if not getattr(c, '_logo_da', False):
        c.beginForm('logo', 0, 0, LOGO.width, LOGO.height)
        renderPDF.draw(LOGO, c, 0, 0)
        c.endForm()
        c._logo_da = True
    s = hoehe / LOGO.height
    c.saveState()
    c.translate(x, y)
    c.scale(s, s)
    c.doForm('logo')
    c.restoreState()


def qr(c, text, x, y, groesse):
    q = qrcode.QRCode(error_correction=qrcode.constants.ERROR_CORRECT_M, border=0)
    q.add_data(text)
    q.make(fit=True)
    m = q.get_matrix()
    n = len(m)
    z = groesse / n
    c.setFillColor(OLIV)
    for r in range(n):
        for k in range(n):
            if m[r][k]:
                c.rect(x + k * z, y + (n - 1 - r) * z, z + 0.05, z + 0.05, stroke=0, fill=1)


def text(c, s, x, y, font='Josefin', size=8, farbe=OLIV, ausrichtung='l', sperren=0):
    c.setFillColor(farbe)
    t = c.beginText()
    t.setFont(font, size)
    t.setCharSpace(sperren)
    w = pdfmetrics.stringWidth(s, font, size) + sperren * max(0, len(s) - 1)
    if ausrichtung == 'c':
        x -= w / 2
    elif ausrichtung == 'r':
        x -= w
    t.setTextOrigin(x, y)
    t.textOut(s)
    c.drawText(t)
    return w


def zno(n):
    return 'Z%d' % n


# ---------------------------------------------------------------- ein Zettel (A5 hoch)
W, H = 148.5 * mm, 210 * mm
M = 9 * mm


def zettel(c, ox, nr):
    top = lambda y_mm: H - y_mm * mm          # y von oben in mm -> PDF-Koordinate
    c.saveState()
    c.translate(ox, 0)
    innen = W - 2 * M

    # --- Kopf
    logo(c, M, top(26), 16 * mm)
    lx = M + 16 * mm * LOGO.width / LOGO.height + 4 * mm
    text(c, 'Deine Namenskugel', lx, top(17.5), 'Italiana', 21)
    text(c, 'BESTELLZETTEL', lx, top(23.5), 'Josefin-SemiBold', 7, OLIV_HELL, sperren=1.2)
    # Nummer
    bw, bh = 27 * mm, 15 * mm
    c.setStrokeColor(OLIV); c.setLineWidth(1.2)
    c.roundRect(W - M - bw, top(26), bw, bh, 3 * mm, stroke=1, fill=0)
    text(c, 'NR.', W - M - bw / 2, top(15.5), 'Josefin-SemiBold', 6, OLIV_HELL, 'c', sperren=1)
    text(c, zno(nr), W - M - bw / 2, top(23.4), 'Josefin-Bold', 19, OLIV, 'c', sperren=0.8)

    # --- So geht's
    c.setFillColor(BEIGE_HELL)
    c.roundRect(M, top(38.5), innen, 9 * mm, 2.5 * mm, stroke=0, fill=1)
    schritte = [('1', 'Namen eintragen'), ('2', 'Motiv ankreuzen'), ('3', 'An der Kasse bezahlen')]
    sw = innen / 3
    for i, (n, s) in enumerate(schritte):
        x = M + i * sw + 3 * mm
        c.setFillColor(OLIV)
        c.circle(x + 2.2 * mm, top(34), 2.2 * mm, stroke=0, fill=1)
        text(c, n, x + 2.2 * mm, top(34) - 2.4, 'Josefin-Bold', 7.5, white, 'c')
        text(c, s, x + 5.6 * mm, top(34) - 2.6, 'Josefin-SemiBold', 7.6)

    text(c, 'Name in DRUCKBUCHSTABEN – ein Buchstabe pro Kästchen, genau so, wie er auf die Kugel soll.',
         M, top(43.5), 'Josefin', 6.6, OLIV_HELL)

    # --- Kugeln
    y0 = 46.5
    reihe = 21.2
    kasten_w = innen / 16
    for k in range(KUGELN_PRO_ZETTEL):
        y = y0 + k * reihe
        text(c, 'KUGEL %d' % (k + 1), M, top(y + 2.6), 'Josefin-Bold', 6.3, OLIV, sperren=0.9)
        # Namens-Kästchen
        c.setStrokeColor(OLIV); c.setLineWidth(0.6)
        for i in range(16):
            c.rect(M + i * kasten_w, top(y + 12), kasten_w, 8.6 * mm, stroke=1, fill=0)
        # dickerer Außenrahmen
        c.setLineWidth(1)
        c.rect(M, top(y + 12), innen, 8.6 * mm, stroke=1, fill=0)
        # Motive
        # Spaltenbreite nach Länge der Beschriftung
        ws = [pdfmetrics.stringWidth(l, 'Josefin-SemiBold', 6.5) + 11.4 * mm for _, l, _ in MOTIVE]
        rest = (innen - sum(ws)) / 4
        x = M
        for i, (key, label, teile) in enumerate(MOTIVE):
            if i:
                x += ws[i - 1] + rest
            yb = top(y + 19)
            c.setStrokeColor(OLIV); c.setLineWidth(0.7)
            c.rect(x + 0.6 * mm, yb + 1.25 * mm, 3.4 * mm, 3.4 * mm, stroke=1, fill=0)     # Kreuzchen
            motiv(c, teile[0], x + 7.4 * mm, yb + 2.95 * mm, 5.0 * mm)
            text(c, label, x + 10.6 * mm, yb + 2.0 * mm, 'Josefin-SemiBold', 6.5)

    # --- Preis & Kasse
    yk = y0 + KUGELN_PRO_ZETTEL * reihe + 1.5
    c.setStrokeColor(BEIGE); c.setLineWidth(0.8)
    c.line(M, top(yk), W - M, top(yk))
    text(c, '%s € pro Kugel · ab %d Kugeln nur %s € je Kugel' % (PREIS_EINZEL, MENGE_AB, PREIS_MENGE),
         M, top(yk + 5), 'Josefin-SemiBold', 7.6)
    text(c, 'Mehr Kugeln? Einfach einen zweiten Zettel nehmen.', M, top(yk + 9), 'Josefin', 6.5, OLIV_HELL)
    # Kasse
    text(c, 'KASSE', W - M - 42 * mm, top(yk + 5), 'Josefin-Bold', 6.3, OLIV_HELL, sperren=0.9)
    text(c, 'Summe', W - M - 42 * mm, top(yk + 9.4), 'Josefin', 7)
    c.setStrokeColor(OLIV); c.setLineWidth(0.6)
    c.line(W - M - 32 * mm, top(yk + 9.6), W - M - 18 * mm, top(yk + 9.6))
    text(c, '€', W - M - 17 * mm, top(yk + 9.4), 'Josefin', 7)
    c.rect(W - M - 12.5 * mm, top(yk + 10.2), 3 * mm, 3 * mm, stroke=1, fill=0)
    text(c, 'bez.', W - M - 9 * mm, top(yk + 9.4), 'Josefin', 6.5)

    # --- Abtrennlinie
    yp = 152
    c.setStrokeColor(OLIV_HELL); c.setLineWidth(0.6); c.setDash(2.2, 1.6)
    c.line(0, top(yp), W, top(yp))
    c.setDash()
    schere(c, M - 1 * mm, top(yp))
    text(c, 'hier abtrennen – Abholschein bekommst du an der Kasse', W / 2, top(yp - 1.4),
         'Josefin', 5.6, OLIV_HELL, 'c')

    # --- Abholschein
    ys = yp + 4
    text(c, 'ABHOLSCHEIN', M, top(ys + 4.5), 'Josefin-Bold', 7, OLIV_HELL, sperren=1.4)
    text(c, zno(nr), M - 0.6 * mm, top(ys + 19.5), 'Josefin-Bold', 42, OLIV, sperren=1)
    text(c, 'Gut aufheben – damit holst du deine', M, top(ys + 25.5), 'Josefin', 7.4)
    text(c, 'Kugeln am Stand ab.', M, top(ys + 29.2), 'Josefin', 7.4)
    text(c, 'Abholung ca.', M, top(ys + 36), 'Josefin-SemiBold', 7.6)
    c.setStrokeColor(OLIV); c.setLineWidth(0.6)
    c.line(M + 18 * mm, top(ys + 36.3), M + 33 * mm, top(ys + 36.3))
    text(c, 'Uhr', M + 34 * mm, top(ys + 36), 'Josefin-SemiBold', 7.6)
    # QR
    qg = 25 * mm
    qx = W - M - qg
    qr(c, '%s?z=%d' % (SHOP, nr), qx, top(ys + 30), qg)
    text(c, 'Status live ansehen', qx + qg / 2, top(ys + 34), 'Josefin-SemiBold', 6.6, OLIV, 'c')
    text(c, 'mit der Handykamera scannen', qx + qg / 2, top(ys + 37.2), 'Josefin', 5.8, OLIV_HELL, 'c')
    # Fuß
    c.setFillColor(BEIGE_HELL)
    c.roundRect(M, top(ys + 47.5), innen, 7 * mm, 2 * mm, stroke=0, fill=1)
    motiv(c, 'herz-paar', M + 5 * mm, top(ys + 44), 4.4 * mm)
    text(c, 'Danke! Der gesamte Gewinn geht an eine Mädchenstation in Kenia.', M + 9 * mm, top(ys + 45),
         'Josefin-SemiBold', 6.8)
    c.restoreState()


def schere(c, x, y):
    """kleines Scheren-Symbol aus Linien"""
    c.saveState()
    c.setStrokeColor(OLIV_HELL); c.setLineWidth(0.6)
    r = 0.9 * mm
    c.circle(x + r, y + 1.5 * mm, r, stroke=1, fill=0)
    c.circle(x + r, y - 1.5 * mm, r, stroke=1, fill=0)
    c.line(x + 1.7 * mm, y + 1.0 * mm, x + 5 * mm, y - 0.9 * mm)
    c.line(x + 1.7 * mm, y - 1.0 * mm, x + 5 * mm, y + 0.9 * mm)
    c.restoreState()


def schnittmarken(c):
    """feine Linie in der Mitte (A4 -> 2 x A5)"""
    c.saveState()
    c.setStrokeColor(BEIGE); c.setLineWidth(0.4); c.setDash(1, 2)
    c.line(W, 0, W, 2 * H)
    c.restoreState()


def main():
    von = int(sys.argv[1]) if len(sys.argv) > 1 else 1
    bis = int(sys.argv[2]) if len(sys.argv) > 2 else 200
    schriften()
    ziel = os.path.join(REPO, 'markt', 'bestellzettel.pdf')
    c = canvas.Canvas(ziel, pagesize=landscape(A4))
    c.setTitle('Bestellzettel Namenskugeln Z%d–Z%d' % (von, bis))
    c.setAuthor('MBG Lohmar · Namenskugeln')
    n = von
    while n <= bis:
        zettel(c, 0, n)
        if n + 1 <= bis:
            zettel(c, W, n + 1)
        schnittmarken(c)
        c.showPage()
        n += 2
    c.save()
    print('gespeichert:', ziel)


if __name__ == '__main__':
    main()
