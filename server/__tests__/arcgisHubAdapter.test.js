const adapter = require('../services/arcgisHubAdapter');
const { getSource } = require('../config/catalogSources');

const ITEM_ID = '0123456789abcdef0123456789abcdef';

function record(overrides = {}) {
    return {
        identifier: 'https://www.arcgis.com/home/item.html?id=' + ITEM_ID + '&sublayer=2',
        landingPage: 'https://city-oshawa.opendata.arcgis.com/datasets/oshawa::roads/about',
        title: 'Roads <b>2026</b>',
        description: '<p>Public <strong>road</strong> data.</p><script>bad()</script>',
        publisher: { name: 'City of Oshawa' },
        license: 'Oshawa Open Government Licence',
        keyword: ['roads', 'transportation'],
        spatial: '-79,43.8,-78.7,44',
        modified: '2026-08-01T00:00:00Z',
        distribution: [{
            format: 'ArcGIS GeoServices REST API',
            accessURL: 'https://services.arcgis.com/example/arcgis/rest/services/Roads/FeatureServer/2'
        }],
        ...overrides
    };
}

describe('ArcGIS Hub adapter', () => {
    test('normalizes a spatial leaf into a loadable snapshot, place link and live map', async () => {
        const fetchJson = jest.fn(async url => {
            if (url.includes('/sharing/rest/content/items/')) {
                return { owner: 'OshawaGIS', type: 'Feature Service', size: 1234, tags: ['roads'] };
            }
            return {
                type: 'Feature Layer',
                geometryType: 'esriGeometryPolyline',
                objectIdField: 'OBJECTID',
                displayField: 'ROAD_NAME',
                maxRecordCount: 2000,
                extent: { xmin: -79, ymin: 43.8, xmax: -78.7, ymax: 44, spatialReference: { wkid: 4326 } },
                fields: [
                    { name: 'OBJECTID', alias: 'Object ID', type: 'esriFieldTypeOID' },
                    { name: 'ROAD_NAME', alias: 'Road name', type: 'esriFieldTypeString' }
                ]
            };
        });

        const result = await adapter.enrichRecord(record(), getSource('oshawa-hub'), { fetchJson });

        expect(result.status).toBe('included');
        expect(result.value.externalId).toBe(ITEM_ID + ':2');
        expect(result.value.dataset.id).toBe('arcgis-' + ITEM_ID + '-2');
        expect(result.value.dataset.notesEn).toBe('Public road data.');
        expect(result.value.resource).toEqual(expect.objectContaining({
            format: 'CSV',
            url: 'https://hub.arcgis.com/api/download/v1/items/' + ITEM_ID + '/csv?layers=2'
        }));
        expect(result.value.places[0]).toEqual(expect.objectContaining({
            placeId: 'ca-on-oshawa', relationship: 'direct', includesDescendants: false
        }));
        expect(result.value.map).toEqual(expect.objectContaining({
            geometryType: 'polyline', serviceUrl: 'https://services.arcgis.com/example/arcgis/rest/services/Roads/FeatureServer/2'
        }));
        expect(result.value.source.licenseUrl).toMatch(/Oshawa\.pdf$/);
        expect(result.value.source.isAuthoritative).toBe(true);
        expect(result.value.organization).toEqual(expect.objectContaining({
            id: 'arcgis-publisher-city-of-oshawa',
            titleEn: 'City of Oshawa'
        }));
    });

    test('canonicalizes a placeholder Pickering publisher from the ArcGIS owner', async () => {
        const fetchJson = jest.fn(async url => url.includes('/sharing/rest/content/items/')
            ? { owner: 'OpenData_CityofPickering', type: 'Feature Service' }
            : { type: 'Feature Layer', geometryType: 'esriGeometryPolygon', fields: [] });
        const result = await adapter.enrichRecord(record({
            landingPage: 'https://opendata.pickering.ca/datasets/pickering::wards/about',
            publisher: { name: '{{source}}' },
            license: 'https://www.pickering.ca/media/depbgebg/opendatalicencepickeringv1_acc.pdf'
        }), getSource('pickering-hub'), { fetchJson });

        expect(result.status).toBe('included');
        expect(result.value.organization).toEqual(expect.objectContaining({
            id: 'arcgis-publisher-city-of-pickering',
            titleEn: 'City of Pickering'
        }));
        expect(result.value.places[0].placeId).toBe('sgc-csd-3518001');
        expect(result.value.source).toEqual(expect.objectContaining({
            isAuthoritative: true,
            raw: expect.objectContaining({ publisher: 'City of Pickering', supplied_publisher: null })
        }));
    });

    test('admits only records carrying Whitby open-licence evidence', async () => {
        const allowedFetch = jest.fn(async url => url.includes('/sharing/rest/content/items/')
            ? {
                owner: 'TownofWhitby',
                type: 'Feature Service',
                licenseInfo: '<a href="https://whitby.maps.arcgis.com/sharing/rest/content/items/223810efc31c40b3aff99dd74f809a97/data">Open Government Licence</a>'
            }
            : { type: 'Feature Layer', geometryType: 'esriGeometryPoint', fields: [] });
        const whitbyRecord = record({
            landingPage: 'https://geohub-whitby.hub.arcgis.com/datasets/whitby::parks/about',
            publisher: { name: 'Town of Whitby' },
            license: 'Custom License'
        });
        const allowed = await adapter.enrichRecord(whitbyRecord, getSource('whitby-hub'), { fetchJson: allowedFetch });
        expect(allowed.status).toBe('included');
        expect(allowed.value.places[0].placeId).toBe('sgc-csd-3518009');

        const restrictedFetch = jest.fn(async () => ({
            owner: 'TownofWhitby', type: 'Feature Service',
            licenseInfo: 'Permitted for personal, non-commercial purposes only.'
        }));
        const restricted = await adapter.enrichRecord(whitbyRecord, getSource('whitby-hub'), { fetchJson: restrictedFetch });
        expect(restricted).toEqual({
            status: 'excluded', reason: 'restricted-license', externalId: ITEM_ID + ':2'
        });
        expect(restrictedFetch).toHaveBeenCalledTimes(1);

        const missingFetch = jest.fn(async () => ({ owner: 'TownofWhitby', type: 'Feature Service' }));
        const missing = await adapter.enrichRecord(whitbyRecord, getSource('whitby-hub'), { fetchJson: missingFetch });
        expect(missing).toEqual({ status: 'excluded', reason: 'unlicensed', externalId: ITEM_ID + ':2' });
        expect(missingFetch).toHaveBeenCalledTimes(1);
    });

    test('marks mirrored Durham records non-authoritative and the regional copy authoritative', async () => {
        const fetchJson = jest.fn(async url => url.includes('/sharing/rest/content/items/')
            ? { owner: 'DurhamRegion', type: 'Feature Service' }
            : { type: 'Feature Layer', geometryType: 'esriGeometryPolyline', fields: [] });
        const durhamRecord = record({
            publisher: { name: 'Regional Municipality of Durham' },
            license: 'Region of Durham Open Data Licence v1.0'
        });
        const mirror = await adapter.enrichRecord(durhamRecord, getSource('pickering-hub'), { fetchJson });
        const original = await adapter.enrichRecord(durhamRecord, getSource('durham-hub'), { fetchJson });

        expect(mirror.value.source.isAuthoritative).toBe(false);
        expect(mirror.value.places[0]).toEqual(expect.objectContaining({
            placeId: 'ca-on-durham', relationship: 'coverage', includesDescendants: true
        }));
        expect(original.value.source.isAuthoritative).toBe(true);
        expect(original.value.places[0]).toEqual(expect.objectContaining({
            placeId: 'ca-on-durham', relationship: 'direct', includesDescendants: true
        }));
    });

    test('applies Mississauga portal terms while preserving explicit Statistics Canada licensing', async () => {
        const fetchJson = jest.fn(async url => url.includes('/sharing/rest/content/items/')
            ? { owner: 'Mississauga', type: 'Feature Service' }
            : { type: 'Feature Layer', geometryType: 'esriGeometryPolygon', fields: [] });
        const source = getSource('mississauga-hub');
        const cityRecord = record({
            landingPage: 'https://data.mississauga.ca/datasets/mississauga::wards',
            publisher: { name: 'City Of Mississauga' },
            license: null
        });
        const city = await adapter.enrichRecord(cityRecord, source, { fetchJson });
        expect(city.status).toBe('included');
        expect(city.value.places[0].placeId).toBe('sgc-csd-3521005');
        expect(city.value.source).toEqual(expect.objectContaining({
            isAuthoritative: true,
            licenseUrl: 'https://www.mississauga.ca/file/COM/CityOfMississaugaTermsOfUse.pdf'
        }));

        const census = await adapter.enrichRecord({
            ...cityRecord,
            license: 'https://www.statcan.gc.ca/en/reference/licence'
        }, source, { fetchJson });
        expect(census.value.source.licenseUrl).toBe('https://www.statcan.gc.ca/en/reference/licence');
    });

    test('applies Ottawa portal terms while preserving explicit Police licensing', async () => {
        const fetchJson = jest.fn(async url => url.includes('/sharing/rest/content/items/')
            ? { owner: 'open.ouvert@ottawa.ca', type: 'Feature Service' }
            : { type: 'Feature Layer', geometryType: 'esriGeometryPoint', fields: [] });
        const source = getSource('ottawa-hub');
        const cityRecord = record({
            landingPage: 'https://open.ottawa.ca/datasets/ottawa::parks',
            publisher: { name: 'City of Ottawa' },
            license: null
        });
        const city = await adapter.enrichRecord(cityRecord, source, { fetchJson });
        expect(city.status).toBe('included');
        expect(city.value.places[0].placeId).toBe('sgc-cd-3506');
        expect(city.value.source).toEqual(expect.objectContaining({
            isAuthoritative: true,
            licenseUrl: expect.stringContaining('/open-data-licence-version-20')
        }));

        const police = await adapter.enrichRecord({
            ...cityRecord,
            title: 'Ottawa Police Service Neighbourhoods',
            license: 'https://data.ottawapolice.ca/pages/open-data-licence'
        }, source, { fetchJson });
        expect(police.value.source).toEqual(expect.objectContaining({
            licenseTitleEn: 'Open Government Licence – Ottawa Police Service',
            licenseUrl: 'https://data.ottawapolice.ca/pages/open-data-licence'
        }));

        const placeholderFetch = jest.fn(async url => url.includes('/sharing/rest/content/items/')
            ? { owner: 'ExternalPublisher', type: 'Feature Service' }
            : { type: 'Feature Layer', geometryType: 'esriGeometryPoint', fields: [] });
        const placeholder = await adapter.enrichRecord({
            ...cityRecord,
            publisher: { name: '{{source}}' }
        }, source, { fetchJson: placeholderFetch });
        expect(placeholder).toEqual({
            status: 'excluded', reason: 'unlicensed', externalId: ITEM_ID + ':2'
        });
    });

    test('applies Halifax portal terms only to exact HRM publisher evidence', async () => {
        const fetchJson = jest.fn(async url => url.includes('/sharing/rest/content/items/')
            ? { owner: 'opendata_HRM', type: 'Feature Service' }
            : { type: 'Feature Layer', geometryType: 'esriGeometryPolygon', fields: [] });
        const source = getSource('halifax-hub');
        const cityRecord = record({
            landingPage: 'https://data-hrm.hub.arcgis.com/datasets/HRM::parks',
            publisher: { name: 'Halifax Regional Municipality' },
            license: null
        });
        const city = await adapter.enrichRecord(cityRecord, source, { fetchJson });

        expect(city.status).toBe('included');
        expect(city.value.organization.titleEn).toBe('Halifax Regional Municipality');
        expect(city.value.places[0]).toEqual(expect.objectContaining({
            placeId: 'sgc-csd-1209034', relationship: 'direct', includesDescendants: false
        }));
        expect(city.value.source).toEqual(expect.objectContaining({
            isAuthoritative: true,
            licenseTitleEn: 'Open Government Licence – Halifax',
            licenseUrl: 'https://data-hrm.hub.arcgis.com/pages/open-data-licence'
        }));

        const restricted = await adapter.enrichRecord({
            ...cityRecord,
            license: 'Reproduction is permitted for non-commercial use only.'
        }, source, { fetchJson });
        expect(restricted).toEqual({
            status: 'excluded', reason: 'restricted-license', externalId: ITEM_ID + ':2'
        });

        const externalFetch = jest.fn(async () => ({ owner: 'ExternalPublisher', type: 'Feature Service' }));
        const placeholder = await adapter.enrichRecord({
            ...cityRecord,
            publisher: { name: '{{source}}' }
        }, source, { fetchJson: externalFetch });
        expect(placeholder).toEqual({
            status: 'excluded', reason: 'unlicensed', externalId: ITEM_ID + ':2'
        });
        expect(externalFetch).toHaveBeenCalledTimes(1);
    });

    test('admits only allowlisted Hamilton City department publishers', async () => {
        const fetchJson = jest.fn(async url => url.includes('/sharing/rest/content/items/')
            ? { owner: 'Hamilton_Open_Data', type: 'Feature Service' }
            : { type: 'Feature Layer', geometryType: 'esriGeometryPolyline', fields: [] });
        const source = getSource('hamilton-hub');
        const cityRecord = record({
            landingPage: 'https://open.hamilton.ca/datasets/SpatialSolutions::roads',
            publisher: { name: 'City of Hamilton;Public Works;Hamilton Water' },
            license: null
        });
        const city = await adapter.enrichRecord(cityRecord, source, { fetchJson });

        expect(city.status).toBe('included');
        expect(city.value.organization.titleEn).toBe('City of Hamilton');
        expect(city.value.places[0]).toEqual(expect.objectContaining({
            placeId: 'sgc-cd-3525', relationship: 'direct', includesDescendants: false
        }));
        expect(city.value.source).toEqual(expect.objectContaining({
            isAuthoritative: true,
            licenseTitleEn: 'City of Hamilton Open Data Licence',
            licenseUrl: expect.stringContaining('/open-data-licence-terms-and-conditions'),
            attributionEn: 'Contains public sector Data made available under the City of Hamilton’s Open Data Licence'
        }));

        const restricted = await adapter.enrichRecord({
            ...cityRecord,
            license: 'Available for personal, non-commercial use only.'
        }, source, { fetchJson });
        expect(restricted).toEqual({
            status: 'excluded', reason: 'restricted-license', externalId: ITEM_ID + ':2'
        });

        const unfamiliar = await adapter.enrichRecord({
            ...cityRecord,
            publisher: { name: 'City of Hamilton;External Partner' }
        }, source, { fetchJson });
        expect(unfamiliar).toEqual({
            status: 'excluded', reason: 'unlicensed', externalId: ITEM_ID + ':2'
        });

        const placeholderFetch = jest.fn(async () => ({
            owner: 'ExternalPublisher', type: 'Feature Service'
        }));
        const placeholder = await adapter.enrichRecord({
            ...cityRecord,
            publisher: { name: '{{source}}' }
        }, source, { fetchJson: placeholderFetch });
        expect(placeholder).toEqual({
            status: 'excluded', reason: 'unlicensed', externalId: ITEM_ID + ':2'
        });
        expect(placeholderFetch).toHaveBeenCalledTimes(1);
    });

    test('applies Surrey portal terms only to exact City publisher evidence', async () => {
        const fetchJson = jest.fn(async url => url.includes('/sharing/rest/content/items/')
            ? { owner: 'SurreyGIS', type: 'Feature Service' }
            : { type: 'Feature Layer', geometryType: 'esriGeometryPoint', fields: [] });
        const source = getSource('surrey-hub');
        const cityRecord = record({
            landingPage: 'https://opendata-surrey.hub.arcgis.com/datasets/surrey::public-art',
            publisher: { name: 'City of Surrey' },
            license: '<p>Constraints go here</p>'
        });
        const city = await adapter.enrichRecord(cityRecord, source, { fetchJson });

        expect(city.status).toBe('included');
        expect(city.value.organization.titleEn).toBe('City of Surrey');
        expect(city.value.places[0]).toEqual(expect.objectContaining({
            placeId: 'sgc-csd-5915004', relationship: 'direct', includesDescendants: false
        }));
        expect(city.value.source).toEqual(expect.objectContaining({
            isAuthoritative: true,
            licenseTitleEn: 'Open Government License – Surrey',
            licenseUrl: expect.stringContaining('/pages/55089a19491a4fe59a41e059fd8af708'),
            attributionEn: 'Contains information licensed under the Open Government License – City of Surrey.'
        }));

        const restricted = await adapter.enrichRecord({
            ...cityRecord,
            license: 'Available for personal, non-commercial use only.'
        }, source, { fetchJson });
        expect(restricted).toEqual({
            status: 'excluded', reason: 'restricted-license', externalId: ITEM_ID + ':2'
        });

        const external = await adapter.enrichRecord({
            ...cityRecord,
            publisher: { name: 'Ministry of Education' },
            license: null
        }, source, { fetchJson });
        expect(external).toEqual({
            status: 'excluded', reason: 'unlicensed', externalId: ITEM_ID + ':2'
        });
    });

    test('admits only explicit Brampton CC BY or Statistics Canada records', async () => {
        const fetchJson = jest.fn(async url => url.includes('/sharing/rest/content/items/')
            ? { owner: 'Brampton', type: 'Feature Service' }
            : { type: 'Feature Layer', geometryType: 'esriGeometryPoint', fields: [] });
        const source = getSource('brampton-hub');
        const bramptonRecord = record({
            landingPage: 'https://geohub.brampton.ca/datasets/brampton::parks',
            publisher: { name: 'City of Brampton' },
            license: 'https://creativecommons.org/licenses/by/4.0'
        });
        const allowed = await adapter.enrichRecord(bramptonRecord, source, { fetchJson });
        expect(allowed.status).toBe('included');
        expect(allowed.value.places[0].placeId).toBe('sgc-csd-3521010');
        expect(allowed.value.source.licenseUrl).toBe('https://creativecommons.org/licenses/by/4.0/');

        const missing = await adapter.enrichRecord({ ...bramptonRecord, license: null }, source, { fetchJson });
        expect(missing).toEqual({ status: 'excluded', reason: 'unlicensed', externalId: ITEM_ID + ':2' });

        const restricted = await adapter.enrichRecord({
            ...bramptonRecord,
            license: 'Reproduction is permitted for non-commercial purposes only.'
        }, source, { fetchJson });
        expect(restricted).toEqual({ status: 'excluded', reason: 'restricted-license', externalId: ITEM_ID + ':2' });
    });

    test('uses recognized Peel licences and keeps regional third-party records non-authoritative', async () => {
        const fetchJson = jest.fn(async url => url.includes('/sharing/rest/content/items/')
            ? { owner: 'RegionOfPeel', type: 'Feature Service' }
            : { type: 'Feature Layer', geometryType: 'esriGeometryPolyline', fields: [] });
        const source = getSource('peel-hub');
        const peelRecord = record({
            landingPage: 'https://data.peelregion.ca/datasets/RegionofPeel::roads',
            publisher: { name: 'Region of Peel - Corporate Services' },
            license: 'https://data.peelregion.ca/pages/license'
        });
        const regional = await adapter.enrichRecord(peelRecord, source, { fetchJson });
        expect(regional.status).toBe('included');
        expect(regional.value.organization.titleEn).toBe('Regional Municipality of Peel');
        expect(regional.value.places[0]).toEqual(expect.objectContaining({
            placeId: 'sgc-cd-3521', relationship: 'direct', includesDescendants: true
        }));
        expect(regional.value.source).toEqual(expect.objectContaining({
            isAuthoritative: true, licenseUrl: 'https://data.peelregion.ca/pages/license'
        }));

        const census = await adapter.enrichRecord({
            ...peelRecord,
            publisher: { name: 'Statistics Canada' },
            license: 'Statistics Canada Open License'
        }, source, { fetchJson });
        expect(census.value.source).toEqual(expect.objectContaining({
            isAuthoritative: false,
            licenseUrl: 'https://www.statcan.gc.ca/en/reference/licence'
        }));

        const custom = await adapter.enrichRecord({
            ...peelRecord,
            publisher: { name: 'Canada Mortgage and Housing Corporation' },
            license: 'https://www.cmhc-schl.gc.ca/en/data-and-research/cmhc-licence-agreement-use-of-data'
        }, source, { fetchJson });
        expect(custom).toEqual({ status: 'excluded', reason: 'unlicensed', externalId: ITEM_ID + ':2' });

        const websiteTerms = await adapter.enrichRecord({
            ...peelRecord,
            license: 'https://www.peelregion.ca/privacy/terms-of-use.asp'
        }, source, { fetchJson });
        expect(websiteTerms).toEqual({ status: 'excluded', reason: 'restricted-license', externalId: ITEM_ID + ':2' });
    });

    test.each(['Group Layer', 'Annotation Layer', 'Raster Layer', 'Mosaic Layer', 'Tile Layer'])(
        'a confirmed %s remains excluded even without field metadata', async type => {
            const fetchJson = jest.fn(async url => url.includes('/sharing/rest/content/items/')
                ? { owner: 'OshawaGIS', type: 'Feature Service' }
                : { type });
            const result = await adapter.enrichRecord(record(), getSource('oshawa-hub'), { fetchJson });
            expect(result).toEqual({ status: 'excluded', reason: 'non-leaf-layer', externalId: ITEM_ID + ':2' });
        }
    );

    test('trusts placeholder publishers only on the exact configured HTTPS catalogue host', async () => {
        const source = getSource('coquitlam-hub');
        const fetchJson = jest.fn(async url => url.includes('/sharing/rest/content/items/')
            ? { owner: 'UnexpectedArcgisOwner', type: 'Feature Service' }
            : { type: 'Feature Layer', geometryType: 'esriGeometryPolygon', fields: [] });
        const placeholderRecord = record({
            landingPage: 'https://data.coquitlam.ca/datasets/coquitlam::parks',
            publisher: { name: '{{source}}' },
            license: null
        });

        const trusted = await adapter.enrichRecord(placeholderRecord, source, { fetchJson });
        expect(trusted.status).toBe('included');
        expect(trusted.value.organization.titleEn).toBe('City of Coquitlam');
        expect(trusted.value.source.raw).toEqual(expect.objectContaining({
            publisher: 'City of Coquitlam', supplied_publisher: null
        }));

        const wrongHost = await adapter.enrichRecord(placeholderRecord, {
            ...source,
            catalogUrl: 'https://mirror.example/api/feed/dcat-us/1.1.json'
        }, { fetchJson });
        expect(wrongHost).toEqual({
            status: 'excluded', reason: 'unlicensed', externalId: ITEM_ID + ':2'
        });
    });

    test.each([
        ['waterloo-region-hub', 'Cambridge, Ontario', 'City of Cambridge', 'sgc-csd-3530010', 'https://www.cambridge.ca/en/your-city/open-data.aspx'],
        ['fredericton-hub', 'City of Fredericton - Ville de Fredericton', 'City of Fredericton', 'sgc-csd-1310032', 'https://data-fredericton.opendata.arcgis.com/pages/open-data-licence'],
        ['airdrie-hub', 'GeoConnection', 'City of Airdrie', 'sgc-csd-4806021', 'https://data-airdrie.opendata.arcgis.com/pages/terms-of-use'],
        ['airdrie-hub', 'The City of Airdrie', 'City of Airdrie', 'sgc-csd-4806021', 'https://data-airdrie.opendata.arcgis.com/pages/terms-of-use']
    ])('normalizes %s publisher evidence %s without widening its licence gate', async (
        sourceId, suppliedPublisher, canonicalPublisher, placeId, licenseUrl
    ) => {
        const fetchJson = jest.fn(async url => url.includes('/sharing/rest/content/items/')
            ? { owner: 'UnrelatedArcgisOwner', type: 'Feature Service' }
            : { type: 'Feature Layer', geometryType: 'esriGeometryPolygon', fields: [] });

        const result = await adapter.enrichRecord(record({
            publisher: { name: suppliedPublisher },
            license: null
        }), getSource(sourceId), { fetchJson });

        expect(result.status).toBe('included');
        expect(result.value.organization.titleEn).toBe(canonicalPublisher);
        expect(result.value.places[0]).toEqual(expect.objectContaining({ placeId }));
        expect(result.value.source).toEqual(expect.objectContaining({
            isAuthoritative: true,
            licenseUrl,
            raw: expect.objectContaining({
                publisher: canonicalPublisher,
                supplied_publisher: suppliedPublisher
            })
        }));
    });

    test.each([
        ['lethbridge-hub', 'City of Lethbridge', 'sgc-csd-4802012'],
        ['medicine-hat-hub', 'City of Medicine Hat', 'sgc-csd-4801006'],
        ['airdrie-hub', 'City of Airdrie', 'sgc-csd-4806021'],
        ['canmore-hub', 'Town of Canmore', 'sgc-csd-4815023'],
        ['penticton-hub', 'City of Penticton', 'sgc-csd-5907041'],
        ['langley-city-hub', 'City of Langley', 'sgc-csd-5915001'],
        ['huron-hub', 'County of Huron', 'sgc-cd-3540'],
        ['cumberland-hub', 'Municipality of the County of Cumberland', 'sgc-cd-1211']
    ])('admits %s placeholders only from its exact HTTPS catalogue host', async (
        sourceId, canonicalPublisher, placeId
    ) => {
        const source = getSource(sourceId);
        const fetchJson = jest.fn(async url => url.includes('/sharing/rest/content/items/')
            ? { owner: 'UnrelatedArcgisOwner', type: 'Feature Service' }
            : { type: 'Feature Layer', geometryType: 'esriGeometryPolygon', fields: [] });
        const placeholderRecord = record({ publisher: { name: '{{source}}' }, license: null });

        const trusted = await adapter.enrichRecord(placeholderRecord, source, { fetchJson });
        expect(trusted.status).toBe('included');
        expect(trusted.value.organization.titleEn).toBe(canonicalPublisher);
        expect(trusted.value.places[0]).toEqual(expect.objectContaining({ placeId }));
        expect(trusted.value.source).toEqual(expect.objectContaining({
            isAuthoritative: true,
            raw: expect.objectContaining({ publisher: canonicalPublisher, supplied_publisher: null })
        }));

        const wrongHost = await adapter.enrichRecord(placeholderRecord, {
            ...source,
            catalogUrl: 'https://mirror.example/api/feed/dcat-us/1.1.json'
        }, { fetchJson });
        expect(wrongHost).toEqual({
            status: 'excluded', reason: 'unlicensed', externalId: ITEM_ID + ':2'
        });
    });

    test('rejects v35 third-party and explicitly restricted ArcGIS records', async () => {
        const fetchJson = jest.fn(async url => url.includes('/sharing/rest/content/items/')
            ? { owner: 'MunicipalGIS', type: 'Feature Service' }
            : { type: 'Feature Layer', geometryType: 'esriGeometryPolyline', fields: [] });

        const mapleRidge = await adapter.enrichRecord(record({
            publisher: { name: 'City of Maple Ridge' },
            license: 'This record is governed by the TransLink terms of use.'
        }), getSource('maple-ridge-hub'), { fetchJson });
        expect(mapleRidge).toEqual({
            status: 'excluded', reason: 'restricted-license', externalId: ITEM_ID + ':2'
        });

        const poco = await adapter.enrichRecord(record({
            publisher: { name: 'City of Port Coquitlam' },
            license: 'PoCoMap is available for internal business and personal purpose only.'
        }), getSource('port-coquitlam-hub'), { fetchJson });
        expect(poco).toEqual({
            status: 'excluded', reason: 'restricted-license', externalId: ITEM_ID + ':2'
        });

        const thirdParty = await adapter.enrichRecord(record({
            publisher: { name: 'Metro Vancouver' },
            license: null
        }), getSource('new-westminster-hub'), { fetchJson });
        expect(thirdParty).toEqual({
            status: 'excluded', reason: 'unlicensed', externalId: ITEM_ID + ':2'
        });
    });

    test('excludes configured unavailable ArcGIS service families without fetching their metadata', async () => {
        const fetchJson = jest.fn(async url => {
            if (url.includes('/sharing/rest/content/items/')) {
                return { owner: 'CityOfAbbotsford', type: 'Feature Service' };
            }
            throw new Error('unavailable service metadata should not be fetched');
        });
        const result = await adapter.enrichRecord(record({
            publisher: { name: 'City of Abbotsford' },
            license: null,
            distribution: [{
                format: 'ArcGIS GeoServices REST API',
                accessURL: 'https://maps.abbotsford.ca/arcgis/rest/services/GeocortexExt/Public/MapServer/2'
            }]
        }), getSource('abbotsford-hub'), { fetchJson });

        expect(result).toEqual({
            status: 'excluded', reason: 'unavailable-service', externalId: ITEM_ID + ':2'
        });
        expect(fetchJson).toHaveBeenCalledTimes(1);
    });

    test('extracts canonical item/layer identities and strips unsafe markup', () => {
        expect(adapter.identityFor(record())).toEqual({ itemId: ITEM_ID, layerId: 2 });
        expect(adapter.htmlToText('<p>A &amp; B</p><style>x</style><script>y</script>')).toBe('A & B');
    });
});

