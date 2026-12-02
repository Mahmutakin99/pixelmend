#!/usr/bin/env node
// Build the optional Mac helper. On other platforms this is a no-op: the engine simply
// reports the native features as unavailable.
import {execFileSync} from 'node:child_process';
import {existsSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const pkg = path.join(root, 'native/PixelMendNative');
if (process.platform !== 'darwin') {
  console.log('native helper: skipped (not macOS)');
  process.exit(0);
}
execFileSync('swift', ['build', '-c', 'release', '--arch', 'arm64', '--package-path', pkg], {stdio: 'inherit'});
const product = path.join(pkg, '.build/arm64-apple-macosx/release/pixelmend-native');
const fallback = path.join(pkg, '.build/release/pixelmend-native');
const binary = existsSync(product) ? product : fallback;
if (!existsSync(binary)) throw new Error('native helper build produced no binary');
console.log(binary);
