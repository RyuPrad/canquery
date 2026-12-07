const seo = require('./seoMeta');
const { collapse } = require('./catalogText');
const { listArticles } = require('./blogContent');

// Guides about a dataset in both languages; the French edition is labelled.
const datasetGuides = dataset => ['en', 'fr'].flatMap(lang => listArticles({ lang, dataset })
    .map(article => ({ path: article.path, label: article.title, detail: lang === 'fr' ? '(français)' : '' })));
const { classifyResource } = require('./resourceCapabilities');
const catalogFacts = require('./catalogFacts');
const { datasetPresentation, resourcePresentation } = require('./catalogPresentation');
const { hostedRoute, pageOverride } = require('../extensions');
const { adsenseClient } = require('./adsense');
const { renderSampleTable } = require('./rowSamples');
const { renderDataSummary } = require('./dataSummaryHtml');

const { PAGE_SIZE, pagePath } = require('./catalogPagination');
const { hubAvailable } = require('../utils/hubAvailability');
const { hubSections } = require('../utils/datasetHubs');
const oas = require('../utils/oasLabels');
const { toAbsoluteUrl } = require('../utils/resolveUrl');
const MAX_LINKS = 12;
const MAX_SUMMARY = 1200;

// Text shown as published (LMIA employer names, addresses and occupation titles):
// never read as Markdown or HTML, so "1. Choice Farms Ltd" keeps its number and
// "Café <Ouest> Ltée" its brackets. It is escaped like everything else.
class Verbatim {
    constructor(value, exact = false) {
        this.value = String(value == null ? '' : value);
        this.exact = exact;
    }
    toString() { return this.value; }
}
const verbatim = value => new Verbatim(value);
// Text of the site's own that is already as it must be printed, such as a formatted
// amount: its no-break spaces stay ("1 138,90 $" must not break or lose them).
const exact = value => new Verbatim(value, true);
const readable = value => (value instanceof Verbatim ? (value.exact ? value.value.trim() : collapse(value.value)) : seo.plainText(value));

function text(value) {
    return seo.escapeHtml(readable(value));
}

function pathLink(path, label) {
    const cleanLabel = readable(label);
    if (!path || !cleanLabel) return '';
    return '<a href="' + seo.escapeHtml(path) + '">' + seo.escapeHtml(cleanLabel) + '</a>';
}

// A publisher file URL made absolute and checked: http(s) only, no credentials.
function safeHttpUrl(value) {
    try {
        const url = new URL(toAbsoluteUrl(value));
        return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : '';
    } catch { return ''; }
}

// Every snapshot opens with links to the site's sections, so a crawler that
// never runs the application still reaches the hubs and both guide indexes.
const SECTION_LINKS = [
    ['/datasets', 'Datasets'], ['/places', 'Places'], ['/organizations', 'Organizations'], ['/portals', 'Portals'],
    ['/insights', 'Insights'],
    ['/blog', 'Data guides'], ['/fr/blog', 'Guides des données'], ['/docs', 'API docs'], ['/about', 'About']
];
// A dataset hub joins them, after Insights, only while it has data to show.
function sectionLinks() {
    if (!hubAvailable('oas')) return SECTION_LINKS;
    const hubs = [[oas.oasPath('en'), oas.copy('en').hub], [oas.oasPath('fr'), oas.copy('fr').hub]];
    const after = SECTION_LINKS.findIndex(([path]) => path === '/insights') + 1;
    return [...SECTION_LINKS.slice(0, after), ...hubs, ...SECTION_LINKS.slice(after)];
}
function sectionNav() {
    return '<nav aria-label="CanQuery sections" data-cq-sections="true"><ul>' +
        sectionLinks().map(([path, label]) => '<li>' + pathLink(path, label) + '</li>').join('') + '</ul></nav>';
}

function breadcrumb(items, label = 'Breadcrumb') {
    const entries = (items || []).filter(item => item && item.label);
    if (!entries.length) return '';
    return '<nav aria-label="' + seo.escapeHtml(label) + '"><ol>' + entries.map((item, index) => {
        const content = item.path && index < entries.length - 1
            ? pathLink(item.path, item.label)
            : '<span aria-current="page">' + text(item.label) + '</span>';
        return '<li>' + content + '</li>';
    }).join('') + '</ol></nav>';
}

function factList(facts) {
    const entries = (facts || []).filter(fact => fact && fact.value !== null && fact.value !== undefined && fact.value !== '');
    if (!entries.length) return '';
    return '<dl>' + entries.map(fact => '<div><dt>' + text(fact.label) + '</dt><dd>' + text(fact.value) +
        '</dd></div>').join('') + '</dl>';
}

// `extra` is a second, independent link on the same line (a file's direct
// download beside its page), so the file stays reachable from an indexed page.
function linkList(title, links, limit = MAX_LINKS) {
    const entries = (links || []).filter(link => link && link.path && link.label).slice(0, limit);
    if (!entries.length) return '';
    return '<section><h2>' + text(title) + '</h2><ul>' + entries.map(link =>
        '<li>' + pathLink(link.path, link.label) + (link.detail ? ' <span>' + text(link.detail) + '</span>' : '') +
        (link.extra && link.extra.path && link.extra.label ? ' · ' + pathLink(link.extra.path, link.extra.label) : '') + '</li>'
    ).join('') + '</ul></section>';
}

function paginationLinks(pagination) {
    if (!pagination || (pagination.page === 1 && !pagination.hasMore)) return '';
    const { page, path, hasMore } = pagination;
    return '<nav aria-label="Catalogue pages">' +
        (page > 1 ? pathLink(pagePath(path, page - 1), 'Previous') + ' ' + pathLink(path, '1') + ' ' : '') +
        '<span aria-current="page">Page ' + page + '</span>' +
        (hasMore ? ' ' + pathLink(pagePath(path, page + 1), String(page + 1)) + ' ' + pathLink(pagePath(path, page + 1), 'Next') : '') + '</nav>';
}

// `lead` is CanQuery's own paragraph about the record (facts and what a visitor
// can do here); the publisher's text follows it as `summary`. Later pages of a
// paginated list name their page in the heading so no two pages read alike.
// `sections` are extra link lists placed before the main list (a hub's
// publishers, portals and tables); `relatedTitle` names the related list.
// `labels` gives the fixed headings in another language (a French page).
function shell({ breadcrumbs, title, lead = '', summary, facts, linksTitle, links, linksLimit, sections = [],
    relatedTitle = 'Related open data', relatedLinks, overviewHtml = '', sources = [], guides = [], pagination, labels = {} }) {
    const heading = pagination && pagination.page > 1 ? title + ' (page ' + pagination.page + ')' : title;
    return '<main class="cq-seo-snapshot max-w-5xl mx-auto px-4 py-8" data-cq-seo-snapshot="true">' + sectionNav() +
        breadcrumb(breadcrumbs, labels.breadcrumb) + '<article><h1>' + text(heading) + '</h1>' +
        (lead ? '<p data-cq-lead="true">' + text(lead) + '</p>' : '') +
        (summary ? '<p>' + text(seo.truncate(summary, MAX_SUMMARY)) + '</p>' : '') +
        factList(facts) + overviewHtml +
        sections.map(section => linkList(section.title, section.links, section.limit || MAX_LINKS)).join('') +
        linkList(labels.sources || 'Official sources and licences', sources) +
        linkList(linksTitle, links, linksLimit || (pagination ? PAGE_SIZE : MAX_LINKS)) + paginationLinks(pagination) +
        linkList(relatedTitle, relatedLinks) + linkList(labels.guides || 'Data guides', guides) + '</article></main>';
}

