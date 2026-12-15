// Each guide describes a specific municipal layer. Check the city's item and
// its layer schema together when revising one. The reviewed date is the date
// of this content change, independent of any update to the publisher's file.
const guides = [
    {
        id: 'arcgis-df21b0d558164d4088f79c8533e3e6ac-0-data',
        place: 'kingston-on', geometry: 'point', reviewed: '2026-12-15',
        title: { en: 'Kingston building permits map', fr: 'Carte des permis de construire de Kingston' },
        summary: {
            en: 'Find a building permit in Kingston, Ontario. Select a point to check the permit number, type of work and status recorded by the city.',
            fr: 'Trouvez un permis de construire à Kingston, en Ontario. Sélectionnez un point pour voir le numéro du permis, les travaux et le statut indiqué par la Ville.'
        },
        directions: {
            en: 'Zoom in on a property and select a point. Several permits can share an address. Use the permit number to distinguish projects.',
            fr: 'Zoomez sur une propriété et sélectionnez un point. Plusieurs permis peuvent avoir la même adresse. Le numéro du permis permet de distinguer les projets.'
        },
        fields: [
            { name: 'PERMIT_NUMBER', description: {
                en: 'Use this number to find the same permit in the table.',
                fr: 'Utilisez ce numéro pour retrouver le permis dans le tableau.'
            } },
            { name: 'TYPE_OF_WORK', description: {
                en: 'Look here to tell an addition or renovation from new construction.',
                fr: 'Distinguez un agrandissement ou une rénovation d’une construction neuve.'
            } },
            { name: 'STATUS', description: {
                en: '“Permit Issued” means the city issued a permit. Check for a later status such as “Permit Closed”.',
                fr: '« Permit Issued » indique que la Ville a délivré le permis. Vérifiez si le statut a changé, par exemple à « Permit Closed » (permis fermé).'
            } }
        ],
        coverage: {
            en: 'The City of Kingston describes this layer as covering active permits from the past three years and closed permits from the past 18 months. Older work may be missing.',
            fr: 'Selon la Ville de Kingston, cette couche couvre les permis actifs des trois dernières années et ceux fermés au cours des 18 derniers mois. Des travaux plus anciens peuvent manquer.'
        }
    },
    {
        id: 'arcgis-cf1043e267d04cabbead7970832e4f9a-2-data',
        place: 'maple-ridge-bc', geometry: 'point', reviewed: '2026-12-15',
        title: { en: 'Maple Ridge business licences map', fr: 'Carte des permis d’exploitation de Maple Ridge' },
        summary: {
            en: 'Explore the City of Maple Ridge business licence directory on a map. Select a point to see the business name and the activity listed by the city.',
            fr: 'Explorez le répertoire des permis d’exploitation de Maple Ridge. Sélectionnez un point pour voir le nom et l’activité de l’entreprise.'
        },
        directions: {
            en: 'Zoom in on a shopping area and select a point. To compare similar businesses, look up the same activity in the table.',
            fr: 'Zoomez sur un secteur commercial et sélectionnez un point. Pour comparer des entreprises semblables, cherchez la même activité dans le tableau.'
        },
        fields: [
            { name: 'BusinessName', description: {
                en: 'The name used in the directory. Try part of the name if the sign on the building differs.',
                fr: 'Nom inscrit au répertoire. Si l’enseigne diffère, essayez une partie du nom.'
            } },
            { name: 'BusinessType', description: {
                en: 'The broad activity. Check both “CONTRACTOR” and “CONTRACTORS” when comparing contractors.',
                fr: 'Catégorie générale. Pour comparer les entrepreneurs, vérifiez les deux libellés « CONTRACTOR » et « CONTRACTORS ».'
            } },
            { name: 'BusinessSubType', description: {
                en: 'A more specific activity, such as “HAIR SALON/BARBER”.',
                fr: 'Activité plus précise, comme « HAIR SALON/BARBER » (salon de coiffure ou barbier).'
            } }
        ],
        coverage: {
            en: 'Maple Ridge lists active licences and excludes home-based businesses and businesses that opt out of the directory. A missing listing alone cannot tell you whether a business has a licence.',
            fr: 'Maple Ridge répertorie les permis actifs et exclut les entreprises à domicile et celles qui refusent de figurer au répertoire. Une entreprise absente peut donc détenir un permis.'
        }
    },
    {
        id: 'arcgis-43ab33a2f95a4404bb87945cda6b6326-10-data',
        place: 'guelph-on', geometry: 'polygon', reviewed: '2026-12-15',
        title: { en: 'Guelph stormwater pond map', fr: 'Carte des bassins de gestion des eaux pluviales de Guelph' },
        summary: {
            en: 'Find stormwater ponds in Guelph, Ontario. Select an outline to check the pond identifier, design and service status recorded by the city.',
            fr: 'Repérez les bassins de gestion des eaux pluviales de Guelph. Sélectionnez un contour pour vérifier l’identifiant, le type et le statut du bassin.'
        },
        directions: {
            en: 'Zoom in on a neighbourhood and select inside a pond outline. Compare the type and service status before counting ponds in use.',
            fr: 'Zoomez sur un quartier et sélectionnez l’intérieur du contour d’un bassin. Comparez le type et le statut avant de compter les bassins en service.'
        },
        fields: [
            { name: 'SWMPONDID', description: {
                en: 'The city’s pond identifier. Use it to match the outline to a row in the table.',
                fr: 'Identifiant municipal du bassin. Il permet de retrouver dans le tableau la ligne qui correspond au contour.'
            } },
            { name: 'TYPE', description: {
                en: 'The design category. “Dry” and “Dry with Infiltration” are separate entries.',
                fr: 'Type de bassin. La Ville distingue « Dry » (sec) et « Dry with Infiltration » (sec avec infiltration).'
            } },
            { name: 'STATUS', description: {
                en: 'Look for “In Service” when counting operating ponds. The city also defines codes for planned and abandoned ponds.',
                fr: 'Pour compter les bassins en service, cherchez « In Service ». La Ville prévoit aussi des codes pour les bassins projetés et abandonnés.'
            } }
        ],
        coverage: {
            en: 'The City of Guelph maps the pond footprints. The outlines and design types do not show current water levels.',
            fr: 'La Ville de Guelph cartographie les contours des bassins. Ni les contours ni les types de bassins n’indiquent le niveau actuel de l’eau.'
        }
    }
];

