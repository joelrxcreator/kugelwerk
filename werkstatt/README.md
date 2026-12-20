# Kugel-Generator (3D-Druck + Laser in einer Datei)

**`kugel-werkstatt.html`** = eine einzige HTML-Datei, die man weitergeben kann (z. B. an jemanden mit 3D-Drucker und Laser).
Kein Backoffice, keine Bestellungen, kein Internet nötig: Datei doppelklicken → Schrift wählen → Namen + Motiv eingeben.

- 3D-Druck: **3MF** (eine Datei pro P1S-Platte, bei vielen Kugeln automatisch mehrere) und **STL** (je Kugel)
- Laser: **SVG** für LightBurn (gravieren oder ausschneiden, alle Kugeln in einer Datei + einzeln)
- **Alles herunterladen (ZIP)**: alle Dateien auf einmal, beliebig viele Kugeln
- Liste und Einstellungen bleiben im Browser gespeichert. „Viele Namen auf einmal einfügen“: ein Name pro Zeile, optional `Name, Motiv`.

Die Berechnung ist **1:1** die aus `generator/` und `laser/` (gleiche Dateien, nur zusammengepackt).
Die Schrift „Heartland Script“ ist **nicht** enthalten und wird in der Seite gewählt (bleibt lokal im Browser).

## Neu bauen (nach Änderungen an generator/ oder laser/)
```
npm i --no-save esbuild
node werkstatt/bauen.mjs
```
| Datei | Aufgabe |
|---|---|
| `app.js` | Oberfläche + Hintergrund-Rechner (dieselbe Datei läuft auch als Web Worker) |
| `vorlage.html`, `werkstatt.css` | Aufbau und Aussehen |
| `bauen.mjs` | packt alles (inkl. `vendor/`-Bibliotheken und `teile.json`) in `kugel-werkstatt.html` |
