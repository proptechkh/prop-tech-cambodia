const { copyFileSync, mkdirSync } = require('node:fs');

mkdirSync('dist', { recursive: true });
for (const file of ['index.html', 'app.js', 'styles.css', 'sw.js', 'manifest.webmanifest', 'icon.svg']) {
  copyFileSync(file, `dist/${file}`);
}
