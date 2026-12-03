const { contextBridge, ipcRenderer, webUtils } = require('electron');
const modelListeners = new Set();
const jobListeners = new Set();
const batchListeners = new Set();
ipcRenderer.on('pixelmend:batch-event', (_event, state) => { for (const callback of batchListeners) callback(state); });
ipcRenderer.on('pixelmend:job-event', (_event, snapshot) => { for (const callback of jobListeners) callback(snapshot); });
ipcRenderer.on('pixelmend:models-event', (_event, snapshot) => {
  for (const callback of modelListeners) callback(snapshot);
});
contextBridge.exposeInMainWorld('pixelmend', {
  generativeMemory: request => ipcRenderer.invoke('pixelmend:generative-memory', request),
  generativePreflight: request => ipcRenderer.invoke('pixelmend:generative-preflight', request),
  startGenerativeJob: request => ipcRenderer.invoke('pixelmend:start-generative-job', request),
  setDocumentAssets: value => ipcRenderer.invoke('pixelmend:set-document-assets', value),
  disposeJob: id => ipcRenderer.invoke('pixelmend:dispose-job', id),
  disposeAsset: id => ipcRenderer.invoke('pixelmend:dispose-asset', id),
  disposeGenerativeJob: id => ipcRenderer.invoke('pixelmend:dispose-generative-job', id),
  confirmClose: () => ipcRenderer.invoke('pixelmend:confirm-close'),
  capabilities: () => ipcRenderer.invoke('pixelmend:capabilities'),
  models: () => ipcRenderer.invoke('pixelmend:models'),
  modelAction: (id, action) => ipcRenderer.invoke('pixelmend:model-action', id, action),
  onModels: callback => {
    if (typeof callback !== 'function') throw new Error('Geçersiz model dinleyicisi');
    modelListeners.add(callback);
    if (modelListeners.size === 1) ipcRenderer.send('pixelmend:models-subscribe');
    return () => { modelListeners.delete(callback); if (!modelListeners.size) ipcRenderer.send('pixelmend:models-unsubscribe'); };
  },
  onJob: callback => {
    if (typeof callback !== 'function') throw new Error('Geçersiz iş dinleyicisi');
    jobListeners.add(callback);
    if (jobListeners.size === 1) ipcRenderer.send('pixelmend:jobs-subscribe');
    return () => { jobListeners.delete(callback); if (!jobListeners.size) ipcRenderer.send('pixelmend:jobs-unsubscribe'); };
  },
  openImage: () => ipcRenderer.invoke('pixelmend:open-image'),
  batchFiles: () => ipcRenderer.invoke('pixelmend:batch-files'),
  batchOutput: () => ipcRenderer.invoke('pixelmend:batch-output'),
  batchStart: options => ipcRenderer.invoke('pixelmend:batch-start', options),
  batchControl: action => ipcRenderer.send('pixelmend:batch-control', action),
  onBatch: callback => { batchListeners.add(callback); return () => batchListeners.delete(callback); },
  recentList: () => ipcRenderer.invoke('pixelmend:recent-list'),
  recentOpen: id => ipcRenderer.invoke('pixelmend:recent-open', id),
  recentMenu: (id, labels) => ipcRenderer.invoke('pixelmend:recent-menu', id, labels),
  openPending: () => ipcRenderer.invoke('pixelmend:open-pending'),
  pendingName: () => ipcRenderer.invoke('pixelmend:pending-name'),
  documentState: value => ipcRenderer.send('pixelmend:document-state', value),
  progress: value => ipcRenderer.send('pixelmend:progress', value),
  importDropped: file => ipcRenderer.invoke('pixelmend:import-dropped', webUtils.getPathForFile(file)),
  startJob: payload => ipcRenderer.invoke('pixelmend:start-job', payload), job: id => ipcRenderer.invoke('pixelmend:job', id),
  cancel: id => ipcRenderer.invoke('pixelmend:cancel', id),
  continueResult: (jobId, resultId) => ipcRenderer.invoke('pixelmend:continue-result', jobId, resultId),
  region: (assetId, rect, width) => ipcRenderer.invoke('pixelmend:region', assetId, rect, width),
  developPreview: (assetId, settings) => ipcRenderer.invoke('pixelmend:develop-preview', assetId, settings),
  develop: (assetId, settings) => ipcRenderer.invoke('pixelmend:develop', assetId, settings),
  autoDevelop: assetId => ipcRenderer.invoke('pixelmend:auto-develop', assetId),
  subjectAt: payload => ipcRenderer.invoke('pixelmend:subject-at', payload),
  removeBackground: assetId => ipcRenderer.invoke('pixelmend:remove-background', assetId),
  renderAsset: payload => ipcRenderer.invoke('pixelmend:render-asset', payload),
  saveImage: payload => ipcRenderer.invoke('pixelmend:save-image', payload),
  settings: () => ipcRenderer.invoke('pixelmend:settings'), setSettings: value => ipcRenderer.invoke('pixelmend:set-settings', value),
  saveProject: (value, saveAs) => ipcRenderer.invoke('pixelmend:save-project', value, saveAs), openProject: () => ipcRenderer.invoke('pixelmend:open-project'),
  onAction: callback => { const fn = (_e, action) => callback(action); ipcRenderer.on('pixelmend:action', fn); return () => ipcRenderer.removeListener('pixelmend:action', fn); }
});