function sourceLinks(row) {
    const links = [];
    for (const source of Array.isArray(row.provenance_sources) ? row.provenance_sources : []) {
        for (const [url, label] of [
            [source.landing_url || source.homepage_url, source.name_en || source.name_fr || 'Official source'],
            [source.license_url, source.license_title_en || source.license_title_fr || 'Licence']
        ]) {
            try {
                const parsed = new URL(url);
                if (['https:', 'http:'].includes(parsed.protocol) && !parsed.username && !parsed.password && !links.some(link => link.path === parsed.href)) {
                    links.push({ path: parsed.href, label });
                }
            } catch { /* Missing and invalid source URLs are omitted. */ }
        }
    }
    return links;
}

// `fields: false` leaves the field list to the page's summary, which lists the columns already.
function overviewSnapshot(presentation, dataset = false, { fields: listFields = true } = {}) {
    const capabilities = presentation.capabilities;
    const actions = dataset ? [
        capabilities.ready && capabilities.ready + ' queryable resources',
        capabilities.loadable && capabilities.loadable + ' loadable resources',
        capabilities.mapped && capabilities.mapped + ' mapped resources'
    ].filter(Boolean) : [
        capabilities.table === 'ready' && 'Query table', capabilities.table === 'loadable' && 'Explore table (prepared automatically)',
        capabilities.map && 'Explore map', capabilities.download && 'Access original file'
    ].filter(Boolean);
    const fields = presentation.fields;
    const table = listFields && fields.total ? '<h3>Available fields (' + fields.items.length + '/' + fields.total + ')</h3><p>' +
        (fields.source === 'map' ? 'Fields from the recorded map schema.' : 'Fields from the loaded table schema.') +
        '</p><div class="overflow-x-auto"><table><thead><tr><th scope="col">Field</th><th scope="col">Recorded type</th></tr></thead><tbody>' +
        fields.items.map(field => '<tr><th scope="row">' + text(field.name) + '</th><td>' + text(field.type || 'Not recorded') + '</td></tr>').join('') +
        '</tbody></table></div>' : '';
    return '<section data-cq-overview><h2>Data overview</h2>' + factList([
        { label: 'Formats', value: presentation.formats.join(', ') },
        { label: 'File languages', value: presentation.languages.map(code => code === 'fr' ? 'French' : 'English').join(', ') },
        { label: 'Available actions', value: actions.join(' · ') }
    ]) + table + '</section>';
}

// CanQuery's own paragraph about a dataset: what it holds and what a visitor
// can do with it here, built only from catalogue facts.
function datasetLead(info) {
    const title = info.title || 'This dataset';
    const files = info.fileCount
        ? ' with ' + catalogFacts.formatCount(info.fileCount) + ' ' + catalogFacts.plural(info.fileCount, 'file') +
            (info.formats.length ? ' (' + info.formats.slice(0, 5).join(', ') + ')' : '')
        : '';
    const intro = title + ' is an open dataset' + (info.publisher ? ' from ' + info.publisher : '') + files +
        (info.updatedDate ? '; catalogue record updated ' + info.updatedDate : '') + '.';
    const actions = [];
    if (info.queryable) actions.push('preview ' + (info.queryable === 1 ? 'its live table' : catalogFacts.formatCount(info.queryable) + ' live tables'));
    if (info.loadable) actions.push('open ' + (info.loadable === 1 ? 'its CSV or Excel file as a table' : catalogFacts.formatCount(info.loadable) + ' CSV or Excel files as tables'));
    if (info.queryable || info.loadable) actions.push('filter, chart and export up to 10,000 rows as CSV');
    if (info.mapped) actions.push('explore ' + (info.mapped === 1 ? 'its interactive map' : catalogFacts.formatCount(info.mapped) + ' interactive maps'));
    actions.push(info.fileCount ? 'follow the original downloads' : 'read the publisher metadata and licence');
    return intro + ' On CanQuery you can ' + catalogFacts.joinList(actions) + '.' +
        (info.bilingual ? ' Files are available in English and French.' : '');
}

// `summary` is what the dataset's first indexable table holds (services/dataSummaries.js), on the first page.
function datasetSnapshot(dataset, resources, pagination, { summary = null } = {}) {
    const presentation = datasetPresentation(dataset, resources);
    const info = catalogFacts.datasetFacts(dataset, resources);
    const title = seo.plainText(dataset.title_en) || seo.plainText(dataset.title_fr) || dataset.name || dataset.id;
    const organization = seo.plainText(dataset.org_title_en) || seo.plainText(dataset.org_title_fr);
    const links = (pagination?.items || (resources || []).slice(0, MAX_LINKS)).map(resource => {
        const capability = classifyResource(resource).capability;
        // A download-only file's own page offers nothing but its download, so
        // the download is offered here too, one click nearer.
        const download = capability === 'file-only' ? safeHttpUrl(resource.url) : '';
        return {
            path: '/resources/' + encodeURIComponent(resource.id),
            label: resourcePresentation({ ...resource, dataset_title_en: dataset.title_en, dataset_title_fr: dataset.title_fr }).title.en,
            detail: resource.format || catalogFacts.accessLabel(capability, { mapped: catalogFacts.isMapped(resource) }),
            ...(download ? { extra: { path: download, label: 'Download ' + (seo.plainText(resource.format) || 'file') } } : {})
        };
    });
    const placeLinks = (Array.isArray(dataset.places) ? dataset.places : []).map(place => ({
        path: '/places/' + encodeURIComponent(place.slug || place.id),
        label: seo.plainText(place.name_en) || seo.plainText(place.name_fr) || place.slug
    }));
    const organizationLinks = organization && dataset.org_name ? [{
        path: '/organizations/' + encodeURIComponent(dataset.org_name),
        label: organization
    }] : [];
    return shell({
        pagination,
        breadcrumbs: [{ label: 'Datasets', path: '/datasets' }, { label: title }],
        title,
        lead: datasetLead(info),
        summary: presentation.summary.en,
        overviewHtml: overviewSnapshot(presentation, true) + (pagination && pagination.page > 1 ? '' : renderDataSummary(summary, { dataset: true })),
        sources: sourceLinks(dataset),
        guides: dataset.id || dataset.name ? datasetGuides(dataset.id || dataset.name) : [],
        sections: hubSections(dataset.id),
        facts: [
            organization ? {
                label: 'Publisher',
                value: organization
            } : null,
            { label: 'Resources', value: (resources || []).length },
            dataset.metadata_modified ? {
                label: 'Catalogue metadata updated',
                value: new Date(dataset.metadata_modified).toLocaleDateString('en-CA')
            } : null
        ],
        linksTitle: 'Resources',
        links,
        relatedLinks: organizationLinks.concat(placeLinks)
    });
}

