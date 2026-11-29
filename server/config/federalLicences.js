// The licences a record on open.canada.ca can carry, keyed by the record's `license_id`. Titles and links
// are the portal's own (its licence registry, ckanext-canada ckanext/canada/public/static/licenses.json at
// commit c05500c603859bc67ca48de8c53b250aa25dabd1); the registry has one link column here because
// dataset_sources has one, so the English link is kept. Provincial and territorial governments publish
// their records on the federal portal under their own licence, which a page must show instead of the
// federal one.
const {
    OGL_CANADA_LICENSE,
    ONTARIO_LICENSE
} = require('./catalogSources');

// The Open Government Licences ask users to state "Contains information licensed under …".
function openGovernmentLicence(jurisdictionEn, jurisdictionFr, url, { titleEn, titleFr } = {}) {
    const en = titleEn || 'Open Government Licence – ' + jurisdictionEn;
    const fr = titleFr || 'Licence du gouvernement ouvert – ' + jurisdictionFr;
    return {
        titleEn: en,
        titleFr: fr,
        url,
        attributionEn: 'Contains information licensed under the ' + en + '.',
        attributionFr: 'Contient des renseignements visés par la ' + fr + '.'
    };
}

// Licences that ask for no set sentence are named as the licence they are.
function namedLicence(titleEn, titleFr, url, frArticle = 'la ') {
    return {
        titleEn,
        titleFr,
        url,
        attributionEn: 'Licensed under the ' + titleEn + '.',
        attributionFr: 'Sous ' + frArticle + titleFr + '.'
    };
}

const FEDERAL_LICENCES = Object.freeze({
    'ca-ogl-lgo': OGL_CANADA_LICENSE,
    'ca-odla-aldg': namedLicence(
        'Open Data Licence Agreement – Office of the Commissioner of Lobbying',
        'Accord de licence de données libres – Commissariat au lobbying',
        'https://lobbycanada.gc.ca/en/open-data/open-data-licence-agreement/',
        'l’'
    ),
    'ca-cihi-icis': openGovernmentLicence(
        'Canadian Institute for Health Information',
        'Institut canadien d’information sur la santé',
        'https://www.cihi.ca/cihi-ext-portal/docx/internet/OPEN_GOV_LICENCE_CIHI_EN'
    ),
    'ca-rflo-drlf': namedLicence(
        'Reproduction of Federal Laws Order',
        'Décret sur la reproduction de la législation fédérale et des décisions des tribunaux de constitution fédérale',
        'https://laws-lois.justice.gc.ca/eng/regulations/SI-97-5/FullText.html',
        'le '
    ),
    'ab-ogla': openGovernmentLicence('Alberta', 'Alberta', 'https://open.alberta.ca/licence'),
    'ab-qptu': namedLicence(
        'Alberta Queen’s Printer Terms of Use',
        'Conditions d’utilisation de l’Imprimeur de la Reine de l’Alberta',
        'https://www.qp.alberta.ca/copyright.cfm',
        'les '
    ),
    'bc-oglbc': openGovernmentLicence(
        'British Columbia', 'Colombie-Britannique',
        'https://www2.gov.bc.ca/gov/content/data/open-data/open-government-licence-bc'
    ),
    'nl-oglnl': openGovernmentLicence(
        'Newfoundland and Labrador', 'Terre-Neuve-et-Labrador',
        'https://opendata.gov.nl.ca/public/opendata/page/?page-id=licence'
    ),
    'ns-oglns': openGovernmentLicence('Nova Scotia', 'Nouvelle-Écosse', 'https://novascotia.ca/opendata/licence.asp'),
    'on-oglo': ONTARIO_LICENSE,
    'pei-oglpei': openGovernmentLicence(
        'Prince Edward Island', 'Île-du-Prince-Édouard',
        'https://www.princeedwardisland.ca/en/information/finance/open-government-licence-prince-edward-island'
    ),
    'nb-oglnb': openGovernmentLicence('New Brunswick', 'Nouveau-Brunswick', 'http://www.snb.ca/e/2000/data-E.html'),
    'yk-oglyk': openGovernmentLicence('Yukon', 'Yukon', 'https://open.yukon.ca/open-government-licence-yukon'),
    'qc-cc-by': namedLicence(
        'Creative Commons 4.0 Attribution (CC-BY) licence – Quebec',
        'Licence Creative Commons 4.0 Attribution (CC-BY) – Québec',
        'https://www.donneesquebec.ca/fr/licence/'
    ),
    'sk-suudl': namedLicence(
        'Government of Saskatchewan Standard Unrestricted Use Data License (Version 2.0)',
        'Licence standard de données à usage non restreint du gouvernement de la Saskatchewan (version 2.0)',
        'https://gisappl.saskatchewan.ca/Html5Ext/Resources/GOS_Standard_Unrestricted_Use_Data_Licence_v2.0.pdf'
    ),
    'mb-omb': namedLicence(
        'OpenMB Information and Data Use License',
        'Licence d’utilisation de l’information et des données du site Ouverture MB',
        'https://manitoba.ca/asset_library/en/legal/OpenMB-Information-Data-Use-Licence.pdf'
    ),
    'nwt-tno': openGovernmentLicence(
        'Northwest Territories', 'Territoires du Nord-Ouest',
        'https://www.gov.nt.ca/en/open-government-licence-northwest-territories',
        {
            titleEn: 'Open Government Licence – Northwest Territories',
            titleFr: 'Licence de gouvernement ouvert – Territoires du Nord-Ouest'
        }
    )
});

function text(value) {
    return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

// The five licence columns of a federal record's dataset_sources row, from the record itself: its own
// licence when the portal registry knows the id, else the title and link the record states with a
// neutral attribution, else nothing (the source default then applies as a whole). `evidence` keeps what
// the record said.
function federalLicence(raw) {
    const record = raw && typeof raw === 'object' ? raw : {};
    const id = text(record.license_id);
    const title = text(record.license_title);
    const url = text(record.license_url);
    const evidence = { license_id: id || null, license_title: title || null, license_url: url || null };
    const known = id && Object.prototype.hasOwnProperty.call(FEDERAL_LICENCES, id) ? FEDERAL_LICENCES[id] : null;
    if (known) return { licence: known, known: true, evidence };
    if (title && /^https?:\/\//i.test(url)) {
        return {
            licence: {
                titleEn: title,
                titleFr: null,
                url,
                attributionEn: 'Licensed under the ' + title + '.',
                attributionFr: null
            },
            known: false,
            evidence
        };
    }
    return { licence: null, known: false, evidence };
}

module.exports = { FEDERAL_LICENCES, federalLicence };
