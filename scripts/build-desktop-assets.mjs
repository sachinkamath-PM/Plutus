import { cp, mkdir, rm } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const output = resolve(projectRoot, 'dist');
const assets = [
  'index.html',
  'styles.css',
  'bootstrap.js',
  'app.js',
  'demo-state.js',
  'finance-core.js',
  'favicon.svg',
  'manifest.webmanifest',
  'sample-expenses.csv',
  'sample-investments.csv'
];

await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
await Promise.all(assets.map(asset => cp(resolve(projectRoot, asset), resolve(output, asset))));
console.log(`Prepared ${assets.length} Plutus desktop assets in ${output}`);
