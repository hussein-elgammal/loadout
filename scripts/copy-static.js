const fs = require('node:fs')
for (const file of ['index.html', 'styles.css']) fs.copyFileSync(`src/renderer/${file}`, `dist/src/renderer/${file}`)
