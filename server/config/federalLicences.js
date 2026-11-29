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

// A licence that sets its own attribution sentence gets it (English as the licence states it; French in the
// form the site uses for the open government licences, or the licence's own French where it has one).
function statedLicence(titleEn, titleFr, url, attributionEn, attributionFr) {
    return { titleEn, titleFr, url, attributionEn, attributionFr };
}

const FEDERAL_LICENCES = Object.freeze({
    'ca-ogl-lgo': OGL_CANADA_LICENSE,
    'ca-odla-aldg': statedLicence(
        'Open Data Licence Agreement – Office of the Commissioner of Lobbying',
        'Accord de licence de données libres – Commissariat au lobbying',
        'https://lobbycanada.gc.ca/en/open-data/open-data-licence-agreement/',
        'Contains information licensed under the Open Data Licence Agreement — Office of the Commissioner of Lobbying.',
        'Contient des renseignements visés par l’Accord de licence de données libres – Commissariat au lobbying.'
    ),
    'ca-cihi-icis': openGovernmentLicence(
        'Canadian Institute for Health Information',
        'Institut canadien d’information sur la santé',
        'https://www.cihi.ca/cihi-ext-portal/docx/internet/OPEN_GOV_LICENCE_CIHI_EN'
    ),
    // The Order's own title (SI/97-5) is "Law", where the portal registry says "Laws"; it asks for no sentence.
    'ca-rflo-drlf': statedLicence(
        'Reproduction of Federal Law Order',
        'Décret sur la reproduction de la législation fédérale et des décisions des tribunaux de constitution fédérale',
        'https://laws-lois.justice.gc.ca/eng/regulations/SI-97-5/FullText.html',
        'Reproduced under the Reproduction of Federal Law Order.',
        'Reproduit en vertu du Décret sur la reproduction de la législation fédérale et des décisions des tribunaux de constitution fédérale.'
    ),
    'ab-ogla': openGovernmentLicence('Alberta', 'Alberta', 'https://open.alberta.ca/licence'),
    'ab-qptu': statedLicence(
        'Alberta Queen’s Printer Terms of Use',
        'Conditions d’utilisation de l’Imprimeur de la Reine de l’Alberta',
        'https://www.qp.alberta.ca/copyright.cfm',
        'Used under the Alberta Queen’s Printer Terms of Use.',
        'Utilisé conformément aux Conditions d’utilisation de l’Imprimeur de la Reine de l’Alberta.'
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
    // Données Québec sets no single sentence: name the licence.
    'qc-cc-by': statedLicence(
        'Creative Commons 4.0 Attribution (CC-BY) licence – Quebec',
        'Licence Creative Commons 4.0 Attribution (CC-BY) – Québec',
        'https://www.donneesquebec.ca/fr/licence/',
        'Licensed under the Creative Commons 4.0 Attribution (CC-BY) licence – Quebec.',
        'Sous la Licence Creative Commons 4.0 Attribution (CC-BY) – Québec.'
    ),
    // The licence's own sentence spells it "Licence", where its registry title says "License".
    'sk-suudl': statedLicence(
        'Government of Saskatchewan Standard Unrestricted Use Data License (Version 2.0)',
        'Licence standard de données à usage non restreint du gouvernement de la Saskatchewan (version 2.0)',
        'https://gisappl.saskatchewan.ca/Html5Ext/Resources/GOS_Standard_Unrestricted_Use_Data_Licence_v2.0.pdf',
        'Contains information licensed under the Government of Saskatchewan Standard Unrestricted Use Data Licence (Version 2.0).',
        'Contient des renseignements visés par la Licence standard de données à usage non restreint du gouvernement de la Saskatchewan (version 2.0).'
    ),
    // Both sentences are the licence's own.
    'mb-omb': statedLicence(
        'OpenMB Information and Data Use License',
        'Licence d’utilisation de l’information et des données du site Ouverture MB',
        'https://manitoba.ca/asset_library/en/legal/OpenMB-Information-Data-Use-Licence.pdf',
        'Contains information from the Government of Manitoba, licensed under the OpenMB Information and Data Use License (Manitoba.ca/OpenMB).',
        'Contient de l’information du gouvernement du Manitoba, visée par la Licence d’utilisation de l’information et des données du site Ouverture MB (Manitoba.ca/OpenMB/index.fr.html).'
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
    const link = safeLink(url);
    if (title && link) {
        return {
            licence: {
                titleEn: title,
                titleFr: null,
                url: link,
                attributionEn: 'Licensed under the ' + title + '.',
                attributionFr: null
            },
            known: false,
            evidence
        };
    }
    // Without a usable link the record cannot name its licence: the source default applies (logged).
    return { licence: null, known: false, evidence };
}

// A stated link must be a plain http(s) address: it ends up in a CSV export's Link header and in JSON-LD.
function safeLink(value) {
    if (!value) return null;
    let url;
    try {
        url = new URL(value);
    } catch {
        return null;
    }
    if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password) return null;
    const href = url.href;
    return /^[\x21-\x7e]+$/.test(href) ? href : null;
}

module.exports = { FEDERAL_LICENCES, federalLicence };
