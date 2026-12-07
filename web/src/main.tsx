import {t, m, prepareLocale} from '../../src/i18n/core';
import {createRoot} from 'react-dom/client';
import {BrowserWorkbenchController} from './local/controller';
import {LocalDownloads} from './local/downloads';
import {WebApp} from './WebApp';
import '../../src/styles.css';
import './typography-fonts.css';
import './styles.css';
import './orbit.css';
import './i18n.css';
import './workspace-depth.css';
import './interaction-details.css';
import './mobile-shell.css';

const root = createRoot(document.getElementById('root')!);
async function start() {
  const requestedLocale = new URLSearchParams(location.search).get('lang');
  await prepareLocale(requestedLocale === 'zh' || requestedLocale === 'en' || requestedLocale === 'es' ? requestedLocale : undefined);
  try {
    // Local browser storage and computation are the only application paths.
    // This entry does not create a server session or install an HTTP bridge.
    const downloads = new LocalDownloads();
    const controller = new BrowserWorkbenchController(downloads);
    root.render(<WebApp controller={controller} downloads={downloads}/>);
  } catch (error) {
    root.render(<main className="startup-error"><span className="web-brand-name"><span className="web-wordmark">{t("星弦")}</span><span className="web-brand-separator" aria-hidden="true">·</span><span className="web-brand-latin web-latin-display" lang="en">Astrune</span></span><h1>{t("暂时无法打开本机工作区")}</h1>
      <p role="alert">{m(error instanceof Error ? error.message : String(error))}</p>
      <p>{t("请确认浏览器允许此网站存储数据，再重新打开页面；不要清除网站数据，以免移除尚未备份的本机工程。")}</p>
      <button className="primary" onClick={() => location.reload()}>{t("重新打开")}</button></main>);
  }
}
void start();
