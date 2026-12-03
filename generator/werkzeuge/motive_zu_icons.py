# Erzeugt js/motive.js (schlichte Motiv-Zeichen fuer die Bestellseite) aus vorlagen/teile.json
# Aufruf: python3 generator/werkzeuge/motive_zu_icons.py generator/vorlagen/teile.json js/motive.js
import json, math, sys
T = json.load(open(sys.argv[1]))
def rdp(pts, eps):
    if len(pts) < 3: return pts
    a, b = pts[0], pts[-1]; dx, dy = b[0]-a[0], b[1]-a[1]; L = math.hypot(dx, dy) or 1e-9
    i, dm = 0, 0
    for k in range(1, len(pts)-1):
        p = pts[k]; d = abs(dy*p[0]-dx*p[1]+b[0]*a[1]-b[1]*a[0])/L if L > 1e-9 else math.hypot(p[0]-a[0], p[1]-a[1])
        if d > dm: i, dm = k, d
    if dm > eps: return rdp(pts[:i+1], eps)[:-1] + rdp(pts[i:], eps)
    return [a, b]
# jede Fläche einzeln (eigener Pfad), damit Überschneidungen ausgefüllt bleiben
def place(teil, dx, dy, s=1.0):
    return [[[(x*s+dx, -y*s+dy) for x, y in r] for r in [f['aussen']] + f.get('loecher', [])] for f in T[teil]['flaechen']]
H = lambda t: T[t]['hoehe']; W = lambda t: T[t]['breite']
C = {
  'herzen': place('herz-paar', 0, 0),
  'schneeflocken': place('schneeflocke', 0, 0),
  'pfoten': place('pfote', 0, 0),
  'sterne': place('stern-voll', -7, 2) + place('stern-umriss', 10.5, -5, 0.78),
  'glanzsterne': place('glanz-gross', -4, 0) + place('glanz-klein', 9.5, -8, 0.95),
}
res = {}
for k, rs in C.items():
    xs = [p[0] for f in rs for r in f for p in r]; ys = [p[1] for f in rs for r in f for p in r]
    x0, x1, y0, y1 = min(xs), max(xs), min(ys), max(ys)
    w, h = x1-x0, y1-y0; side = max(w, h); pad = side*0.04
    ox = x0 - (side-w)/2 - pad; oy = y0 - (side-h)/2 - pad; S = side + 2*pad
    sc = 100 / S
    ds = []
    for f in rs:
        d = ''
        for r in f:
            pts = [((x-ox)*sc, (y-oy)*sc) for x, y in r]
            pts = rdp(pts + [pts[0]], 0.18)[:-1]
            d += 'M' + 'L'.join(f'{x:.1f} {y:.1f}' for x, y in pts) + 'Z'
        ds.append(d)
    res[k] = ds; d = ''.join(ds)
    print(k, len(d), file=sys.stderr)
js = "// Motiv-Zeichen aus den echten Druck-Umrissen (generator/vorlagen/teile.json) – erzeugt, nicht von Hand ändern\n"
js += "(function () {\n  const D = " + json.dumps(res, indent=2).replace('\n', '\n  ') + ";\n"
js += "  window.KW_MOTIF = key => D[key] ? `<svg class=\"mtf\" viewBox=\"0 0 100 100\" aria-hidden=\"true\"><g fill=\"currentColor\" fill-rule=\"evenodd\">${D[key].map(d => `<path d=\"${d}\"/>`).join('')}</g></svg>` : '';\n})();\n"
open(sys.argv[2], 'w').write(js)
