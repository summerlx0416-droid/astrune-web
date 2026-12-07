import {useEffect, useLayoutEffect, useRef} from 'react';
import {LANGUAGES, t, type Locale} from '../../src/i18n/core';
import {useLocale} from '../../src/i18n/react';
import {Glyph} from './WorkbenchChrome';
import './workbench-controls.css';

export type WorkbenchPage = 'home' | 'notes' | 'game' | 'piano' | 'guzheng' | 'converter';
export type DockPage = Exclude<WorkbenchPage, 'converter'>;

const DOCK_ITEMS: readonly {id: DockPage; zh: string; en: string; es: string; fullKey: string}[] = [
  {id: 'home', zh: '主页', en: 'Home', es: 'Inicio', fullKey: '主页'},
  {id: 'notes', zh: '校对', en: 'Notes', es: 'Notas', fullKey: '原曲与校对'},
  {id: 'game', zh: '游戏谱', en: 'Game', es: 'Juego', fullKey: '游戏谱'},
  {id: 'piano', zh: '钢琴谱', en: 'Piano', es: 'Piano', fullKey: '钢琴谱'},
  {id: 'guzheng', zh: '古筝谱', en: 'Guzheng', es: 'Guzheng', fullKey: '古筝谱'},
];

export function DockIcon({kind}: {kind: DockPage | 'converter' | 'more' | 'folder'}) {
  return (
    <svg className="web-dock-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {kind === 'home' && (
        <>
          <circle cx="12" cy="12" r="8.2" strokeOpacity="0.55"/>
          <ellipse cx="12" cy="12" rx="9.4" ry="3.6" transform="rotate(-22 12 12)" strokeOpacity="0.72"/>
          <path d="M12 7.1l1.15 3.15L16.3 11.4l-3.15 1.15L12 15.7l-1.15-3.15L7.7 11.4l3.15-1.15Z" fill="currentColor" stroke="none"/>
        </>
      )}
      {kind === 'notes' && (
        <>
          <path d="M9 17.5V6.2l8-1.7v10.8"/>
          <circle cx="6.8" cy="17.5" r="2.2"/>
          <circle cx="14.8" cy="15.5" r="2.2"/>
          <path d="M3.5 9.5h2.4M3.5 12.5h1.6" strokeOpacity="0.65"/>
        </>
      )}
      {kind === 'game' && (
        <>
          <path d="M6.2 5.2c-1.8 3.6-1.6 8.2.8 11.6h10c2.4-3.4 2.6-8 .8-11.6"/>
          <path d="M5.4 16.8h13.2M7.5 19.4h9"/>
          <path d="M10 7.2v9.6M14 7.2v9.6" strokeOpacity="0.68"/>
          <path d="M12 4.2l.8 1.9 1.9.8-1.9.8-.8 1.9-.8-1.9-1.9-.8 1.9-.8Z" fill="currentColor" stroke="none"/>
        </>
      )}
      {kind === 'piano' && (
        <>
          <rect x="3.5" y="5.2" width="17" height="13.6" rx="2.4"/>
          <path d="M9.2 5.2v13.6M14.8 5.2v13.6" strokeOpacity="0.55"/>
          <path d="M7.6 5.2v7.6h2.8V5.2M13.6 5.2v7.6h2.8V5.2" fill="currentColor" fillOpacity="0.22"/>
        </>
      )}
      {kind === 'guzheng' && (
        <>
          <path d="M3.5 8.2h17M3.5 12h17M3.5 15.8h17" strokeOpacity="0.62"/>
          <path d="M16.2 6.8l1.6 2.8h-3.2Z" fill="currentColor" stroke="none"/>
          <path d="M12 10.6l1.6 2.8h-3.2Z" fill="currentColor" stroke="none"/>
          <path d="M7.8 14.4l1.6 2.8H6.2Z" fill="currentColor" stroke="none"/>
        </>
      )}
      {kind === 'converter' && (
        <>
          <rect x="3.5" y="5.5" width="10.5" height="13" rx="2"/>
          <path d="M7.5 10l3.2 2-3.2 2V10Z" fill="currentColor" stroke="none"/>
          <path d="M16.5 9.5c1.5 1.3 1.5 3.7 0 5M19 7.5c2.7 2.4 2.7 6.6 0 9"/>
        </>
      )}
      {kind === 'more' && (
        <>
          <circle cx="6" cy="12" r="1.45" fill="currentColor" stroke="none"/>
          <circle cx="12" cy="12" r="1.45" fill="currentColor" stroke="none"/>
          <circle cx="18" cy="12" r="1.45" fill="currentColor" stroke="none"/>
        </>
      )}
      {kind === 'folder' && (
        <path d="M3.6 7.4a1.8 1.8 0 0 1 1.8-1.8h4.1l1.8 2h7.3a1.8 1.8 0 0 1 1.8 1.8v7.8a1.8 1.8 0 0 1-1.8 1.8H5.4a1.8 1.8 0 0 1-1.8-1.8V7.4Z"/>
      )}
    </svg>
  );
}