function originalFileLink(resource) {
    const url = safeHttpUrl(resource.url);
    return url ? '<p>' + pathLink(url, 'Access original file') + '</p>' : '';
}

// `sample` is the first rows of the resource's table (services/rowSamples.js),
// for crawlers that do not run the application; `summary` what CanQuery knows
// of the table (services/dataSummaries.js).
function resourceSnapshot(resource, { sample = null, summary = null } = {}) {
    const presentation = resourcePresentation(resource);
    const name = presentation.title.en;
    const datasetName = seo.plainText(resource.dataset_title_en) || seo.plainText(resource.dataset_title_fr) || resource.dataset_name || resource.dataset_id;
    const datasetSlug = resource.dataset_name || resource.dataset_id;
    const organization = seo.plainText(resource.org_title_en) || seo.plainText(resource.org_title_fr);
    const capability = classifyResource(resource).capability;
    const info = catalogFacts.resourceFacts(resource);
    // A live table's size comes from its summary: the catalogue records only a prepared copy's.
    const table = summary && summary.table;
    const rows = info.rows != null ? info.rows : table && table.origin === 'datastore' ? table.rows : null;
    const fields = info.fields != null ? info.fields : table && table.origin === 'datastore' ? table.columns_total : null;
    const links = [];
    if (organization && resource.org_name) {
        links.push({ path: '/organizations/' + encodeURIComponent(resource.org_name), label: organization });
    }
    for (const place of Array.isArray(resource.places) ? resource.places : []) {
        links.push({
            path: '/places/' + encodeURIComponent(place.slug || place.id),
            label: seo.plainText(place.name_en) || seo.plainText(place.name_fr) || place.slug
        });
    }
    return shell({
        breadcrumbs: [
            { label: 'Datasets', path: '/datasets' },
            { label: datasetName, path: '/datasets/' + encodeURIComponent(datasetSlug) },
            { label: name }
        ],
        title: name,
        summary: presentation.summary.en,
        overviewHtml: (presentation.context.en ? '<p>' + text(presentation.context.en) + '</p>' : '') +
            originalFileLink(resource) + overviewSnapshot(presentation, false, { fields: !(table && table.columns.length) }) +
            renderDataSummary(summary) + renderSampleTable(sample),
        sources: sourceLinks(resource),
        guides: resource.dataset_id || resource.dataset_name ? datasetGuides(resource.dataset_id || resource.dataset_name) : [],
        sections: hubSections(resource.dataset_id),
        facts: [
            { label: 'Format', value: resource.format || 'File' },
            { label: 'Access', value: catalogFacts.accessLabel(capability, { mapped: info.mapped }) },
            rows != null ? { label: 'Rows', value: catalogFacts.formatCount(rows) } : null,
            fields != null ? { label: 'Fields', value: catalogFacts.formatCount(fields) } : null,
            resource.size_bytes ? { label: 'Size', value: Number(resource.size_bytes).toLocaleString('en-CA') + ' bytes' } : null,
            resource.last_modified ? { label: 'Publisher-reported update', value: new Date(resource.last_modified).toLocaleDateString('en-CA') } : null
        ],
        linksTitle: 'Related open data',
        links
    });
}

const placeLabel = row => seo.plainText(row.name_en) || seo.plainText(row.name_fr) || row.slug || row.id;
const placeLink = row => ({ path: '/places/' + encodeURIComponent(row.slug || row.id), label: placeLabel(row),
    detail: catalogFacts.formatCount(row.dataset_count || 0) + ' datasets' });
const resourceLabel = row => seo.plainText(row.name_en) || seo.plainText(row.name_fr) ||
    seo.plainText(row.dataset_title_en) || seo.plainText(row.dataset_title_fr) || row.resource_id;

// The province or territory a place belongs to, from its ancestry.
function provinceOf(place) {
    const ancestor = (Array.isArray(place.ancestors) ? place.ancestors : [])
        .find(row => row && row.id !== place.id && ['province', 'territory'].includes(row.kind));
    return ancestor || null;
}

// CanQuery's own paragraph about a place: what it holds, by level and access,
// from how many publishers, and what the page offers below.
function placeLead({ name, type, province, count, maps, liveTables, levels, publishers }) {
    const where = [type, province].filter(Boolean).join(', ');
    const intro = name + (where ? ' (' + where + ')' : '') + ' has ' + catalogFacts.formatCount(count) + ' open ' +
        catalogFacts.plural(count, 'dataset') + ' on CanQuery' +
        (levels.length ? ': ' + catalogFacts.joinList(levels.map(([level, n]) => catalogFacts.formatCount(n) + ' ' + level)) : '') + '.';
    const access = [
        maps ? catalogFacts.formatCount(maps) + ' ' + catalogFacts.plural(maps, 'has', 'have') + ' an interactive map' : '',
        liveTables ? catalogFacts.formatCount(liveTables) + ' ' + catalogFacts.plural(liveTables, 'has', 'have') + ' a live table you can filter, chart and export' : ''
    ].filter(Boolean);
    const sentence = access.length ? ' ' + catalogFacts.joinList(access).replace(/^./, c => c.toUpperCase()) + '.' : '';
    const from = publishers ? ' They come from ' + catalogFacts.formatCount(publishers) + ' ' + catalogFacts.plural(publishers, 'publisher') + '.' : '';
    return intro + sentence + from + ' Below: the publishers and official portals, the most used and recently prepared tables, ' +
        'the datasets with maps, every dataset, the guides and nearby places.';
}

