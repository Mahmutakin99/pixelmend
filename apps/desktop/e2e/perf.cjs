// Measures renderer responsiveness on a large photo: React renders, main-thread
// script time and frame pacing for hover, painting, wheel zoom and undo/redo.
// Usage: pnpm build && node e2e/perf.cjs [--out ../../docs/verification/x.json]
const {_electron: electron, expect} = require('@playwright/test');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const WIDTH = Number(process.env.PIXELMEND_PERF_WIDTH || 6000);
const HEIGHT = Number(process.env.PIXELMEND_PERF_HEIGHT || 4000);
const out = process.argv.includes('--out') ? path.resolve(process.argv[process.argv.indexOf('--out') + 1]) : null;

const percentile = (values, p) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return Math.round(sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] * 100) / 100;
};

async function scenario(page, cdp, name, action) {
  await page.evaluate(() => {
    const perf = window.__PIXELMEND_PERF__;
    perf.renders = 0;
    perf.frames = [];
    perf.longTasks = 0;
    perf.running = true;
    let last = performance.now();
    const tick = now => {
      perf.frames.push(now - last);
      last = now;
      if (perf.running) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  const before = Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m => [m.name, m.value]));
  const started = Date.now();
  await action();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const after = Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m => [m.name, m.value]));
  const sample = await page.evaluate(() => {
    const perf = window.__PIXELMEND_PERF__;
    perf.running = false;
    return {renders: perf.renders, frames: perf.frames.slice(1), longTasks: perf.longTasks};
  });
  return {
    name,
    wall_ms: Date.now() - started,
    react_renders: sample.renders,
    script_ms: Math.round((after.ScriptDuration - before.ScriptDuration) * 1000),
    task_ms: Math.round((after.TaskDuration - before.TaskDuration) * 1000),
    layout_count: after.LayoutCount - before.LayoutCount,
    frame_p50_ms: percentile(sample.frames, .5),
    frame_p95_ms: percentile(sample.frames, .95),
    long_tasks: sample.longTasks,
  };
}

(async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'pixelmend-perf-'));
  const sourcePath = path.join(temp, 'large.png');
  const launch = process.env.PIXELMEND_E2E_APP
    ? {executablePath: process.env.PIXELMEND_E2E_APP, args: [`--user-data-dir=${temp}/profile`]}
    : {args: ['.', `--user-data-dir=${temp}/profile`]};
  const application = await electron.launch({...launch, timeout: 30000});
  try {
    const page = await application.firstWindow();
    await expect(page.getByRole('heading', {name: 'PixelMend', exact: true})).toBeVisible();
    const png = await page.evaluate(async ([width, height]) => {
      const canvas = new OffscreenCanvas(width, height);
      const context = canvas.getContext('2d');
      const gradient = context.createLinearGradient(0, 0, width, height);
      gradient.addColorStop(0, '#20406a');
      gradient.addColorStop(1, '#e0b070');
      context.fillStyle = gradient;
      context.fillRect(0, 0, width, height);
      for (let i = 0; i < 400; i++) {
        context.fillStyle = `hsl(${(i * 37) % 360} 60% 50%)`;
        context.fillRect((i * 977) % width, (i * 613) % height, 40 + i % 90, 40 + i % 70);
      }
      const blob = await canvas.convertToBlob({type: 'image/png'});
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let binary = '';
      for (let i = 0; i < bytes.length; i += 32768) binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
      return btoa(binary);
    }, [WIDTH, HEIGHT]);
    await fs.writeFile(sourcePath, Buffer.from(png, 'base64'));
    await application.evaluate(({dialog}, file) => {
      dialog.showOpenDialog = async () => ({canceled: false, filePaths: [file]});
    }, sourcePath);
    await page.getByRole('button', {name: 'Görsel Aç', exact: true}).click();
    const surface = page.locator('[data-viewport-input], .canvas canvas.mask').first();
    await expect(surface).toBeVisible({timeout: 60000});
    await page.evaluate(() => {
      window.__PIXELMEND_PERF__ = {renders: 0, frames: [], longTasks: 0, running: false};
      new PerformanceObserver(list => { window.__PIXELMEND_PERF__.longTasks += list.getEntries().length; })
        .observe({type: 'longtask', buffered: false});
    });
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Performance.enable');
    const box = await surface.boundingBox();
    const at = (fx, fy) => [box.x + box.width * fx, box.y + box.height * fy];
    const results = [];

    results.push(await scenario(page, cdp, 'hover_500_moves', async () => {
      for (let i = 0; i < 500; i++) await page.mouse.move(...at(.2 + .6 * (i % 100) / 100, .3 + .4 * Math.floor(i / 100) / 5));
    }));
    results.push(await scenario(page, cdp, 'paint_stroke_300_moves', async () => {
      await page.mouse.move(...at(.2, .5));
      await page.mouse.down();
      for (let i = 0; i < 300; i++) await page.mouse.move(...at(.2 + .6 * i / 300, .5 + .2 * Math.sin(i / 20)));
      await page.mouse.up();
    }));
    for (let s = 0; s < 20; s++) {
      await page.mouse.move(...at(.1 + .04 * s, .2));
      await page.mouse.down();
      await page.mouse.move(...at(.1 + .04 * s, .8), {steps: 20});
      await page.mouse.up();
    }
    results.push(await scenario(page, cdp, 'undo_redo_10_with_21_strokes', async () => {
      for (let i = 0; i < 5; i++) {
        await page.getByRole('button', {name: 'Geri al', exact: true}).click();
        await page.getByRole('button', {name: 'Yinele', exact: true}).click();
      }
    }));
    await page.mouse.move(...at(.5, .5));
    results.push(await scenario(page, cdp, 'pinch_zoom_60_events', async () => {
      // Trackpad pinch arrives as Control+wheel in Chromium.
      await page.keyboard.down('Control');
      for (let i = 0; i < 60; i++) await page.mouse.wheel(0, i < 30 ? -40 : 40);
      await page.keyboard.up('Control');
    }));

    const report = {
      kind: 'renderer-perf', image: {width: WIDTH, height: HEIGHT},
      app: process.env.PIXELMEND_E2E_APP ? 'packaged' : 'development',
      measured_at: new Date().toISOString(), scenarios: results,
    };
    const text = JSON.stringify(report, null, 2);
    if (out) {
      await fs.mkdir(path.dirname(out), {recursive: true});
      await fs.writeFile(out, `${text}\n`);
    }
    console.log(text);
  } finally {
    await application.evaluate(({app}) => app.exit(0)).catch(() => {});
    await application.close().catch(() => {});
    await fs.rm(temp, {recursive: true, force: true});
  }
})().catch(error => {
  console.error(error);
  process.exit(1);
});
