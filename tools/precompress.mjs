// Build step: .br and .gz copies of the web app's files, which the server sends to browsers that take them
// (server/lib/compress.js).   node tools/precompress.mjs dist
import { precompressDir } from '../server/lib/compress.js';

const dir = process.argv[2] || 'dist';
console.log(`Compressed ${precompressDir(dir)} files in ${dir}.`);
