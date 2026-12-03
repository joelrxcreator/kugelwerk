# Laser-Generator (für Onkel Alex)

Macht aus Name + Motiv eine fertige **SVG-Datei für LightBurn**, komplett im Browser.
Aufruf: Backoffice → Druckplatte oder Bestellung → **„Laser“** (oder direkt `laser/`).

## Was er kann
- **Gravieren** (Standard, so macht Alex es diesmal): Name + Motive werden auf eine fertige Sperrholz-Scheibe graviert.
  Form: runde Scheibe oder Kugel mit Kappe, Größe einstellbar (Standard 80 mm). Motive können aus.
  Optional „Scheibe auch ausschneiden“ (mit Aufhänge-Loch).
- **Ausschneiden**: die ganze Kugel wie beim 3D-Druck aus Holz schneiden. Nutzt dafür die Berechnung aus `../generator/`
  (alle Regeln aus `generator/README.md`: alles hängt zusammen, Brücken usw.). Mindestens 90 mm groß.
- Bis zu **8 Kugeln** in einer Datei (Alex: normal 1, 5–8 gehen auch), als Raster nebeneinander.

## Farben = Ebenen in LightBurn
| Farbe | Ebene | Bedeutung |
|---|---|---|
| Schwarz `#000000` | 00 | Gravieren (Modus „Füllen“) |
| Rot `#FF0000` | 02 | Ausschneiden (Modus „Linie“) |
| Blau `#0000FF` | 01 | Nur Hilfslinie (Umriss zum Ausrichten) → Ausgabe aus |

Die SVG hat echte Millimeter (`width="…mm"`), die Größe stimmt beim Importieren.
Die Schrift ist schon in Linien umgewandelt – Alex braucht Heartland Script **nicht**.

## Dateien
| Datei | Aufgabe |
|---|---|
| `index.html`, `app.js`, `laser.css` | Bedienoberfläche |
| `js/gravur.js` | Gravur-Kugel: Name mittig, Motive diagonal am Rand, nichts überlappt |
| `js/svg.js` | SVG für LightBurn + Vorschau |

Mitbenutzt aus `../generator/`: Schrift (gleicher Browser-Speicher, also nur einmal wählen), Motive (`vorlagen/teile.json`), Kugel-Berechnung (`js/rechner.js`).