export function MobileTabDock({
  page,
  onNavigate,
  disabled = false,
}: {
  page: WorkbenchPage;
  onNavigate: (page: WorkbenchPage) => void;
  disabled?: boolean;
}) {
  const locale = useLocale();
  const navRef = useRef<HTMLElement>(null);
  const initRef = useRef(false);

  useLayoutEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    const sync = () => {
      const active = nav.querySelector<HTMLElement>('[aria-current="page"]');
      if (!active) {
        nav.style.setProperty('--dock-alpha', '0');
        return;
      }
      nav.style.setProperty('--dock-x', `${active.offsetLeft}px`);
      nav.style.setProperty('--dock-w', `${active.offsetWidth}px`);
      nav.style.setProperty('--dock-alpha', '1');
      if (!initRef.current) {
        nav.dataset.dockInit = 'true';
        initRef.current = true;
        requestAnimationFrame(() => {
          delete nav.dataset.dockInit;
        });
      }
    };
    sync();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(sync) : null;
    ro?.observe(nav);
    for (const btn of nav.querySelectorAll('button')) ro?.observe(btn);
    return () => ro?.disconnect();
  }, [page, locale]);

  const navLabel = locale === 'zh' ? '主工作区导航' : locale === 'en' ? 'Primary navigation' : 'Navegación principal';

  return (
    <div className="web-mobile-dock">
      <nav ref={navRef} className="web-mobile-dock-nav" aria-label={navLabel}>
        <span className="web-dock-glider" aria-hidden="true"/>
        {DOCK_ITEMS.map(item => {
          const isCurrent = page === item.id;
          const shortLabel = locale === 'zh' ? item.zh : locale === 'en' ? item.en : item.es;
          return (
            <button
              key={item.id}
              type="button"
              className="web-dock-tab"
              aria-current={isCurrent ? 'page' : undefined}
              aria-label={t(item.fullKey)}
              disabled={disabled}
              onClick={() => {
                if (isCurrent) {
                  window.scrollTo({top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'});
                  return;
                }
                onNavigate(item.id);
              }}
            >
              <DockIcon kind={item.id}/>
              <span>{shortLabel}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}

export function MobileUtilitySheet({
  open,
  focusProjects = false,
  page,
  locale,
  changingLanguage,
  initialized,
  initializationError,
  locked,
  projectId,
  projectName,
  projects,
  filteredProjects,
  projectQuery,
  downloadCount,
  readingPrefix,
  onProjectQuery,
  onRefreshProjects,
  onOpenProject,
  onNewProject,
  onRestoreProject,
  onNavigate,
  onOpenGuide,
  onShowDownloads,
  onChangeLanguage,
  onClose,
}: {
  open: boolean;
  focusProjects?: boolean;
  page: WorkbenchPage;
  locale: Locale;
  changingLanguage: boolean;
  initialized: boolean;
  initializationError: string;
  locked: boolean;
  projectId?: string;
  projectName?: string;
  projects: readonly {id: string; name: string}[];
  filteredProjects: readonly {id: string; name: string}[];
  projectQuery: string;
  downloadCount: number;
  readingPrefix: string;
  onProjectQuery: (query: string) => void;
  onRefreshProjects: () => void;
  onOpenProject: (id: string) => void;
  onNewProject: () => void;
  onRestoreProject: () => void;
  onNavigate: (page: WorkbenchPage) => void;
  onOpenGuide: () => void;
  onShowDownloads: () => void;
  onChangeLanguage: (locale: Locale) => void;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const say = (zh: string, en: string, es: string) => locale === 'zh' ? zh : locale === 'en' ? en : es;

  useEffect(() => {
    if (!open) return;
    const dialog = dialogRef.current;
    if (!dialog) return;
    const opener = document.activeElement;
    const prevOverflow = document.body.style.overflow;
    dialog.showModal();
    document.body.style.overflow = 'hidden';
    if (focusProjects && searchRef.current) {
      searchRef.current.focus({preventScroll: true});
    }
    return () => {
      dialog.close();
      document.body.style.overflow = prevOverflow;
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({preventScroll: true});
    };
  }, [open, focusProjects]);

  if (!open) return null;

  return (
    <dialog
      ref={dialogRef}
      className="web-mobile-sheet"
      aria-labelledby="mobile-sheet-title"
      onCancel={event => {
        event.preventDefault();
        onClose();
      }}
      onClick={event => {
        if (event.target !== event.currentTarget) return;
        const r = event.currentTarget.getBoundingClientRect();
        if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) {
          onClose();
        }
      }}
    >
      <div className="mobile-sheet-handle" aria-hidden="true"/>
      <header className="mobile-sheet-header">
        <div>
          <span className="web-eyebrow">{say('星弦工作台 · 工具与工程', 'ASTRUNE STUDIO · TOOLS & WORKS', 'ESTUDIO ASTRUNE · HERRAMIENTAS')}</span>
          <h2 id="mobile-sheet-title">{projectName ? projectName : say('工程与更多工具', 'Projects & Tools', 'Proyectos y herramientas')}</h2>
        </div>
        <button type="button" className="web-icon-button" aria-label={say('关闭菜单', 'Close menu', 'Cerrar menú')} onClick={onClose}>
          <Glyph name="close"/>
        </button>
      </header>

      <div className="mobile-sheet-body">
        <section className="mobile-sheet-section" aria-labelledby="mobile-sheet-projects-heading">
          <div className="mobile-sheet-section-head">
            <h3 id="mobile-sheet-projects-heading">
              {t('我的工程')}
              <span>{projects.length}</span>
            </h3>
            <button type="button" className="web-text-button" disabled={!initialized || locked} onClick={onRefreshProjects}>
              {t('刷新')}
            </button>
          </div>
          <div className="mobile-sheet-intake-row">
            <button
              type="button"
              className="primary"
              disabled={!initialized || locked}
              onClick={() => {
                onClose();
                onNewProject();
              }}
            >
              <Glyph name="plus"/>
              {t('选择原曲')}
            </button>
            <button
              type="button"
              disabled={!initialized || locked}
              onClick={() => {
                onClose();
                onRestoreProject();
              }}
            >
              {t('恢复工程包')}
            </button>
          </div>

          {projects.length > 2 && (
            <label className="web-project-search mobile-sheet-search">
              <Glyph name="search"/>
              <input
                ref={searchRef}
                type="search"
                aria-label={t('搜索工程')}
                placeholder={t('搜索工程名称')}
                value={projectQuery}
                onChange={event => onProjectQuery(event.target.value)}
              />
            </label>
          )}

          {!projects.length && (
            <p className="hint">
              {initializationError
                ? t('本机工作区不可用')
                : initialized
                  ? t('暂无本机工程，请选择原曲或恢复工程包。')
                  : t('正在读取本机工程…')}
            </p>
          )}

          {!!projects.length && !filteredProjects.length && (
            <p className="hint" role="status">
              {t('没有匹配的工程。')}{' '}
              <button type="button" className="web-text-button" onClick={() => onProjectQuery('')}>
                {t('清除搜索')}
              </button>
            </p>
          )}

          {!!filteredProjects.length && (
            <div className="mobile-sheet-projects">
              {filteredProjects.map(item => {
                const active = projectId === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`mobile-sheet-project-item${active ? ' is-selected' : ''}`}
                    aria-current={active ? 'true' : undefined}
                    disabled={locked}
                    onClick={() => {
                      onClose();
                      onOpenProject(item.id);
                    }}
                  >
                    <DockIcon kind="folder"/>
                    <strong>{item.name}</strong>
                    {active && <em>{say('当前', 'Active', 'Actual')}</em>}
                  </button>
                );
              })}
            </div>
          )}
        </section>

        <section className="mobile-sheet-section" aria-labelledby="mobile-sheet-tools-heading">
          <div className="mobile-sheet-section-head">
            <h3 id="mobile-sheet-tools-heading">{say('独立工具与快捷项', 'Utilities & Guides', 'Utilidades y guías')}</h3>
          </div>
          <button
            type="button"
            className="mobile-sheet-converter-card"
            aria-current={page === 'converter' ? 'page' : undefined}
            onClick={() => {
              onClose();
              onNavigate('converter');
            }}
          >
            <span className="mobile-converter-icon"><DockIcon kind="converter"/></span>
            <span className="mobile-converter-copy">
              <strong>{t('MP4 转 MP3')}</strong>
              <small>{t('提取视频中的声音')}</small>
            </span>
            <Glyph name="arrow"/>
          </button>

          <div className="mobile-sheet-quick-grid">
            <button
              type="button"
              onClick={() => {
                onClose();
                onShowDownloads();
              }}
            >
              <Glyph name="download"/>
              <span>{t('下载')}</span>
              {downloadCount > 0 && <em className="mobile-sheet-badge">{downloadCount}</em>}
            </button>
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenGuide();
              }}
            >
              <Glyph name="book"/>
              <span>{t('使用指引')}</span>
            </button>
            <a className="mobile-sheet-guide-link" href={`${readingPrefix}/guides.html`}>
              <Glyph name="book"/>
              <span>{t('阅读指南')}</span>
              <span aria-hidden="true">↗</span>
            </a>
          </div>
        </section>

        <section className="mobile-sheet-section" aria-labelledby="mobile-sheet-lang-heading">
          <div className="mobile-sheet-section-head">
            <h3 id="mobile-sheet-lang-heading">{t('界面语言')}</h3>
          </div>
          <div className="mobile-sheet-languages" role="group" aria-label={t('界面语言')} aria-busy={changingLanguage}>
            {LANGUAGES.map(item => (
              <button
                key={item.value}
                type="button"
                lang={item.value}
                aria-pressed={locale === item.value}
                disabled={changingLanguage}
                onClick={() => onChangeLanguage(item.value)}
              >
                {item.label}
              </button>
            ))}
          </div>
        </section>
      </div>
    </dialog>
  );
}

export function WorkbenchNavigation(_props: {page: WorkbenchPage; onNavigate: (page: WorkbenchPage) => void; disabled?: boolean}) {
  return null;
}

export function ActionIcon({kind}: {kind: 'transcribe' | 'listen' | 'save' | 'edit'}) {
  return <svg className="web-action-icon" viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{kind === 'transcribe' ? <path d="M4 17v-3m4 8V9m4 17V5m4 14v-7m4 11V8m4 10v-5m4 8V10"/> : kind === 'listen' ? <><path d="M5 18v-4a11 11 0 0 1 22 0v4M5 15h4v11H5a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2ZM27 15h-4v11h4a2 2 0 0 0 2-2v-7a2 2 0 0 0-2-2Z"/></> : kind === 'save' ? <path d="M16 3v18m-6-6 6 6 6-6M4 22v7h24v-7"/> : <path d="m6 21 17-17 5 5-17 17-8 3 3-8Zm14-14 5 5M6 21l5 5"/>}</svg>;
}
