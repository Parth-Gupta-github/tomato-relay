import { copyFile, mkdir } from 'node:fs/promises';
await mkdir('public/fonts', { recursive: true });
for (const [pkg, name, file] of [
  ['@fontsource-variable/plus-jakarta-sans', 'plus-jakarta-sans-latin-wght-normal', 'jakarta'],
  ['@fontsource/ibm-plex-mono', 'ibm-plex-mono-latin-500-normal', 'plex'],
]) {
  await copyFile('node_modules/' + pkg + '/files/' + name + '.woff2', 'public/fonts/' + file + '.woff2');
  await copyFile('node_modules/' + pkg + '/LICENSE', 'public/fonts/' + file + '-license.txt');
}
