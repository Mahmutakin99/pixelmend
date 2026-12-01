#!/usr/bin/env node
// Idle cost of the whole app process tree (Electron main, renderer, GPU, engine, helpers).
// CPU is cumulative CPU time over wall time, which is exact, unlike ps %cpu's decaying average.
// Usage (from apps/desktop, after `pnpm build`): node ../../tools/perf/idle-cpu.mjs [--seconds 60] [--out file.json]
// Set PIXELMEND_E2E_APP to measure a packaged app instead of the development build.
import {createRequire} from 'node:module';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, rmSync, writeFileSync, mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';

const require = createRequire(path.join(process.cwd(), 'package.json'));
const {_electron: electron} = require('@playwright/test');
const args = process.argv.slice(2);
const seconds = Number(args.includes('--seconds') ? args[args.indexOf('--seconds') + 1] : 60);
const out = args.includes('--out') ? path.resolve(args[args.indexOf('--out') + 1]) : null;

function cpuSeconds(text) {
  const [rest, seconds] = text.trim().split(':').length === 3 ? [text.trim().split(':').slice(0, 2), text.trim().split(':')[2]] : [[text.trim().split(':')[0]], text.trim().split(':')[1]];
  const minutes = rest.length === 2 ? Number(rest[0]) * 60 + Number(rest[1]) : Number(rest[0]);
  return minutes * 60 + Number(seconds);
}

function tree(rootPid) {
  const rows = execFileSync('ps', ['-A', '-o', 'pid=,ppid=,rss=,time=,comm='], {encoding: 'utf8'}).trim().split('\n').map(line => {
    const [pid, ppid, rss, time, ...command] = line.trim().split(/\s+/);
    return {pid: Number(pid), ppid: Number(ppid), rssKiB: Number(rss), cpu: cpuSeconds(time), command: command.join(' ')};
  });
  const members = new Map([[rootPid, null]]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const row of rows) if (!members.has(row.pid) && members.has(row.ppid)) { members.set(row.pid, null); grew = true; }
  }
  return rows.filter(row => members.has(row.pid));
}

function role(command) {
  const name = path.basename(command);
  if (/Helper \(Renderer\)/.test(command)) return 'renderer';
  if (/Helper \(GPU\)/.test(command)) return 'gpu';
  if (/Helper/.test(command)) return 'electron-helper';
  if (/pixelmend-engine|python/i.test(name)) return 'engine';
  if (/generative-runtime/.test(command)) return 'generative-runtime';
  if (/pixelmend-native/.test(command)) return 'native-helper';
  return /Electron|PixelMend/.test(command) ? 'main' : name;
}

async function measurePhase(pid, label) {
  const start = tree(pid);
  const startedAt = Date.now();
  await new Promise(resolve => setTimeout(resolve, seconds * 1000));
  const end = tree(pid);
  const wall = (Date.now() - startedAt) / 1000;
  const before = new Map(start.map(row => [row.pid, row.cpu]));
  const roles = {};
  for (const row of end) {
    const entry = roles[role(row.command)] ??= {cpu_percent: 0, rss_mib: 0, processes: 0};
    entry.cpu_percent += (row.cpu - (before.get(row.pid) ?? 0)) / wall * 100;
    entry.rss_mib += row.rssKiB / 1024;
    entry.processes += 1;
  }
  for (const entry of Object.values(roles)) {
    entry.cpu_percent = Math.round(entry.cpu_percent * 100) / 100;
    entry.rss_mib = Math.round(entry.rss_mib);
  }
  const total = Object.values(roles).reduce((sum, entry) => ({cpu_percent: sum.cpu_percent + entry.cpu_percent, rss_mib: sum.rss_mib + entry.rss_mib}), {cpu_percent: 0, rss_mib: 0});
  total.cpu_percent = Math.round(total.cpu_percent * 100) / 100;
  return {phase: label, seconds: wall, total, roles};
}

const temp = mkdtempSync(path.join(tmpdir(), 'pixelmend-idle-'));
const launch = process.env.PIXELMEND_E2E_APP
  ? {executablePath: process.env.PIXELMEND_E2E_APP, args: [`--user-data-dir=${temp}/profile`]}
  : {args: ['.', `--user-data-dir=${temp}/profile`]};
const application = await electron.launch({...launch, timeout: 30000});
try {
  const page = await application.firstWindow();
  await page.getByRole('heading', {name: 'PixelMend', exact: true}).waitFor();
  await new Promise(resolve => setTimeout(resolve, 5000));
  const pid = application.process().pid;
  const phases = [await measurePhase(pid, 'home')];
  const source = path.join(temp, 'photo.png');
  const png = await page.evaluate(async () => {
    const canvas = new OffscreenCanvas(4000, 3000);
    const context = canvas.getContext('2d');
    context.fillStyle = '#6a8caf'; context.fillRect(0, 0, 4000, 3000);
    const bytes = new Uint8Array(await (await canvas.convertToBlob({type: 'image/png'})).arrayBuffer());
    let binary = '';
    for (let i = 0; i < bytes.length; i += 32768) binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
    return btoa(binary);
  });
  writeFileSync(source, Buffer.from(png, 'base64'));
  await application.evaluate(({dialog}, file) => { dialog.showOpenDialog = async () => ({canceled: false, filePaths: [file]}); }, source);
  await page.getByRole('button', {name: 'Görsel Aç', exact: true}).click();
  await page.locator('[data-viewport-input], .canvas canvas.mask').first().waitFor({timeout: 60000});
  await new Promise(resolve => setTimeout(resolve, 3000));
  phases.push(await measurePhase(pid, 'editor'));
  const report = {kind: 'idle-cpu', app: process.env.PIXELMEND_E2E_APP ? 'packaged' : 'development', measured_at: new Date().toISOString(), phases};
  const text = JSON.stringify(report, null, 2);
  if (out) { mkdirSync(path.dirname(out), {recursive: true}); writeFileSync(out, `${text}\n`); }
  console.log(text);
} finally {
  await application.evaluate(({app}) => app.exit(0)).catch(() => {});
  await application.close().catch(() => {});
  rmSync(temp, {recursive: true, force: true});
}
