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
    },
    {
        id: 'arcgis-2974af6a643243458ef1d7defd10ea92-0-data',
        place: 'halifax-ns', geometry: 'polygon', reviewed: '2026-12-29',
        title: { en: 'Halifax planning applications map', fr: 'Carte des demandes d’aménagement à Halifax' },
        summary: {
            en: 'Explore planning applications in Halifax, Nova Scotia. Select a site to see the proposed change, application number and status recorded by the municipality.',
            fr: 'Explorez les demandes d’aménagement à Halifax, en Nouvelle-Écosse. Sélectionnez un site pour voir le projet, le numéro de la demande et son état.'
        },
        directions: {
            en: 'Zoom in on a neighbourhood and select inside an outline. Read the proposal and its status together to see whether the municipality has approved the change.',
            fr: 'Zoomez sur un quartier et sélectionnez l’intérieur d’un contour. Lisez la description du projet et l’état de la demande pour savoir si la municipalité a approuvé le changement.'
        },
        fields: [
            { name: 'APP_NUM', description: {
                en: 'Use the application number to find the same proposal in the table.',
                fr: 'Utilisez le numéro de la demande pour retrouver le projet dans le tableau.'
            } },
            { name: 'DESCRIPACT', description: {
                en: 'What the applicant proposes to do on the site. The work may still be at the planning stage.',
                fr: 'Travaux ou usages proposés pour le site. Le projet peut encore être à l’étape de la planification.'
            } },
            { name: 'APPSTATUS', description: {
                en: 'Look for “In Review”, “Approved” or “Cancelled” to distinguish the outcomes of nearby applications.',
                fr: 'Comparez les mentions « In Review » (à l’étude), « Approved » (approuvée) et « Cancelled » (annulée) des demandes voisines.'
            } }
        ],
        coverage: {
            en: 'Halifax Regional Municipality excludes amendments to the Municipal Planning Strategy from this layer. A blank area can still be the subject of a planning application.',
            fr: 'La Municipalité régionale d’Halifax exclut de cette couche les modifications à la stratégie municipale de planification. Un secteur sans contour peut donc faire l’objet d’une demande.'
        }
    },
    {
        id: 'arcgis-2feab459829346fca0b33caa56389a4d-826-data',
        place: 'penticton-bc', geometry: 'polyline', reviewed: '2026-12-29',
        title: { en: 'Penticton truck routes map', fr: 'Carte des itinéraires pour camions à Penticton' },
        summary: {
            en: 'Explore truck routes in Penticton, BC. Select a road segment to check the route type and match it to a record in the city table.',
            fr: 'Explorez les itinéraires pour camions à Penticton, en Colombie-Britannique. Sélectionnez un tronçon pour retrouver son type et sa fiche dans le tableau municipal.'
        },
        directions: {
            en: 'Zoom in on an intersection and select a line on each side. Compare the route identifiers to see whether the city groups the two segments together.',
            fr: 'Zoomez sur une intersection et sélectionnez une ligne de chaque côté. Comparez les identifiants pour voir si la Ville regroupe les deux tronçons.'
        },
        fields: [
            { name: 'ROUTETYPE', description: {
                en: 'The city’s route category. Look for “Major Access Route” to find a main access road.',
                fr: 'Catégorie municipale. La mention « Major Access Route » indique une voie d’accès principale.'
            } },
            { name: 'ROUTEID', description: {
                en: 'A route code such as “TR-MR-2963” can appear on more than one segment.',
                fr: 'Un code d’itinéraire comme « TR-MR-2963 » peut figurer sur plusieurs tronçons.'
            } },
            { name: 'EVENTID', description: {
                en: 'Use this identifier to distinguish records in the table that share a route code.',
                fr: 'Cet identifiant permet de distinguer les lignes du tableau qui portent le même code d’itinéraire.'
            } }
        ],
        coverage: {
            en: 'The City of Penticton maps truck routes within the city. The layer does not show live closures or whether a particular truck can use a road.',
            fr: 'La Ville de Penticton cartographie les itinéraires pour camions sur son territoire. La couche n’indique ni les fermetures en temps réel ni les autorisations propres à chaque véhicule.'
        }
    },
    {
        id: 'arcgis-82dfda594b9448f7812109d6e3a11072-1-data',
        place: 'nanaimo-bc', geometry: 'polyline', reviewed: '2026-12-29',
        title: { en: 'Nanaimo trails map and surface types', fr: 'Carte des sentiers de Nanaimo et types de surface' },
        summary: {
            en: 'Compare trail surfaces in Nanaimo, BC. Select a line to see the trail or park name, the surface type and how the city classifies that section.',
            fr: 'Comparez les surfaces des sentiers à Nanaimo, en Colombie-Britannique. Sélectionnez une ligne pour voir le nom, la surface et la catégorie du tronçon.'
        },
        directions: {
            en: 'Zoom in on Bowen Park and select several lines. The city lists both “Wilderness” and “Stairs” under the same park name, so check each section of your route.',
            fr: 'Zoomez sur le parc Bowen et sélectionnez plusieurs lignes. La Ville indique à la fois « Wilderness » (milieu naturel) et « Stairs » (escaliers) dans ce parc. Vérifiez chaque tronçon de votre parcours.'
        },
        fields: [
            { name: 'NAME', description: {
                en: 'The trail or park name, when available. Search the table for “Bowen Park” to compare sections.',
                fr: 'Nom du sentier ou du parc, s’il est indiqué. Cherchez « Bowen Park » dans le tableau pour comparer les tronçons.'
            } },
            { name: 'SURF_TYPE', description: {
                en: 'Check for “Hard” or “Soft” surfaces. The city also marks stairs and boardwalks here.',
                fr: 'Cherchez « Hard » (surface dure) ou « Soft » (surface souple). La Ville signale aussi les escaliers et les passerelles en bois.'
            } },
            { name: 'USECLASS', description: {
                en: 'The city groups sections into classes such as “Major” and “Minor”. Use the surface field to check the terrain.',
                fr: 'La Ville classe les tronçons en sentiers principaux (« Major ») ou secondaires (« Minor »). Consultez le type de surface pour connaître le terrain.'
            } }
        ],
        coverage: {
            en: 'The City of Nanaimo records surfaces by trail section. These categories alone cannot tell you the slope, accessibility or current condition of a trail.',
            fr: 'La Ville de Nanaimo indique la surface de chaque tronçon. Ces catégories seules ne permettent pas de connaître la pente, l’accessibilité ou l’état actuel d’un sentier.'
        }
    },
    {
        id: 'arcgis-026226d6f7de4c47a9b034fed186b78e-0-data',
        place: 'waterloo-on', geometry: 'polygon', reviewed: '2026-12-29',
        title: { en: 'City of Waterloo ward map for 2026', fr: 'Carte des quartiers électoraux de la ville de Waterloo en 2026' },
        summary: {
            en: 'Find the seven City of Waterloo wards used in the 2026 Ontario municipal election. Select an area to see its ward number, name and size.',
            fr: 'Repérez les sept quartiers de Waterloo utilisés aux élections municipales ontariennes de 2026. Sélectionnez un secteur pour voir son numéro, son nom et sa superficie.'
        },
        directions: {
            en: 'Zoom in on your street and select your side of the boundary. If a line follows the street, compare the ward numbers on opposite sides.',
            fr: 'Zoomez sur votre rue et sélectionnez votre côté de la limite. Si la ligne suit la rue, comparez les numéros des quartiers de part et d’autre.'
        },
        fields: [
            { name: 'WARD_NO', description: {
                en: 'Use the ward number, from 1 to 7, to find the corresponding entry in the city’s council directory.',
                fr: 'Utilisez le numéro du quartier, de 1 à 7, pour trouver la fiche correspondante dans le répertoire du conseil municipal.'
            } },
            { name: 'WARD_NAME', description: {
                en: 'The name on the city map. For example, Ward 6 appears as “CENTRAL-COLUMBIA WARD”.',
                fr: 'Nom sur la carte municipale. Le quartier 6, par exemple, porte le nom « CENTRAL-COLUMBIA WARD ».'
            } },
            { name: 'AREA_M2', description: {
                en: 'The ward area in square metres. Divide by 1,000,000 to compare wards in square kilometres.',
                fr: 'Superficie du quartier en mètres carrés. Divisez par 1 000 000 pour comparer les superficies en kilomètres carrés.'
            } }
        ],
        coverage: {
            en: 'The boundaries cover the City of Waterloo in Ontario. For an address near a boundary, confirm the ward with the city’s address lookup.',
            fr: 'Ces limites couvrent la ville de Waterloo, en Ontario. Si votre adresse est près d’une limite, confirmez le quartier avec l’outil de recherche par adresse de la Ville.'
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