// The place page is the "<place> open data" landing page: the hub's optional
// sections appear on page one; later pages carry the dataset list only.
function placeSnapshot(place, datasets, pagination, hub = null) {
    const name = placeLabel(place);
    const type = seo.plainText(place.type_en) || seo.plainText(place.type_fr);
    const ancestors = (Array.isArray(place.ancestors) ? place.ancestors : []).filter(ancestor => ancestor.id !== place.id);
    const province = provinceOf(place);
    const slug = place.slug || place.id;
    const datasetLinks = (datasets || []).map(dataset => ({
        path: '/datasets/' + encodeURIComponent(dataset.name || dataset.id),
        label: seo.plainText(dataset.title_en) || seo.plainText(dataset.title_fr) || dataset.name || dataset.id
    }));
    const count = Number(place.dataset_count) || 0;
    const maps = Number(place.mappable_dataset_count) || 0;
    const facets = hub && hub.facets ? hub.facets : null;
    const liveTables = seo.facetCount(facets, 'access', 'queryable');
    const levels = ['municipal', 'provincial', 'federal'].map(level => [level, seo.facetCount(facets, 'level', level)]).filter(([, n]) => n > 0);
    const organizations = hub ? hub.organizations : [];
    const publishers = facets && Array.isArray(facets.facets.organization) && facets.facets.organization.length
        ? facets.facets.organization.length : organizations.length;
    const firstPage = !pagination || pagination.page === 1;
    const sections = [];
    if (hub && firstPage) {
        if (organizations.length) sections.push({ title: 'Publishers', links: organizations.map(row => ({
            path: '/organizations/' + encodeURIComponent(row.name),
            label: seo.plainText(row.title_en) || seo.plainText(row.title_fr) || row.name,
            detail: catalogFacts.formatCount(row.dataset_count || 0) + ' datasets'
        })) });
        const portals = hub.sources.map(row => {
            const url = safeHttpUrl(row.homepage_url);
            return url ? { path: url, label: seo.plainText(row.name_en) || seo.plainText(row.name_fr) || row.id,
                detail: catalogFacts.formatCount(row.authoritative_dataset_count || row.dataset_count || 0) + ' datasets' } : null;
        }).filter(Boolean);
        if (portals.length) sections.push({ title: 'Official portals', links: portals });
        if (hub.popular.length) sections.push({ title: 'Popular tables', links: hub.popular.map(row => ({
            path: '/resources/' + encodeURIComponent(row.resource_id), label: resourceLabel(row),
            detail: catalogFacts.formatCount(row.hits || 0) + ' ' + catalogFacts.plural(Number(row.hits) || 0, 'query', 'queries') + ' this week'
        })) });
        if (hub.recent.length) sections.push({ title: 'Recently loaded tables', links: hub.recent.map(row => ({
            path: '/resources/' + encodeURIComponent(row.resource_id), label: resourceLabel(row), detail: row.format || ''
        })) });
        const mapped = (datasets || []).filter(dataset => Number(dataset.mappable_count) > 0).slice(0, 6);
        if (mapped.length) sections.push({ title: 'Datasets with maps', links: mapped.map(dataset => ({
            path: dataset.preview_map_id
                ? '/resources/' + encodeURIComponent(dataset.preview_map_id) + '?view=map'
                : '/datasets/' + encodeURIComponent(dataset.name || dataset.id),
            label: seo.plainText(dataset.title_en) || seo.plainText(dataset.title_fr) || dataset.name || dataset.id
        })) });
    }
    const nearby = [
        province ? { ...placeLink(province), detail: 'Province' + (province.kind === 'territory' ? ' or territory' : '') } : null,
        ...(Array.isArray(place.children) ? place.children : []).map(placeLink),
        ...(hub && firstPage ? hub.siblings : []).map(placeLink)
    ].filter(Boolean);
    const guides = ['en', 'fr'].flatMap(lang => listArticles({ lang, place: slug })
        .map(article => ({ path: article.path, label: article.title, detail: lang === 'fr' ? '(français)' : '' })));
    return shell({
        pagination,
        breadcrumbs: [{ label: 'Places', path: '/places' }, ...ancestors.map(ancestor => ({
            label: placeLabel(ancestor), path: '/places/' + encodeURIComponent(ancestor.slug || ancestor.id) })), { label: name }],
        title: name + ' open data',
        lead: placeLead({ name, type, province: province ? placeLabel(province) : '', count, maps, liveTables, levels, publishers }),
        facts: [
            { label: 'Datasets', value: count },
            { label: 'Direct datasets', value: Number(place.direct_dataset_count) || 0 },
            { label: 'With maps', value: maps },
            liveTables ? { label: 'With live tables', value: liveTables } : null,
            publishers ? { label: 'Publishers', value: publishers } : null,
            place.last_modified ? { label: 'Last catalogue update', value: catalogFacts.isoDate(place.last_modified) } : null
        ],
        sections,
        linksTitle: 'Datasets',
        links: datasetLinks,
        relatedTitle: 'Nearby places',
        relatedLinks: nearby,
        guides
    });
}

function organizationSnapshot(organization, datasets, pagination) {
    const name = seo.plainText(organization.title_en) || seo.plainText(organization.title_fr) || organization.name;
    const links = (datasets || []).map(dataset => ({
        path: '/datasets/' + encodeURIComponent(dataset.name || dataset.id),
        label: seo.plainText(dataset.title_en) || seo.plainText(dataset.title_fr) || dataset.name || dataset.id
    }));
    const relatedLinks = [];
    if (organization.place_id) {
        const placeName = seo.plainText(organization.place_name_en) || seo.plainText(organization.place_name_fr) || organization.place_slug;
        relatedLinks.push({
            path: '/places/' + encodeURIComponent(organization.place_slug || organization.place_id),
            label: placeName + ' open data'
        });
    }
    const total = Number(organization.dataset_count) || 0;
    return shell({
        pagination,
        breadcrumbs: [{ label: 'Organizations', path: '/organizations' }, { label: name }],
        title: name + ' open data',
        lead: seo.organizationMeta(organization, datasets).description,
        facts: [
            { label: 'Datasets', value: total },
            { label: 'Queryable datasets', value: Number(organization.queryable_dataset_count) || 0 },
            { label: 'Mappable datasets', value: Number(organization.mappable_dataset_count) || 0 }
        ],
        linksTitle: 'Datasets',
        links,
        relatedTitle: 'Part of',
        relatedLinks
    });
}

const STATIC_COPY = {
    home: {
        title: 'Search Canadian open data',
        summary: seo.DEFAULT_DESC,
        links: [
            { path: '/datasets', label: 'Browse all datasets' },
            { path: '/places', label: 'Browse open data by place' },
            { path: '/blog', label: 'Read data guides' },
            { path: '/organizations', label: 'Browse publishing organizations' },
            { path: '/insights', label: 'Explore popular dataset insights' },
            { path: '/docs', label: 'Use the CanQuery API' }
        ]
    },
    datasets: {
        title: 'Browse all Canadian datasets',
        summary: 'Browse the complete CanQuery catalogue, including downloadable files, live tables and maps.'
    },
    insights: {
        title: 'Top downloaded Canadian datasets',
        summary: 'Explore live charts built from the most-downloaded datasets in the CanQuery catalogue.',
        links: [{ path: '/', label: 'Search all datasets' }]
    },
    organizations: {
        title: 'Organizations publishing Canadian open data',
        summary: 'Browse public-sector organizations and the datasets they publish through CanQuery.'
    },
    places: {
        title: 'Canadian open data by place',
        summary: 'Browse open datasets for provinces, territories, regions and municipalities across Canada.'
    },
    docs: {
        title: 'CanQuery API documentation',
        summary: 'Build your first Canadian public-data integration with working examples, resource capabilities, typed endpoint reference and practical guidance for limits, pagination and retries.',
        links: [{ path: '/', label: 'Search the catalogue' }]
    },
    privacy: {
        title: 'Privacy and analytics',
        summary: 'Learn about CanQuery product analytics, browser opt-outs, account data, hosting and security processing, and encrypted recovery backups.',
        links: [{ path: '/', label: 'Return to CanQuery' }]
    },
    faq: {
        title: 'Frequently asked questions',
        summary: 'A few useful answers about finding data and preparing tables.',
        links: [
            { path: '/docs', label: 'Read the API documentation' },
            { path: '/privacy', label: 'Privacy and your data' }
        ]
    },
    about: {
        title: 'About CanQuery',
        summary: 'Canadian public data is published across many portals. CanQuery brings those catalogues together so you can search by place or topic, find the original source and work with supported data in one place.',
        links: [
            { path: '/datasets', label: 'Browse the catalogue' },
            { path: '/faq', label: 'Read the FAQ' }
        ]
    }
};

