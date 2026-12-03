// Runs the real Electron app and sidecar; only native file dialogs are automated.
const { _electron: electron, expect } = require('@playwright/test');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');

(async () => {
  const artifacts = path.resolve(process.env.PIXELMEND_E2E_OUTPUT || 'test-results/editor');
  await fs.mkdir(artifacts, {recursive: true});
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'pixelmend-editor-'));
  const sourcePath = path.join(temp, 'source.png');
  const savedPath = path.join(temp, 'saved.png');
  const projectPath = path.join(temp, 'PixelMend.pixelmend');
  const launch = process.env.PIXELMEND_E2E_APP
    ? {executablePath: process.env.PIXELMEND_E2E_APP, args: [`--user-data-dir=${temp}/profile`]}
    : {args: ['.', `--user-data-dir=${temp}/profile`]};
  const application = await electron.launch({...launch, timeout: 30000});
  let page;
  const errors = [];
  try {
    page = await application.firstWindow();
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if(message.type()==='error') console.error('Renderer console:',message.text()); });
    await expect(page.getByRole('heading', {name: 'PixelMend', exact: true})).toBeVisible();
    // Clickable controls show the hand cursor; disabled ones do not.
    assert.equal(await page.getByRole('button', {name: 'Görsel Aç', exact: true}).evaluate(node => getComputedStyle(node).cursor), 'pointer');
    // Window-drag regions swallow native clicks even under an overlay, which CDP input cannot reproduce.
    // So assert directly that nothing stacked under a Settings control is a drag region.
    const dragUnder = locator => locator.evaluate(node => {
      const box = node.getBoundingClientRect();
      return document.elementsFromPoint(box.x + box.width / 2, box.y + box.height / 2)
        .filter(element => getComputedStyle(element).getPropertyValue('-webkit-app-region') === 'drag')
        .map(element => element.className);
    });
    await page.getByRole('button', {name: 'Ayarlar', exact: true}).click();
    await expect(page.locator('.settings-page')).toBeVisible();
    const canvasSection = page.getByRole('button', {name: 'Tuval ve araçlar', exact: true});
    assert.deepEqual(await dragUnder(canvasSection), [], 'Settings opened from Home lies over a window-drag region');
    await canvasSection.click();
    await expect(canvasSection).toHaveAttribute('aria-current', 'page');
    assert.deepEqual(await dragUnder(page.getByLabel('Yakınlaştırma hassasiyeti')), []);
    await page.getByRole('button', {name: 'Bitti', exact: true}).click();
    await expect(page.locator('.settings-page')).toBeHidden();
    const png = await page.evaluate(() => {
      const c = document.createElement('canvas'); c.width = 96; c.height = 64;
      const x = c.getContext('2d'); x.fillStyle = '#b4b4b4'; x.fillRect(0, 0, 96, 64);
      x.fillStyle = '#000'; x.fillRect(43, 27, 10, 10);
      return c.toDataURL().split(',')[1];
    });
    await fs.writeFile(sourcePath, Buffer.from(png, 'base64'));
    await application.evaluate(({dialog}, paths) => {
      dialog.showOpenDialog = async () => ({canceled: false, filePaths: [paths.sourcePath]});
      dialog.showSaveDialog = async (_window, options) => ({canceled: false, filePath: options?.defaultPath?.endsWith('.pixelmend') ? paths.projectPath : paths.savedPath});
    }, {sourcePath, savedPath, projectPath});
    await page.getByRole('button', {name: 'Görsel Aç', exact: true}).click();
    await expect(page.locator('.canvas img')).toBeVisible();
    const canvas = page.locator('.canvas canvas.mask');
    const paintCanvas = page.locator('.canvas canvas.paint');
    const rect = await canvas.boundingBox();
    const point = {x: rect.x + rect.width / 2, y: rect.y + rect.height / 2};
    await page.mouse.move(point.x, point.y);
    await page.mouse.down();
    // Translucent strokes draw on a live layer until pointerup; read what the user sees.
    const composite = () => page.evaluate(() => {
      const paint = document.querySelector('.canvas canvas.paint'), live = document.querySelector('.canvas canvas.live');
      const out = document.createElement('canvas'); out.width = paint.width; out.height = paint.height;
      const x = out.getContext('2d'); x.drawImage(paint, 0, 0); x.drawImage(live, 0, 0);
      return Array.from(x.getImageData(0, 0, out.width, out.height).data);
    });
    const maxDifference = (a, b) => a.reduce((max, value, index) => Math.max(max, Math.abs(value - b[index])), 0);
    const alpha = () => page.evaluate(() => {
      const paint = document.querySelector('.canvas canvas.paint'), live = document.querySelector('.canvas canvas.live');
      return Math.max(paint.getContext('2d').getImageData(48,32,1,1).data[3], live.getContext('2d').getImageData(48,32,1,1).data[3]);
    });
    assert(await alpha() > 0, 'paint visible before mouse up');
    await page.mouse.up();
    await expect(page.getByRole('button', {name:'Yinele',exact:true})).toBeDisabled();
    await application.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].close());
    await expect(page.getByRole('heading',{name:'Değişiklikler kaydedilsin mi?',exact:true})).toBeVisible();
    await page.getByRole('button',{name:'Vazgeç',exact:true}).click();
    await expect(page.locator('.canvas img')).toBeVisible();
    // A long, angular translucent stroke must not change when it becomes history.
    // This caught the prior mismatch: live segments used round caps, replay used a mitered path.
    const zigzag = [
      [rect.x + rect.width * .18, rect.y + rect.height * .22],
      [rect.x + rect.width * .31, rect.y + rect.height * .57],
      [rect.x + rect.width * .44, rect.y + rect.height * .19],
      [rect.x + rect.width * .57, rect.y + rect.height * .55],
    ];
    await page.mouse.move(...zigzag[0]); await page.mouse.down();
    for (const point of zigzag.slice(1)) await page.mouse.move(...point);
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    const liveStroke = await composite();
    await page.mouse.up();
    // Same pixels live and committed, up to 8-bit rounding of the separate live layer.
    await expect.poll(async () => maxDifference(await composite(), liveStroke)).toBeLessThanOrEqual(2);
    await page.getByRole('button', {name:'Geri al',exact:true}).click();
    await page.getByRole('button', {name:'Geri al',exact:true}).click();
    assert.equal(await alpha(),0);
    await page.getByRole('button', {name:'Yinele',exact:true}).click();
    assert(await alpha() > 0);
    await page.getByRole('button', {name:'Silgi',exact:true}).click();
    await page.mouse.move(point.x,point.y); await page.mouse.down();
    assert.equal(await alpha(),0,'erase visible before mouse up');
    await page.mouse.up();
    assert.equal(await alpha(),0,'paint eraser stays erased after pointerup');
    await page.getByRole('button', {name:'Geri al',exact:true}).click();
    assert(await alpha() > 0);
    await page.getByRole('button', {name: 'Nesne silme', exact: true}).click();
    await page.getByRole('button', {name: 'Nesne Seçici', exact: true}).click();
    await page.mouse.move(point.x, point.y); await page.mouse.down(); await page.mouse.up();
    const maskAlpha=()=>canvas.evaluate(c=>c.getContext('2d').getImageData(48,32,1,1).data[3]);
    assert.equal(await maskAlpha(),255,'selection is opaque data under translucent display');
    await page.getByRole('button',{name:'Seçimi Sil',exact:true}).click();
    await page.mouse.move(point.x,point.y);await page.mouse.down();
    assert.equal(await maskAlpha(),0,'selection eraser is fully opaque');
    await page.mouse.up();assert.equal(await maskAlpha(),0,'selection stays erased after pointerup');
    await page.getByRole('button',{name:'Geri al',exact:true}).click();
    assert.equal(await maskAlpha(),255,'undo restores erased selection');
    // Zoomed in, true-resolution pixels of the photo lie over the canvas; a removal preview must not stay hidden under them.
    const detailShown = () => page.locator('.canvas .detail').evaluate(node => !node.hidden);
    await page.getByRole('radio', {name: 'Hızlı — OpenCV', exact: true}).check();
    await page.getByRole('button', {name: 'Yakınlaştır', exact: true}).click();
    await expect.poll(detailShown).toBe(true);
    await page.getByRole('button', {name: 'Nesneyi Sil', exact: true}).click();
    await expect(page.getByRole('button', {name: 'Uygula', exact: true})).toBeVisible({timeout: 60000});
    await page.waitForTimeout(400); // longer than the detail debounce, so a stale reload would have landed
    assert.equal(await detailShown(), false, 'original detail pixels cover the removal preview');
    await page.getByRole('button', {name: 'Karşılaştır', exact: true}).click();
    const handle = await page.getByRole('slider', {name: 'Önce / sonra'}).boundingBox();
    assert(handle.width <= 26, `compare handle grows with zoom (${handle.width}px)`);
    await page.getByRole('button', {name: 'Karşılaştır', exact: true}).click();
    await page.getByRole('button', {name: 'Vazgeç', exact: true}).click();
    await expect.poll(detailShown).toBe(true);
    await page.getByRole('button', {name: 'Pencereye sığdır', exact: true}).click();
    await page.getByRole('radio', {name: 'AI ile nesne sil'}).check();
    assert.equal(await maskAlpha(),255,'discarding the preview keeps the selection');
    await expect.poll(async()=>{
      const {models}=await page.evaluate(()=>window.pixelmend.models());
      return models.find(model=>model.id==='lama')?.state;
    },{timeout:180000}).toBe('ready');
    await page.getByRole('button', {name: 'Nesneyi Sil', exact: true}).click();
    await expect(page.getByRole('region',{name:'İşlem durumu'})).toBeVisible();
    await expect(page.getByRole('button',{name:'Nesneyi Sil',exact:true})).toBeDisabled();
    await expect(page.getByRole('button', {name: 'Uygula', exact: true})).toBeVisible({timeout: 120000});
    await application.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].close());
    await expect(page.getByRole('status')).toContainText('önizlemeyi');
    await expect(page.getByRole('button',{name:'Uygula',exact:true})).toBeVisible();
    await page.getByRole('button', {name: 'Vazgeç', exact: true}).click();
    await expect(page.getByRole('status')).toContainText('Seçim korunuyor');
    await page.getByRole('radio',{name:'Hızlı — OpenCV',exact:true}).check();
    await expect(page.getByLabel('Nesne silme modeli')).toHaveCount(0);
    await page.getByRole('button', {name: 'Nesneyi Sil', exact: true}).click();
    await expect(page.getByRole('button', {name: 'Uygula', exact: true})).toBeVisible({timeout: 120000});
    await page.getByRole('button', {name: 'Uygula', exact: true}).click();
    await page.getByRole('button', {name: 'Dışa aktar…', exact: true}).click();
    await page.getByRole('dialog', {name: 'Dışa aktar'}).getByRole('button', {name: 'Kaydet…', exact: true}).click();
    await expect(page.getByRole('status')).toContainText('kaydedildi');
    assert((await fs.stat(savedPath)).size > 0);
    await page.screenshot({path: path.join(artifacts, 'lama-result.png')});
    await page.getByRole('button', {name: 'Büyütme', exact: true}).click();
    await expect(page.getByLabel('İyileştirme modeli')).toHaveCount(0);
    await page.getByRole('button',{name:'2×',exact:true}).click();
    await expect(page.getByRole('button',{name:'Uygula',exact:true})).toBeVisible({timeout:120000});
    await page.getByRole('button',{name:'Uygula',exact:true}).click();
    await expect(page.getByRole('status')).toContainText('192 × 128',{timeout:120000});
    await expect.poll(()=>page.locator('.canvas img').evaluate(img=>[img.naturalWidth,img.naturalHeight])).toEqual([192,128]);
    // The rail names every tool under its icon.
    await expect(page.locator('.rail-button', {hasText: 'Arka plan'})).toBeVisible();
    // Kaydet saves the project directly (no menu); the project then appears on Home and opens from there.
    await page.getByRole('button', {name: 'Kaydet', exact: true}).click();
    await expect(page.getByRole('status')).toContainText('Proje kaydedildi');
    await page.getByRole('button', {name: 'Başlangıç', exact: true}).click();
    const recentCard = page.getByRole('button', {name: 'PixelMend, 192 × 128', exact: true});
    await expect(recentCard).toBeVisible();
    await expect(recentCard.locator('img')).toBeVisible();
    await recentCard.click();
    await expect.poll(()=>page.locator('.canvas img').evaluate(img=>[img.naturalWidth,img.naturalHeight]).catch(()=>null)).toEqual([192,128]);
    await page.getByRole('button', {name: 'Çizim', exact: true}).click();
    await page.getByLabel('Opaklık yüzdesi').fill('55');
    await expect(page.getByLabel('Opaklık yüzdesi')).toHaveValue('55');
    await page.getByLabel('Fırça boyutu piksel').fill('44');
    await expect(page.getByLabel('Fırça boyutu piksel')).toHaveValue('44');
    await page.getByRole('button', {name: 'Büyütme', exact: true}).click();
    await page.getByLabel('Hedef genişlik').fill('300');
    await expect(page.getByLabel('Hedef yükseklik')).toHaveValue('200');
    await page.getByRole('radio',{name:/Standart büyütme/}).check();
    await page.getByRole('button',{name:'Önizleme oluştur',exact:true}).click();
    await expect(page.getByRole('button',{name:'Uygula',exact:true})).toBeVisible({timeout:120000});
    await page.getByRole('button',{name:'Uygula',exact:true}).click();
    await expect.poll(()=>page.locator('.canvas img').evaluate(img=>[img.naturalWidth,img.naturalHeight])).toEqual([300,200]);
    const article = page.locator('.stage');
    const scaleBefore = await page.locator('.canvas').evaluate(node => getComputedStyle(node).transform);
    await article.hover(); await page.keyboard.down(process.platform === 'darwin' ? 'Meta' : 'Control'); await page.mouse.wheel(0,-120); await page.keyboard.up(process.platform === 'darwin' ? 'Meta' : 'Control');
    await expect.poll(()=>page.locator('.canvas').evaluate(node => getComputedStyle(node).transform)).not.toBe(scaleBefore);
    await page.getByRole('button', {name: 'Ayarlar', exact: true}).click();
    await expect(page.locator('.settings-page')).toBeVisible();
    await page.getByRole('button', {name: 'Tuval ve araçlar', exact: true}).click();
    await expect(page.getByLabel('Yakınlaştırma hassasiyeti')).toBeVisible();
    await expect(page.getByRole('button', {name: 'Tuval ve araçlar', exact: true})).toHaveAttribute('aria-current', 'page');
    await page.screenshot({path:path.join(artifacts,'settings-canvas.png')});
    await page.getByRole('button', {name: 'Bitti', exact: true}).click();
    await expect(page.locator('.canvas img')).toBeVisible();
    await page.getByRole('button', {name: 'Başlangıç', exact: true}).click();
    await expect(page.getByRole('heading', {name: 'Değişiklikler kaydedilsin mi?', exact: true})).toBeVisible();
    await page.getByRole('alertdialog', {name:'Değişiklikler kaydedilsin mi?'}).getByRole('button', {name: 'Kaydet', exact: true}).click();
    await expect(page.getByRole('heading', {name: 'Kaydet ve çık', exact: true})).toBeVisible();
    await page.getByRole('button', {name: 'Vazgeç', exact: true}).click();
    await expect(page.locator('.canvas img')).toBeVisible();
    await page.getByRole('button', {name: 'Başlangıç', exact: true}).click();
    await page.getByRole('button', {name: 'Kaydetmeden çık', exact: true}).click();
    await expect(page.getByRole('button', {name: 'Görsel Aç', exact: true})).toBeVisible();
    await page.screenshot({path:path.join(artifacts,'lanczos-result.png')});
    assert.deepEqual(errors, []);
    console.log('PASS: real Electron paint/paint eraser, undo/redo, remove preview/discard/apply, export and 2x upscale');
  } catch (error) {
    console.error('Renderer errors:',errors);
    if (page) {
      console.error('UI status:', await page.getByRole('status').textContent({timeout:2000}).catch(()=>'(renderer unavailable)'));
      await page.screenshot({path: path.join(artifacts, 'failure.png')}).catch(()=>{});
    }
    throw error;
  } finally {
    if (page && !page.isClosed()) await page.evaluate(()=>window.pixelmend.confirmClose()).catch(()=>{});
    await application.close();
    await fs.rm(temp,{recursive:true,force:true});
  }
})().catch(error => {console.error(error); process.exitCode = 1;});
