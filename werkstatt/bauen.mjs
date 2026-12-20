// Packt den Kugel-Generator (3D + Laser) in EINE HTML-Datei: werkstatt/kugel-werkstatt.html
// Aufruf (im Repo-Ordner):  npm i --no-save esbuild  &&  node werkstatt/bauen.mjs
// Die Schrift „Heartland Script“ ist NICHT enthalten – sie wird in der Seite gewählt.

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const hier = dirname(fileURLToPath(import.meta.url));
const repo = join(hier, '..');
const lies = p => readFileSync(join(repo, p), 'utf8');
const esbuild = await import(process.env.ESBUILD || 'esbuild');

// Import-Pfade mit ?v=… (Cache-Nummern) einfach ohne die Nummer auflösen
const ohneVersion = {
  name: 'ohne-version',
  setup(b) {
    b.onResolve({ filter: /\?v=\d+$/ }, a => ({ path: join(a.resolveDir, a.path.replace(/\?v=\d+$/, '')) }));
  },
};

const app = await esbuild.build({
  entryPoints: [join(hier, 'app.js')], bundle: true, format: 'iife', write: false,
  target: 'es2020', minify: true, legalComments: 'none', plugins: [ohneVersion],
});

// „<!--“ und „</script“ dürfen nicht wörtlich in einem <script> stehen (kommen nur in Texten vor -> \x3C)
const sicher = text => text.replace(/<(!--|\/?script)/gi, '\\x3C$1');

const italiana = readFileSync(join(repo, 'fonts/italiana-latin.woff2')).toString('base64');
const css = lies('css/base.css')
  .split('\n').filter(z => !z.startsWith('@font-face')).join('\n')
  .replace(/^:root \{/m, `@font-face { font-family: 'Italiana'; font-weight: 400; font-display: swap; src: url(data:font/woff2;base64,${italiana}) format('woff2'); }\n:root {`)
  + '\n' + lies('werkstatt/werkstatt.css');

let html = lies('werkstatt/vorlage.html');
const ersetze = (marke, text) => { html = html.replace(marke, () => text); };
ersetze('/*@@CSS@@*/', css);
ersetze('/*@@CLIPPER@@*/', sicher(lies('vendor/clipper.js'), 'clipper.js'));
ersetze('/*@@OPENTYPE@@*/', sicher(lies('vendor/opentype.min.js'), 'opentype.min.js'));
ersetze('/*@@EARCUT@@*/', sicher(lies('vendor/earcut.min.js'), 'earcut.min.js'));
ersetze('/*@@APP@@*/', sicher(app.outputFiles[0].text, 'app'));

const ziel = join(hier, 'kugel-werkstatt.html');
writeFileSync(ziel, html);
console.log(`fertig: ${ziel} (${Math.round(html.length / 1024)} KB)`);
