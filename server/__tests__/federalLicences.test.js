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
            // Two licences set a sentence that spells their name differently from the registry title.
            if (!['sk-suudl', 'ca-odla-aldg'].includes(id)) expect(licence.attributionEn).toContain(licence.titleEn);
            expect(licence.attributionFr).toContain(licence.titleFr);
        }
    });

    test('uses the attribution sentence a licence sets', () => {
        expect(FEDERAL_LICENCES['sk-suudl'].attributionEn).toBe(
            'Contains information licensed under the Government of Saskatchewan Standard Unrestricted Use Data Licence (Version 2.0).');
        expect(FEDERAL_LICENCES['mb-omb'].attributionEn).toBe(
            'Contains information from the Government of Manitoba, licensed under the OpenMB Information and Data Use License (Manitoba.ca/OpenMB).');
        expect(FEDERAL_LICENCES['mb-omb'].attributionFr).toBe('Contient de l’information du gouvernement du Manitoba, visée par la ' +
            'Licence d’utilisation de l’information et des données du site Ouverture MB (Manitoba.ca/OpenMB/index.fr.html).');
        expect(FEDERAL_LICENCES['ca-odla-aldg'].attributionEn).toBe(
            'Contains information licensed under the Open Data Licence Agreement — Office of the Commissioner of Lobbying.');
        expect(FEDERAL_LICENCES['ca-rflo-drlf'].titleEn).toBe('Reproduction of Federal Law Order');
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
        // A stated link is kept only as a plain http(s) address, encoded, without credentials.
        expect(federalLicence({ license_id: 'other', license_title: 'Spaced', license_url: 'https://x.ca/my licence' }).licence.url)
            .toBe('https://x.ca/my%20licence');
        expect(federalLicence({ license_id: 'other', license_title: 'Accented', license_url: 'https://x.ca/licence-é' }).licence.url)
            .toBe('https://x.ca/licence-%C3%A9');
        expect(federalLicence({ license_id: 'other', license_title: 'Secret', license_url: 'https://user:pass@x.ca/l' }).licence).toBeNull();
        expect(federalLicence({ license_id: 'other', license_title: 'Broken', license_url: 'https://' }).licence).toBeNull();
        expect(federalLicence({ license_id: 'toString' }).known).toBe(false);
        expect(federalLicence(null).licence).toBeNull();
    });
});
