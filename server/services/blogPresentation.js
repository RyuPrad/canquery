const { listArticles, getArticle, relatedArticles } = require('./blogContent');
const { SITE_URL, SITE_LOGO, DEFAULT_IMAGE, escapeHtml: esc, truncate } = require('./seoMeta');
const { sectionNav } = require('./seoSnapshot');

const LABELS = {
    en: { groups: { table: 'Tables', map: 'Maps', download: 'Downloads' }, title: 'Data guides', intro: 'Find the right Canadian dataset, read its fields, and use its tables, maps or downloads.',
        source: 'View the source dataset', explore: 'Explore the data', city: 'More data for',
        download: 'View download details', home: 'Search more Canadian open data', related: 'Related guides',
        published: 'Published', updated: 'Article updated', verified: 'Data links checked', by: 'By',
        missing: 'Guide not found' },
    fr: { groups: { table: 'Tableaux', map: 'Cartes', download: 'Téléchargements' }, title: 'Guides des données', intro: 'Trouvez le bon jeu de données canadien, comprenez ses champs et utilisez ses tableaux, cartes ou fichiers.',
        source: 'Consulter le jeu de données source', explore: 'Explorer les données', city: 'Autres données pour',
        download: 'Consulter les détails du téléchargement', home: 'Rechercher d’autres données ouvertes canadiennes',
        related: 'Guides connexes',
        published: 'Publié le', updated: 'Article mis à jour le', verified: 'Liens vérifiés le', by: 'Par',
        missing: 'Guide introuvable' }
};

// A geographic guide sends readers to the catalogue search already filtered to its place.
const searchMorePath = article => article.place ? '/?place=' + encodeURIComponent(article.place) : '/';

// Reserve the same single row as the interactive navbar. The sections are
// ordinary links in a native menu, including when JavaScript is unavailable.
function guideHeader() {
    return '<header class="cq-glass sticky top-0 z-40"><div class="cq-navbar-wrap"><div class="cq-navbar-inner">' +
        '<a class="cq-navbar-logo flex items-center gap-2.5" href="/"><img width="32" height="32" alt="" src="/favicon.svg">' +
        '<span class="font-display font-bold text-lg tracking-tight">can<span class="cq-red-grad">query</span></span></a>' +
        '<details class="ml-auto"><summary class="cq-nav-link cq-navbar-toggle cursor-pointer">Menu</summary>' +
        '<div class="cq-navbar-panel">' + sectionNav() + '</div></details></div></div></header>';
}

const dates = {
    en: new Intl.DateTimeFormat('en-CA', { dateStyle: 'long', timeZone: 'UTC' }),
    fr: new Intl.DateTimeFormat('fr-CA', { dateStyle: 'long', timeZone: 'UTC' })
};

function relatedSection(article, labels) {
    const related = relatedArticles(article);
    if (!related.length) return '';
    return '<section aria-label="' + labels.related + '" class="mt-10"><h2 class="text-xl font-semibold">' + labels.related + '</h2><ul class="mt-4 space-y-3">' +
        related.map(item => '<li><a class="link" href="' + item.path + '">' + esc(item.title) + '</a>' +
            (item.placeName ? ' <span class="text-base-content/60">· ' + esc(item.placeName) + '</span>' : '') + '</li>').join('') +
        '</ul></section>';
}

