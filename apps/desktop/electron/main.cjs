const { app, BrowserWindow, dialog, ipcMain, protocol, Menu, nativeImage, shell } = require('electron');
const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const {jobForm, registerModelIpc} = require('./model-ipc.cjs');
const {engineCommand} = require('./engine-path.cjs');
const {registerGenerativeIpc,opaqueId} = require('./generative-ipc.cjs');
const {writeStreamAtomic} = require('./atomic-file.cjs');
const {writeProject,readProject}=require('./project-codec.cjs');
const {validDocument,photosOf}=require('./project-schema.mjs');
const selfTest = process.argv.includes('--self-test');
const ownsApplication = process.env.PIXELMEND_CI_SMOKE === '1' || app.requestSingleInstanceLock({selfTest});
let diagnosticHost, diagnosticTemp;
if (selfTest) {
  diagnosticTemp = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'pixelmend-diagnostic-'));
  app.setPath('userData', path.join(diagnosticTemp, 'profile'));
  process.env.PIXELMEND_DIAGNOSTICS = '1';
  process.env.PIXELMEND_SESSIONS_DIR = path.join(diagnosticTemp, 'sessions');
}

if (process.env.PIXELMEND_CI_SMOKE === '1') {
  app.commandLine.appendSwitch('headless');
  app.commandLine.appendSwitch('disable-gpu');
}
let modelEvents;
let allowClose=false; let shutdownComplete=false; let shuttingDown=false;
const IMAGE_EXTENSIONS=['png','jpg','jpeg','webp','tif','tiff','heic','heif','avif'];
let engine; let engineReady; let token; let mainWindow; let projectFile; let projectAssetId; const sources = new Map();
const settingsPath = () => path.join(app.getPath('userData'), 'settings.json');
const defaults = { language: 'tr', theme: 'system', maskColor: '#ff3b6b', maskOpacity: .42, zoomSensitivity: 1.5, removeModelTier: 'balanced', upscaleModelTier: 'balanced', performanceMode: 'automatic' };
const readSettings = () => { try { return {...defaults, ...JSON.parse(fs.readFileSync(settingsPath(), 'utf8'))}; } catch { return defaults; } };
const writeAtomic = (file, data) => { const tmp = `${file}.tmp`; fs.writeFileSync(tmp, data); fs.renameSync(tmp, file); };
function request(route, options={}) { return fetch(`http://127.0.0.1:${engine.port}${route}`, { signal:AbortSignal.timeout(30000), ...options, headers: {'X-PixelMend-Token': token, ...(options.headers || {})} }); }
async function engineApi(route, options={}) { const response = await request(route, options); if (!response.ok) { let detail = `Motor hatası (${response.status})`; try { detail = (await response.json()).detail || detail; } catch {} throw Object.assign(new Error(typeof detail === 'object' ? `${detail.code || 'engine'}: ${detail.message || JSON.stringify(detail)}` : detail), {code:detail?.code, httpStatus:response.status}); } return response; }
async function api(route, options={}) {
  await engineReady;
  if(shuttingDown || shutdownComplete) throw new Error('Motor kapanıyor.');
  return engineApi(route, options);
}
async function startEngine() {
  token = crypto.randomBytes(32).toString('hex');
  const {executable, args} = engineCommand({isPackaged:app.isPackaged, resourcesPath:process.resourcesPath, dirname:__dirname});
  const env = {...process.env}; delete env.PIXELMEND_SESSION_TOKEN;
  // Development builds use the locally built Mac helper; packaged apps find it in Contents/Helpers.
  const devHelper=path.resolve(__dirname,'../../../native/PixelMendNative/.build/release/pixelmend-native');
  if(!app.isPackaged&&!env.PIXELMEND_NATIVE_HELPER&&fs.existsSync(devHelper))env.PIXELMEND_NATIVE_HELPER=devHelper;
  // The secret travels over a private pipe, not the environment (visible to same-user tools).
  // Main keeps stdin open for the engine's lifetime; EOF tells the engine its parent died.
  engine = spawn(executable, args, {env, stdio: ['pipe', 'pipe', 'pipe']});
  engine.stdin.on('error', () => {});
  engine.stdin.write(`${JSON.stringify({token})}\n`);
  engineLog ??= require('./log.cjs').createLog(app.getPath('logs'), {secrets: () => [token]});
  engine.stderr.on('data', d => {
    engineLog.write(d);
    if (diagnosticHost) {
      const previous = engine.diagnosticLog || '';
      engine.diagnosticLog = (previous + String(d).split(token).join('[REDACTED]')).slice(-64000);
    }
  });
  const line = await new Promise((resolve, reject) => {
    let buf='';
    const timeout=setTimeout(()=>{cleanup();reject(new Error('Engine startup timed out'));},30000);
    const failed=error=>{cleanup();reject(error);};
    const exited=()=>failed(new Error('Engine exited before startup'));
    const cleanup=()=>{clearTimeout(timeout);engine.stdout.off('data',data);engine.off('error',failed);engine.off('exit',exited);};
    const data=d=>{buf+=d;if(buf.length>65536)return failed(new Error('Invalid engine startup response'));const i=buf.indexOf('\n');if(i>=0){cleanup();resolve(buf.slice(0,i));}};
    engine.stdout.on('data',data);engine.once('error',failed);engine.once('exit',exited);
  });
  engine.stdout.resume();
  const started = engine;
  // A crash after startup must not leave every later request failing silently.
  started.once('exit', () => {
    if (started !== engine || shuttingDown || shutdownComplete || diagnosticHost || selfTest) return;
    restartEngine();
  });
  engine.port = JSON.parse(line).port;
  await engineApi('/health',{signal:AbortSignal.timeout(180000)});
}
let restarts = 0; let engineLog; let refreshMenu;
function restartEngine() {
  if (restarts >= 3) {
    mainWindow?.webContents.send('pixelmend:action', 'engine-failed');
    return;
  }
  restarts += 1;
  engineReady = startEngine();
  engineReady.then(() => mainWindow?.webContents.send('pixelmend:action', 'engine-restarted'),
    error => { console.error(error); mainWindow?.webContents.send('pixelmend:action', 'engine-failed'); });
}
async function stopEngine() {
  const child = engine;
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  // Windows signals terminate processes rather than running uvicorn's cleanup.
  // Use the authenticated server hook consistently on all platforms.
  if (child.port) {
    try { await engineApi('/shutdown',{method:'POST',signal:AbortSignal.timeout(3000)}); }
    catch { if(process.platform!=='win32')child.kill('SIGTERM'); }
  } else child.kill('SIGTERM');
  await new Promise(resolve => {
    if(child.exitCode!==null || child.signalCode!==null){resolve();return;}
    const timeout = setTimeout(resolve, 5000);
    child.once('exit', () => { clearTimeout(timeout); resolve(); });
  });
  if (child.exitCode === null && child.signalCode === null) throw new Error('sidecar did not stop');
}
async function drainEngine() {
  try { await stopEngine(); }
  catch(error) {
    console.error(error);
    const child=engine;
    if(child && child.exitCode===null && child.signalCode===null)
      await new Promise(resolve=>child.once('exit',resolve));
  }
}
async function runSmoke() {
  const health = await (await api('/health')).json();
  const capabilities = await (await api('/capabilities')).json();
  if (health.status !== 'ok' || !capabilities.policy) throw new Error('sidecar health or capabilities failed');
  // A tiny opaque PNG: the app's real main process submits the light OpenCV path
  // and reads a native PNG export without shipping a fixture image.
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAFUlEQVR4nGP8//8/AzbAhFV00EoAAFbUAw037MyjAAAAAElFTkSuQmCC', 'base64');
  const form = new FormData(); form.append('image', new Blob([png]), 'smoke.png');
  const asset = await (await api('/assets', {method:'POST', body:form})).json();
  const jobForm = new FormData();
  jobForm.append('asset_id', asset.asset_id); jobForm.append('algorithms', '["opencv_telea"]');
  jobForm.append('selection_strokes', JSON.stringify([{mode:'draw',points:[{x:4,y:4}],color:'#ff3b6b',opacity:1,size:2,hardness:1}]));
  const job = await (await api('/jobs', {method:'POST',body:jobForm})).json();
  let state;
  for (let attempt=0; attempt<100; attempt++) { state = await (await api(`/jobs/${job.job_id}`)).json(); if (['completed','failed','cancelled'].includes(state.status)) break; await new Promise(resolve=>setTimeout(resolve, 50)); }
  if (state?.status !== 'completed') throw new Error(`OpenCV smoke job failed: ${state?.status}`);
  const exportResponse = await api(`/jobs/${job.job_id}/results/${state.result_ids[0]}?format=PNG`);
  if ((await exportResponse.arrayBuffer()).byteLength < 16) throw new Error('native PNG export was empty');
}
const windowStatePath = () => path.join(app.getPath('userData'), 'window-state.json');
function readWindowState() {
  try { const value = JSON.parse(fs.readFileSync(windowStatePath(), 'utf8')); if ([value.width, value.height].every(Number.isInteger)) return value; } catch {}
  return {width: 1320, height: 880};
}
function createWindow() {
  const {nativeTheme, screen} = require('electron');
  const saved = readWindowState();
  const visible = Number.isInteger(saved.x) && screen.getAllDisplays().some(({workArea: a}) => saved.x >= a.x - 40 && saved.y >= a.y - 40 && saved.x < a.x + a.width && saved.y < a.y + a.height);
  const window = new BrowserWindow({show:false, width: saved.width, height: saved.height, ...(visible ? {x: saved.x, y: saved.y} : {}), minWidth: 900, minHeight: 600,
    // Unified toolbar: the renderer draws the title bar and reserves space for the traffic lights.
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default', trafficLightPosition: {x: 18, y: 18},
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1c1c1e' : '#f5f5f7',
    webPreferences: {preload:path.join(__dirname,'preload.cjs'), contextIsolation:true, sandbox:true, nodeIntegration:false, spellcheck:false}});
  if (saved.maximized) window.maximize();
  window.once('ready-to-show', () => { if (!selfTest) window.show(); });
  let persist;
  const remember = () => { clearTimeout(persist); persist = setTimeout(() => { if (window.isDestroyed()) return; try { fs.writeFileSync(windowStatePath(), JSON.stringify({...window.getNormalBounds(), maximized: window.isMaximized()})); } catch {} }, 500); };
  window.on('resize', remember); window.on('move', remember); window.on('close', event => { if (!allowClose) { event.preventDefault(); window.webContents.send('pixelmend:action','request-close'); } }); /* A dropped file or stray link must never replace the editor and discard unsaved work. */ window.webContents.on('will-navigate', event => event.preventDefault()); window.webContents.setWindowOpenHandler(() => ({action:'deny'})); window.loadFile(path.join(__dirname,'../dist/index.html')); return window;
}
app.whenReady().then(async () => { if(!ownsApplication){await dialog.showMessageBox({type:'info',title:'PixelMend zaten açık',message:'Önce açık PixelMend çalışmanızı kaydedip uygulamayı kapatın, ardından testi yeniden başlatın.'});app.exit(3);return;} if(selfTest) diagnosticHost=await require('./diagnostic-host.cjs').createDiagnosticHost(); protocol.handle('pixelmend', async requestUrl => { const key = requestUrl.url.replace('pixelmend://','').split('?')[0]; const value=sources.get(key); const jpeg=value&&new Uint8Array(value,0,2)[0]===0xff; return new Response(value || '', {status:value ? 200 : 404, headers:{'Content-Type':jpeg?'image/jpeg':'image/png','Cache-Control':'no-store'}}); }); engineReady=startEngine(); engineReady.catch(()=>{}); if (process.env.PIXELMEND_CI_SMOKE === '1') { let code=0; try { await engineReady; await runSmoke(); } catch (error) { console.error(error); code=1; } finally { try { await stopEngine(); } catch (error) { console.error(error); code=1; } } app.exit(code); return; } const window=mainWindow=createWindow();
 modelEvents = registerModelIpc(ipcMain, api, sender => sender === mainWindow?.webContents);
 const ownership=require('./asset-ownership.cjs').createOwnership(api,sources);
 const dataIpc={handle:(name,handler)=>ipcMain.handle(name,(...args)=>ownership.run(()=>handler(...args)))};
 const authorized=event=>{if(event.sender!==mainWindow.webContents)throw new Error('Geçersiz pencere');};
 const adoptAsset=async asset=>{ownership.adoptAsset(asset.asset_id);try{const preview=await (await api(`/assets/${asset.asset_id}/preview`)).arrayBuffer();sources.set(`asset/${asset.asset_id}`,preview);return {...asset,preview:`pixelmend://asset/${asset.asset_id}`};}catch(error){await ownership.disposeAsset(asset.asset_id).catch(()=>{});throw error;}};
 const generative = registerGenerativeIpc(dataIpc,api,sender=>sender===mainWindow?.webContents,sources,ownership);
 const requireJob = (event,id,result) => {if(event.sender!==mainWindow.webContents||!opaqueId(id)||result!==undefined&&!opaqueId(result))throw new Error('Geçersiz iş');ownership.requireJob(id);};
 window.webContents.on('did-start-loading', () => {modelEvents.unsubscribe(window.webContents);void generative.reset().catch(error=>console.error(error));});
 // Streams the file instead of reading it synchronously into the main process.
 const importImageFile=async file=>{const form=new FormData();form.append('image',await fs.openAsBlob(file),path.basename(file));const size=fs.statSync(file).size;const asset=await (await api('/assets',{method:'POST',body:form,signal:AbortSignal.timeout(30000+Math.ceil(size/(4*1024*1024))*1000)})).json();app.addRecentDocument?.(file);return adoptAsset(asset);};
 dataIpc.handle('pixelmend:open-image', async (event) => { authorized(event); const result=await dialog.showOpenDialog(window,{properties:['openFile'],filters:[{name:'Images',extensions:IMAGE_EXTENSIONS}]}); if(result.canceled) return null; return importImageFile(result.filePaths[0]); });
 dataIpc.handle('pixelmend:start-job', async (event, payload) => { if(event.sender !== mainWindow.webContents) throw new Error('Geçersiz pencere'); const capabilities=await (await api('/capabilities')).json();const {performanceMode}=readSettings();const release=ownership.pin([payload.assetId]);try{const job=await (await api('/jobs',{method:'POST',body:jobForm(payload,capabilities.policy,performanceMode)})).json();ownership.adoptJob(job.job_id,[payload.assetId]);return job;}finally{await release();} });
 dataIpc.handle('pixelmend:job', async (e,id) => {requireJob(e,id);return (await api(`/jobs/${id}`)).json();}); dataIpc.handle('pixelmend:cancel',async(e,id)=>{requireJob(e,id);return (await api(`/jobs/${id}/cancel`,{method:'POST'})).json();});
 dataIpc.handle('pixelmend:continue-result', async (e,j,r) => { requireJob(e,j,r);const asset=await adoptAsset(await (await api(`/jobs/${j}/results/${r}/asset`,{method:'POST'})).json());try{await generative.finish(j,asset.asset_id);return asset;}catch(error){await ownership.disposeAsset(asset.asset_id).catch(()=>{});throw error;} });
 const EXPORTS={PNG:['png','PNG'],JPEG:['jpg','JPEG'],WEBP:['webp','WebP'],AVIF:['avif','AVIF'],HEIC:['heic','HEIC'],TIFF:['tiff','TIFF']};
 dataIpc.handle('pixelmend:save-image', async (event, payload) => {
  authorized(event);
  const format=payload?.format??'PNG',quality=payload?.quality;
  if(!Object.hasOwn(EXPORTS,format)||quality!==undefined&&(!Number.isInteger(quality)||quality<1||quality>100))throw new Error('unsupported_format');
  const [extension,label]=EXPORTS[format];
  const release=ownership.pin([payload?.assetId]);
  try{
   const save=await dialog.showSaveDialog(window,{defaultPath:`${payload?.name||'PixelMend'}.${extension}`,filters:[{name:label,extensions:[extension]}]});
   if(save.canceled)return false;
   const query=new URLSearchParams({format,...(quality!==undefined?{quality:String(quality)}:{})});
   const response=await api(`/assets/${payload.assetId}/export?${query}`,{signal:AbortSignal.timeout(300000)});
   await writeStreamAtomic(save.filePath,require('node:stream').Readable.fromWeb(response.body));
   app.addRecentDocument?.(save.filePath);
   return true;
  }finally{await release();}
 });
 dataIpc.handle('pixelmend:remove-background', async (event, assetId) => { authorized(event);if(!opaqueId(assetId))throw new Error('Geçersiz görsel');const release=ownership.pin([assetId]);try{return await adoptAsset(await (await api(`/assets/${assetId}/background`,{method:'POST',signal:AbortSignal.timeout(120000)})).json());}finally{await release();} });
 dataIpc.handle('pixelmend:subject-at', async (event, payload) => { authorized(event);if(!opaqueId(payload?.assetId)||!Number.isFinite(payload?.x)||!Number.isFinite(payload?.y))throw new Error('Geçersiz seçim');return (await api(`/assets/${payload.assetId}/subject-at`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({x:payload.x,y:payload.y}),signal:AbortSignal.timeout(60000)})).json(); });
 let regionVersion=0;
 dataIpc.handle('pixelmend:region', async (event, assetId, rect, width) => { authorized(event);
  if(!opaqueId(assetId)||![rect?.x,rect?.y,rect?.w,rect?.h,width].every(Number.isInteger))throw new Error('Geçersiz bölge');
  const query=new URLSearchParams({x:rect.x,y:rect.y,w:rect.w,h:rect.h,width});
  const bytes=await (await api(`/assets/${assetId}/region?${query}`)).arrayBuffer();
  sources.set(`region/${assetId}`,bytes);return `pixelmend://region/${assetId}?v=${++regionVersion}`; });
 let developVersion=0;
 dataIpc.handle('pixelmend:develop-preview', async (event, assetId, settings) => { authorized(event);if(!opaqueId(assetId))throw new Error('Geçersiz görsel');
  const bytes=await (await api(`/assets/${assetId}/develop-preview`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(settings)})).arrayBuffer();
  sources.set(`develop/${assetId}`,bytes);return `pixelmend://develop/${assetId}?v=${++developVersion}`; });
 dataIpc.handle('pixelmend:develop', async (event, assetId, settings) => { authorized(event);if(!opaqueId(assetId))throw new Error('Geçersiz görsel');sources.delete(`develop/${assetId}`);const release=ownership.pin([assetId]);try{return await adoptAsset(await (await api(`/assets/${assetId}/develop`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(settings),signal:AbortSignal.timeout(300000)})).json());}finally{await release();} });
 dataIpc.handle('pixelmend:auto-develop', async (event, assetId) => { authorized(event);if(!opaqueId(assetId))throw new Error('Geçersiz görsel');return (await api(`/assets/${assetId}/auto-develop`)).json(); });
 // Batch: paths stay in main; the renderer only sees file names and progress.
 const batchSelection={files:[],outputDir:null};
 const batch=require('./batch.cjs').createBatch({
  importFile:async file=>{const form=new FormData();form.append('image',await fs.openAsBlob(file),path.basename(file));return (await api('/assets',{method:'POST',body:form,signal:AbortSignal.timeout(120000)})).json();},
  process:async(asset,operation)=>{
   if(operation==='background'){
    const response=await request(`/assets/${asset.asset_id}/background`,{method:'POST',signal:AbortSignal.timeout(120000)});
    if(response.status===422)return null;if(!response.ok)throw new Error(`engine ${response.status}`);return response.json();
   }
   if(operation==='auto'){
    const settings=await (await api(`/assets/${asset.asset_id}/auto-develop`)).json();
    return (await api(`/assets/${asset.asset_id}/develop`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(settings),signal:AbortSignal.timeout(300000)})).json();
   }
   const factor=operation==='upscale4'?4:2,ai=batchSelection.ai===true;
   // Batch work always uses the low-resource profile (2 threads, small tiles) so the Mac stays responsive.
   const {upscaleModelTier}=readSettings(),performanceMode='low-resource';
   const form=jobForm({assetId:asset.asset_id,operation:'upscale',upscaleMethod:ai?'ai':'lanczos',modelId:ai?(upscaleModelTier==='fast'?'realesrgan-general-x4v3':'realesrgan-x4plus'):undefined,targetWidth:asset.width*factor,targetHeight:asset.height*factor},(await (await api('/capabilities')).json()).policy,performanceMode);
   const job=await (await api('/jobs',{method:'POST',body:form})).json();
   try{
    for(;;){const state=await (await api(`/jobs/${job.job_id}`)).json();
     if(state.status==='completed')return (await api(`/jobs/${job.job_id}/results/${state.result_ids[0]}/asset`,{method:'POST'})).json();
     if(['failed','cancelled'].includes(state.status))throw new Error(state.error?.code||state.status);
     await new Promise(resolve=>setTimeout(resolve,500));}
   }finally{await api(`/jobs/${job.job_id}`,{method:'DELETE'}).catch(()=>{});}
  },
  exportAsset:async(asset,target,format,quality)=>{const query=new URLSearchParams({format,...(quality!==undefined?{quality:String(quality)}:{})});
   await writeStreamAtomic(target,require('node:stream').Readable.fromWeb((await api(`/assets/${asset.asset_id}/export?${query}`,{signal:AbortSignal.timeout(300000)})).body));},
  dispose:assetId=>api(`/assets/${assetId}`,{method:'DELETE'}),
  // os.freemem() on macOS ignores reclaimable pages; the engine reports psutil 'available'.
  freeMemory:async()=>(await (await api('/capabilities')).json()).host_ram_available_bytes??Infinity,
  wait:ms=>new Promise(resolve=>setTimeout(resolve,ms)),
  exists:file=>fs.existsSync(file),
  emit:state=>{mainWindow?.webContents.send('pixelmend:batch-event',state);mainWindow?.setProgressBar(state.status==='finished'||state.status==='cancelled'?-1:state.done/Math.max(1,state.total));},
 });
 dataIpc.handle('pixelmend:batch-files', async event => {authorized(event);const chosen=await dialog.showOpenDialog(window,{properties:['openFile','multiSelections'],filters:[{name:'Images',extensions:IMAGE_EXTENSIONS}]});if(chosen.canceled)return null;batchSelection.files=chosen.filePaths.slice(0,500);return batchSelection.files.map(file=>path.basename(file));});
 dataIpc.handle('pixelmend:batch-output', async event => {authorized(event);const chosen=await dialog.showOpenDialog(window,{properties:['openDirectory','createDirectory']});if(chosen.canceled)return null;batchSelection.outputDir=chosen.filePaths[0];return path.basename(batchSelection.outputDir);});
 dataIpc.handle('pixelmend:batch-start', async (event, options) => {
  authorized(event);if(!batchSelection.files.length||!batchSelection.outputDir)throw new Error('batch_invalid');
  batchSelection.ai=options?.ai===true;
  const {powerSaveBlocker}=require('electron');
  const blocker=powerSaveBlocker.start('prevent-app-suspension');
  try{return await batch.start({files:batchSelection.files,outputDir:batchSelection.outputDir,operation:options?.operation,format:options?.format,quality:options?.quality});}
  finally{powerSaveBlocker.stop(blocker);}
 });
 ipcMain.on('pixelmend:batch-control',(event,action)=>{if(event.sender!==mainWindow?.webContents)return;if(action==='pause')batch.pause();if(action==='resume')batch.resume();if(action==='cancel')batch.cancel();});
 dataIpc.handle('pixelmend:render-asset', async (event, payload) => { authorized(event);if(!payload||!Array.isArray(payload.paintStrokes))throw new Error('project_invalid');const release=ownership.pin([payload.assetId]);try{return await adoptAsset(await (await api(`/assets/${payload.assetId}/rendered`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({paint_strokes:payload.paintStrokes})})).json());}finally{await release();} });
 ipcMain.handle('pixelmend:confirm-close',event=>{if(event.sender!==mainWindow.webContents)throw new Error('Geçersiz pencere');allowClose=true;app.quit();});
 dataIpc.handle('pixelmend:settings', () => readSettings()); dataIpc.handle('pixelmend:set-settings', (_e, value) => {writeAtomic(settingsPath(), JSON.stringify({...defaults,...value}));refreshMenu?.();});
 dataIpc.handle('pixelmend:save-project', async (event, document, saveAs) => {
  authorized(event);if(!validDocument(document))throw new Error('project_invalid');
  const release=ownership.pin(photosOf(document).map(p=>p.id));
  try{
   let destination=!saveAs&&document.original.id===projectAssetId?projectFile:undefined;
   if(!destination){const chosen=await dialog.showSaveDialog(window,{defaultPath:'PixelMend.pixelmend',filters:[{name:'PixelMend proje',extensions:['pixelmend']}]});if(chosen.canceled)return false;destination=chosen.filePath;}
   await writeProject(destination,document,async(photo,{signal})=>require('node:stream').Readable.fromWeb((await api(`/assets/${photo.id}/export?format=PNG`,{signal:AbortSignal.any([signal,AbortSignal.timeout(30000)])})).body));
   projectFile=destination;projectAssetId=document.original.id;app.addRecentDocument?.(destination);rememberProject(destination,document);return true;
  }finally{await release();}
 });
 // Home screen recent projects: a 320 px JPEG from the preview the editor already holds.
 const recent=require('./recent.cjs').createRecent({dir:path.join(app.getPath('userData'),'recent'),fs});
 const rememberProject=(file,document)=>{try{const photo=document.history.present.photo,bytes=sources.get(`asset/${photo.id}`);
  const image=bytes&&nativeImage?nativeImage.createFromBuffer(Buffer.from(bytes)):null;
  recent.add(file,{width:photo.width,height:photo.height,thumbnail:image&&!image.isEmpty()?image.resize({width:320,quality:'good'}).toJPEG(80):undefined});}catch(error){console.error(error);}};
 const openProjectFile=async file=>{
  const capabilities=await (await api('/capabilities')).json();
  const document=await readProject(file,async entry=>{
   const form=new FormData();form.append('image',await fs.openAsBlob(entry),'project.png');
   const asset=await adoptAsset(await (await api('/assets',{method:'POST',body:form})).json());
   return {id:asset.asset_id,uri:asset.preview,width:asset.width,height:asset.height};
  },id=>ownership.disposeAsset(id),{maxPhotoBytes:Math.max(256*1024**2,(capabilities.policy?.max_output_pixels??200000000)*4+16*1024**2)});
  projectFile=file;projectAssetId=document.original.id;app.addRecentDocument?.(file);rememberProject(file,document);return document;
 };
 dataIpc.handle('pixelmend:open-project', async event => {
  authorized(event);const chosen=await dialog.showOpenDialog(window,{properties:['openFile'],filters:[{name:'PixelMend proje',extensions:['pixelmend']}]});if(chosen.canceled)return null;
  return openProjectFile(chosen.filePaths[0]);
 });
 const importPath=async file=>{
  if(typeof file!=='string'||!path.isAbsolute(file))throw new Error('import_invalid');
  const info=fs.statSync(file);if(!info.isFile())throw new Error('import_invalid');
  const extension=path.extname(file).slice(1).toLowerCase();
  if(extension==='pixelmend')return {kind:'project',document:await openProjectFile(file)};
  if(!IMAGE_EXTENSIONS.includes(extension))throw new Error('unsupported_format');
  return {kind:'image',asset:await importImageFile(file)};
 };
 // Drag and drop: only absolute paths to regular files with an allowed extension.
 dataIpc.handle('pixelmend:import-dropped', async (event, file) => {authorized(event);return importPath(file);});
 // A quit during the import cancels it: the user asked to leave, so the app must not come back.
 dataIpc.handle('pixelmend:open-pending', async event => {authorized(event);const file=pendingOpens.shift();if(!file)return null;return importPath(file);});
 ipcMain.handle('pixelmend:pending-name',event=>{authorized(event);return pendingOpens.length&&!quitting()?path.basename(pendingOpens[0]):null;});
 ipcMain.handle('pixelmend:recent-list',event=>{authorized(event);return recent.list();});
 dataIpc.handle('pixelmend:recent-open',async(event,id)=>{authorized(event);const file=typeof id==='string'?recent.file(id):null;if(!file)throw new Error('import_invalid');return importPath(file);});
 ipcMain.handle('pixelmend:recent-menu',(event,id,labels)=>{authorized(event);const file=typeof id==='string'?recent.file(id):null;
  if(!file||![labels?.open,labels?.reveal,labels?.remove].every(label=>typeof label==='string'&&label.length<80))return null;
  return new Promise(resolve=>{let chosen=null;
   Menu.buildFromTemplate([{label:labels.open,click:()=>{chosen='open';}},{label:labels.reveal,click:()=>{shell.showItemInFolder(file);}},{type:'separator'},{label:labels.remove,click:()=>{recent.remove(id);chosen='removed';}}])
    .popup({window:mainWindow,callback:()=>setImmediate(()=>resolve(chosen))});});});
 ipcMain.on('pixelmend:document-state',(event,value)=>{if(event.sender!==mainWindow?.webContents)return;
  mainWindow.setDocumentEdited?.(!!value?.dirty);mainWindow.setRepresentedFilename?.(value?.open&&projectFile?projectFile:'');});
 ipcMain.on('pixelmend:progress',(event,value)=>{if(event.sender!==mainWindow?.webContents)return;
  mainWindow.setProgressBar(typeof value==='number'&&value>=0?(value>1?2:value):-1);/* >1 = indeterminate */});
 refreshMenu=()=>{const {buildMenu,menuLanguage}=require('./menu.cjs');Menu.setApplicationMenu(buildMenu({Menu,language:menuLanguage(readSettings().language,app.getLocale?.()),send:action=>mainWindow?.webContents.send('pixelmend:action',action)}));};
  refreshMenu();
 await engineReady;
 if(shuttingDown || shutdownComplete || window.isDestroyed()) return;
 if (selfTest) await diagnosticHost.ready({api,editorWindow:window,stopEngine:async()=>{
   // SSE readers must close before uvicorn can finish its graceful shutdown.
   modelEvents?.close();
   try {await stopEngine();} finally {
     if(engine?.diagnosticLog) diagnosticHost.report.artifact('gunlukler/engine.txt',engine.diagnosticLog);
   }
 },shutdown:async code=>{
   allowClose=true;shutdownComplete=true;
   await drainEngine();
   window.destroy();
   fs.rmSync(diagnosticTemp,{recursive:true,force:true});
   app.exit(code);
 }});
 }).catch(async error=>{
   modelEvents?.close();
   // A timed-out/cancelled preparation must expose its partial report even
   // when native inference is still draining. Never wait to record evidence.
   if(diagnosticHost && !shutdownComplete) await diagnosticHost.failed(error);
   await drainEngine();
   if(shuttingDown || shutdownComplete) return;
   if(diagnosticHost){if(process.argv.includes('--self-test-auto'))app.exit(1);}
   else{dialog.showErrorBox('PixelMend başlatılamadı',String(error.message));app.exit(1);}
 });
