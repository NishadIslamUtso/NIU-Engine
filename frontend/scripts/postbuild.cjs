// Strip `crossorigin` from built index.html so CSS/JS load correctly on file:// (Electron).
// `crossorigin` triggers CORS-mode fetches which file:// cannot satisfy, silently blocking resources.
const fs = require('fs');
const f = 'dist/index.html';
let c = fs.readFileSync(f, 'utf8');
c = c.replace(/crossorigin\s+/g, '');
fs.writeFileSync(f, c);
console.log('[postbuild] removed crossorigin from index.html');