function resolveBlogPage(pathname) {
    const match = /^\/(fr\/)?blog(?:\/([^/]+))?\/?$/.exec(pathname);
    if (!match) return null;
    const lang = match[1] ? 'fr' : 'en';
    const labels = LABELS[lang];
    const indexPath = (lang === 'fr' ? '/fr' : '') + '/blog';
    const article = match[2] ? getArticle(lang, match[2]) : null;
    if (match[2] && !article) return {
        status: 404,
        meta: { title: labels.missing + ' - CanQuery', lang, noindex: true, canonical: SITE_URL + pathname },
        body: '<main class="max-w-3xl mx-auto px-4 py-12"><h1>' + labels.missing + '</h1></main>'
    };
    const canonicalPath = article ? article.path : indexPath;
    const translations = article?.translations || { en: '/blog', fr: '/fr/blog' };
    const title = article?.title || labels.title;
    const description = article?.description || labels.intro;
    const breadcrumbs = [{ '@type': 'ListItem', position: 1, name: labels.title, item: SITE_URL + indexPath }];
    if (article) breadcrumbs.push({ '@type': 'ListItem', position: 2, name: title, item: SITE_URL + article.path });
    const meta = {
        title: truncate(title, 69) + ' - CanQuery', description: truncate(description, 160),
        canonical: SITE_URL + canonicalPath, lang, ogType: article ? 'article' : 'website',
        alternates: { 'en-CA': SITE_URL + translations.en, 'fr-CA': SITE_URL + translations.fr,
            'x-default': SITE_URL + translations.en },
        jsonLd: [{ '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: breadcrumbs }]
    };
    if (article) meta.jsonLd.push({
        '@context': 'https://schema.org', '@type': 'BlogPosting', headline: article.title,
        description: article.description, inLanguage: lang === 'fr' ? 'fr-CA' : 'en-CA',
        datePublished: article.published, dateModified: article.updated,
        // Guides carry no picture of their own yet: the site's preview image stands in.
        image: { '@type': 'ImageObject', url: DEFAULT_IMAGE, width: 1200, height: 630 },
        author: { '@type': 'Organization', name: 'CanQuery', url: SITE_URL + '/' },
        publisher: { '@type': 'Organization', name: 'CanQuery', url: SITE_URL + '/',
            logo: { '@type': 'ImageObject', url: SITE_LOGO, width: 512, height: 512 } },
        mainEntityOfPage: SITE_URL + article.path
    });
    const alternate = lang === 'fr' ? 'en' : 'fr';
    const languageLink = '<a href="' + translations[alternate] + '" hreflang="' + alternate +
        '" class="link inline-block mt-4 text-sm">' + (alternate === 'fr' ? 'Lire en français' : 'Read in English') + '</a>';
    // The byline leads to the About section on how guides are written and checked. The server's About
    // page is in English, which a French guide's link says; the application shows it in the reader's language.
    let body = guideHeader() + '<main data-cq-blog class="' + (article ? 'cq-guide ' : '') + 'max-w-3xl mx-auto px-4 py-10">';
    if (article) {
        // Match BlogPage's layout above the article so a passage stays in
        // place when React replaces this HTML, even on a narrow screen.
        const time = value => '<time datetime="' + value + '">' + dates[lang].format(new Date(value + 'T12:00:00Z')) + '</time>';
        body += '<nav aria-label="' + (lang === 'fr' ? 'Fil d’Ariane' : 'Breadcrumb') + '"><a class="link text-sm" href="' + indexPath + '">' + labels.title + '</a></nav>' +
            '<article class="mt-7"><div class="flex flex-wrap gap-2">' +
            (article.place ? '<a class="cq-chip" href="/places/' + article.place + '">' + esc(article.placeName) + '</a>' : '') +
            '<span class="cq-chip !whitespace-normal">' + esc(article.topicName) + '</span></div>' +
            '<h1 class="font-display text-3xl sm:text-4xl font-bold leading-tight mt-5">' + esc(title) + '</h1>' +
            '<p class="text-lg text-base-content/65 leading-relaxed mt-5">' + esc(description) + '</p>' +
            '<div class="text-sm text-base-content/60 space-y-1 mt-5"><p>' + labels.by + ' <a class="link" href="/about#guides"' +
            (lang === 'fr' ? ' hreflang="en"' : '') + '>CanQuery</a> · ' + labels.published + ' ' + time(article.published) + '</p>' +
            '<p>' + labels.updated + ' ' + time(article.updated) + '</p><p>' + labels.verified + ' ' + time(article.verified) + '</p></div>' +
            languageLink +
            '<div class="cq-article mt-8">' + article.bodyHtml + '</div>' +
            '<p class="mt-8"><a class="btn btn-primary h-auto py-2" href="' + esc(article.explore) + '">' + (article.view === 'download' ? labels.download : labels.explore) + '</a></p>' +
            '<p class="mt-4"><a class="link" href="' + article.dataset + '">' + labels.source + '</a></p>' +
            (article.place ? '<p class="mt-4"><a class="link" href="/places/' + article.place + '">' + labels.city + ' ' + esc(article.placeName) + '</a></p>' : '') +
            '<p class="mt-4"><a class="link" href="' + searchMorePath(article) + '">' + labels.home + '</a></p>' +
            relatedSection(article, labels) + '</article>';
    } else {
        const articles = listArticles({ lang });
        const groups = Object.entries(labels.groups).map(([view, label]) => ({
            view, label, guides: articles.filter(item => item.view === view)
        })).filter(group => group.guides.length);
        body += '<h1 class="font-display text-4xl font-bold">' + title + '</h1><p class="mt-4">' + description + '</p>' +
            languageLink + '<nav class="flex flex-wrap gap-3 mt-6" aria-label="' + title + '">' +
            groups.map(({ view, label, guides }) => '<a class="btn btn-outline btn-sm" href="#guides-' + view + '">' +
                label + ' ' + guides.length + '</a>').join('') + '</nav>' +
            groups.map(({ view, label, guides }) => '<section class="space-y-5 mt-8"><h2 class="scroll-mt-24 text-2xl font-semibold" id="guides-' +
                view + '">' + label + '</h2>' + guides.map(item =>
                '<article class="cq-card p-6"><p class="cq-chip !whitespace-normal">' + esc(item.placeName || item.topicName) +
                '</p><h3 class="text-xl font-semibold mt-3"><a href="' + item.path + '">' + esc(item.title) +
                '</a></h3><p class="mt-3">' + esc(item.description) + '</p><a class="link" href="' + esc(item.dataset) +
                '">' + labels.source + '</a></article>').join('') + '</section>').join('');
    }
    return { status: 200, canonicalPath, meta, body: body + '</main>', blog: { lang, slug: article ? article.slug : null } };
}

module.exports = { resolveBlogPage };
