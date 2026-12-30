const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const express = require('express');
const request = require('supertest');
const { readArticles, listArticles, getArticle, relatedArticles, permittedUrl } = require('../services/blogContent');
const { resolvePage, serveSpa } = require('../controllers/spaController');
const { renderHtml } = require('../services/seoMeta');
const app = require('../app');
const template = '<!doctype html><html lang="en"><head><!-- seo:start --><!-- seo:end --></head><body><div id="root"></div></body></html>';

test('publishes twenty-eight paired guides with verified resource links', () => {
    expect(readArticles()).toHaveLength(56);
    expect(listArticles()).toHaveLength(28);
    expect(listArticles().map(article => article.id)).toEqual(expect.arrayContaining([
        'lnhpd-natural-health-products', 'canada-notifiable-diseases', 'ontario-ward-maps', 'toronto-ward-map',
        'guaranteed-income-supplement-amounts', 'winnipeg-election-candidates', 'tobique-salmon-files', 'public-accounts-land-buildings'
    ]));
    expect(listArticles({ lang: 'fr', place: 'oshawa-on' })).toHaveLength(1);
    for (const lang of ['en', 'fr']) for (const article of listArticles({ lang })) {
        const full = getArticle(lang, article.slug);
        expect(full.bodyHtml).toContain('<h2>');
        expect(full.bodyHtml.length).toBeGreaterThan(2500);
        expect(full.bodyHtml).toContain('/resources/');
        expect(full.translations.en).toMatch(/^\/blog\//);
        expect(full.translations.fr).toMatch(/^\/fr\/blog\//);
        expect(article.bodyHtml).toBeUndefined();
    }
});

test('keeps every guide title, drafts included, within the 70 characters Bing allows with the site name', () => {
    // Guide pages show the manifest title followed by " - CanQuery" (blogPresentation.js).
    const long = readArticles().filter(article => (article.title + ' - CanQuery').length > 70);
    expect(long.map(article => article.path)).toEqual([]);
});

test.each(['en', 'fr'])('renders complete %s articles and metadata without any catalogue query', async lang => {
    const articles = listArticles({ lang });
    const unavailable = new Proxy({}, { get() { throw new Error('Catalogue must not be accessed'); } });
    for (const article of articles) {
        const page = await resolvePage(article.path, unavailable);
        const html = renderHtml(template, page.meta, page.body);
        expect(page.status).toBe(200);
        expect(html).toContain('<html lang="' + lang + '">');
        expect(html.match(/<h1\b/g)).toHaveLength(1);
        expect(html).toContain(getArticle(lang, article.slug).bodyHtml);
        // The server renders the same three date rows as the interactive
        // guide and keeps the site links in a menu above the guide.
        expect(page.body).toMatch(/<header\b.*<details\b.*data-cq-sections="true".*<\/details>.*<\/header><main data-cq-blog/);
        const dates = Array.from(page.body.matchAll(/<time datetime="([\d-]+)">([^<]+)<\/time>/g));
        expect(dates.map(match => match[1])).toEqual([article.published, article.updated, article.verified]);
        expect(dates[0][2]).toBe(new Date(article.published + 'T12:00:00Z')
            .toLocaleDateString(lang + '-CA', { dateStyle: 'long', timeZone: 'UTC' }));
        const homeLabel = lang === 'fr' ? 'Rechercher d’autres données ouvertes canadiennes' : 'Search more Canadian open data';
        const searchMore = article.place ? '/?place=' + encodeURIComponent(article.place) : '/';
        expect(html).toContain('<a class="link" href="' + searchMore + '">' + homeLabel + '</a>');
        expect(html.indexOf(homeLabel)).toBeGreaterThan(html.lastIndexOf(article.dataset));
        if (article.place) expect(html.indexOf(homeLabel)).toBeGreaterThan(html.lastIndexOf('/places/' + article.place));
        expect(page.meta.alternates).toHaveProperty('fr-CA');
        expect(page.meta.jsonLd.find(item => item['@type'] === 'BlogPosting')).toMatchObject({
            author: { '@type': 'Organization', name: 'CanQuery' }, datePublished: article.published,
            image: { '@type': 'ImageObject', url: 'https://canquery.com/og-image.png', width: 1200, height: 630 },
            publisher: { '@type': 'Organization', name: 'CanQuery',
                logo: { '@type': 'ImageObject', url: 'https://canquery.com/android-chrome-512.png', width: 512, height: 512 } }
        });
        // The byline leads to how guides are written and checked. The server's About page is in English,
        // and a French guide's link says so.
        expect(html).toContain(lang === 'fr' ? 'Par <a class="link" href="/about#guides" hreflang="en">CanQuery</a> · '
            : 'By <a class="link" href="/about#guides">CanQuery</a> · ');
    }
});

test.each(['en', 'fr'])('links every %s guide and source from its section without JavaScript', async lang => {
    const index = await resolvePage(lang === 'en' ? '/blog' : '/fr/blog');
    const articles = listArticles({ lang });
    expect(index.body.match(/<article /g)).toHaveLength(articles.length);
    for (const { view, path, dataset } of articles) {
        expect(index.body).toContain('href="#guides-' + view + '"');
        expect(index.body).toContain('id="guides-' + view + '"');
        expect(index.body).toContain('href="' + path + '"');
        expect(index.body).toContain('href="' + dataset + '"');
    }
});

test('serves article APIs, geographic listing, real 404s and the blog sitemap', async () => {
    const article = listArticles()[0];
    expect((await request(app).get('/api/v1/blog?lang=fr&place=montreal-qc')).body.data).toHaveLength(1);
    const result = await request(app).get('/api/v1/blog/en/' + article.slug);
    expect(result.status).toBe(200);
    expect(result.body.meta.license).toBeNull();
    expect(result.body.data.bodyHtml).toContain('<h2>');
    expect((await request(app).get('/api/v1/blog?lang=de')).status).toBe(400);
    expect((await request(app).get('/api/v1/blog/en/missing')).status).toBe(404);
    const sitemap = await request(app).get('/sitemap-blog.xml');
    expect(sitemap.status).toBe(200);
    expect(sitemap.text.match(/<loc>/g)).toHaveLength(58);
    expect(sitemap.text).toContain('/fr/blog/');
});

test('keeps missing article status and canonical redirects correct at the HTTP boundary', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'canquery-blog-'));
    fs.writeFileSync(path.join(dir, 'index.html'), template);
    try {
        const server = express();
        server.use(serveSpa(dir));
        const missing = await request(server).get('/fr/blog/missing');
        expect(missing.status).toBe(404);
        expect(missing.text).toContain('noindex');
        const redirect = await request(server).get('/blog/?from=test');
        expect(redirect.status).toBe(301);
        expect(redirect.headers.location).toBe('/blog?from=test');
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('rejects bad manifests, missing translations and external images; escapes authored HTML', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'canquery-blog-content-'));
    fs.cpSync(path.join(__dirname, '../../content/blog'), root, { recursive: true });
    const manifest = JSON.parse(fs.readFileSync(path.join(root, 'index.json')));
    const write = value => fs.writeFileSync(path.join(root, 'index.json'), JSON.stringify(value));
    try {
        write([...manifest, manifest[0]]);
        expect(() => readArticles(root)).toThrow(/Duplicate/);
        const invalid = JSON.parse(JSON.stringify(manifest));
        delete invalid[0].editions.fr;
        write(invalid);
        expect(() => readArticles(root)).toThrow();
        write(manifest);
        const file = path.join(root, manifest[0].id + '.en.md');
        fs.writeFileSync(file, '![map](https://example.test/map.png)');
        expect(() => readArticles(root)).toThrow(/self-hosted/);
        fs.writeFileSync(file, '<script>alert(1)</script>');
        expect(readArticles(root)[0].bodyHtml).toContain('&lt;script&gt;');
        expect(permittedUrl('javascript:alert(1)')).toBe(false);
        expect(permittedUrl('//example.test')).toBe(false);
        expect(permittedUrl('/\\example.test')).toBe(false);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('excludes draft editions from listings, pages and sitemaps', () => {
    const read = fs.readFileSync;
    const manifestPath = path.join(__dirname, '../../content/blog/index.json');
    const manifest = JSON.parse(read(manifestPath, 'utf8'));
    const draft = manifest.find(article => article.id === listArticles()[0].id);
    draft.status = 'draft';
    const spy = jest.spyOn(fs, 'readFileSync').mockImplementation((file, ...args) =>
        file === manifestPath ? JSON.stringify(manifest) : read(file, ...args));
    try {
        jest.isolateModules(() => {
            const content = require('../services/blogContent');
            const { resolveBlogPage } = require('../services/blogPresentation');
            const { staticSnapshot } = require('../services/seoSnapshot');
            const { sitemapBlog } = require('../controllers/sitemapController');
            const res = { set: jest.fn(), send: jest.fn() };
            sitemapBlog({}, res);
            const home = staticSnapshot('home');
            expect(home.match(/href="\/blog\//g)).toHaveLength(3);
            content.listArticles({ lang: 'en' }).slice(0, 3).forEach(article => {
                expect(home).toContain('href="' + article.path + '"');
            });
            for (const lang of ['en', 'fr']) {
                const slug = draft.editions[lang].slug;
                const articlePath = (lang === 'fr' ? '/fr' : '') + '/blog/' + slug;
                expect(content.listArticles({ lang })).toHaveLength(27);
                expect(content.getArticle(lang, slug)).toBeNull();
                expect(resolveBlogPage(articlePath).status).toBe(404);
                expect(res.send.mock.calls[0][0]).not.toContain(articlePath);
                expect(home).not.toContain(articlePath);
            }
        });
    } finally { spy.mockRestore(); }
});

test('national guides support localized resource links and dataset discovery without fictional places', async () => {
    const dataset = '90fed587-1364-4f33-a9ee-208181dc0b97';
    // Two guides cover the LMIA list: the newer one checks an employer across every list.
    expect(listArticles({ dataset }).map(article => article.id)).toEqual(['check-employer-positive-lmia', 'lmia-employer-lists']);
    const en = listArticles({ dataset }).find(article => article.id === 'lmia-employer-lists');
    const fr = listArticles({ dataset, lang: 'fr' }).find(article => article.id === 'lmia-employer-lists');
    expect(en.place).toBeUndefined();
    expect(en.explore).toContain('4ee7a4e0-ffc3-47af-94e7-30929d1eeb67');
    expect(fr.explore).toContain('8c205edb-9a82-468e-9aa4-b82266cbaad6');
    const check = listArticles({ dataset, lang: 'fr' }).find(article => article.id === 'check-employer-positive-lmia');
    expect(check.explore).toContain('31a8090a-05ab-496e-bea8-f68d0a0042c6');
    expect(listArticles({ dataset })[0].explore).toContain('2b94f80d-fa27-4d2e-9b90-6f67fe69bf50');
    const html = (await resolvePage(fr.path)).body;
    expect(html).not.toContain('/places/');
    const download = listArticles({ dataset: '4f8575f0-918e-41bb-bcde-044d04caaf31', lang: 'fr' })[0];
    expect(download.view).toBe('download');
    expect((await resolvePage(download.path)).body).toContain('Consulter les détails du téléchargement');
    const response = await request(app).get('/api/v1/blog').query({ dataset, lang: 'fr' });
    expect(response.body.data.map(item => item.id)).toEqual(['check-employer-positive-lmia', fr.id]);
    expect((await request(app).get('/api/v1/blog?dataset=a&dataset=b')).status).toBe(400);
    expect(listArticles({ dataset: 'does-not-exist' })).toEqual([]);
    expect(listArticles({ dataset: 'toronto-open-data-building-permits-active-permits' })).toEqual(
        listArticles({ dataset: 'ckan-toronto-open-data-dataset-108c2bd1-6945-46f6-af92-02f5658ee7f7' }));
    const snapshots = require('../services/seoSnapshot');
    for (const html of [snapshots.datasetSnapshot({ id: dataset }, []), snapshots.resourceSnapshot({ id: 'r', dataset_id: dataset })]) {
        expect(html).toContain(en.path);
        expect(html).not.toContain(download.path);
    }
});

test('relates guides by place first, then by topic, in both languages', async () => {
    const permits = listArticles({ place: 'calgary-ab' }).find(article => article.id === 'calgary-building-permits-map');
    const related = relatedArticles(permits);
    expect(related.map(article => article.id)).toEqual(['calgary-flood-map', 'calgary-traffic-volumes', 'calgary-ward-map']);
    expect(related.every(article => article.lang === 'en')).toBe(true);
    const toronto = listArticles({ lang: 'fr', place: 'toronto-on' }).find(article => article.id === 'toronto-business-licences');
    expect(relatedArticles(toronto).map(article => article.id)).toEqual(['toronto-ward-map', 'toronto-building-permits']);
    const wards = listArticles().find(article => article.id === 'ontario-ward-maps');
    expect(relatedArticles(wards).map(article => article.id)).toEqual(['toronto-ward-map', 'calgary-ward-map', 'uxbridge-ward-boundaries']);
    const corporations = listArticles().find(article => article.id === 'federal-corporations-search');
    expect(relatedArticles(corporations)).toEqual([]);
    const html = (await resolvePage(permits.path)).body;
    expect(html).toContain('<section aria-label="Related guides"');
    expect(html).toContain('href="/blog/calgary-flood-map"');
    expect(html).toContain('href="/?place=calgary-ab"');
    expect((await resolvePage(corporations.path)).body).not.toContain('Related guides');
});

test('the pictures a guide names in its structured data exist at the size it states', () => {
    // A PNG states its width and height in the first chunk, as two big-endian integers after the signature.
    const { resolveBlogPage } = require('../services/blogPresentation');
    const size = name => {
        const header = fs.readFileSync(path.join(__dirname, '../../client/public', name)).subarray(0, 24);
        expect(header.subarray(1, 4).toString()).toBe('PNG');
        return { width: header.readUInt32BE(16), height: header.readUInt32BE(20) };
    };
    const posting = resolveBlogPage(listArticles()[0].path).meta.jsonLd.find(item => item['@type'] === 'BlogPosting');
    const file = url => '/' + url.split('/').pop();
    expect(size(file(posting.image.url))).toEqual({ width: posting.image.width, height: posting.image.height });
    expect(size(file(posting.publisher.logo.url))).toEqual({ width: posting.publisher.logo.width, height: posting.publisher.logo.height });
});
