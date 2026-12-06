# Markt-Material (einmalig für den Weihnachtsmarkt)

## 1 · Leuchtschild mit QR-Code (`3d/`)
„Deine Weihnachtskugel“ · ca. 10 × 12,4 × 3 cm, mit Fuß ca. 13,5 cm hoch. Spiel 0,2 mm pro Seite, Außenkanten gefast. Weiß (Filament 1) + Oliv (Filament 2), Bambu P1S mit AMS.

- **`leuchtschild-komplett.3mf`** in Bambu Studio öffnen → alle 5 Teile auf einer Platte (256 × 256), Farben schon zugeordnet.
  Falls die Farben fehlen: Teil „Front oliv“, Gehäuse, Deckel und Fuß = Oliv, Rest = Weiß.
  Den Spülturm (Prime Tower) ggf. in die freie Ecke rechts unten ziehen.
- Einstellungen: 0,2 mm Schicht, **keine Stützen**, Front **nicht** drehen (liegt flach, Schrift nach oben).
- Front: unten eine durchgehende weiße Platte (1,2 mm, Licht scheint durch, keine Lichtlücken), oben drauf 0,4 mm Oliv (QR, Schrift, Rand) → nur **ein** Farbwechsel. Fenster an allen 4 Ecken gefast.
  Einzelne Teile neu drucken: **`leuchtschild-front.3mf`**, **`leuchtschild-fuss.3mf`**, **`leuchtschild-rueckwand.3mf`**.
- Rückwand hat vorne 15 Haken (3 × 5): Lichterkette im Zickzack darum wickeln. Liegt beim Druck mit den Haken nach oben, keine Stützen.

**Zusammenbau**
1. Front von oben in den vorderen Schlitz des Gehäuses schieben (QR nach vorn).
2. Lichterkette im Zickzack um die Haken der weißen Rückwand wickeln, das Kabel-Ende unten durch die Aussparung führen.
3. Rückwand (Haken nach vorn) in den hinteren Schlitz schieben, Kabel durch das kleine Loch unten in der Gehäuse-Rückseite nach draußen. Batteriebox bleibt draußen (auf die Stütze hinten legen).
4. Deckel oben aufstecken.
5. Gehäuse fest in den **Fuß** drücken (Klemmrippen, sitzt stramm) → das Schild steht 10° nach hinten geneigt. Rand vorne 5 mm (Fenster bleibt frei), seitlich/hinten bis 16 mm hoch, hinten eine Kerbe fürs Kabel. Die flache Stütze hinten verhindert Umkippen, darauf kann auch die Batteriebox liegen.

Tipp: Warmweiße Lichterkette, ruhig 20–40 LEDs. Vorher im Dunkeln mit dem Handy testen.

## 2 · Kassen-QR
- Karte: 1,2 mm Weiß durchgehend (wie das Leuchtschild) + 0,4 mm Oliv oben (nur ein Farbwechsel), lässt etwas Licht durch.
- `kasse-schale.3mf` (Oliv, 2 cm hoch): liegt flach hinter der Theke. Lichterkette von der offenen Seite unter die Karte schieben, Karte von dort in die Nut schieben (sitzt leicht stramm, schaut 3 mm raus zum Herausziehen). Kein Stützmaterial nötig.
- Die **Karte selbst ist nicht im Repo**, weil sie den geheimen Kassen-Code enthält. Joel hat sie als Datei bekommen.
- Wird im Backoffice ein **neuer Kassen-Code** erzeugt, muss die Karte neu gedruckt werden:
  `python3 markt/werkzeuge/schild_3d.py <ordner-außerhalb-des-repos> <code>`

## 3 · Bestellzettel (`bestellzettel.pdf`)
Z1–Z200, je 2 Zettel (A5) pro A4-Blatt quer. Ausdrucken, in der Mitte schneiden, Abholschein an der gestrichelten Linie perforieren.

**Ablauf am Stand**
1. Kunde füllt den Zettel aus und zahlt an der Kasse.
2. Abholschein abtrennen, Kunde behält ihn.
3. Im Backoffice **„+ Bestellung“** → „Papier-Zettel“ → Nummer (z. B. 17) + Namen + Motiv → anlegen → „3D-Datei“.
4. Abholung: Kunde zeigt den Abholschein **Z17**. Den QR-Code darauf kann er scannen, um den Status zu sehen.

Neu erzeugen: `python3 markt/werkzeuge/bestellzettel.py 1 200`

## 4 · Plakat (A3)
`plakat-2xA4.pdf`: 2 Seiten A4 quer drucken, Seite 1 (oben) an Seite 2 (unten) kleben – an der Naht steht nichts.
`plakat-A3.pdf`: dasselbe als ein A3-Blatt. Neu erzeugen mit anderen Preisen: `python3 markt/werkzeuge/plakat.py 5 4 3` (Preis, Mengenpreis, ab Stück).
