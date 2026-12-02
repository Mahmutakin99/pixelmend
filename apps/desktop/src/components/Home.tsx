import {useState} from 'react';
import type {Editor} from '../app/useEditor';
import {t} from '../i18n';
import {Icon} from './Icons';

export function Home({editor}: {editor: Editor}) {
  const [over, setOver] = useState(false);
  return (
    <main className="home" data-drop={over}
      onDragOver={event => { event.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={event => { event.preventDefault(); setOver(false); const file = event.dataTransfer.files[0]; if (file) void editor.importDropped(file); }}>
      <div className="home-card">
        <div className="home-mark" aria-hidden="true"><Icon name="sparkles" size={30} /></div>
        <h1>PixelMend</h1>
        <p className="home-tagline">{t('home.tagline')}</p>
        <div className="drop-zone" aria-hidden="true">
          <Icon name="photo" size={28} />
          <span>{t('home.drop')}</span>
          <small>JPEG · PNG · HEIC · AVIF · WebP · TIFF · .pixelmend</small>
        </div>
        <div className="home-actions">
          <button className="primary-button" disabled={editor.busy} onClick={() => void editor.openImage()}><Icon name="photo" size={16} /><span>{t('home.openImage')}</span></button>
          <button className="secondary-button" disabled={editor.busy} onClick={() => void editor.openProject()}><Icon name="folder" size={16} /><span>{t('home.openProject')}</span></button>
          <button className="secondary-button" disabled={editor.busy} onClick={() => editor.setShowBatch(true)}><Icon name="folder" size={16} /><span>{t('batch.title')}</span></button>
          <button className="secondary-button" disabled={editor.busy} onClick={() => editor.setGenerateOpen(true)}><Icon name="sparkles" size={16} /><span>{t('toolbar.generate')}</span></button>
        </div>
        {editor.modelsPreparing && <p className="home-note" role="note">{t('home.preparing')}</p>}
        <button className="link-button" onClick={() => editor.setShowSettings(true)}>{t('toolbar.settings')}</button>
      </div>
      <p className="home-privacy">{t('home.privacy')}</p>
    </main>
  );
}
