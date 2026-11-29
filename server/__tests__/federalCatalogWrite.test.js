jest.mock('../db/catalogWriteQueries', () => ({
    upsertOrganizations: jest.fn(), upsertDatasets: jest.fn(), upsertDatasetSources: jest.fn(),
    replaceResources: jest.fn(), replaceDatasetPlaces: jest.fn()
}));
const writes = require('../db/catalogWriteQueries');
const { loadFederalPlaceIds, writeFederalChunk, countUnmappedProvincial, reportUnmappedProvincial } = require('../services/federalCatalogWrite');
const { normalizePackage } = require('../services/catalogNormalizer');

const pkg = (id, organization, jurisdiction) => ({ id, name: id, title: id, jurisdiction, owner_org: 'org-' + organization,
    organization: { id: 'org-' + organization, name: organization, title: organization }, resources: [] });
const chunk = packages => {
    const normalized = packages.map(normalizePackage);
    return {
        organizations: Array.from(new Map(normalized.map(n => [n.organization.id, n.organization])).values()),
        datasets: normalized.map(n => n.dataset),
        resources: [],
        places: normalized.flatMap(n => n.places)
    };
};

describe('federal catalogue chunk writes', () => {
    beforeEach(() => jest.clearAllMocks());

    test('replaces the place links of every dataset in the chunk, keeping links to known places', async () => {
        const client = {};
        await writeFederalChunk(client, chunk([pkg('a', 'ab', 'provincial'), pkg('b', 'ec', 'federal'), pkg('c', 'sk', 'provincial')]),
            new Set(['sgc-pr-48']));
        expect(writes.replaceDatasetPlaces).toHaveBeenCalledWith(client, 'open-canada', ['a', 'b', 'c'], [
            { datasetId: 'a', placeId: 'sgc-pr-48', relationship: 'direct', includesDescendants: false, assignmentMethod: 'source' }
        ]);
        const organizations = writes.upsertOrganizations.mock.calls[0][1];
        expect(organizations.map(org => [org.name, org.placeId])).toEqual([['ab', 'sgc-pr-48'], ['ec', null], ['sk', null]]);
        expect(writes.upsertDatasetSources.mock.calls[0][1][0]).toMatchObject({ sourceId: 'open-canada', externalId: 'a', isAuthoritative: true });
        expect(writes.replaceResources).toHaveBeenCalledWith(client, ['a', 'b', 'c'], []);
    });

    test('writes nothing for an empty chunk', async () => {
        await writeFederalChunk({}, { organizations: [], datasets: [], resources: [], places: [] }, new Set());
        expect(writes.upsertDatasets).not.toHaveBeenCalled();
        expect(writes.replaceDatasetPlaces).not.toHaveBeenCalled();
    });

    test('reads the known places once, for the listed ids only', async () => {
        const db = { query: jest.fn().mockResolvedValue({ rows: [{ id: 'ca-on' }] }) };
        expect(await loadFederalPlaceIds(db)).toEqual(new Set(['ca-on']));
        expect(db.query.mock.calls[0][1][0]).toHaveLength(12);
    });

    test('counts and reports provincial records whose publisher is not listed', () => {
        const counts = new Map();
        for (const p of [pkg('a', 'ab', 'provincial'), pkg('b', 'ec', 'provincial'), pkg('c', 'ec', 'provincial'), pkg('d', 'ec', 'federal')]) {
            countUnmappedProvincial(counts, normalizePackage(p));
        }
        expect(counts).toEqual(new Map([['ec', 2]]));
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
        reportUnmappedProvincial(counts);
        reportUnmappedProvincial(new Map());
        expect(warn).toHaveBeenCalledTimes(1);
        expect(warn.mock.calls[0][0]).toBe('provincial records without a mapped publisher: {"ec":2}');
        warn.mockRestore();
    });

    test('gives every federal record the licence it carries, whole, with the evidence', async () => {
        const licensed = (id, license) => ({ ...pkg(id, 'on', 'provincial'), ...license });
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
        await writeFederalChunk({}, chunk([
            licensed('ontario', { license_id: 'on-oglo', license_title: 'Open Government Licence – Ontario',
                license_url: 'https://www.ontario.ca/page/open-government-licence-ontario' }),
            licensed('federal', { license_id: 'ca-ogl-lgo', license_title: 'Open Government Licence - Canada',
                license_url: 'https://open.canada.ca/en/open-government-licence-canada' }),
            licensed('quebec', { license_id: 'qc-cc-by', license_url: 'https://www.donneesquebec.ca/fr/licence/' }),
            licensed('new', { license_id: 'xx-write-test', license_title: 'A New Licence', license_url: 'https://example.ca/licence' }),
            licensed('none', {})
        ]), new Set());
        const rows = writes.upsertDatasetSources.mock.calls[0][1];
        expect(rows[0]).toMatchObject({
            externalId: 'ontario',
            licenseTitleEn: 'Open Government Licence – Ontario',
            licenseTitleFr: 'Licence du gouvernement ouvert – Ontario',
            licenseUrl: 'https://www.ontario.ca/page/open-government-licence-ontario',
            attributionEn: 'Contains information licensed under the Open Government Licence – Ontario.',
            attributionFr: 'Contient des renseignements visés par la Licence du gouvernement ouvert – Ontario.',
            raw: { license_id: 'on-oglo', license_title: 'Open Government Licence – Ontario',
                license_url: 'https://www.ontario.ca/page/open-government-licence-ontario' }
        });
        expect(rows[1]).toMatchObject({ licenseTitleEn: 'Open Government Licence – Canada',
            licenseUrl: 'https://open.canada.ca/en/open-government-licence-canada' });
        expect(rows[2]).toMatchObject({ licenseTitleFr: 'Licence Creative Commons 4.0 Attribution (CC-BY) – Québec',
            attributionFr: 'Sous la Licence Creative Commons 4.0 Attribution (CC-BY) – Québec.' });
        expect(rows[3]).toMatchObject({ licenseTitleEn: 'A New Licence', licenseTitleFr: null,
            licenseUrl: 'https://example.ca/licence', attributionEn: 'Licensed under the A New Licence.' });
        expect(rows[4]).toMatchObject({ licenseTitleEn: null, licenseUrl: null, attributionEn: null,
            raw: { license_id: null, license_title: null, license_url: null } });
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('xx-write-test'));
        warn.mockRestore();
    });
});