function homeExplanation() {
    const steps = [
        { title: 'Search government datasets',
            summary: 'Find Canadian government datasets by place, topic, publisher and format.' },
        { title: 'Choose a download, table or map',
            summary: 'Download original files, prepare eligible CSV and Excel files as tables, or explore supported maps.' },
        { title: 'Filter, export or use the API',
            summary: 'Filter and sort supported tables, export up to 10,000 rows as CSV, or query data with CanQuery’s free API.' }
    ];
    return '<section><h2>How CanQuery works</h2><ol>' + steps.map(step =>
        '<li><h3>' + text(step.title) + '</h3><p>' + text(step.summary) + '</p></li>'
    ).join('') + '</ol></section>';
}

const ADVERTISING_EXPLANATION = Object.freeze({
    title: 'Advertising',
    summary: 'Public pages show ads from Google AdSense. Third-party vendors, including Google, use cookies to serve ads based on your prior visits to this website or other websites. Google’s use of advertising cookies enables it and its partners to serve ads to you based on your visits to this site and other sites on the Internet. You can opt out of personalized advertising in Google’s Ads Settings (https://www.google.com/settings/ads) or opt out of some third-party vendors’ use of cookies for personalized advertising at www.aboutads.info. Do Not Track and Global Privacy Control turn off CanQuery’s analytics but not Google’s ad code. Account and sign-in pages carry no ads.'
});

function privacyExplanation() {
    const sections = [
        { title: 'Product analytics and browser controls',
            summary: 'CanQuery uses cookie-free, self-hosted product analytics. Product analytics do not store raw network addresses. Do Not Track and Global Privacy Control prevent the analytics tracker and heatmap recorder from loading. Account and password pages do not load analytics.' },
        { title: 'Hosting, delivery and security',
            summary: 'CanQuery’s hosting provider and Cloudflare process request information, including network addresses, requested URLs and query parameters, and HTTP headers, to deliver and protect the service. Cloudflare provides the content delivery network and request protection. Browser analytics opt-outs do not prevent this necessary request processing. The product analytics limits above do not describe provider security logs or their retention.' },
        { title: 'Recovery backups',
            summary: 'Encrypted recovery copies of the application and analytics databases and required configuration are stored in private Cloudflare R2 storage. These copies include account and usage records retained by CanQuery. Backup access is restricted, and decryption keys are kept separately from the uploaded copies. Data removed from the live service may remain in a retained backup until that copy expires; backup retention is managed separately from live-service retention.' }
    ];
    // Only a deployment that runs Google AdSense (ADSENSE_CLIENT) discloses it.
    if (adsenseClient()) sections.splice(1, 0, ADVERTISING_EXPLANATION);
    return sections.map(section => '<section><h2>' + text(section.title) + '</h2><p>' + text(section.summary) + '</p></section>').join('');
}

function supportExplanation() {
    return '<section id="support"><h2>Contact support</h2>' +
        '<p>Have a question, found a bug or need account help? Email us at: ' +
        pathLink('mailto:support@canquery.com', 'support@canquery.com') + '</p>' +
        '<p>For a technical issue, include the page or resource URL, what you were trying to do and the error message. If available, include the time, HTTP status and X-Request-Id. Leave out API keys, passwords and sensitive query contents.</p>' +
        '<p>For the first few customers, the founder can help by email with one existing supported resource and one working query. Custom integrations need a separate scope.</p></section>';
}

function aboutExplanation() {
    const sections = [
        { title: 'What is CanQuery?', paragraphs: [
            'CanQuery is a free search engine for Canadian open data. It brings together datasets from federal, provincial, territorial and municipal publishers so you can find them by place or topic, explore supported files as live tables, charts and maps, and follow each one back to its official source.'
        ] },
        { title: 'Find the data. Keep the context.', paragraphs: [
            'CanQuery is for anyone exploring Canadian public data, from curious residents to researchers and developers building reports or dashboards. The website and API help you discover datasets without losing sight of who published them or what they cover.'
        ] },
        { title: 'From public sources to useful tools', paragraphs: [
            'CanQuery mirrors catalogue metadata from Canadian federal, municipal, regional and territorial publishers. You can follow original download links, query supported live tables, prepare eligible CSV and Excel files, and explore supported maps. Availability depends on the resource and its publisher.',
            'Each dataset keeps its publisher, source links and applicable licence. Field meanings and coverage remain publisher-specific. Check the original source and attribution requirements when using the data.'
        ] },
        // The sections with an id are the ones other pages and the structured
        // data point to: guides link their byline to #guides.
        { id: 'data-sources', title: 'Where the data comes from and how often it is refreshed', paragraphs: [
            'Every record comes from an official open-data portal: the Government of Canada’s, which also carries records from provincial and territorial governments, and municipal, regional and territorial portals. A record from a municipal, regional or territorial portal is listed only when it is published under a recognized open licence. Each dataset page links to its publisher, its source portal and the applicable licence.',
            'On canquery.com the federal catalogue is checked for changes every 30 minutes and read in full once a day, and the other portals are read once a day. A table hosted by its source portal is read from that portal when you open it, and answers are kept for up to five minutes. A table prepared from a CSV or Excel file is a copy of that file, and the table says when the copy was made.'
        ], links: pathLink('/portals', 'See every open data portal CanQuery mirrors') },
        { id: 'guides', title: 'How guides are written and checked', paragraphs: [
            'Each guide starts from one task and one dataset in the catalogue. Before a guide is published, the publisher, the source’s own description and the steps the guide describes are checked against the official source, and the guide links to it.',
            'Every guide shows three dates: when it was published, when the article last changed in substance, and when its data links and steps were last checked. Guides say what the data covers and where it stops, and they draw no conclusions about real-world changes from catalogue dates. When a source no longer supports the task a guide describes, the guide is updated or withdrawn. Guides are published in English and French.'
        ], links: pathLink('/blog', 'Data guides') + ' · ' + pathLink('/fr/blog', 'Guides des données') },
        { id: 'who', title: 'Who runs CanQuery', paragraphs: [
            'CanQuery is an independent project and is not affiliated with the Government of Canada. It is built by @RyuPrad, and its source code is available under the MIT licence. The software licence is separate from the licences that apply to the published data.'
        ], links: pathLink('https://github.com/RyuPrad', 'Meet the creator on GitHub') + ' · ' +
            pathLink('https://github.com/RyuPrad/canquery', 'Explore the source code') },
        { id: 'corrections', title: 'Corrections', paragraphs: [
            'Found a mistake in a guide or on a page? Email support@canquery.com with the page address and what is wrong: it will be checked against the official source and corrected. An error in the data itself can only be corrected by its publisher, and every dataset page links to the official source.'
        ], links: pathLink('mailto:support@canquery.com', 'support@canquery.com') }
    ];
    return sections.map(section => '<section' + (section.id ? ' id="' + section.id + '"' : '') + '><h2>' + text(section.title) + '</h2>' +
        section.paragraphs.map(paragraph => '<p>' + text(paragraph) + '</p>').join('') +
        (section.links ? '<p>' + section.links + '</p>' : '') + '</section>').join('') + supportExplanation();
}

