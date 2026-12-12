/* La copia sin internet se renueva solo si cambia CACHE en sw.js. Esta prueba obliga a cambiarlo cuando cambia cualquier archivo publicado. */
const test = require('node:test'), assert = require('node:assert'), fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const dir = path.join(__dirname, '..'), sw = fs.readFileSync(path.join(dir, 'sw.js'), 'utf8');

test('sw.js: la versión de la copia sin internet corresponde a los archivos de la app', () => {
  const files = JSON.parse(/const FILES = (\[[^\]]*\]);/.exec(sw)[1].replace(/'/g, '"')).filter(f => f !== './');
  const h = crypto.createHash('sha1');
  for (const f of files) {
    const b = fs.readFileSync(path.join(dir, f));
    h.update(f).update(f.endsWith('.png') ? b : b.toString('utf8').replace(/\r\n/g, '\n')); // sin \r: git puede cambiar los saltos de línea
  }
  const want = 'taller3d-' + h.digest('hex').slice(0, 10);
  assert.ok(sw.includes(`const CACHE = '${want}';`), `Cambió un archivo de la app. En app/sw.js pon:  const CACHE = '${want}';`);
});

test('sw.js: todo archivo que carga index.html está en la copia sin internet', () => {
  const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
  for (const [, f] of html.matchAll(/(?:src|href)="([^"#:]+)"/g)) assert.ok(sw.includes(`'${f}'`), `Falta ${f} en FILES de app/sw.js`);
});
