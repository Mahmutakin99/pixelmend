#!/usr/bin/env node
// Measure an unpacked application bundle per component and enforce size-budget.json.
// Usage: node size-budget.mjs <PixelMend.app|unpacked dir> [--platform macos-arm64] [--json out.json]
import {lstatSync, readdirSync, readFileSync, existsSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const MiB = 1024 * 1024;

export function directorySize(target) {
  if (!existsSync(target)) return 0;
  const info = lstatSync(target);
  if (info.isSymbolicLink()) return 0;
  if (!info.isDirectory()) return info.size;
  let total = 0;
  for (const entry of readdirSync(target)) total += directorySize(path.join(target, entry));
  return total;
}

export function measure(bundle) {
  const mac = bundle.endsWith('.app');
  const contents = mac ? path.join(bundle, 'Contents') : bundle;
  const resources = mac ? path.join(contents, 'Resources') : path.join(bundle, 'resources');
  const sizes = {
    total: directorySize(bundle),
    electron: mac ? directorySize(path.join(contents, 'Frameworks')) : 0,
    asar: directorySize(path.join(resources, 'app.asar')),
    engine: directorySize(path.join(resources, 'engine')),
    generative_runtime: directorySize(path.join(resources, 'generative-runtime')),
    native_helper: mac ? directorySize(path.join(contents, 'Helpers', 'pixelmend-native')) : 0,
  };
  return Object.fromEntries(Object.entries(sizes).map(([key, bytes]) => [key, Math.round(bytes / MiB * 10) / 10]));
}

export function check(sizes, budget) {
  return Object.entries(budget)
    .filter(([key, limit]) => typeof limit === 'number' && sizes[key] > limit)
    .map(([key, limit]) => `${key}: ${sizes[key]} MiB > ${limit} MiB`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const bundle = args.find(arg => !arg.startsWith('--') && args[args.indexOf(arg) - 1] !== '--platform' && args[args.indexOf(arg) - 1] !== '--json');
  if (!bundle || !existsSync(bundle)) {
    console.error('usage: size-budget.mjs <bundle> [--platform macos-arm64] [--json out.json]');
    process.exit(2);
  }
  const platform = args.includes('--platform') ? args[args.indexOf('--platform') + 1] : 'macos-arm64';
  const budgets = JSON.parse(readFileSync(new URL('./size-budget.json', import.meta.url), 'utf8'));
  if (!budgets[platform]) {
    console.error(`no size budget for ${platform}`);
    process.exit(2);
  }
  const sizes = measure(path.resolve(bundle));
  const failures = check(sizes, budgets[platform]);
  const report = {platform, unit: 'MiB', sizes, budget: budgets[platform], passed: !failures.length, failures};
  if (args.includes('--json')) writeFileSync(args[args.indexOf('--json') + 1], `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report, null, 2));
  process.exit(failures.length ? 1 : 0);
}