// hosted adds questions and groups for a deployment with developer accounts.
function faqExplanation(hosted = {}) {
    const groups = [
        { id: 'getting-started', title: 'Getting started', questions: [
            { question: 'What can I do with CanQuery?',
                answer: 'Search Canadian public-data catalogues by topic, place, publisher or format. Follow original downloads, explore supported tables and maps, or use the developer API in your own tools. A catalogue listing does not guarantee that every file is available or can be queried.' },
            { question: 'Where does the data come from, and can I reuse it?',
                answer: 'The data comes from public-sector publishers, including federal, municipal, regional and territorial sources. Dataset pages link to the publisher, source portal and applicable licence. Check that licence and its attribution requirements before reusing the data; different datasets can have different terms.' }
        ] },
        { id: 'working-with-data', title: 'Working with data', questions: [
            { question: 'Why do some resources only offer a download?',
                answer: 'Table and map support depend on the resource. Supported live tables can be queried directly, while eligible CSV and Excel files can be prepared for querying. Other formats, oversized files or unavailable publisher downloads may remain download-only. A resource can support a map without supporting a table.' },
            { question: 'What happens when a file is being prepared?',
                answer: 'When you open an eligible resource in Table or Chart, CanQuery may download the file and prepare a queryable copy. Visitors share existing preparation work. File, row, column and storage limits apply. Opening catalogue pages or Map does not start table preparation.' },
            { question: 'How fresh is a prepared table?',
                answer: 'A prepared table is a snapshot, not a continuously updated feed. CanQuery can refresh an eligible copy on a later visit when tracked source metadata changes. Publisher modification and preparation times are different. Copies may expire after inactivity or be evicted, so check the displayed dates and original source before relying on the data.' },
            { question: 'Can I download the complete dataset?',
                answer: 'Use the original publisher download when you need the source file. CanQuery CSV exports are bounded to at most 10,000 rows and can be subject to a lower installed limit. Filters and aggregation affect the export. An export is not a guarantee of a complete historical dataset.' }
        ] },
        ...(hosted.groups || [])
    ].map(group => {
        const extra = hosted.insert?.[group.id];
        if (!extra) return group;
        const questions = [...group.questions];
        questions.splice(extra.index, 0, ...extra.questions);
        return { ...group, questions };
    });
    return groups.map(group => '<section id="' + text(group.id) + '"><h2>' + text(group.title) + '</h2>' +
        group.questions.map(item => '<details><summary>' + text(item.question) + '</summary><p>' +
            text(item.answer) + '</p></details>').join('') + '</section>').join('') + supportExplanation();
}

function staticSnapshot(type, items = [], pagination) {
    const override = pageOverride(type);
    const route = hostedRoute(type);
    const copy = override?.copy || STATIC_COPY[type] || route?.copy || STATIC_COPY.home;
    const hostedOverview = override?.overview || route?.overview;
    // The places directory is grouped by province or territory in the order
    // the query returns them; places without one (the country) come first.
    const placeSections = [];
    if (type === 'places') {
        const groups = new Map();
        for (const item of items) {
            const title = seo.plainText(item.province_name_en) || seo.plainText(item.province_name_fr) || 'Canada';
            if (!groups.has(title)) groups.set(title, []);
            groups.get(title).push(placeLink(item));
        }
        for (const [title, links] of groups) placeSections.push({ title, links, limit: PAGE_SIZE });
    }
    const dynamicLinks = (type === 'places' ? [] : items).map(item => {
        if (type === 'datasets') return {
            path: '/datasets/' + encodeURIComponent(item.name || item.id),
            label: seo.plainText(item.title_en) || seo.plainText(item.title_fr) || item.name || item.id
        };
        if (type === 'organizations') {
            return {
                path: '/organizations/' + encodeURIComponent(item.name),
                label: seo.plainText(item.title_en) || seo.plainText(item.title_fr) || item.name,
                detail: Number(item.dataset_count || 0).toLocaleString('en-CA') + ' datasets'
            };
        }
        if (type === 'insights') {
            return {
                path: '/datasets/' + encodeURIComponent(item.dataset_name || item.dataset_id),
                label: '#' + item.rank + ' · ' + (seo.plainText(item.title_en) || seo.plainText(item.title_fr) || item.dataset_id),
                detail: Number(item.downloads || 0).toLocaleString('en-CA') + ' downloads'
            };
        }
        return null;
    }).filter(Boolean);
    return shell({
        pagination,
        breadcrumbs: type === 'home' ? [] : [{ label: 'CanQuery', path: '/' }, { label: copy.title }],
        title: copy.title,
        summary: copy.summary,
        overviewHtml: hostedOverview ? hostedOverview()
            : type === 'home' ? homeExplanation()
                : type === 'docs' ? require('./developerPresentation').docsOverview()
                    : type === 'privacy' ? privacyExplanation()
                        : type === 'faq' ? faqExplanation()
                            : type === 'about' ? aboutExplanation() : '',
        guides: type === 'home' ? listArticles({ lang: 'en' }).slice(0, 3).map(article => ({
            path: article.path, label: article.title, detail: article.description
        })) : [],
        sections: placeSections,
        linksTitle: dynamicLinks.length
            ? (type === 'datasets' ? 'Open datasets' : type === 'insights' ? 'Top 100 downloaded datasets' : 'Publishing organizations')
            : 'Explore CanQuery',
        links: dynamicLinks.length || placeSections.length ? dynamicLinks : copy.links,
        linksLimit: type === 'insights' ? 100 : undefined,
        relatedLinks: type === 'insights' && dynamicLinks.length ? copy.links : undefined
    });
}

function errorSnapshot(title, summary) {
    return shell({
        breadcrumbs: [{ label: 'CanQuery', path: '/' }, { label: title }],
        title,
        summary,
        linksTitle: 'Continue',
        links: [{ path: '/', label: 'Return to dataset search' }]
    });
}

// ---- The /lmia pages ----------------------------------------------------------------

const { LMIA_DATASET_ID, PROVINCE_NAMES, periodLabel, periodRange } = require('../utils/lmiaLabels');
const LMIA_DATASET_LINK = { path: '/datasets/' + LMIA_DATASET_ID, label: 'TFWP: Positive LMIA Employers List (every quarterly file)' };
const LMIA_SOURCES = [
    { path: 'https://open.canada.ca/data/en/dataset/' + LMIA_DATASET_ID,
        label: 'Employment and Social Development Canada on the Open Government Portal' },
    { path: 'https://open.canada.ca/en/open-government-licence-canada', label: 'Open Government Licence - Canada' }
];
const LMIA_CAVEAT = 'A positive LMIA means Service Canada found that hiring a temporary foreign worker would have a positive ' +
    'or neutral effect on the Canadian labour market. It is not a job offer or a work permit. The list leaves out every ' +
    'personal name, including business names that use one, so it is not complete: an employer missing from it may still ' +
    'have received an LMIA.';
