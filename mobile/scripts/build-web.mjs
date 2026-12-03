import { build } from 'esbuild';
import { copyFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

// Package only the public runtime assets, never migrations, docs, or credentials.
const web = new URL('../www/',import.meta.url);
const source = new URL('../../',import.meta.url);
const assets = [
  'index.html', 'app.mjs', 'auth-config.mjs', 'auth-rules.mjs', 'auth.css', 'auth.mjs',
  'display-name.mjs', 'expense-history.mjs', 'expense-statement-pdf.mjs', 'feedback.css',
  'inactivity.mjs', 'ledger.mjs', 'mark.svg', 'mobile.css', 'platform.mjs', 'styles.css',
  'supabase.mjs', 'theme.js'
];
await mkdir(web,{recursive:true});
await Promise.all(assets.map(asset=>copyFile(new URL(asset,source),new URL(asset,web))));
await build({
  entryPoints:[fileURLToPath(new URL('../src/native-bridge.mjs',import.meta.url))],
  outfile:fileURLToPath(new URL('native-bridge.mjs',web)),
  bundle:true, platform:'browser', format:'esm', target:'es2020', legalComments:'eof'
});