app.on('window-all-closed',()=>app.quit());
// Finder "Open With", Dock drops and double-clicked .pixelmend files arrive here, possibly before the window exists.
// A relaunch, Windows and Linux pass the files on the command line instead.
const openable=value=>{try{return typeof value==='string'&&path.isAbsolute(value)&&['pixelmend',...IMAGE_EXTENSIONS].includes(path.extname(value).slice(1).toLowerCase())&&fs.statSync(value).isFile();}catch{return false;}};
const pendingOpens=process.argv.slice(1).filter(openable);
const quitting=()=>allowClose||shuttingDown||shutdownComplete;
// Files Finder hands to this instance after quit began; a fresh instance opens them.
const reopenAfterQuit=[];
app.on('open-file',(event,file)=>{event.preventDefault();if(quitting()){reopenAfterQuit.push(file);return;}pendingOpens.push(file);mainWindow?.webContents.send('pixelmend:action','open-requested');});
app.on('second-instance',(_event,argv)=>{if(!mainWindow||mainWindow.isDestroyed())return;if(mainWindow.isMinimized())mainWindow.restore();mainWindow.focus();
  for(const value of argv.slice(1))if(openable(value)){pendingOpens.push(value);mainWindow.webContents.send('pixelmend:action','open-requested');}});
app.on('will-quit',()=>{if(reopenAfterQuit.length)app.relaunch({args:[...process.argv.slice(1).filter(value=>!openable(value)),...reopenAfterQuit]});});
// Do not stop the engine until the renderer has resolved unsaved changes.
app.on('before-quit', event => {
  if (!allowClose && mainWindow && !mainWindow.isDestroyed()) {
    event.preventDefault();mainWindow.webContents.send('pixelmend:action','request-close');return;
  }
  if (!shutdownComplete) {
    event.preventDefault();
    if (shuttingDown) return;
    shuttingDown=true;modelEvents?.close();
    stopEngine().then(()=>{shutdownComplete=true;app.quit();}).catch(error=>{
      console.error(error);shuttingDown=false;
      // Native work may need longer than the initial grace period; never force-kill it.
      // Never hang quit forever on stuck native work: terminate after a bounded grace period.
      const child=engine;
      const force=setTimeout(()=>{if(child&&child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');},10000);
      child?.once('exit',()=>{clearTimeout(force);shutdownComplete=true;app.quit();});
    });
  }
});
