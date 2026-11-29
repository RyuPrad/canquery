const { syncMunicipalSource, mapConcurrent } = require('../services/municipalSyncService');

describe('generic municipal source orchestration', () => {
    test('summarizes included/excluded records without database writes in dry-run mode', async () => {
        const sourceAdapter = {
            discover: jest.fn().mockResolvedValue(['include', 'exclude']),
            enrichRecord: jest.fn(async value => value === 'include'
                ? { status: 'included', value: { externalId: 'one' } }
                : { status: 'excluded', reason: 'not-loadable', externalId: 'two' }),
            identityFor: jest.fn(), canonicalKey: jest.fn()
        };
        const summary = await syncMunicipalSource({ id: 'test', kind: 'test' }, {
            dryRun: true, sourceAdapter, log: { warn: jest.fn(), error: jest.fn() }
        });
        expect(summary).toEqual(expect.objectContaining({ discovered: 2, included: 1, excluded: 1, failed: 0 }));
        expect(summary.exclusion_reasons).toEqual({ 'not-loadable': 1 });
    });

    test('optionally compares a dry-run admission set with stored source identities', async () => {
        const sourceAdapter = {
            discover: jest.fn().mockResolvedValue(['one', 'two']),
            enrichRecord: jest.fn(async value => ({
                status: 'included', value: { externalId: value }
            })),
            identityFor: jest.fn(), canonicalKey: jest.fn()
        };
        const pool = { query: jest.fn().mockResolvedValue({
            rows: [{ stored: 4, would_add: 2, would_delete: 0 }]
        }) };

        const summary = await syncMunicipalSource({ id: 'test', kind: 'test' }, {
            pool, dryRun: true, compareCatalogue: true, sourceAdapter,
            log: { warn: jest.fn(), error: jest.fn() }
        });

        expect(summary.catalogue_diff).toEqual({ stored: 4, would_add: 2, would_delete: 0 });
        expect(pool.query).toHaveBeenCalledWith(expect.stringContaining('WITH existing AS'), [
            ['one', 'two'], ['one', 'two'], 'test'
        ]);
        expect(pool.connect).toBeUndefined();
    });

    test('fails closed when metadata errors exceed the allowed fraction', async () => {
        const sourceAdapter = {
            discover: async () => [1, 2],
            enrichRecord: async () => { throw new Error('upstream failed'); },
            identityFor: () => null,
            canonicalKey: jest.fn()
        };
        await expect(syncMunicipalSource({ id: 'test', kind: 'test' }, {
            dryRun: true, sourceAdapter, maxFailureFraction: 0.1,
            log: { warn: jest.fn(), error: jest.fn() }
        })).rejects.toThrow('2/2');
    });

    test('preserves result order with bounded parallel mapping', async () => {
        const result = await mapConcurrent([3, 2, 1], 2, async value => value * 2);
        expect(result).toEqual([6, 4, 2]);
    });

    test('counts all resources and local-map candidates from a multi-resource record', async () => {
        const sourceAdapter = {
            discover: async () => ['one'],
            enrichRecord: async () => ({ status: 'included', value: {
                externalId: 'one',
                resources: [{ id: 'a', format: 'CSV' }, { id: 'b', format: 'PDF' }],
                mapCandidates: [{ resourceId: 'a' }],
                places: []
            } }),
            identityFor: value => value,
            canonicalKey: value => value
        };
        const summary = await syncMunicipalSource({ id: 'test', kind: 'test' }, {
            dryRun: true, sourceAdapter, log: { warn: jest.fn(), error: jest.fn() }
        });
        expect(summary.formats).toEqual({ CSV: 1, PDF: 1 });
        expect(summary.mappable).toBe(1);
    });

    test('hands an adapter that maps upstream records to stored identities the source\'s stored keys', async () => {
        const discover = jest.fn().mockResolvedValue(['one']);
        const sourceAdapter = {
            usesKnownKeys: true,
            discover,
            enrichRecord: async value => ({ status: 'included', value: { externalId: value } }),
            identityFor: value => value,
            canonicalKey: value => value
        };
        const pool = { query: jest.fn(async sql => sql.includes('WITH existing AS')
            ? { rows: [{ stored: 2, would_add: 0, would_delete: 1 }] }
            : { rows: [{ external_id: 'one' }, { external_id: 'two' }] }) };
        const summary = await syncMunicipalSource({ id: 'test', kind: 'test' }, {
            pool, dryRun: true, compareCatalogue: true, sourceAdapter, log: { warn: jest.fn(), error: jest.fn() }
        });
        expect(pool.query).toHaveBeenCalledWith('SELECT external_id FROM dataset_sources WHERE source_id = $1', ['test']);
        expect(discover).toHaveBeenCalledWith({ id: 'test', kind: 'test' }, expect.objectContaining({ knownKeys: ['one', 'two'] }));
        expect(summary.catalogue_diff).toEqual({ stored: 2, would_add: 0, would_delete: 1 });

        const injected = jest.fn().mockResolvedValue(['one']);
        await syncMunicipalSource({ id: 'test', kind: 'test' }, {
            dryRun: true, sourceAdapter: { ...sourceAdapter, discover: injected }, knownKeys: ['one'],
            log: { warn: jest.fn(), error: jest.fn() }
        });
        expect(injected).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ knownKeys: ['one'] }));
    });

    test('reads no stored keys for adapters that do not use them', async () => {
        const discover = jest.fn().mockResolvedValue(['one']);
        const pool = { query: jest.fn() };
        await syncMunicipalSource({ id: 'test', kind: 'test' }, {
            pool, dryRun: true, log: { warn: jest.fn(), error: jest.fn() },
            sourceAdapter: {
                discover,
                enrichRecord: async value => ({ status: 'included', value: { externalId: value } }),
                identityFor: value => value, canonicalKey: value => value
            }
        });
        expect(pool.query).not.toHaveBeenCalled();
        expect(discover.mock.calls[0][1].knownKeys).toBeUndefined();
    });

    test('keeps the stored identities of records that failed this run out of the sweep', async () => {
        const records = ['ok', 'layer:0', 'layer:1'];
        records.expansion = { unreadable_services: 1 };
        const pool = { query: jest.fn(async sql => sql.includes('WITH existing AS')
            ? { rows: [{ stored: 3, would_add: 0, would_delete: 0 }] } : { rows: [] }) };
        const summary = await syncMunicipalSource({ id: 'test', kind: 'test' }, {
            pool, dryRun: true, compareCatalogue: true, maxFailureFraction: 0.9, log: { warn: jest.fn(), error: jest.fn() },
            sourceAdapter: {
                usesKnownKeys: true,
                discover: async () => records,
                enrichRecord: async value => value === 'ok'
                    ? { status: 'included', value: { externalId: 'ok' } }
                    : { status: 'failed', error: new Error('service unreadable') },
                identityFor: value => value, canonicalKey: value => value
            }
        });
        expect(summary.expansion).toEqual({ unreadable_services: 1 });
        expect(pool.query).toHaveBeenLastCalledWith(expect.stringContaining('WITH existing AS'), [
            ['ok'], ['ok', 'layer:0', 'layer:1'], 'test'
        ]);
    });

    test('runs the real ArcGIS adapter through a dry run, keeping stored layers of a service listed at its root', async () => {
        const { getSource } = require('../config/catalogSources');
        const item = 'c'.repeat(32);
        const root = 'https://services.example.ca/arcgis/rest/services/Roads/FeatureServer';
        const source = { ...getSource('oshawa-hub'), catalogUrl: 'https://feed.example/oshawa.json' };
        const fetchJson = jest.fn(async url => {
            if (url === source.catalogUrl) {
                return { dataset: [{
                    identifier: 'https://www.arcgis.com/home/item.html?id=' + item,
                    landingPage: 'https://city-oshawa.opendata.arcgis.com/maps/' + item + '_0',
                    title: 'Roads', publisher: { name: 'City of Oshawa' }, license: 'Oshawa Open Government Licence',
                    distribution: [{ format: 'ArcGIS GeoServices REST API', accessURL: root }]
                }] };
            }
            if (url.includes('/sharing/rest/content/items/')) return { owner: 'OshawaGIS', type: 'Feature Service' };
            if (url === root + '?f=json') return { layers: [{ id: 0, name: 'Roads' }, { id: 1, name: 'Bridges' }] };
            if (url === root + '/0?f=json' || url === root + '/1?f=json') {
                return { type: 'Feature Layer', geometryType: 'esriGeometryPolyline', fields: [] };
            }
            throw new Error('unexpected request ' + url);
        });
        const pool = { query: jest.fn(async sql => sql.includes('WITH existing AS')
            ? { rows: [{ stored: 2, would_add: 0, would_delete: 0 }] }
            : { rows: [{ external_id: item + ':0' }, { external_id: item + ':1' }] }) };
        const summary = await syncMunicipalSource(source, {
            pool, dryRun: true, compareCatalogue: true, fetchJson, log: { warn: jest.fn(), error: jest.fn() }
        });
        expect(summary).toEqual(expect.objectContaining({ included: 2, failed: 0 }));
        expect(summary.expansion).toEqual(expect.objectContaining({ service_records: 1, expanded_layers: 2 }));
        expect(pool.query).toHaveBeenLastCalledWith(expect.stringContaining('WITH existing AS'), [
            [item + ':0', item + ':1'], [item + ':0', item + ':1'], source.id
        ]);
    });

    test('lets the sweep remove a stored layer that a republished service no longer lists (Summerland, Nov 2026)', async () => {
        const { getSource } = require('../config/catalogSources');
        const renumbered = 'a'.repeat(32);
        const current = 'b'.repeat(32);
        const root = 'https://gis.example.ca/server/rest/services/ExternalLive/Planning/MapServer';
        const source = { ...getSource('oshawa-hub'), catalogUrl: 'https://feed.example/oshawa.json' };
        const record = (item, identifier, layer) => ({
            identifier, title: 'Layer ' + layer, publisher: { name: 'City of Oshawa' }, license: 'Oshawa Open Government Licence',
            landingPage: 'https://city-oshawa.opendata.arcgis.com/maps/' + item + '_' + layer,
            distribution: [{ format: 'ArcGIS GeoServices REST API', accessURL: root + '/' + layer }]
        });
        const fetchJson = jest.fn(async url => {
            if (url === source.catalogUrl) {
                return { dataset: [
                    record(renumbered, 'https://www.arcgis.com/home/item.html?id=' + renumbered, 1273),
                    record(current, 'https://www.arcgis.com/home/item.html?id=' + current + '&sublayer=1272', 1272)
                ] };
            }
            if (url.includes('/sharing/rest/content/items/')) return { owner: 'OshawaGIS', type: 'Map Service' };
            if (url === root + '/1273?f=json') return { error: { code: 500, message: 'json', details: [] } };
            if (url === root + '/1272?f=json') return { type: 'Feature Layer', geometryType: 'esriGeometryPolygon', fields: [] };
            if (url === root + '?f=json') return { layers: [{ id: 1270, name: 'ALR' }, { id: 1272, name: 'Urban Growth' }], tables: [] };
            throw new Error('unexpected request ' + url);
        });
        const pool = { query: jest.fn(async sql => sql.includes('WITH existing AS')
            ? { rows: [{ stored: 2, would_add: 0, would_delete: 1 }] }
            : { rows: [{ external_id: renumbered + ':item' }, { external_id: current + ':1272' }] }) };
        const summary = await syncMunicipalSource(source, {
            pool, dryRun: true, compareCatalogue: true, fetchJson, log: { warn: jest.fn(), error: jest.fn() }
        });
        expect(summary).toEqual(expect.objectContaining({ included: 1, failed: 0 }));
        expect(summary.exclusion_reasons).toEqual({ 'layer-gone': 1 });
        expect(pool.query).toHaveBeenLastCalledWith(expect.stringContaining('WITH existing AS'), [
            [current + ':1272'], [current + ':1272'], source.id
        ]);
    });
});

