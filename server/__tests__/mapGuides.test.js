const { mapGuideFor, mapGuideCriteria, featuredMap } = require('../config/mapGuides');
const { resourceDetail } = require('../services/catalogService');
const { resourceInitialData } = require('../services/resourceInitialData');
const { resourceMeta } = require('../services/seoMeta');
const { resourceSnapshot, placeSnapshot } = require('../services/seoSnapshot');
const { resourceRobots, isIndexableDataset } = require('../services/indexPolicy');

const layers = [
    ['arcgis-df21b0d558164d4088f79c8533e3e6ac-0', 'kingston-on', 'point', ['PERMIT_NUMBER', 'TYPE_OF_WORK', 'STATUS']],
    ['arcgis-cf1043e267d04cabbead7970832e4f9a-2', 'maple-ridge-bc', 'point', ['BusinessName', 'BusinessType', 'BusinessSubType']],
    ['arcgis-43ab33a2f95a4404bb87945cda6b6326-10', 'guelph-on', 'polygon', ['SWMPONDID', 'TYPE', 'STATUS']],
    ['arcgis-2974af6a643243458ef1d7defd10ea92-0', 'halifax-ns', 'polygon', ['APP_NUM', 'DESCRIPACT', 'APPSTATUS']],
    ['arcgis-2feab459829346fca0b33caa56389a4d-826', 'penticton-bc', 'polyline', ['ROUTETYPE', 'ROUTEID', 'EVENTID']],
    ['arcgis-82dfda594b9448f7812109d6e3a11072-1', 'nanaimo-bc', 'polyline', ['NAME', 'SURF_TYPE', 'USECLASS']],
    ['arcgis-026226d6f7de4c47a9b034fed186b78e-0', 'waterloo-on', 'polygon', ['WARD_NO', 'WARD_NAME', 'AREA_M2']]
];

test('the sitemap criteria have one entry per reviewed city and layer', () => {
    const entries = JSON.parse(mapGuideCriteria);
    expect(entries.map(e => e.id).sort()).toEqual(layers.map(([id]) => id + '-data').sort());
    expect(new Set(entries.map(e => e.place)).size).toBe(entries.length);
});

describe.each(layers)('reviewed municipal map %s', (dataset, slug, geometry, fields) => {
    const row = {
        id: dataset + '-data', dataset_id: dataset, dataset_name: 'layer-slug', dataset_title_en: 'City data',
        name_en: 'Download', format: 'CSV', url: 'https://example.test/records.csv',
        map_provider: 'arcgis', map_geometry_type: geometry, map_fields: fields.map(name => ({ name, alias: 'Alias' })),
        places: [{ slug, kind: 'municipality', relationship: 'direct' }],
        provenance_sources: [{ id: 'city', name_en: 'City portal', landing_url: 'https://example.test/official' }]
    };
    const path = '/resources/' + row.id;

    test('the canonical page, structured data, source, bilingual initial data and API agree', async () => {
        const meta = resourceMeta(row);
        const guide = mapGuideFor(row);
        expect(JSON.parse(mapGuideCriteria)).toContainEqual({
            id: row.id, dataset_id: dataset, place: slug, geometry, fields: fields.map(name => ({ name })),
            reviewed: guide.reviewed + 'T00:00:00Z'
        });
        expect(meta.canonical).toMatch(new RegExp(path + '$'));
        expect(meta.title).toBe(guide.title.en + ' - CanQuery');
        expect(meta.description).toBe(guide.summary.en);
        expect(meta.noindex).toBeUndefined();
        expect(meta.jsonLd[0]).toMatchObject({ '@type': 'WebPage', url: meta.canonical, name: guide.title.en,
            description: guide.summary.en, mainEntity: { '@type': 'DataDownload', contentUrl: row.url } });
        expect(meta.jsonLd[1].itemListElement.at(-1).name).toBe(guide.title.en);
        const detail = resourceDetail(row);
        const initial = await resourceInitialData(row, { path, params: new URLSearchParams() });
        expect(initial.resource.data.presentation).toEqual(detail.presentation);
        expect(detail.presentation).toMatchObject({ title: guide.title, summary: guide.summary,
            map_guide: { directions: guide.directions, fields: guide.fields, coverage: guide.coverage, reviewed: guide.reviewed } });
        const html = resourceSnapshot(row);
        expect(html).toContain('<h1>' + guide.title.en + '</h1>');
        expect(html).toContain('href="https://example.test/official"');
        expect(html).toContain('href="' + path + '?view=map"');
        expect(html).toContain(guide.reviewed);
        for (const field of fields) expect(html).toContain('<dt>' + field + '</dt>');
        for (const value of [guide.title, guide.summary, guide.directions, guide.coverage, ...guide.fields.map(f => f.description)]) {
            expect(value.fr).toBeTruthy();
            expect(value.fr).not.toEqual(value.en);
            expect(html).toContain(value.en);
        }
        expect(isIndexableDataset({ id: dataset }, [row])).toBe(false);
    });

    test('the city links to one canonical resource on the first page only', () => {
        const map = featuredMap(row.id);
        const city = { slug, id: slug, name_en: 'City', featured_map_id: row.id };
        expect(map).toMatchObject({ resource_id: row.id, title: mapGuideFor(row).title });
        const link = 'href="' + path + '">' + map.title.en + '</a>';
        expect(placeSnapshot(city, [])).toContain(link);
        expect(placeSnapshot(city, [], { page: 2, path: '/places/' + slug })).not.toContain(link);
    });

    test('a mismatched or incomplete layer loses the guide and follows the configured policy', () => {
        for (const change of [{ id: row.id + '-2' }, { dataset_id: 'new' }, { map_provider: 'canquery' },
            { map_geometry_type: geometry === 'polyline' ? 'polygon' : 'polyline' }, { map_fields: null },
            ...fields.map(name => ({ map_fields: row.map_fields.filter(field => field.name !== name) })),
            { places: [{ slug, relationship: 'coverage' }] }, { places: [{ slug: 'other', relationship: 'direct' }] }]) {
            const stale = { ...row, ...change };
            expect(mapGuideFor(stale)).toBeNull();
            expect(resourceDetail(stale).presentation.map_guide).toBeUndefined();
            expect(resourceSnapshot(stale)).not.toContain('data-cq-map-guide');
            expect(resourceRobots(stale, 'all')).toEqual({ noindex: true });
            expect(resourceRobots(stale, 'google')).toEqual({ noindex: true, noindexFor: 'googlebot' });
        }
    });
});
