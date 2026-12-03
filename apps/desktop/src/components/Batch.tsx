import {useEffect, useState} from 'react';
import type {Editor} from '../app/useEditor';
import type {BatchOperation, BatchState, ExportFormat} from '../bridge';
import {t} from '../i18n';
import {Dialog} from './Dialog';

const OPERATIONS: BatchOperation[] = ['upscale2', 'upscale4', 'background', 'auto', 'convert'];
const FORMATS: ExportFormat[] = ['PNG', 'JPEG', 'HEIC', 'AVIF', 'WEBP', 'TIFF'];

export function BatchDialog({editor}: {editor: Editor}) {
  const [files, setFiles] = useState<string[]>([]);
  const [output, setOutput] = useState<string | null>(null);
  const [operation, setOperation] = useState<BatchOperation>('upscale2');
  const [format, setFormat] = useState<ExportFormat>('PNG');
  const [quality, setQuality] = useState(90);
  const [ai, setAi] = useState(false);
  const [state, setState] = useState<BatchState | null>(null);
  useEffect(() => window.pixelmend.onBatch(setState), []);
  if (!editor.showBatch) return null;
  const running = state && ['running', 'paused', 'waiting_memory'].includes(state.status);
  const close = () => { if (!running) { editor.setShowBatch(false); setState(null); } };
  const lossy = format !== 'PNG' && format !== 'TIFF';
  const mac = navigator.platform.toLowerCase().includes('mac');
  const failed = state?.items.filter(item => item.status === 'failed' || item.status === 'skipped').length ?? 0;
  return (
    <Dialog label={t('batch.title')} onCancel={close} className="batch">
      <h2>{t('batch.title')}</h2>
      <p>{t('batch.hint')}</p>
      {!state ? (
        <div className="batch-form sheet-card">
          <div className="batch-row"><button className="secondary-button" onClick={async () => setFiles(await window.pixelmend.batchFiles() ?? files)}>{t('batch.chooseFiles')}</button>
            <span className="hint">{files.length ? t('batch.files', {count: files.length}) : t('batch.noFiles')}</span></div>
          <label className="field"><span>{t('batch.operation')}</span>
            <select value={operation} onChange={event => setOperation(event.target.value as BatchOperation)}>
              {OPERATIONS.filter(op => op !== 'background' || editor.subjectsAvailable).map(op => <option key={op} value={op}>{t(`batch.op.${op}` as Parameters<typeof t>[0])}</option>)}
            </select></label>
          {(operation === 'upscale2' || operation === 'upscale4') && editor.upscaleReady &&
            <label className="check"><input type="checkbox" checked={ai} onChange={event => setAi(event.target.checked)} />{t('batch.useAi')}</label>}
          <label className="field"><span>{t('export.format')}</span>
            <select value={format} onChange={event => setFormat(event.target.value as ExportFormat)}>
              {FORMATS.filter(item => mac || item !== 'HEIC').map(item => <option key={item} value={item}>{item === 'WEBP' ? 'WebP' : item}</option>)}
            </select></label>
          {lossy && <label className="slider"><span className="slider-label slider-head"><span>{t('export.quality')}</span><output>{quality}%</output></span>
            <input type="range" min={40} max={100} value={quality} onChange={event => setQuality(+event.target.value)} /></label>}
          <div className="batch-row"><button className="secondary-button" onClick={async () => setOutput(await window.pixelmend.batchOutput() ?? output)}>{t('batch.chooseOutput')}</button>
            <span className="hint">{output ?? t('batch.noOutput')}</span></div>
          <p className="hint">{t('batch.gentle')}</p>
        </div>
      ) : (
        <div className="batch-progress sheet-card">
          <div className="slider-head"><strong>{t(`batch.status.${state.status}` as Parameters<typeof t>[0])}</strong><span>{state.done} / {state.total}</span></div>
          <progress value={state.done} max={state.total} />
          <ul className="batch-list">{state.items.map((item, index) => (
            <li key={index} data-status={item.status}><span>{item.file}</span><small>{item.output ?? (item.reason ? t('batch.failed') : t(`batch.item.${item.status}` as Parameters<typeof t>[0]))}</small></li>
          ))}</ul>
          {state.status === 'finished' && failed > 0 && <p className="hint error">{t('batch.someFailed', {count: failed})}</p>}
        </div>
      )}
      <div className="sheet-actions">
        {!state && <><button className="secondary-button" onClick={close}>{t('common.cancel')}</button>
          <button className="primary-button" disabled={!files.length || !output} onClick={() => void window.pixelmend.batchStart({operation, format, ...(lossy ? {quality} : {}), ai}).catch(cause => editor.setError({title: t('batch.title'), message: String(cause)}))}>{t('batch.start')}</button></>}
        {running && <>
          <button className="secondary-button" onClick={() => window.pixelmend.batchControl('cancel')}>{t('processing.cancel')}</button>
          <button className="primary-button" onClick={() => window.pixelmend.batchControl(state!.status === 'paused' ? 'resume' : 'pause')}>{state!.status === 'paused' ? t('batch.resume') : t('batch.pause')}</button></>}
        {state && !running && <button className="primary-button" autoFocus onClick={close}>{t('common.done')}</button>}
      </div>
    </Dialog>
  );
}