describe('ArcGIS Hub records listed at service level (November 2026 feeds)', () => {
    const ROOT = 'https://services6.arcgis.com/org/arcgis/rest/services/Paramedics/FeatureServer';
    const ITEM_JSON = { owner: 'OshawaGIS', type: 'Feature Service', tags: [] };
    const LAYER_JSON = {
        type: 'Table', objectIdField: 'OBJECTID',
        fields: [{ name: 'OBJECTID', alias: 'Object ID', type: 'esriFieldTypeOID' }]
    };

    function serviceRecord(overrides = {}) {
        return record({
            identifier: 'https://www.arcgis.com/home/item.html?id=' + ITEM_ID,
            landingPage: 'https://city-oshawa.opendata.arcgis.com/maps/' + ITEM_ID + '_0',
            title: 'Paramedics Events, Responses and Transports',
            spatial: null,
            distribution: [
                { format: 'Web Page', accessURL: 'https://city-oshawa.opendata.arcgis.com/maps/' + ITEM_ID + '_0' },
                { format: 'ArcGIS GeoServices REST API', accessURL: ROOT }
            ],
            ...overrides
        });
    }

    // Answers exactly the URLs a test expects; anything else is a test failure.
    function answers(map) {
        return jest.fn(async url => {
            if (url.includes('/sharing/rest/content/items/')) return ITEM_JSON;
            if (Object.prototype.hasOwnProperty.call(map, url)) {
                const value = map[url];
                if (value instanceof Error) throw value;
                return value;
            }
            throw new Error('unexpected request ' + url);
        });
    }

    function keys(records) {
        return records.map(entry => adapter.canonicalKey(adapter.identityFor(entry)));
    }

    function httpError(status) {
        const error = new Error('upstream JSON returned ' + status);
        error.code = status === 429 || status >= 500 ? 'UPSTREAM_JSON_RETRY' : 'UPSTREAM_JSON_STATUS';
        error.status = status;
        return error;
    }

    test('maps a single-table service back to the layer CanQuery stores, whatever the landing page says', async () => {
        const fetchJson = answers({
            [ROOT + '?f=json']: { layers: [], tables: [{ id: 8, name: 'Paramedics Events' }] },
            [ROOT + '/8?f=json']: LAYER_JSON
        });
        const records = await adapter.expandServiceRecords([serviceRecord()], getSource('oshawa-hub'), {
            fetchJson, knownKeys: [ITEM_ID + ':8']
        });
        expect(keys(records)).toEqual([ITEM_ID + ':8']);
        expect(records[0].title).toBe('Paramedics Events, Responses and Transports');

        const result = await adapter.enrichRecord(records[0], getSource('oshawa-hub'), { fetchJson });
        expect(result.status).toBe('included');
        expect(result.value.externalId).toBe(ITEM_ID + ':8');
        expect(result.value.dataset.id).toBe('arcgis-' + ITEM_ID + '-8');
        expect(result.value.resource.url).toBe('https://hub.arcgis.com/api/download/v1/items/' + ITEM_ID + '/csv?layers=8');
        expect(fetchJson).toHaveBeenCalledWith(ROOT + '/8?f=json', undefined);
    });

    test('keeps a stored item-level identity and gives it the single layer for its download', async () => {
        const fetchJson = answers({
            [ROOT + '?f=json']: { layers: [{ id: 3, name: 'Roads', type: 'Feature Layer' }], tables: [] },
            [ROOT + '/3?f=json']: { ...LAYER_JSON, type: 'Feature Layer', geometryType: 'esriGeometryPolyline' }
        });
        const records = await adapter.expandServiceRecords([serviceRecord()], getSource('oshawa-hub'), {
            fetchJson, knownKeys: [ITEM_ID + ':item']
        });
        expect(keys(records)).toEqual([ITEM_ID + ':item']);
        expect(records.expansion.kept_item_level).toBe(1);

        const result = await adapter.enrichRecord(records[0], getSource('oshawa-hub'), { fetchJson });
        expect(result.value.externalId).toBe(ITEM_ID + ':item');
        expect(result.value.resource.url).toBe('https://hub.arcgis.com/api/download/v1/items/' + ITEM_ID + '/csv?layers=3');
        expect(result.value.map.serviceUrl).toBe(ROOT + '/3');
    });

    test('lists every leaf of a new multi-layer service under its own name and page', async () => {
        const fetchJson = answers({
            [ROOT + '?f=json']: {
                layers: [
                    { id: 2, name: 'Street lights', subLayerIds: [0, 1] },
                    { id: 0, name: 'Street Light Conduit' },
                    { id: 1, name: 'Street Light Power Supply' }
                ],
                tables: []
            }
        });
        const records = await adapter.expandServiceRecords([serviceRecord()], getSource('oshawa-hub'), { fetchJson, knownKeys: [] });
        expect(keys(records)).toEqual([ITEM_ID + ':0', ITEM_ID + ':1']);
        expect(records.map(entry => entry.title)).toEqual(['Street Light Conduit', 'Street Light Power Supply']);
        expect(records[1].landingPage).toBe('https://city-oshawa.opendata.arcgis.com/maps/' + ITEM_ID + '_1');
        expect(records[1].distribution[1].accessURL).toBe(ROOT + '/1');
    });

    test('brings back only the stored layers of a known service and reports the others', async () => {
        const fetchJson = answers({
            [ROOT + '?f=json']: { layers: [{ id: 5, name: 'A' }, { id: 6, name: 'B' }, { id: 7, name: 'C' }] }
        });
        const records = await adapter.expandServiceRecords([serviceRecord()], getSource('oshawa-hub'), {
            fetchJson, knownKeys: [ITEM_ID + ':5', ITEM_ID + ':7']
        });
        expect(keys(records)).toEqual([ITEM_ID + ':5', ITEM_ID + ':7']);
        expect(records.expansion.extra_layers).toBe(1);
    });

    test('a service that cannot be read this run keeps every stored layer as a failure, not a deletion', async () => {
        for (const answer of [{ error: { code: 500, message: 'Internal error' } }, httpError(503)]) {
            const fetchJson = answers({ [ROOT + '?f=json']: answer });
            const records = await adapter.expandServiceRecords([serviceRecord()], getSource('oshawa-hub'), {
                fetchJson, knownKeys: [ITEM_ID + ':0', ITEM_ID + ':1']
            });
            expect(keys(records)).toEqual([ITEM_ID + ':0', ITEM_ID + ':1']);
            for (const entry of records) {
                const result = await adapter.enrichRecord(entry, getSource('oshawa-hub'), { fetchJson });
                expect(result.status).toBe('failed');
            }
            expect(records.expansion.unreadable_services).toBe(1);
        }
    });

    test('an empty or incomplete root response protects every stored layer', async () => {
        for (const answer of [
            { currentVersion: 11 }, { message: 'Forbidden' }, { layers: [] }, { layers: null, tables: null },
            { layers: [], tables: [], capabilities: 'Map,TilesOnly' },
            { layers: [{ id: 0 }, { id: 0 }] }, { layers: [{ id: '00' }], tables: [{ id: 0 }] },
            { layers: null, tables: [{ id: 1 }] }, { layers: [{ id: 1 }], tables: null },
            { layers: {} }, { layers: [{ id: 0 }, { id: null }] }, { layers: [{ id: 0 }, { name: 'missing id' }] }
        ]) {
            const fetchJson = answers({ [ROOT + '?f=json']: answer });
            const records = await adapter.expandServiceRecords([serviceRecord()], getSource('oshawa-hub'), {
                fetchJson, knownKeys: [ITEM_ID + ':0', ITEM_ID + ':1']
            });
            expect(keys(records)).toEqual([ITEM_ID + ':0', ITEM_ID + ':1']);
            for (const entry of records) {
                expect((await adapter.enrichRecord(entry, getSource('oshawa-hub'), { fetchJson })).status).toBe('failed');
            }
        }
    });

    test('a multi-layer service listed by one old-form record at its root keeps its parent and other layers', async () => {
        const fetchJson = answers({
            [ROOT + '?f=json']: { layers: [{ id: 0, name: 'Sensor locations' }, { id: 1, name: 'Readings' },
                { id: 2, name: 'Gateways' }], tables: [] }
        });
        const oldForm = serviceRecord({
            identifier: 'https://www.arcgis.com/home/item.html?id=' + ITEM_ID + '&sublayer=0',
            title: 'IoT Sensors'
        });
        const records = await adapter.expandServiceRecords([oldForm], getSource('oshawa-hub'), {
            fetchJson, knownKeys: [ITEM_ID + ':item', ITEM_ID + ':0', ITEM_ID + ':1', ITEM_ID + ':2']
        });
        expect(keys(records)).toEqual([ITEM_ID + ':0', ITEM_ID + ':item', ITEM_ID + ':1', ITEM_ID + ':2']);
        expect(records.map(entry => entry.title)).toEqual(['Sensor locations', 'IoT Sensors', 'Readings', 'Gateways']);
        expect(records.expansion.sibling_services).toBe(1);

        // Nothing more is read when the old-form records already give back everything stored.
        const quiet = answers({});
        const alone = await adapter.expandServiceRecords([serviceRecord({
            identifier: 'https://www.arcgis.com/home/item.html?id=' + ITEM_ID + '&sublayer=0'
        })], getSource('oshawa-hub'), { fetchJson: quiet, knownKeys: [ITEM_ID + ':0'] });
        expect(keys(alone)).toEqual([ITEM_ID + ':0']);
        expect(quiet).not.toHaveBeenCalled();

        // A root that cannot be read keeps the stored parent and layers as failures beside the old-form record.
        const failing = answers({ [ROOT + '?f=json']: httpError(503) });
        const kept = await adapter.expandServiceRecords([serviceRecord({
            identifier: 'https://www.arcgis.com/home/item.html?id=' + ITEM_ID + '&sublayer=0'
        })], getSource('oshawa-hub'), { fetchJson: failing, knownKeys: [ITEM_ID + ':item', ITEM_ID + ':0', ITEM_ID + ':1'] });
        expect(keys(kept).sort()).toEqual([ITEM_ID + ':0', ITEM_ID + ':1', ITEM_ID + ':item'].sort());
    });

    test('a null sibling listing still admits an unambiguous numbered table', async () => {
        const source = getSource('oshawa-hub');
        const fetchJson = answers({
            [ROOT + '?f=json']: { layers: null, tables: [{ id: 3 }] },
            [ROOT + '/3?f=json']: LAYER_JSON
        });
        for (const knownKeys of [[], [ITEM_ID + ':3']]) {
            const [table] = await adapter.expandServiceRecords([serviceRecord()], source, { fetchJson, knownKeys });
            const result = await adapter.enrichRecord(table, source, { fetchJson });
            expect(result.value.externalId).toBe(ITEM_ID + ':3');
        }
    });

    test('a tile-only imagery service with null tables keeps its parent link and listed layers', async () => {
        const source = getSource('oshawa-hub');
        const layers = [
            { id: 0, subLayerIds: [1, 2, 3] }, { id: 1, name: 'Boundary' },
            { id: 2, name: 'Footprint' }, { id: 3, name: 'Image' }
        ];
        const fetchJson = answers({
            [ROOT + '?f=json']: { layers, tables: null, capabilities: 'Map,TilesOnly,Tilemap' },
            [ROOT + '/1?f=json']: LAYER_JSON,
            [ROOT + '/2?f=json']: LAYER_JSON
        });
        const knownKeys = [ITEM_ID + ':item', ITEM_ID + ':1', ITEM_ID + ':2'];
        const records = await adapter.expandServiceRecords([serviceRecord()], source, { fetchJson, knownKeys });
        expect(keys(records)).toEqual(knownKeys);
        const results = await Promise.all(records.map(entry => adapter.enrichRecord(entry, source, { fetchJson })));
        expect(results.map(result => result.status)).toEqual(['included', 'included', 'included']);
        expect(results.map(result => result.value.resource.format)).toEqual(['API', 'CSV', 'CSV']);
    });

    test('a stored tile layer without fields needs a matching leaf and explicit TilesOnly confirmation', async () => {
        const source = getSource('oshawa-hub');
        const root = 'https://tiles.arcgis.com/tiles/org/arcgis/rest/services/Legend/MapServer';
        const record = serviceRecord({
            distribution: [{ format: 'ArcGIS GeoServices REST API', accessURL: root }]
        });
        const rootInfo = { layers: [{ id: 46, name: 'Legend' }], tables: null, capabilities: 'Map,TilesOnly,Tilemap' };
        const description = { id: 46, name: 'Legend', type: 'Feature Layer', geometryType: 'esriGeometryPolygon' };
        const read = async (changes, service = rootInfo, stored = true) => {
            const fetchJson = answers({
                [root + '?f=json']: service,
                [root + '/46?f=json']: { ...description, ...changes }
            });
            const [layer] = await adapter.expandServiceRecords([record], source, {
                fetchJson, knownKeys: stored ? [ITEM_ID + ':46'] : []
            });
            const result = await adapter.enrichRecord(layer, source, { fetchJson });
            expect(fetchJson.mock.calls.filter(([url]) => url === root + '?f=json')).toHaveLength(1);
            return result;
        };
        const result = await read({});
        expect(result.status).toBe('included');
        expect(result.value.map).toMatchObject({ fields: [], geometryType: 'polygon', serviceUrl: root + '/46' });
        expect((await read({}, rootInfo, false)).reason).toBe('layer-unreadable');
        expect((await read({}, { ...rootInfo, capabilities: 'Map' })).status).toBe('failed');
        for (const change of [{ id: 47 }, { name: '' }, { fields: null }, { fields: [{}] }, { type: 'Table' }]) {
            expect((await read(change)).status).toBe('failed');
        }
    });

    test('an explicit tile layer with no fields stays protected when its root cannot confirm it', async () => {
        const source = getSource('oshawa-hub');
        const root = 'https://tiles.arcgis.com/tiles/org/arcgis/rest/services/Boundaries/MapServer';
        const layer = serviceRecord({
            identifier: 'https://www.arcgis.com/home/item.html?id=' + ITEM_ID + '&sublayer=1',
            distribution: [{ format: 'ArcGIS GeoServices REST API', accessURL: root + '/1' }]
        });
        for (const reply of [
            httpError(503), { error: { code: 500 } },
            { capabilities: 'TilesOnly', layers: [{ id: 2 }] },
            { capabilities: 'TilesOnly', layers: [{ id: 1, subLayerIds: [2] }, { id: 2 }] }
        ]) {
            const fetchJson = answers({
                [root + '?f=json']: reply,
                [root + '/1?f=json']: { id: 1, name: 'Boundary', type: 'Feature Layer', geometryType: 'esriGeometryPolygon' }
            });
            const [entry] = await adapter.expandServiceRecords([layer], source, {
                fetchJson, knownKeys: [ITEM_ID + ':1']
            });
            expect((await adapter.enrichRecord(entry, source, { fetchJson })).status).toBe('failed');
            expect(fetchJson).toHaveBeenCalledWith(root + '?f=json', undefined);
        }
    });

    test('a null table list cannot prove a layer disappeared or identify a single remaining layer', async () => {
        const source = getSource('oshawa-hub');
        for (const [layers, capabilities, stored] of [
            [[{ id: 1 }, { id: 3 }], 'Map,TilesOnly', ['item', '1', '2']],
            [[{ id: 0, subLayerIds: [1] }, { id: 1 }], 'Map,TilesOnly', ['item']],
            [[{ id: 1 }, { id: 2 }], 'Map', ['item', '1', '2']]
        ]) {
            const fetchJson = answers({ [ROOT + '?f=json']: { layers, tables: null, capabilities } });
            const knownKeys = stored.map(key => ITEM_ID + ':' + key);
            const records = await adapter.expandServiceRecords([serviceRecord()], source, { fetchJson, knownKeys });
            expect(keys(records)).toEqual(knownKeys);
            for (const entry of records) {
                expect((await adapter.enrichRecord(entry, source, { fetchJson })).status).toBe('failed');
            }
        }
    });

    test('a tile-only service, which names its layers as null, is a link when stored and is left out otherwise', async () => {
        const fetchJson = answers({ [ROOT + '?f=json']: { currentVersion: 11, layers: null, tables: null, capabilities: 'Map,TilesOnly' } });
        const stored = await adapter.expandServiceRecords([serviceRecord()], getSource('oshawa-hub'), {
            fetchJson, knownKeys: [ITEM_ID + ':item']
        });
        expect(stored.expansion.kept_service_links).toBe(1);
        expect((await adapter.enrichRecord(stored[0], getSource('oshawa-hub'), { fetchJson })).value.resource.format).toBe('API');
        const fresh = await adapter.expandServiceRecords([serviceRecord()], getSource('oshawa-hub'), { fetchJson, knownKeys: [] });
        expect((await adapter.enrichRecord(fresh[0], getSource('oshawa-hub'), { fetchJson })).reason).toBe('no-table-layer');
    });

    test('a never-stored layer whose read throws waits, a stored one fails', async () => {
        const fetchJson = answers({
            [ROOT + '?f=json']: { layers: [{ id: 0, name: 'A' }] },
            [ROOT + '/0?f=json']: httpError(503)
        });
        const fresh = await adapter.expandServiceRecords([serviceRecord()], getSource('oshawa-hub'), { fetchJson, knownKeys: [] });
        expect((await adapter.enrichRecord(fresh[0], getSource('oshawa-hub'), { fetchJson })).reason).toBe('layer-unreadable');
        const stored = await adapter.expandServiceRecords([serviceRecord()], getSource('oshawa-hub'), {
            fetchJson, knownKeys: [ITEM_ID + ':0']
        });
        await expect(adapter.enrichRecord(stored[0], getSource('oshawa-hub'), { fetchJson })).rejects.toThrow('503');
    });

    test.each([
        null, {}, [], { type: ' ' }, { type: 'Feature Layer' }, { type: 'Problem', message: 'busy' },
        { type: 'Feature Layer', geometryType: 'esriGeometryUnknown', fields: [] },
        { type: 'Feature Layer', geometryType: 'esriGeometryPoint' },
        { type: 'Table' }, { type: 'Table', fields: null }, { type: 'Table', fields: [{}] }
    ])(
        'an incomplete layer response %j preserves its stored identity and leaves a new one waiting',
        async metadata => {
            const fetchJson = answers({
                [ROOT + '?f=json']: { layers: [{ id: 0, name: 'Roads' }] },
                [ROOT + '/0?f=json']: metadata
            });
            const source = getSource('oshawa-hub');
            const [stored] = await adapter.expandServiceRecords([serviceRecord()], source, {
                fetchJson, knownKeys: [ITEM_ID + ':0']
            });
            expect((await adapter.enrichRecord(stored, source, { fetchJson })).status).toBe('failed');
            const [fresh] = await adapter.expandServiceRecords([serviceRecord()], source, { fetchJson, knownKeys: [] });
            expect((await adapter.enrichRecord(fresh, source, { fetchJson })).reason).toBe('layer-unreadable');
        }
    );

    test('an old-form record keeps the renumbering rule to what is stored for its whole item', async () => {
        const fetchJson = answers({ [ROOT + '?f=json']: { layers: [{ id: 0, name: 'A' }, { id: 1, name: 'B' }, { id: 2, name: 'C' }] } });
        const records = await adapter.expandServiceRecords([serviceRecord({
            identifier: 'https://www.arcgis.com/home/item.html?id=' + ITEM_ID + '&sublayer=0'
        })], getSource('oshawa-hub'), { fetchJson, knownKeys: [ITEM_ID + ':0', ITEM_ID + ':7'] });
        // Layer 7 is gone (swept); layers 1 and 2 are counted, not added, as for any known service.
        expect(keys(records)).toEqual([ITEM_ID + ':0']);
        expect(records.expansion.renumbered_services).toBe(0);
        expect(records.expansion.extra_layers).toBe(2);
    });

    test('never changes the caller\'s feed records, and the kept parent lands on the item\'s page', async () => {
        const fetchJson = answers({ [ROOT + '?f=json']: { layers: [{ id: 0, name: 'Layer zero' }, { id: 1, name: 'Layer one' }] } });
        const oldForm = serviceRecord({
            identifier: 'https://www.arcgis.com/home/item.html?id=' + ITEM_ID + '&sublayer=0',
            landingPage: 'https://city-oshawa.opendata.arcgis.com/datasets/' + ITEM_ID + '_0',
            title: 'Item title'
        });
        const before = JSON.stringify(oldForm);
        const records = await adapter.expandServiceRecords([oldForm], getSource('oshawa-hub'), {
            fetchJson, knownKeys: [ITEM_ID + ':item', ITEM_ID + ':0', ITEM_ID + ':1']
        });
        expect(JSON.stringify(oldForm)).toBe(before);
        expect(Object.getOwnPropertySymbols(oldForm)).toEqual([]);
        const parent = records.find(entry => adapter.canonicalKey(adapter.identityFor(entry)) === ITEM_ID + ':item');
        expect(parent.landingPage).toBe('https://city-oshawa.opendata.arcgis.com/datasets/' + ITEM_ID);
        expect(records[0].title).toBe('Layer zero');
    });

    test('brings in the current layers of a service that renumbered all of its stored ones', async () => {
        const fetchJson = answers({ [ROOT + '?f=json']: { layers: [{ id: 0, name: 'A' }, { id: 1, name: 'B' }] } });
        const records = await adapter.expandServiceRecords([serviceRecord()], getSource('oshawa-hub'), {
            fetchJson, knownKeys: [ITEM_ID + ':5', ITEM_ID + ':6']
        });
        expect(keys(records)).toEqual([ITEM_ID + ':0', ITEM_ID + ':1']);
        expect(records.expansion.renumbered_services).toBe(1);
    });

    test('a never-stored layer whose read errors waits, a stored one fails', async () => {
        const fetchJson = answers({
            [ROOT + '?f=json']: { layers: [{ id: 0, name: 'A' }, { id: 1, name: 'B' }] },
            [ROOT + '/0?f=json']: { error: { code: 500, message: 'busy' } },
            [ROOT + '/1?f=json']: { error: { code: 500, message: 'busy' } }
        });
        const records = await adapter.expandServiceRecords([serviceRecord()], getSource('oshawa-hub'), {
            fetchJson, knownKeys: []
        });
        const results = await Promise.all(records.map(entry => adapter.enrichRecord(entry, getSource('oshawa-hub'), { fetchJson })));
        expect(results.map(result => result.reason)).toEqual(['layer-unreadable', 'layer-unreadable']);
        const storedRecords = await adapter.expandServiceRecords([serviceRecord()], getSource('oshawa-hub'), {
            fetchJson, knownKeys: [ITEM_ID + ':0', ITEM_ID + ':1']
        });
        const storedResults = await Promise.all(storedRecords.map(entry => adapter.enrichRecord(entry, getSource('oshawa-hub'), { fetchJson })));
        expect(storedResults.map(result => result.status)).toEqual(['failed', 'failed']);
    });

    // Summerland, November 2026: services republished with new layer ids while the feed still names the old ones;
    // ArcGIS Server answers a layer id it no longer has with error 500 "json".
    function atLayer(layer, identifier = 'https://www.arcgis.com/home/item.html?id=' + ITEM_ID) {
        return serviceRecord({
            identifier,
            landingPage: 'https://city-oshawa.opendata.arcgis.com/maps/' + ITEM_ID + '_' + layer,
            distribution: [{ format: 'ArcGIS GeoServices REST API', accessURL: ROOT + '/' + layer }]
        });
    }

    test('a stored layer that its readable service no longer lists is gone, in either record form', async () => {
        for (const [feedRecord, stored] of [
            [atLayer(1273), ITEM_ID + ':item'],
            [atLayer(1273, 'https://www.arcgis.com/home/item.html?id=' + ITEM_ID + '&sublayer=1273'), ITEM_ID + ':1273']
        ]) {
            const fetchJson = answers({
                [ROOT + '/1273?f=json']: { error: { code: 500, message: 'json', details: [] } },
                [ROOT + '?f=json']: { layers: [{ id: 1270, name: 'ALR' }, { id: 1272, name: 'Urban Growth' }], tables: [] }
            });
            const records = await adapter.expandServiceRecords([feedRecord], getSource('oshawa-hub'), {
                fetchJson, knownKeys: [stored]
            });
            expect(keys(records)).toEqual([stored]);
            const result = await adapter.enrichRecord(records[0], getSource('oshawa-hub'), { fetchJson });
            expect(result).toEqual({ status: 'excluded', reason: 'layer-gone', externalId: stored });
        }
    });

    test('a record whose own layer id and link disagree is gone only when the root lists neither', async () => {
        const feedRecord = atLayer(7, 'https://www.arcgis.com/home/item.html?id=' + ITEM_ID + '&sublayer=5');
        for (const [listing, status] of [[[{ id: 7 }], 'failed'], [[{ id: 5 }], 'failed'], [[{ id: 9 }], 'excluded']]) {
            const fetchJson = answers({
                [ROOT + '/7?f=json']: { error: { code: 500, message: 'json' } },
                [ROOT + '?f=json']: { layers: listing, tables: [] }
            });
            const records = await adapter.expandServiceRecords([feedRecord], getSource('oshawa-hub'), {
                fetchJson, knownKeys: [ITEM_ID + ':5']
            });
            expect(keys(records)).toEqual([ITEM_ID + ':5']);
            expect((await adapter.enrichRecord(records[0], getSource('oshawa-hub'), { fetchJson })).status).toBe(status);
        }
    });

    test('a stored layer whose read errors stays a failure while its service lists it or says nothing', async () => {
        const roots = [
            { layers: [{ id: 1272, name: 'Urban Growth' }], tables: [] },
            { layers: [], tables: [{ id: 1272, name: 'Urban Growth' }] },
            // A listing without one layer id proves nothing: a service caught mid-republish, or tile-only.
            { layers: [], tables: [] },
            { layers: null, tables: null, capabilities: 'Map,TilesOnly' },
            { layers: [{ name: 'No id' }], tables: [] },
            { layers: [{ id: 1 }, { id: null }] },
            { layers: [{ id: 1 }, { id: '1' }] },
            { layers: null, tables: [{ id: 1 }] },
            { error: { code: 500, message: 'Error handling service request' } },
            { error: { code: 404, message: 'Service not found' } },
            { currentVersion: 11 },
            httpError(503)
        ];
        for (const root of roots) {
            const fetchJson = answers({
                [ROOT + '/1272?f=json']: { error: { code: 500, message: 'Error handling service request' } },
                [ROOT + '?f=json']: root
            });
            const records = await adapter.expandServiceRecords([atLayer(1272)], getSource('oshawa-hub'), {
                fetchJson, knownKeys: [ITEM_ID + ':item']
            });
            const result = await adapter.enrichRecord(records[0], getSource('oshawa-hub'), { fetchJson });
            expect(result.status).toBe('failed');
            expect(result.error.message).toBe('ArcGIS layer error 500: Error handling service request');
        }
        // A read that throws (a timeout, an HTTP failure) is this run's failure: no root is read for it.
        const throwing = answers({ [ROOT + '/1272?f=json']: httpError(503) });
        const records = await adapter.expandServiceRecords([atLayer(1272)], getSource('oshawa-hub'), {
            fetchJson: throwing, knownKeys: [ITEM_ID + ':item']
        });
        await expect(adapter.enrichRecord(records[0], getSource('oshawa-hub'), { fetchJson: throwing })).rejects.toThrow('503');
        expect(throwing.mock.calls.some(([url]) => url === ROOT + '?f=json')).toBe(false);
    });

    test('reads a service root once a run for all of its failing stored layers, and never for new ones', async () => {
        const fetchJson = answers({
            [ROOT + '?f=json']: { layers: [{ id: 1203, name: 'Building Footprints' }], tables: [] },
            [ROOT + '/1200?f=json']: { error: { code: 500, message: 'json' } },
            [ROOT + '/1201?f=json']: { error: { code: 500, message: 'json' } },
            [ROOT + '/1202?f=json']: { error: { code: 500, message: 'json' } }
        });
        const feed = [1200, 1201, 1202].map(layer =>
            atLayer(layer, 'https://www.arcgis.com/home/item.html?id=' + ITEM_ID + '&sublayer=' + layer));
        const records = await adapter.expandServiceRecords(feed, getSource('oshawa-hub'), {
            fetchJson, knownKeys: [ITEM_ID + ':1200', ITEM_ID + ':1201']
        });
        const results = await Promise.all(records.map(entry => adapter.enrichRecord(entry, getSource('oshawa-hub'), { fetchJson })));
        expect(results.map(result => result.reason)).toEqual(['layer-gone', 'layer-gone', 'layer-unreadable']);
        expect(fetchJson.mock.calls.filter(([url]) => url === ROOT + '?f=json')).toHaveLength(1);

        // A root read that throws is shared too: both stored layers stay failures after one attempt.
        const failing = answers({
            [ROOT + '?f=json']: httpError(503),
            [ROOT + '/1200?f=json']: { error: { code: 500, message: 'json' } },
            [ROOT + '/1201?f=json']: { error: { code: 500, message: 'json' } }
        });
        const kept = await adapter.expandServiceRecords(feed.slice(0, 2), getSource('oshawa-hub'), {
            fetchJson: failing, knownKeys: [ITEM_ID + ':1200', ITEM_ID + ':1201']
        });
        const keptResults = await Promise.all(kept.map(entry => adapter.enrichRecord(entry, getSource('oshawa-hub'), { fetchJson: failing })));
        expect(keptResults.map(result => result.status)).toEqual(['failed', 'failed']);
        expect(failing.mock.calls.filter(([url]) => url === ROOT + '?f=json')).toHaveLength(1);
    });

    test('reuses the root answer discover() read for a service listed at its root', async () => {
        const fetchJson = answers({
            [ROOT + '?f=json']: { layers: [{ id: 0, name: 'A' }, { id: 1, name: 'B' }] },
            [ROOT + '/0?f=json']: { error: { code: 500, message: 'json' } },
            [ROOT + '/1?f=json']: LAYER_JSON
        });
        const records = await adapter.expandServiceRecords([serviceRecord()], getSource('oshawa-hub'), {
            fetchJson, knownKeys: [ITEM_ID + ':0', ITEM_ID + ':1']
        });
        const results = await Promise.all(records.map(entry => adapter.enrichRecord(entry, getSource('oshawa-hub'), { fetchJson })));
        // Layer 0 is still listed, so its error is this run's failure; the root was read once, by discover().
        expect(results.map(result => result.status)).toEqual(['failed', 'included']);
        expect(fetchJson.mock.calls.filter(([url]) => url === ROOT + '?f=json')).toHaveLength(1);
    });

    test('a service that answers it is gone or private is excluded, so a verified sweep can remove it', async () => {
        for (const answer of [{ error: { code: 403, message: 'You do not have permissions' } },
            { error: { code: 499, message: 'Token Required' } }]) {
            const fetchJson = answers({ [ROOT + '?f=json']: answer });
            const records = await adapter.expandServiceRecords([serviceRecord()], getSource('oshawa-hub'), {
                fetchJson, knownKeys: [ITEM_ID + ':0']
            });
            const result = await adapter.enrichRecord(records[0], getSource('oshawa-hub'), { fetchJson });
            expect(result).toEqual({ status: 'excluded', reason: 'service-unavailable', externalId: ITEM_ID + ':item' });
        }
    });

    test('a bare HTTP refusal counts as gone only when the item itself is gone', async () => {
        const itemUrl = 'https://www.arcgis.com/sharing/rest/content/items/' + ITEM_ID + '?f=json';
        const gone = jest.fn(async url => {
            if (url === ROOT + '?f=json') throw httpError(404);
            if (url === itemUrl) return { error: { code: 400, message: 'Item does not exist or is inaccessible.' } };
            throw new Error('unexpected request ' + url);
        });
        const goneRecords = await adapter.expandServiceRecords([serviceRecord()], getSource('oshawa-hub'), {
            fetchJson: gone, knownKeys: [ITEM_ID + ':0']
        });
        expect(goneRecords.expansion.gone_services).toBe(1);
        expect((await adapter.enrichRecord(goneRecords[0], getSource('oshawa-hub'), { fetchJson: gone })).reason)
            .toBe('service-unavailable');

        // A firewall's 403 in front of a service whose item still answers keeps the stored layers.
        const blocked = answers({ [ROOT + '?f=json']: httpError(403) });
        const blockedRecords = await adapter.expandServiceRecords([serviceRecord()], getSource('oshawa-hub'), {
            fetchJson: blocked, knownKeys: [ITEM_ID + ':0']
        });
        expect(keys(blockedRecords)).toEqual([ITEM_ID + ':0']);
        expect((await adapter.enrichRecord(blockedRecords[0], getSource('oshawa-hub'), { fetchJson: blocked })).status).toBe('failed');
    });

    test('an unreadable service CanQuery stores nothing for waits, without using the failure allowance', async () => {
        const fetchJson = answers({ [ROOT + '?f=json']: httpError(503) });
        const records = await adapter.expandServiceRecords([serviceRecord()], getSource('oshawa-hub'), { fetchJson, knownKeys: [] });
        expect(records.expansion.unreadable_new).toBe(1);
        expect(await adapter.enrichRecord(records[0], getSource('oshawa-hub'), { fetchJson }))
            .toEqual({ status: 'excluded', reason: 'service-unreadable', externalId: ITEM_ID + ':item' });
    });

    test('keeps a stored parent record of a multi-layer service as a link to the service, beside its layers', async () => {
        const fetchJson = answers({
            [ROOT + '?f=json']: { layers: [{ id: 2, name: 'Plan' }, { id: 3, name: 'Map' }], tables: [] },
            [ROOT + '/2?f=json']: LAYER_JSON,
            [ROOT + '/3?f=json']: LAYER_JSON
        });
        const withLayers = await adapter.expandServiceRecords([serviceRecord()], getSource('oshawa-hub'), {
            fetchJson, knownKeys: [ITEM_ID + ':item', ITEM_ID + ':2', ITEM_ID + ':3']
        });
        expect(keys(withLayers)).toEqual([ITEM_ID + ':item', ITEM_ID + ':2', ITEM_ID + ':3']);
        expect(withLayers.expansion).toEqual(expect.objectContaining({ kept_service_links: 1, expanded_layers: 2, extra_layers: 0 }));
        const parent = await adapter.enrichRecord(withLayers[0], getSource('oshawa-hub'), { fetchJson });
        expect(parent.value.externalId).toBe(ITEM_ID + ':item');
        expect(parent.value.resource).toEqual(expect.objectContaining({ format: 'API', url: ROOT, sizeBytes: null }));
        expect(parent.value.map).toBeNull();

        const parentOnly = await adapter.expandServiceRecords([serviceRecord()], getSource('oshawa-hub'), {
            fetchJson, knownKeys: [ITEM_ID + ':item']
        });
        expect(keys(parentOnly)).toEqual([ITEM_ID + ':item']);
        expect(parentOnly.expansion.extra_layers).toBe(2);
    });

    test('keeps both a stored item-level record and a stored layer of a single-layer service', async () => {
        const fetchJson = answers({ [ROOT + '?f=json']: { layers: [], tables: [{ id: 0, name: 'Table' }] } });
        const records = await adapter.expandServiceRecords([serviceRecord()], getSource('oshawa-hub'), {
            fetchJson, knownKeys: [ITEM_ID + ':item', ITEM_ID + ':0']
        });
        expect(keys(records)).toEqual([ITEM_ID + ':item', ITEM_ID + ':0']);
    });

    test('an explicitly tile-only service with empty lists keeps its link', async () => {
        const fetchJson = answers({ [ROOT + '?f=json']: { layers: [], tables: [], capabilities: 'Map, TilesOnly' } });
        const stored = await adapter.expandServiceRecords([serviceRecord()], getSource('oshawa-hub'), {
            fetchJson, knownKeys: [ITEM_ID + ':item']
        });
        expect((await adapter.enrichRecord(stored[0], getSource('oshawa-hub'), { fetchJson })).value.resource.format).toBe('API');
        const fresh = await adapter.expandServiceRecords([serviceRecord()], getSource('oshawa-hub'), { fetchJson, knownKeys: [] });
        expect(fresh.expansion.no_table_services).toBe(1);
        expect((await adapter.enrichRecord(fresh[0], getSource('oshawa-hub'), { fetchJson })).reason).toBe('no-table-layer');
    });

    test.each([{ layers: [] }, { layers: [], tables: [] }, { layers: null, tables: null }])(
        'an empty root %j cannot replace a stored item-level map with a link', async metadata => {
            const source = getSource('oshawa-hub');
            const fetchJson = answers({ [ROOT + '?f=json']: metadata });
            const stored = await adapter.expandServiceRecords([serviceRecord()], source, {
                fetchJson, knownKeys: [ITEM_ID + ':item']
            });
            expect(keys(stored)).toEqual([ITEM_ID + ':item']);
            expect((await adapter.enrichRecord(stored[0], source, { fetchJson })).status).toBe('failed');
            const fresh = await adapter.expandServiceRecords([serviceRecord()], source, { fetchJson, knownKeys: [] });
            expect((await adapter.enrichRecord(fresh[0], source, { fetchJson })).reason).toBe('no-table-layer');
        }
    );

    test('a layer read that errors is a failure unless the error says the service is gone', async () => {
        const fetchJson = answers({ [ROOT + '/0?f=json']: { error: { code: 500, message: 'Unable to complete operation' } } });
        const oldForm = record({
            identifier: 'https://www.arcgis.com/home/item.html?id=' + ITEM_ID + '&sublayer=0',
            distribution: [{ format: 'ArcGIS GeoServices REST API', accessURL: ROOT + '/0' }]
        });
        expect((await adapter.enrichRecord(oldForm, getSource('oshawa-hub'), { fetchJson })).status).toBe('failed');
        const gone = answers({ [ROOT + '/0?f=json']: { error: { code: 403, message: 'No permission' } } });
        expect(await adapter.enrichRecord(oldForm, getSource('oshawa-hub'), { fetchJson: gone }))
            .toEqual({ status: 'excluded', reason: 'service-unavailable', externalId: ITEM_ID + ':0' });
    });

    test('reads an old-form layer whose GeoServices link now names the service root at that layer', async () => {
        const fetchJson = answers({ [ROOT + '/4?f=json']: LAYER_JSON });
        const result = await adapter.enrichRecord(record({
            identifier: 'https://www.arcgis.com/home/item.html?id=' + ITEM_ID + '&sublayer=4',
            distribution: [{ format: 'ArcGIS GeoServices REST API', accessURL: ROOT }]
        }), getSource('oshawa-hub'), { fetchJson });
        expect(result.value.externalId).toBe(ITEM_ID + ':4');
        expect(result.value.resource.url).toBe('https://hub.arcgis.com/api/download/v1/items/' + ITEM_ID + '/csv?layers=4');
    });

    test('reads only the roots of the records a limited run takes', async () => {
        const fetchJson = jest.fn(async url => url === 'https://feed.example/data.json'
            ? { dataset: [serviceRecord(), serviceRecord({ identifier: 'https://www.arcgis.com/home/item.html?id=' + 'b'.repeat(32) })] }
            : { layers: [{ id: 0, name: 'A' }] });
        const records = await adapter.discover({ ...getSource('oshawa-hub'), catalogUrl: 'https://feed.example/data.json' },
            { fetchJson, knownKeys: [], limit: 1 });
        expect(keys(records)).toEqual([ITEM_ID + ':0']);
        expect(fetchJson).toHaveBeenCalledTimes(2);
    });

    test('a document link labelled as a GeoServices URL stays a download-only record with its real link', async () => {
        const fetchJson = answers({});
        const documentRecord = serviceRecord({
            landingPage: 'https://open.moncton.ca/documents/' + ITEM_ID,
            distribution: [
                { format: 'Web Page', accessURL: 'https://open.moncton.ca/documents/' + ITEM_ID },
                { format: 'ArcGIS GeoServices REST API', accessURL: 'https://www5.moncton.ca/docs/2022-05-02 Agenda.pdf' }
            ]
        });
        const records = await adapter.expandServiceRecords([documentRecord], getSource('oshawa-hub'), { fetchJson, knownKeys: [] });
        expect(records).toEqual([documentRecord]);
        fetchJson.mockImplementation(async () => ({ owner: 'OshawaGIS', type: 'Document Link', size: 512 }));
        const result = await adapter.enrichRecord(records[0], getSource('oshawa-hub'), { fetchJson });
        expect(result.status).toBe('included');
        expect(result.value.externalId).toBe(ITEM_ID + ':item');
        expect(result.value.resource).toEqual(expect.objectContaining({
            format: 'PDF', url: 'https://www5.moncton.ca/docs/2022-05-02%20Agenda.pdf', sizeBytes: null
        }));
        expect(result.value.map).toBeNull();
        expect(fetchJson).toHaveBeenCalledTimes(1);

        const archive = await adapter.enrichRecord(serviceRecord({ distribution: [
            { format: 'ArcGIS GeoServices REST API', accessURL: 'https://metrolinx.tmix.se/gtfs/gtfs-milton.zip' }
        ] }), getSource('oshawa-hub'), { fetchJson });
        expect(archive.value.resource).toEqual(expect.objectContaining({ format: 'ZIP' }));
        const tiles = await adapter.enrichRecord(serviceRecord({ distribution: [{
            format: 'ArcGIS GeoServices REST API',
            accessURL: 'https://tiles.arcgis.com/tiles/x/arcgis/rest/services/Contours/VectorTileServer'
        }] }), getSource('oshawa-hub'), { fetchJson });
        expect(tiles.value.resource).toEqual(expect.objectContaining({
            format: 'API', url: 'https://tiles.arcgis.com/tiles/x/arcgis/rest/services/Contours/VectorTileServer'
        }));
        const nothing = await adapter.enrichRecord(serviceRecord({ distribution: [
            { format: 'Web Page', accessURL: 'https://open.moncton.ca/documents/' + ITEM_ID }
        ] }), getSource('oshawa-hub'), { fetchJson });
        expect(nothing).toEqual({ status: 'excluded', reason: 'not-loadable', externalId: ITEM_ID + ':item' });

        const link = async (accessURL) => (await adapter.enrichRecord(serviceRecord({
            landingPage: 'https://open.moncton.ca/documents/' + ITEM_ID,
            distribution: [{ format: 'ArcGIS GeoServices REST API', accessURL }]
        }), getSource('oshawa-hub'), { fetchJson })).value.resource;
        // The link is kept as given, double spaces included; one that is not http(s) gives way to the page.
        expect((await link('https://www5.moncton.ca/docs/2020-06-25  Z-213.pdf')).url)
            .toBe('https://www5.moncton.ca/docs/2020-06-25%20%20Z-213.pdf');
        for (const broken of ['httsp://www5.moncton.ca/a.pdf', 'ftp://ftp.moncton.ca/a.pdf', 'https://Affordable Housing Rates']) {
            expect(await link(broken)).toEqual(expect.objectContaining({
                url: 'https://open.moncton.ca/documents/' + ITEM_ID, format: 'HTML'
            }));
        }
        expect((await link('https://example.ca/video/tour.mp4')).format).toBe('MP4');
        expect((await link('https://maps.example.ca/geoserver/wms?service=WMS&request=GetCapabilities')).format).toBe('WMS');
        expect((await link('https://ww3.yorkmaps.ca/arcgis/services/Markham/mapserver/wmsserver')).format).toBe('WMS');
    });

    test('a service root that no layer was resolved for is a failure, never a deletion or layers=null', async () => {
        const fetchJson = answers({});
        const result = await adapter.enrichRecord(serviceRecord(), getSource('oshawa-hub'), { fetchJson });
        expect(result.status).toBe('failed');
    });

    test('keeps the old-form record when a feed lists a layer both ways, and passes old-form records through', async () => {
        const fetchJson = answers({ [ROOT + '?f=json']: { layers: [{ id: 0, name: 'Roads' }] } });
        const oldForm = record({
            identifier: 'https://www.arcgis.com/home/item.html?id=' + ITEM_ID + '&sublayer=0',
            distribution: [{ format: 'ArcGIS GeoServices REST API', accessURL: ROOT + '/0' }]
        });
        const records = await adapter.expandServiceRecords([serviceRecord(), oldForm], getSource('oshawa-hub'), {
            fetchJson, knownKeys: [ITEM_ID + ':0']
        });
        expect(records).toEqual([oldForm]);
        expect(records.expansion.duplicates).toBe(1);
    });

    test('checks configured unavailable services before reading their root', async () => {
        const fetchJson = answers({});
        const unavailable = serviceRecord({
            publisher: { name: 'City of Abbotsford' },
            license: null,
            distribution: [{
                format: 'ArcGIS GeoServices REST API',
                accessURL: 'https://maps.abbotsford.ca/arcgis/rest/services/GeocortexExt/Public/MapServer'
            }]
        });
        const records = await adapter.expandServiceRecords([unavailable], getSource('abbotsford-hub'), { fetchJson, knownKeys: [] });
        expect(records).toEqual([unavailable]);
        expect(fetchJson).not.toHaveBeenCalled();
    });

    test('treats only REST feature and map services as services', () => {
        expect(adapter.serviceInfo(ROOT)).toEqual({ root: ROOT, layerId: null, url: ROOT });
        expect(adapter.serviceInfo(ROOT + '/4/')).toEqual({ root: ROOT, layerId: 4, url: ROOT + '/4' });
        expect(adapter.serviceInfo('https://maps.example.ca/arcgis/rest/services/Base/MapServer/12?f=json'))
            .toEqual(expect.objectContaining({ layerId: 12 }));
        for (const other of ['https://example.ca/doc.pdf', 'https://metrolinx.tmix.se/gtfs/gtfs-milton.zip',
            'https://tiles.arcgis.com/tiles/x/arcgis/rest/services/Contours/VectorTileServer',
            'https://utility.arcgis.com/usrsvcs/servers/x/rest/services/ElevationData/DSM_1m/ImageServer']) {
            expect(adapter.serviceInfo(other)).toBeNull();
        }
        expect(adapter.leavesOf({ layers: [{ id: 1, name: 'A', type: 'Annotation Layer' }, { id: 2, name: 'B' }] }))
            .toEqual([{ id: 2, name: 'B' }]);
    });
});