const LMIA_SAME_NAME = 'Different employers can share a name: compare the addresses on each list before you rely on a match.';
const lmiaCount = value => catalogFacts.formatCount(value);
const lmiaPlace = row => [row.city, PROVINCE_NAMES[row.province]].filter(Boolean).join(', ');

// A small table of escaped text; the first cell of each row is its header.
function lmiaTable(caption, headers, rows) {
    if (!rows.length) return '';
    const cellText = value => text(verbatim(value));
    return '<section><h2>' + cellText(caption) + '</h2><table><thead><tr>' +
        headers.map(header => '<th scope="col">' + cellText(header) + '</th>').join('') + '</tr></thead><tbody>' +
        rows.map(row => '<tr>' + row.map((cell, index) => (index === 0 ? '<th scope="row">' + cellText(cell) + '</th>'
            : '<td>' + cellText(cell) + '</td>')).join('') + '</tr>').join('') + '</tbody></table></section>';
}

function lmiaBreadcrumbs(last) {
    return [{ path: '/datasets', label: 'Datasets' }, { path: '/datasets/' + LMIA_DATASET_ID, label: 'TFWP positive LMIA employers list' },
        ...last];
}

function lmiaSnapshot(summary) {
    const guides = datasetGuides(LMIA_DATASET_ID);
    if (!summary) {
        return shell({ breadcrumbs: lmiaBreadcrumbs([{ label: 'Positive LMIA employers' }]), title: 'Positive LMIA employers list',
            lead: 'The history of every positive LMIA employers list is being loaded. Until then, each quarterly file is on the ' +
                'dataset page.', sources: LMIA_SOURCES, relatedTitle: 'Every quarterly file', relatedLinks: [LMIA_DATASET_LINK], guides });
    }
    const latest = summary.latest;
    const label = periodLabel(latest);
    const noc = latest.noc_version ? ' (NOC ' + latest.noc_version + ')' : '';
    const overview =
        lmiaTable(`Employers on the ${label} list by province or territory`, ['Province or territory', 'Employers', 'Approved positions'],
            summary.provinces.map(row => [PROVINCE_NAMES[row.province] || row.province, lmiaCount(row.employers), lmiaCount(row.positions)])) +
        lmiaTable(`Program streams on the ${label} list`, ['Program stream', 'Employers', 'Approved positions'],
            summary.streams.map(row => [row.stream, lmiaCount(row.employers), lmiaCount(row.positions)])) +
        lmiaTable(`Occupations with the most approved positions on the ${label} list`, ['Occupation' + noc, 'Employers', 'Approved positions'],
            summary.occupations.map(row => [row.code + ' ' + row.title, lmiaCount(row.employers), lmiaCount(row.positions)]));
    return shell({
        breadcrumbs: lmiaBreadcrumbs([{ label: 'Positive LMIA employers' }]),
        title: 'Positive LMIA employers list',
        lead: 'Search every employer on the lists of positive Labour Market Impact Assessments (LMIAs) that Employment and ' +
            `Social Development Canada publishes each quarter, ${periodRange(summary.periods[0], latest)}. ` + LMIA_CAVEAT,
        facts: [
            { label: 'Latest list', value: label },
            { label: 'Employers on the latest list', value: lmiaCount(latest.employers) },
            { label: 'Approved positions on the latest list', value: lmiaCount(latest.positions) },
            { label: 'Lists', value: lmiaCount(summary.periods.length) },
            { label: 'Employers across all lists', value: lmiaCount(summary.employers_total) }
        ],
        overviewHtml: overview,
        sections: [{ title: `Employers with the most approved positions on the ${label} list`, links: summary.top_employers.map(row => ({
            path: '/lmia/employers/' + row.slug, label: verbatim(row.employer),
            detail: verbatim([lmiaPlace(row), lmiaCount(row.positions) + ' approved positions'].filter(Boolean).join(' · ')) })) }],
        sources: LMIA_SOURCES,
        linksTitle: 'Every list on CanQuery',
        links: [...summary.periods].reverse().map(period => ({ path: '/resources/' + encodeURIComponent(period.resource_id),
            label: periodLabel(period) + ' list', detail: lmiaCount(period.employers) + ' employers, ' +
                lmiaCount(period.positions) + ' approved positions' })),
        linksLimit: 60,
        relatedTitle: 'Every quarterly file', relatedLinks: [LMIA_DATASET_LINK],
        guides
    });
}

function lmiaEmployerSnapshot(employer) {
    const { periods, lists } = employer;
    const range = lists === 1 ? `on the ${periodLabel(periods[0])} positive LMIA employers list`
        : employer.truncated ? `on ${lmiaCount(lists)} positive LMIA employers lists`
            : `on ${lists} positive LMIA employers lists, ${periodRange(periods[periods.length - 1], periods[0])},`;
    const history = lmiaTable('Approved positions by list', ['List', 'Approved positions', 'Occupations', 'Places'],
        periods.map(period => [periodLabel(period), lmiaCount(period.positions),
            period.occupations.slice(0, 5).map(item => `${item.code} ${item.title}: ${lmiaCount(item.positions)}`).join('; '),
            [...new Set(period.addresses.map(lmiaPlace).filter(Boolean))].slice(0, 5).join('; ')]));
    return shell({
        breadcrumbs: lmiaBreadcrumbs([{ path: '/lmia', label: 'Positive LMIA employers' }, { label: verbatim(employer.name) }]),
        title: verbatim(employer.name),
        lead: verbatim(`${employer.name} appears ${range} with ${lmiaCount(employer.positions)} approved ` +
            `${employer.positions === 1 ? 'position' : 'positions'} in all. ` + LMIA_CAVEAT + ' ' + LMIA_SAME_NAME),
        facts: [
            { label: 'Approved positions', value: lmiaCount(employer.positions) },
            { label: employer.lmias_since ? `Approved LMIAs since ${periodLabel(employer.lmias_since)}` : 'Approved LMIAs',
                value: employer.lmias === null ? null : lmiaCount(employer.lmias) },
            { label: 'Lists', value: lmiaCount(lists) },
            { label: 'Provinces and territories', value: employer.provinces.map(code => PROVINCE_NAMES[code] || code).join(', ') },
            { label: 'Also listed as', value: employer.names.length > 1 ? verbatim(employer.names.slice(1, 6).join('; ')) : null }
        ],
        overviewHtml: history,
        sources: LMIA_SOURCES,
        linksTitle: 'The official files', links: periods.map(period => ({ path: '/resources/' + encodeURIComponent(period.resource_id),
            label: periodLabel(period) + ' list' })),
        linksLimit: 60,
        relatedTitle: 'Positive LMIA employers', relatedLinks: [{ path: '/lmia', label: 'Search every employer' }, LMIA_DATASET_LINK],
        guides: datasetGuides(LMIA_DATASET_ID)
    });
}