const byId = new Map(guides.map(guide => [guide.id, guide]));
const datasetId = id => id.replace(/-data$/, '');

// Use only the identity and fields we reviewed. A reassigned layer number,
// missing map or changed schema must not inherit an unrelated explanation.
function mapGuideFor(row) {
    const guide = byId.get(row.id);
    if (!guide || row.dataset_id !== datasetId(guide.id) || row.map_provider !== 'arcgis' ||
        row.map_geometry_type !== guide.geometry || !Array.isArray(row.map_fields) ||
        !Array.isArray(row.places) || !row.places.some(place => place?.relationship === 'direct' && place.slug === guide.place) ||
        !guide.fields.every(field => row.map_fields.some(item => item?.name === field.name))) return null;
    return guide;
}

function featuredMap(id) {
    const guide = byId.get(id);
    return guide && { resource_id: id, title: guide.title, summary: guide.summary };
}

// The matching SQL reads the same values as a single bound parameter. No
// editorial prose or publisher data becomes part of a SQL statement.
const mapGuideCriteria = JSON.stringify(guides.map(({ id, place, geometry, fields, reviewed }) => ({
    id, dataset_id: datasetId(id), place, geometry,
    fields: fields.map(({ name }) => ({ name })), reviewed: reviewed + 'T00:00:00Z'
})));

const hasMapGuide = slug => guides.some(guide => guide.place === slug);

module.exports = { mapGuideFor, featuredMap, hasMapGuide, mapGuideCriteria };
