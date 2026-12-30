import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { fetchBlog, fetchBlogArticle } from '../api/catalog.js';
import { useLang } from '../i18n.jsx';
import { NotFoundError } from '../api/client.js';
import LoadingSpinner from '../components/LoadingSpinner.jsx';
import DatasetAlertSlot from '../components/DatasetAlertSlot.jsx';
import { track } from '../utils/analytics.js';
import { relatedGuides } from '../utils/relatedGuides.js';
import { consumeInitialData, takeGuideInitialData } from '../utils/initialData.js';

export default function BlogPage({ language = 'en' }) {
  const { slug } = useParams();
  const location = useLocation();
  const { pathname } = location;
  const { t, setLang, setBlogTranslations } = useLang();
  // A direct visit's HTML carries the article (or the index's list) and the
  // guide list, so the first render draws the page the server sent, with no
  // loading state, and a reader who arrived at a passage stays at it.
  const [seed] = useState(() => {
    const data = takeGuideInitialData({ language, slug, location });
    return data && { pathname, ...data };
  });
  const seedRef = useRef(seed);
  const [content, setContent] = useState(() => (seed ? { pathname, data: slug ? seed.article : seed.guides } : null));
  const [related, setRelated] = useState(() => (seed && slug ? relatedGuides(seed.guides, seed.article) : []));
  const [error, setError] = useState(null);
  const indexPath = language === 'fr' ? '/fr/blog' : '/blog';

  useEffect(() => { setLang(language); }, [language, setLang]);
  useEffect(() => { consumeInitialData(); }, []);
  useEffect(() => {
    let cancelled = false;
    const first = seedRef.current;
    seedRef.current = null;
    if (first && first.pathname === pathname) {
      setBlogTranslations({ pathname, paths: slug ? first.article.translations : { en: '/blog', fr: '/fr/blog' } });
      return () => { setRelated([]); setBlogTranslations(null); };
    }
    setContent(null);
    setError(null);
    const request = slug ? fetchBlogArticle(language, slug) : fetchBlog({ lang: language });
    request.then(env => {
      if (cancelled) return;
      setContent({ pathname, data: env.data });
      setBlogTranslations({ pathname, paths: slug ? env.data.translations : { en: '/blog', fr: '/fr/blog' } });
      if (slug) {
        fetchBlog({ lang: language }).then(all => { if (!cancelled) setRelated(relatedGuides(all.data || [], env.data)); }).catch(() => {});
      }
    }).catch(err => {
      if (cancelled) return;
      setError({ pathname, cause: err });
      setBlogTranslations({ pathname, paths: { en: '/blog', fr: '/fr/blog' } });
    });
    return () => { cancelled = true; setRelated([]); setBlogTranslations(null); };
  }, [slug, language, pathname, setBlogTranslations]);

  if (error?.pathname === pathname) return <div className="max-w-3xl mx-auto px-4 py-12">
    <h1 className="text-3xl font-display font-bold">{error.cause instanceof NotFoundError ? t('blog.not_found') : t('blog.failed')}</h1>
    <Link to={indexPath} className="link mt-6 inline-block">{t('blog.title')}</Link>
  </div>;
  if (!content || content.pathname !== pathname) return <LoadingSpinner label={t('blog.loading')} />;
  if (!slug) {
    const groups = ['table', 'map', 'download'].map(view => ({
      view, guides: content.data.filter(item => item.view === view)
    })).filter(group => group.guides.length);
    return <div className="max-w-6xl mx-auto px-4 py-10">
      <p className="cq-chip">{t('blog.eyebrow')}</p>
      <h1 className="font-display text-4xl sm:text-5xl font-bold mt-4">{t('blog.title')}</h1>
      <p className="text-lg text-base-content/65 mt-4 max-w-2xl">{t('blog.intro')}</p>
      <nav aria-label={t('blog.title')} className="flex flex-wrap gap-3 mt-6">
        {groups.map(({ view, guides }) => <a key={view} className="btn btn-outline btn-sm" href={'#guides-' + view}>
          {t('blog.group.' + view)} <span className="font-mono">{guides.length}</span>
        </a>)}
      </nav>
      {groups.map(({ view, guides }) => <section key={view} className="mt-10" aria-labelledby={'guides-' + view}>
        <h2 id={'guides-' + view} className="font-display text-2xl font-semibold scroll-mt-24">{t('blog.group.' + view)}</h2>
        <div className="grid md:grid-cols-3 gap-5 mt-5">
          {guides.map(article => <article key={article.id} className="cq-card p-6 flex flex-col items-start">
            <span className="cq-chip !whitespace-normal">{article.placeName || article.topicName}</span>
            <h3 className="font-display text-xl font-semibold mt-4"><Link className="hover:underline" to={article.path}>{article.title}</Link></h3>
            <p className="text-sm text-base-content/65 mt-3 mb-6 leading-relaxed">{article.description}</p>
            <div className="mt-auto flex flex-wrap gap-x-4 gap-y-2">
              <Link className="link" to={article.path}>{t('blog.read')} →</Link>
              <Link className="link text-sm" to={article.dataset}>{t('blog.dataset')}</Link>
            </div>
          </article>)}
        </div>
      </section>)}
    </div>;
  }

  const article = content.data;
  const date = value => new Date(value + 'T12:00:00Z').toLocaleDateString(language === 'fr' ? 'fr-CA' : 'en-CA', { dateStyle: 'long', timeZone: 'UTC' });
  const otherLanguage = language === 'fr' ? 'en' : 'fr';
  return <div className="cq-guide max-w-3xl mx-auto px-4 py-10">
    <nav aria-label={t('breadcrumbs.label')}><Link to={indexPath} className="link text-sm">{t('blog.title')}</Link></nav>
    <article className="mt-7">
      <div className="flex flex-wrap gap-2">{article.place && <Link className="cq-chip" to={'/places/' + article.place}>{article.placeName}</Link>}<span className="cq-chip !whitespace-normal">{article.topicName}</span></div>
      <h1 className="font-display text-3xl sm:text-4xl font-bold leading-tight mt-5">{article.title}</h1>
      <p className="text-lg text-base-content/65 leading-relaxed mt-5">{article.description}</p>
      <div className="text-sm text-base-content/60 space-y-1 mt-5">
        <p>{t('blog.by')} <Link to="/about#guides" className="link">CanQuery</Link> · {t('blog.published')} <time dateTime={article.published}>{date(article.published)}</time></p>
        <p>{t('blog.updated')} <time dateTime={article.updated}>{date(article.updated)}</time></p>
        <p>{t('blog.verified')} <time dateTime={article.verified}>{date(article.verified)}</time></p>
      </div>
      <Link className="link inline-block mt-4 text-sm" to={article.translations[otherLanguage]} hrefLang={otherLanguage}>
        {otherLanguage === 'fr' ? 'Lire en français' : 'Read in English'}
      </Link>
      <div className="cq-article mt-8" dangerouslySetInnerHTML={{ __html: article.bodyHtml }} onClick={event => {
        const anchor = event.target.closest('a');
        if (anchor?.getAttribute('href')?.startsWith('/resources/')) {
          track('blog_explore', { article: article.id, language, place: article.place, topic: article.topic, view: article.view });
        }
      }} />
      <aside className="cq-card p-6 mt-10 space-y-4">
        <Link className="btn btn-primary w-full sm:w-auto h-auto min-h-10 py-2" to={article.explore}
          data-analytics-event="blog_explore" data-analytics-article={article.id} data-analytics-language={language}
          data-analytics-place={article.place} data-analytics-topic={article.topic} data-analytics-view={article.view}>
          {t('discovery.' + (article.view === 'map' ? 'map' : article.view === 'download' ? 'download' : 'table'))} →
        </Link>
        <p><Link className="link text-sm" to={article.dataset}>{t('blog.dataset')}</Link></p>
        {article.datasetId && <DatasetAlertSlot datasetId={article.datasetId} variant="guide" />}
        {article.place && <p><Link className="link text-sm" to={'/places/' + article.place}>{t('blog.more')} {article.placeName}</Link></p>}
        <p><Link className="link text-sm" to={article.place ? '/?place=' + encodeURIComponent(article.place) : '/'}>{t('blog.search_more')}</Link></p>
      </aside>
      {related.length > 0 && <section className="mt-10" aria-label={t('blog.related')}>
        <h2 className="font-display text-xl font-semibold">{t('blog.related')}</h2>
        <ul className="mt-4 space-y-3">
          {related.map(item => <li key={item.id}>
            <Link className="link" to={item.path}>{item.title}</Link>
            {item.placeName && <span className="text-base-content/60"> · {item.placeName}</span>}
          </li>)}
        </ul>
      </section>}
    </article>
  </div>;
}
