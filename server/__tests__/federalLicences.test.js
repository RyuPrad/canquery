const { FEDERAL_LICENCES, federalLicence } = require('../config/federalLicences');

// The ids of the portal's licence registry (ckanext-canada licenses.json), and the counts production's
// federal records carried on 2026-11-28.
const REGISTRY = ['ca-ogl-lgo', 'ca-odla-aldg', 'ca-cihi-icis', 'ca-rflo-drlf', 'ab-ogla', 'ab-qptu', 'bc-oglbc',
    'nl-oglnl', 'ns-oglns', 'on-oglo', 'pei-oglpei', 'nb-oglnb', 'yk-oglyk', 'qc-cc-by', 'sk-suudl', 'mb-omb', 'nwt-tno'];

describe('open.canada.ca licences', () => {
    test('covers the whole portal registry, each with both titles, a link and both attributions', () => {
        expect(Object.keys(FEDERAL_LICENCES).sort()).toEqual([...REGISTRY].sort());
        for (const [id, licence] of Object.entries(FEDERAL_LICENCES)) {
            expect({ id, ...licence }).toEqual({
                id,
                titleEn: expect.stringMatching(/\S/),
                titleFr: expect.stringMatching(/\S/),
                url: expect.stringMatching(/^https?:\/\//),
                attributionEn: expect.stringMatching(/\.$/),
                attributionFr: expect.stringMatching(/\.$/)
            });
            expect(licence.attributionEn).toContain(licence.titleEn);
            expect(licence.attributionFr).toContain(licence.titleFr);
        }
    });

    test('states the Open Government Licence sentence for the open government licences', () => {
        expect(FEDERAL_LICENCES['bc-oglbc'].attributionEn)
            .toBe('Contains information licensed under the Open Government Licence – British Columbia.');
        expect(FEDERAL_LICENCES['nwt-tno'].titleFr).toBe('Licence de gouvernement ouvert – Territoires du Nord-Ouest');
        expect(FEDERAL_LICENCES['ca-ogl-lgo'].titleEn).toBe('Open Government Licence – Canada');
    });

    test('reads a record\'s own licence, else what it states, else nothing', () => {
        expect(federalLicence({ license_id: 'yk-oglyk' })).toEqual({
            licence: FEDERAL_LICENCES['yk-oglyk'], known: true,
            evidence: { license_id: 'yk-oglyk', license_title: null, license_url: null }
        });
        expect(federalLicence({ license_id: 'other', license_title: ' Some  Licence ', license_url: 'https://x.ca/l' }).licence)
            .toEqual({ titleEn: 'Some Licence', titleFr: null, url: 'https://x.ca/l',
                attributionEn: 'Licensed under the Some Licence.', attributionFr: null });
        expect(federalLicence({ license_id: 'other', license_title: 'No link', license_url: 'ftp://x' }).licence).toBeNull();
        expect(federalLicence({ license_id: 'toString' }).known).toBe(false);
        expect(federalLicence(null).licence).toBeNull();
    });
});