// The portal directory (/portals): what CanQuery mirrors from each open-data
// portal, as one table. Names and licences are printed as recorded; the
// official site and the licence are links only when they are plain web
// addresses.
const PORTAL_PLATFORMS = { ckan: 'CKAN', 'arcgis-hub': 'ArcGIS Hub', socrata: 'Socrata', opendatasoft: 'Opendatasoft', other: 'Other' };
const PORTAL_LEVELS = { federal: 'Federal', provincial: 'Provincial and territorial', municipal: 'Municipal and regional' };
const PORTALS_TITLE = 'Canadian open data portals';
const PORTALS_METHOD = [
    'Datasets is the number of records CanQuery holds from the portal. A record from a municipal, regional or territorial ' +
        'portal is listed only when it is published under a recognized open licence, so a portal can publish more datasets ' +
        'than the number shown here. A dataset that two portals list is counted for each of them.',
    'With a table counts the datasets that have a table to query on CanQuery now: one hosted by the source portal, or one ' +
        'CanQuery has prepared from a CSV or Excel file. With a map counts the datasets that have a map on CanQuery.',
    'Licence is the portal’s general open-data licence. Some portals license each dataset on its own, and every dataset ' +
        'page names the licence that applies. Last read is the last day CanQuery read the portal’s catalogue successfully.'
];
const portalCount = value => catalogFacts.formatCount(value);
// The day in the page's own time zone, which the application prints too.
const portalDay = require('../utils/portalDay').dayOf;

function portalPlace(portal) {
    if (portal.level === 'federal') return text('Canada');
    if (!portal.place) return '';
    const province = portal.province && portal.province.slug !== portal.place.slug ? ', ' + text(verbatim(portal.province.name.en)) : '';
    return pathLink('/places/' + encodeURIComponent(portal.place.slug), verbatim(portal.place.name.en)) + province;
}

function portalsTable(portals) {
    const name = portal => {
        const url = safeHttpUrl(portal.homepage_url);
        return url ? pathLink(url, verbatim(portal.name.en)) : text(verbatim(portal.name.en));
    };
    const licence = portal => {
        if (!portal.licence) return text('Set on each dataset');
        const url = safeHttpUrl(portal.licence.url);
        return url ? pathLink(url, verbatim(portal.licence.title.en)) : text(verbatim(portal.licence.title.en));
    };
    // The level of government is in the table below this one: four rows in five would repeat "municipal".
    const headers = ['Portal', 'Place', 'Platform', 'Datasets', 'With a table', 'With a map', 'Licence', 'Last read'];
    return '<section><h2>' + text('Every portal') + '</h2><table><thead><tr>' +
        headers.map(header => '<th scope="col">' + text(header) + '</th>').join('') + '</tr></thead><tbody>' +
        portals.map(portal => '<tr><th scope="row">' + name(portal) + '</th><td>' + portalPlace(portal) + '</td><td>' +
            text(PORTAL_PLATFORMS[portal.platform] || PORTAL_PLATFORMS.other) +
            '</td><td>' + text(portalCount(portal.datasets)) + '</td><td>' + text(portalCount(portal.tables)) + '</td><td>' +
            text(portalCount(portal.maps)) + '</td><td>' + licence(portal) + '</td><td>' + text(portalDay(portal.last_synced_at)) +
            '</td></tr>').join('') + '</tbody></table></section>';
}

function portalsSnapshot(directory) {
    const breadcrumbs = [{ path: '/', label: 'CanQuery' }, { label: 'Open data portals' }];
    const related = [{ path: '/places', label: 'Open data by place' }, { path: '/organizations', label: 'Publishing organizations' },
        { path: '/datasets', label: 'Browse all datasets' }, { path: '/about#data-sources', label: 'How CanQuery reads its sources' }];
    if (!directory) {
        return shell({ breadcrumbs, title: PORTALS_TITLE,
            lead: 'No open data portal is mirrored here yet. Once a catalogue has been read, this page lists every portal ' +
                'with its datasets, licence and last refresh.',
            relatedTitle: 'Explore CanQuery', relatedLinks: related });
    }
    const { totals, levels, platforms, provinces } = directory;
    const level = id => (levels.find(row => row.id === id) || { portals: 0 }).portals;
    // A portal whose place is unknown belongs to no level: the split is given only when it adds up.
    const split = levels.reduce((sum, row) => sum + row.portals, 0) === totals.portals
        ? `: ${portalCount(level('federal'))} federal, ${portalCount(level('provincial'))} provincial or territorial and ` +
            `${portalCount(level('municipal'))} municipal or regional` : '';
    const groupTable = (title, header, rows, label) => lmiaTable(title, [header, 'Portals', 'Datasets'],
        rows.map(row => [label(row), portalCount(row.portals), portalCount(row.datasets)]));
    return shell({
        breadcrumbs,
        title: PORTALS_TITLE,
        lead: totals.portals === 1
            ? `CanQuery mirrors one Canadian open data portal, ${portalCount(totals.datasets)} datasets in all. This page gives the ` +
                'datasets CanQuery holds from it, how many have a table or a map here, its licence and the last day it was read.'
            : `CanQuery mirrors ${portalCount(totals.portals)} Canadian open data portals${split}, ` +
                `${portalCount(totals.datasets)} datasets in all. For each portal this page gives the datasets CanQuery holds, how many ` +
                'have a table or a map here, its licence and the last day it was read.',
        facts: [
            { label: 'Portals', value: portalCount(totals.portals) },
            { label: 'Datasets', value: portalCount(totals.datasets) },
            { label: 'Provinces and territories represented', value: portalCount(totals.provinces) },
            { label: 'Last read', value: portalDay(directory.updated_at) }
        ],
        overviewHtml: portalsTable(directory.portals) +
            groupTable('Portals by level of government', 'Level', levels, row => PORTAL_LEVELS[row.id] || row.id) +
            groupTable('Portals by platform', 'Platform', platforms, row => PORTAL_PLATFORMS[row.id] || PORTAL_PLATFORMS.other) +
            groupTable('Portals by province or territory', 'Province or territory', provinces, row => row.name.en) +
            '<section><h2>' + text('What the numbers mean') + '</h2>' +
            PORTALS_METHOD.map(paragraph => '<p>' + text(paragraph) + '</p>').join('') + '</section>',
        relatedTitle: 'Explore CanQuery', relatedLinks: related
    });
}

module.exports = {
    portalsSnapshot,
    PORTALS_METHOD,
    PORTAL_PLATFORMS,
    PORTAL_LEVELS,
    lmiaSnapshot,
    lmiaEmployerSnapshot,
    MAX_LINKS,
    shell,
    verbatim,
    exact,
    sectionNav,
    safeHttpUrl,
    faqExplanation,
    MAX_SUMMARY,
    datasetSnapshot,
    overviewSnapshot,
    resourceSnapshot,
    placeSnapshot,
    organizationSnapshot,
    staticSnapshot,
    errorSnapshot
};
