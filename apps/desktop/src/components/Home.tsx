import {useCallback, useEffect, useState} from 'react';
import type {Editor} from '../app/useEditor';
import type {RecentProject} from '../bridge';
import {t, useLanguage} from '../i18n';
import {Icon} from './Icons';

type Page = 'start' | 'recent';

function RecentCard({project, editor, refresh}: {project: RecentProject; editor: Editor; refresh(): void}) {
  const open = async () => { if (!(await editor.openRecent(project.id))) refresh(); };
  const menu = async (event: React.MouseEvent) => {
    event.preventDefault();
    const chosen = await window.pixelmend.recentMenu(project.id, {open: t('home.recentOpen'), reveal: t('home.recentReveal'), remove: t('home.recentRemove')});
    if (chosen === 'open') void open();
    if (chosen === 'removed') refresh();
  };
  const date = new Date(project.at).toLocaleDateString(document.documentElement.lang || undefined, {day: 'numeric', month: 'short', year: 'numeric'});
  return (
    <button className="recent-card" disabled={editor.busy} onClick={() => void open()} onContextMenu={event => void menu(event)}
      aria-label={t('home.recentLabel', {name: project.name, width: project.width, height: project.height})}>
      <span className="recent-thumb" aria-hidden="true">{project.thumb ? <img src={project.thumb} alt="" draggable={false} /> : <Icon name="photo" size={28} />}</span>
      <span className="recent-text" aria-hidden="true">
        <strong>{project.name}</strong>
        <small>{project.width} × {project.height} · {date}</small>
      </span>
    </button>
  );
}

export function Home({editor}: {editor: Editor}) {
  useLanguage();
  const [over, setOver] = useState(false);
  const [page, setPage] = useState<Page>('start');
  const [recent, setRecent] = useState<RecentProject[]>([]);
  const refresh = useCallback(() => { void window.pixelmend.recentList().then(setRecent, () => setRecent([])); }, []);
  useEffect(refresh, [refresh]);
  const nav = (id: Page, icon: string, label: string) => (
    <button className="home-nav-item" aria-current={page === id ? 'page' : undefined} onClick={() => setPage(id)}><Icon name={icon} size={17} /><span>{label}</span></button>
  );
  const cards = (list: RecentProject[]) => (
    <div className="recent-grid">{list.map(project => <RecentCard key={project.id} project={project} editor={editor} refresh={refresh} />)}</div>
  );
  return (
    <main className="home" data-drop={over}
      onDragOver={event => { event.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={event => { event.preventDefault(); setOver(false); const file = event.dataTransfer.files[0]; if (file) void editor.importDropped(file); }}>
      <div className="window-drag" aria-hidden="true" />
      <aside className="home-sidebar">
        <div className="home-brand"><span className="home-mark" aria-hidden="true"><Icon name="sparkles" size={16} /></span><h1>PixelMend</h1></div>
        <nav className="home-nav" aria-label={t('home.nav')}>
          {nav('start', 'home', t('home.start'))}
          {nav('recent', 'clock', t('home.recent'))}
          <span className="home-nav-gap" />
          <button className="home-nav-item" disabled={editor.busy} onClick={() => editor.setShowBatch(true)}><Icon name="stack" size={17} /><span>{t('batch.title')}</span></button>
          <button className="home-nav-item" disabled={editor.busy} onClick={() => editor.setGenerateOpen(true)}><Icon name="sparkles" size={17} /><span>{t('toolbar.generate')}</span></button>
          <button className="home-nav-item" onClick={() => editor.openSettings()}><Icon name="gear" size={17} /><span>{t('toolbar.settings')}</span></button>
        </nav>
        <p className="home-privacy">{t('home.privacy')}</p>
      </aside>
      <div className="home-content">
        {page === 'start' ? <>
          <header className="home-head"><h2>{t('home.title')}</h2><p>{t('home.tagline')}</p></header>
          <div className="drop-zone">
            <span className="drop-icon" aria-hidden="true"><Icon name="photo" size={26} /></span>
            <span className="drop-text"><strong>{t('home.drop')}</strong><small>JPEG · PNG · HEIC · AVIF · WebP · TIFF · .pixelmend</small></span>
            <span className="drop-actions">
              <button className="primary-button" disabled={editor.busy} onClick={() => void editor.openImage()}><Icon name="photo" size={16} /><span>{t('home.openImage')}</span></button>
              <button className="secondary-button" disabled={editor.busy} onClick={() => void editor.openProject()}><Icon name="folder" size={16} /><span>{t('home.openProject')}</span></button>
            </span>
          </div>
          {editor.modelsPreparing && <p className="home-note" role="note">{t('home.preparing')}</p>}
          {recent.length > 0 && <section className="home-section" aria-labelledby="home-recent">
            <div className="home-section-head"><h3 id="home-recent">{t('home.recent')}</h3>{recent.length > 4 && <button className="link-button" onClick={() => setPage('recent')}>{t('home.showAll')}</button>}</div>
            {cards(recent.slice(0, 4))}
          </section>}
        </> : <>
          <header className="home-head"><h2>{t('home.recent')}</h2><p>{t('home.recentHint')}</p></header>
          {recent.length ? cards(recent) : <p className="home-empty">{t('home.recentEmpty')}</p>}
        </>}
      </div>
    </main>
  );
}
