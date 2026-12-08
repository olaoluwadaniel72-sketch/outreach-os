require('dotenv').config();
const { importInstagramZip } = require('./importer');

const zipPath = process.argv[2];
if (!zipPath) {
  console.error('Usage: node src/cli-import.js <path-to-instagram-export.zip>');
  process.exit(1);
}

(async () => {
  console.log('Importing Instagram export:', zipPath);
  const stats = await importInstagramZip(zipPath);
  console.log('Import complete:', JSON.stringify(stats, null, 2));
})().catch((err) => {
  console.error('Import failed:', err);
  process.exit(1);
});
