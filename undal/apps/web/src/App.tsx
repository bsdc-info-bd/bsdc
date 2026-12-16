import { useEffect, useState } from 'react';
import { categories, stores, storePage, taka, type Category, type Store, type StorePage } from './lib/catalog';
import { copy } from './lib/copy';
import { homePath, languagePath, routeFor, storePath, type Locale, type Route } from './lib/routes';

type Load<T> = { state: 'loading' } | { state: 'error' } | { state: 'ready'; data: T };

function Icon({ name }: { name: 'arrow' | 'spark' | 'clock' | 'back' }) {
  const paths = {
    arrow: <path d="M4 12h15m-6-6 6 6-6 6" />,
    back: <path d="M20 12H5m6-6-6 6 6 6" />,
    spark: <path d="m12 3 1.8 5.8L20 11l-6.2 2.2L12 19l-1.8-5.8L4 11l6.2-2.2L12 3Z" />,
    clock: <><circle cx="12" cy="12" r="8" /><path d="M12 8v4l3 2" /></>,
  };
  return <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}

function Header({ route }: { route: Route }) {
  const t = copy(route.locale);
  return <header className="header"><div className="shell header__inner">
    <a className="brand" href={homePath(route.locale)} aria-label="Undal home"><span className="brand__mark">u<span>•</span></span><span>undal<span className="brand__dot">.</span></span></a>
    <nav className="header__nav" aria-label="Main navigation"><a href={`${homePath(route.locale)}#explore`}>{t.nav}</a><a className="language" href={languagePath(route)} lang={route.locale === 'bn' ? 'en' : 'bn'}>{t.language}</a></nav>
  </div></header>;
}
function Footer({ locale }: { locale: Locale }) {
  return <footer className="footer"><div className="shell footer__inner"><div><a className="brand brand--footer" href={homePath(locale)}><span className="brand__mark">u<span>•</span></span><span>undal<span className="brand__dot">.</span></span></a><p>{copy(locale).footer}</p></div><span>SYLHET, BANGLADESH <span className="footer__dot">●</span></span></div></footer>;
}
function SafeImage({ url, alt, className }: { url: string; alt: string; className?: string }) {
  let safe = '';
  try { const parsed = new URL(url); if (parsed.protocol === 'https:') safe = parsed.href; } catch { /* absent image */ }
  return safe ? <img src={safe} alt={alt} className={className} loading="lazy" /> : <div className={`image-fallback ${className ?? ''}`} aria-hidden="true"><Icon name="spark" /></div>;
}
function Notice({ message, onRetry, retry }: { message: string; onRetry?: () => void; retry: string }) {
  return <div className="notice" role="status"><span className="notice__icon"><Icon name="spark" /></span><p>{message}</p>{onRetry && <button className="button button--outline" onClick={onRetry}>{retry}</button>}</div>;
}
function Card({ store, locale }: { store: Store; locale: Locale }) {
  const t = copy(locale);
  return <article className="store-card"><a href={storePath(locale, store.id)} className="store-card__link">
    <div className="store-card__image"><SafeImage url={store.coverUrl} alt="" /><span className={`store-card__status ${store.isOpenNow ? '' : 'store-card__status--closed'}`}><i />{store.isOpenNow ? t.open : t.closed}</span></div>
    <div className="store-card__body"><div className="store-card__top"><h3>{store.name}</h3><span className="store-card__arrow"><Icon name="arrow" /></span></div>
    <div className="store-card__meta"><span>★ {store.rating.toFixed(1)} <span className="muted">({store.ratingCount} {t.reviews})</span></span>{store.prepMinutes > 0 && <span><Icon name="clock" /> {store.prepMinutes} {t.mins}</span>}</div></div>
  </a></article>;
}
function Home({ locale }: { locale: Locale }) {
  const t = copy(locale);
  const [categoryList, setCategoryList] = useState<Load<Category[]>>({ state: 'loading' });
  const [storeList, setStoreList] = useState<Load<{ data: Store[]; total: number }>>({ state: 'loading' });
  const [selected, setSelected] = useState('');
  const [offset, setOffset] = useState(0);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    categories(controller.signal).then((page) => setCategoryList({ state: 'ready', data: page.data }))
      .catch(() => { if (!controller.signal.aborted) setCategoryList({ state: 'error' }); });
    return () => controller.abort();
  }, [refresh]);
  useEffect(() => {
    const controller = new AbortController();
    setStoreList({ state: 'loading' });
    stores(selected, offset, controller.signal).then((page) => setStoreList({ state: 'ready', data: page }))
      .catch(() => { if (!controller.signal.aborted) setStoreList({ state: 'error' }); });
    return () => controller.abort();
  }, [selected, offset, refresh]);
  const choose = (id: string) => { setOffset(0); setSelected(id); };
  const visible = categoryList.state === 'ready' ? categoryList.data.filter((c) => !c.parentId).slice(0, 7) : [];
  const all = categoryList.state === 'ready' ? categoryList.data : [];
  const total = storeList.state === 'ready' ? storeList.data.total : 0;
  return <><section className="hero"><div className="shell hero__inner"><div className="hero__copy"><p className="eyebrow"><span className="eyebrow__line" />{t.kicker}</p><h1>{t.headline}</h1><p className="hero__intro">{t.intro}</p><a className="button button--primary" href="#explore">{t.browse}<Icon name="arrow" /></a><div className="hero__signature"><span className="signature__icon"><Icon name="spark" /></span><span>{t.how}<small>UNDAL / SYLHET</small></span></div></div><div className="hero__art" aria-hidden="true"><img src="/market-illustration.jpg" alt="" /><span className="hero__art-label">LOCAL TABLES <b>✳</b><br />GOOD MOMENTS</span></div></div></section>
    <section className="explore shell" id="explore"><div className="section-heading"><div><p className="eyebrow"><span className="eyebrow__line" />{t.detail}</p><h2>{t.section}</h2><p>{t.sectionIntro}</p></div><span className="section-heading__ornament" aria-hidden="true">✳</span></div>
      <div className="filters" aria-label={t.categories}><button className={`chip ${selected === '' ? 'chip--active' : ''}`} onClick={() => choose('')} aria-pressed={selected === ''}>{t.all}</button>{visible.map((c) => <button key={c.id} className={`chip ${selected === c.slug ? 'chip--active' : ''}`} onClick={() => choose(c.slug)} aria-pressed={selected === c.slug}>{locale === 'bn' ? c.nameBn : c.nameEn}</button>)}
        {all.length > visible.length && <label className="select-label"><span className="sr-only">{t.more}</span><select value={selected} onChange={(event) => choose(event.target.value)}><option value="">{t.more}</option>{all.map((c) => <option key={c.id} value={c.slug}>{locale === 'bn' ? c.nameBn : c.nameEn}</option>)}</select></label>}
      </div>
      {categoryList.state === 'error' && <p className="inline-warning" role="status">{t.categoryError} <button onClick={() => setRefresh((v) => v + 1)}>{t.retry}</button></p>}
      <div className="results-heading"><p>{t.browse}</p><span>{storeList.state === 'ready' ? `${total} ${t.kitchens}` : '—'}</span></div>
      {storeList.state === 'loading' && <Notice message={t.loading} retry={t.retry} />}
      {storeList.state === 'error' && <Notice message={t.error} retry={t.retry} onRetry={() => setRefresh((v) => v + 1)} />}
      {storeList.state === 'ready' && storeList.data.data.length === 0 && <Notice message={t.empty} retry={t.reset} onRetry={() => choose('')} />}
      {storeList.state === 'ready' && storeList.data.data.length > 0 && <><div className="store-grid">{storeList.data.data.map((s) => <Card key={s.id} store={s} locale={locale} />)}</div><div className="pagination"><button onClick={() => setOffset(Math.max(0, offset - 12))} disabled={offset === 0}>{t.previous}</button><span>{t.page} {Math.floor(offset / 12) + 1} {t.of} {Math.max(1, Math.ceil(total / 12))}</span><button onClick={() => setOffset(offset + 12)} disabled={offset + 12 >= total || offset + 12 > 10000}>{t.next}</button></div>{offset + 12 > 10000 && offset + 12 < total && <p className="inline-warning" role="status">{t.pageLimit}</p>}</>}
    </section></>;
}
function StoreView({ locale, id }: { locale: Locale; id?: string }) {
  const t = copy(locale);
  const [state, setState] = useState<Load<StorePage>>({ state: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!id) { setState({ state: 'error' }); return; }
    const controller = new AbortController();
    setState({ state: 'loading' });
    storePage(id, controller.signal).then((data) => setState({ state: 'ready', data })).catch(() => { if (!controller.signal.aborted) setState({ state: 'error' }); });
    return () => controller.abort();
  }, [id, attempt]);
  return <main className="shell menu-page"><a className="back-link" href={homePath(locale)}><Icon name="back" /> {t.back}</a>
    {state.state === 'loading' && <Notice message={t.menuLoading} retry={t.retry} />}
    {state.state === 'error' && <Notice message={t.menuError} retry={t.retry} onRetry={() => setAttempt((v) => v + 1)} />}
    {state.state === 'ready' && <><div className="menu-hero"><div><p className="eyebrow"><span className="eyebrow__line" />{t.detail}</p><h1>{state.data.store.name}</h1><p>{state.data.store.description}</p><p className="menu-meta">{state.data.store.isOpenNow ? t.open : t.closed} · ★ {state.data.store.rating.toFixed(1)} ({state.data.store.ratingCount} {t.reviews})</p></div><SafeImage url={state.data.store.coverUrl} alt="" /></div><div className="preview-note">{t.note}</div><h2 className="menu-title">{t.menu}</h2>
      {state.data.sections.every((s) => s.items.length === 0) && <Notice message={t.menuEmpty} retry={t.retry} />}
      {state.data.sections.map((section, index) => <section className="menu-section" key={section.category?.id ?? `other-${index}`}><h3>{section.category ? (locale === 'bn' ? section.category.nameBn : section.category.nameEn) : t.menu}</h3><div className="menu-list">{section.items.map((item) => <article className="menu-item" key={item.id}><div><h4>{item.name}</h4>{item.description && <p>{item.description}</p>}<span className="menu-item__flags">{!item.available ? t.soldOut : item.variantGroups.length ? t.choices : ''}</span></div><strong>{item.variantGroups.length > 0 ? `${t.from} ` : ''}{taka(item.pricePoisha, locale)}</strong></article>)}</div></section>)}
    </>}
  </main>;
}
export function App({ path }: { path: string }) {
  const route = routeFor(path);
  const t = copy(route.locale);
  return <><a className="skip-link" href="#main">{route.locale === 'bn' ? 'মূল অংশে যান' : 'Skip to content'}</a><Header route={route} /><div id="main" tabIndex={-1}>{route.page === 'home' ? <main><Home locale={route.locale} /></main> : route.page === 'store' ? <StoreView locale={route.locale} id={route.id} /> : <main className="shell menu-page"><Notice message={t.notFound} retry={t.retry} /></main>}</div><Footer locale={route.locale} /></>;
}
