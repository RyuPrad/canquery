const { fetchPublicJson } = require('./publicJson');

const ITEM_RE = /[?&]id=([0-9a-f]{32})(?:&|$)/i;
const LAYER_RE = /[?&](?:sublayer|layers)=([0-9]+)(?:&|$)/i;
// Only an ArcGIS REST feature or map service holds tables. ArcGIS Hub feeds also label document links,
// GTFS archives, image, tile and geocoding services "ArcGIS GeoServices REST API".
const SERVICE_RE = /^(https?:\/\/[^?#]*\/rest\/services\/[^?#]*?\/(?:FeatureServer|MapServer))(?:\/(\d+))?\/?(?:[?#].*)?$/i;
// Since November 2026 Hub feeds list many layers once, at the service: the identifier lost its sublayer and
// the GeoServices URL names the service root. discover() turns such a record back into per-layer records and
// leaves this note on each copy for enrichRecord(); the identities stay the ones CanQuery already stores.
const RESOLVED = Symbol('arcgis.resolved');
// discover() also says, on every record it returns, whether CanQuery stores its identity (non-enumerable).
const KNOWN = Symbol('arcgis.known');
// ... and gives the run's records one shared cache of service-root answers, for enrichRecord()'s layer check.
const ROOTS = Symbol('arcgis.roots');
// ArcGIS answers these error codes (and HTTP statuses) for a service that is gone, private or forbidden.
const DEFINITIVE_ERRORS = new Set([400, 403, 404, 498, 499]);
const ROOT_CONCURRENCY = 2;
const GEO_TYPES = {
    esriGeometryPoint: 'point',
    esriGeometryMultipoint: 'multipoint',
    esriGeometryPolyline: 'polyline',
    esriGeometryPolygon: 'polygon'
};

function collapse(value) {
    return String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
}

function isPlaceholder(value) {
    const text = collapse(value);
    return !text || /^\{\{[^}]+\}\}$/.test(text) || /^\$\{[^}]+\}$/.test(text);
}

function timestamp(value) {
    if (value === null || value === undefined || value === '') return null;
    const numeric = typeof value === 'number' || /^\d{11,}$/.test(String(value))
        ? Number(value)
        : null;
    const date = new Date(numeric == null ? value : numeric);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function decodeEntities(value) {
    return value
        .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
        .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&quot;/gi, '"')
        .replace(/&#39;|&apos;/gi, "'");
}

function htmlToText(value) {
    const text = String(value == null ? '' : value)
        .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
        .replace(/<br\s*\/?>|<\/p>|<\/div>|<\/li>/gi, '\n')
        .replace(/<[^>]+>/g, ' ');
    return decodeEntities(text).replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
}

function array(value) {
    if (Array.isArray(value)) return value;
    return value == null ? [] : [value];
}

function distribution(record, format) {
    return array(record.distribution).find(item => collapse(item && item.format).toLowerCase() === format.toLowerCase()) || null;
}

function namespaceFor(record) {
    const landing = collapse(record.landingPage);
    const match = landing.match(/\/datasets\/([^/:]+)::/i);
    return match ? match[1].toLowerCase() : null;
}

function identityFor(record) {
    const identifier = collapse(record.identifier);
    const itemMatch = identifier.match(ITEM_RE);
    if (!itemMatch) return null;
    const layerMatch = identifier.match(LAYER_RE);
    return { itemId: itemMatch[1].toLowerCase(), layerId: layerMatch ? Number(layerMatch[1]) : null };
}

function canonicalKey(identity) {
    return identity.itemId + ':' + (identity.layerId == null ? 'item' : identity.layerId);
}

function idsFor(identity) {
    const suffix = identity.layerId == null ? 'item' : String(identity.layerId);
    return {
        datasetId: 'arcgis-' + identity.itemId + '-' + suffix,
        resourceId: 'arcgis-' + identity.itemId + '-' + suffix + '-data'
    };
}

function serviceInfo(value) {
    const text = collapse(value);
    const match = text.match(SERVICE_RE);
    if (!match) return null;
    const root = match[1];
    const layerId = match[2] == null ? null : Number(match[2]);
    return { root, layerId, url: layerId == null ? root : root + '/' + layerId };
}

function geoDistribution(record) {
    return distribution(record, 'ArcGIS GeoServices REST API');
}

function geoService(record) {
    const geo = geoDistribution(record);
    return serviceInfo(geo && geo.accessURL);
}

function layerUrl(root, layerId) {
    const url = new URL(root);
    url.pathname = url.pathname.replace(/\/+$/, '') + '/' + layerId;
    return url.toString();
}

function withJson(url) {
    const parsed = new URL(url);
    parsed.searchParams.set('f', 'json');
    return parsed.toString();
}

// The tables and feature layers a service root lists; group and annotation layers hold no rows.
function leavesOf(metadata) {
    const entries = array(metadata && metadata.layers).concat(array(metadata && metadata.tables));
    const leaves = [];
    const seen = new Set();
    for (const entry of entries) {
        if (!entry || !Number.isInteger(Number(entry.id)) || Number(entry.id) < 0) continue;
        const id = Number(entry.id);
        if (seen.has(id)) continue;
        if (Array.isArray(entry.subLayerIds) && entry.subLayerIds.length > 0) continue;
        const type = collapse(entry.type).toLowerCase();
        if (type.includes('group layer') || type.includes('annotation')) continue;
        seen.add(id);
        leaves.push({ id, name: collapse(entry.name) });
    }
    return leaves.sort((left, right) => left.id - right.id);
}

function serviceError(metadata) {
    const error = metadata && metadata.error;
    if (!error) return null;
    const code = Number(error.code);
    return { code: Number.isFinite(code) ? code : null, message: collapse(error.message) || 'service error' };
}

// Whether the item behind a refused service answers, itself, that it is gone or private.
async function itemGone(fetchJson, itemId, http) {
    try {
        const item = await fetchJson('https://www.arcgis.com/sharing/rest/content/items/' + itemId + '?f=json', http);
        const error = serviceError(item);
        return Boolean(error && DEFINITIVE_ERRORS.has(error.code));
    } catch (error) {
        return definitiveFailure(error);
    }
}

function definitiveFailure(error) {
    if (!error) return false;
    return error.code === 'UPSTREAM_JSON_STATUS' && DEFINITIVE_ERRORS.has(Number(error.status));
}

function tilesOnly(metadata) {
    return typeof metadata?.capabilities === 'string' &&
        metadata.capabilities.split(',').some(value => value.trim().toLowerCase() === 'tilesonly');
}

function readServiceRoot(fetchJson, service, http, cache) {
    let answer = cache?.get(service.root);
    if (!answer) {
        answer = Promise.resolve()
            .then(() => fetchJson(withJson(service.root), http))
            .then(value => ({ ok: true, value }), error => ({ ok: false, error }));
        cache?.set(service.root, answer);
    }
    return answer;
}

// Cached imagery and legend layers can deliberately omit the fields member.
// Require both the stored numbered identity and the tile service's own listing.
async function storedTileDescription(record, identity, layer, metadata, fetchJson, http) {
    if (!record[KNOWN] || identity.layerId !== layer.id || metadata.id !== layer.id ||
        metadata.type !== 'Feature Layer' || typeof metadata.name !== 'string' || !metadata.name.trim() ||
        Object.hasOwn(metadata, 'fields')) return false;
    const service = serviceInfo(layer.url);
    if (service?.layerId !== layer.id || !/^https:\/\/tiles\.arcgis\.com\/.*\/MapServer$/i.test(service.root)) return false;
    const { ok, value } = await readServiceRoot(fetchJson, service, http, record[ROOTS]);
    return ok && !serviceError(value) && tilesOnly(value) && describesService(value, new Set([String(layer.id)])) &&
        leavesOf({ layers: value.layers }).some(leaf => leaf.id === layer.id);
}

// Whether a readable service root says a layer is gone: it lists layers or tables, but neither the layer that was
// read nor the record's own layer id. A service republished with new layer ids leaves its items naming the old
// ones (Summerland, November 2026), and some ArcGIS Server versions answer such an id with error 500 "json" rather
// than 400 or 404. A root that cannot be read, does not describe its layers, or lists none (a service caught
// mid-republish can) says nothing. The run's cache holds each root's answer, including those discover() read.
async function layerGone(fetchJson, layer, http, cache) {
    const service = serviceInfo(layer.url);
    if (!service) return false;
    const result = await readServiceRoot(fetchJson, service, http, cache);
    const ids = [layer.id, service.layerId].filter(id => id != null).map(Number);
    if (!result.ok || serviceError(result.value) || !describesService(result.value, new Set(ids.map(String)))) return false;
    const listed = array(result.value.layers).concat(array(result.value.tables))
        .map(entry => Number(entry && entry.id))
        .filter(id => Number.isInteger(id) && id >= 0);
    if (listed.length === 0) return false;
    return ids.length > 0 && !ids.some(id => listed.includes(id));
}

function identifierWithLayer(identifier, layerId) {
    const text = collapse(identifier).replace(/[?&](?:sublayer|layers)=[0-9]+(?=&|$)/gi, '');
    return text + (text.includes('?') ? '&' : '?') + 'sublayer=' + layerId;
}

function landingForLayer(landingPage, itemId, layerId) {
    const text = collapse(landingPage);
    const pattern = new RegExp('(/' + itemId + ')_\\d+(?=/|$|[?#])', 'i');
    return pattern.test(text) ? text.replace(pattern, '$1_' + layerId) : text;
}

function parseSpatial(value) {
    const parts = String(value || '').split(',').map(Number);
    if (parts.length !== 4 || parts.some(number => !Number.isFinite(number))) return null;
    const [west, south, east, north] = parts;
    if (west < -180 || east > 180 || south < -90 || north > 90 || west >= east || south >= north) return null;
    return [west, south, east, north];
}

function mercatorToLonLat(x, y) {
    const longitude = x / 20037508.34 * 180;
    const latitude = Math.atan(Math.exp(y / 20037508.34 * Math.PI)) * 360 / Math.PI - 90;
    return [Math.max(-180, Math.min(180, longitude)), Math.max(-90, Math.min(90, latitude))];
}

function extentFrom(metadata, record) {
    const dcat = parseSpatial(record.spatial);
    if (dcat) return dcat;
    const extent = metadata && metadata.extent;
    if (!extent) return null;
    const values = [extent.xmin, extent.ymin, extent.xmax, extent.ymax].map(Number);
    if (values.some(number => !Number.isFinite(number))) return null;
    const wkid = Number(extent.spatialReference && (extent.spatialReference.latestWkid || extent.spatialReference.wkid));
    if (wkid === 4326) return values;
    if ([3857, 102100, 102113].includes(wkid)) {
        const sw = mercatorToLonLat(values[0], values[1]);
        const ne = mercatorToLonLat(values[2], values[3]);
        return [sw[0], sw[1], ne[0], ne[1]];
    }
    return null;
}

function patternMatches(pattern, value) {
    if (!pattern) return true;
    if (pattern instanceof RegExp) {
        pattern.lastIndex = 0;
        return pattern.test(value);
    }
    return String(value).toLowerCase().includes(String(pattern).toLowerCase());
}

function canonicalPublisher(value, source) {
    const publisher = collapse(value) || 'Government publisher';
    const alias = (source.publisherAliases || []).find(rule => patternMatches(rule.publisher, publisher));
    return alias ? alias.name : publisher;
}

function configuredPlaceholderPublisher(source) {
    const configured = collapse(source && source.placeholderPublisher);
    const expectedHost = collapse(source && source.upstreamHost).toLowerCase();
    if (!configured || !expectedHost) return null;
    try {
        const catalog = new URL(source.catalogUrl);
        if (catalog.protocol !== 'https:' || catalog.hostname.toLowerCase() !== expectedHost) return null;
        return configured;
    } catch {
        return null;
    }
}

function publisherName(record, item, source) {
    const supplied = collapse(record.publisher && record.publisher.name);
    const fallback = collapse(item && item.owner) || collapse(item && item.orgId);
    const placeholder = isPlaceholder(supplied) ? configuredPlaceholderPublisher(source) : null;
    return canonicalPublisher(isPlaceholder(supplied) ? (placeholder || fallback) : supplied, source);
}

function ruleMatches(rule, namespace, publisher, licenseEvidence = '') {
    if (rule.namespace && rule.namespace !== namespace) return false;
    if (rule.publisher && !patternMatches(rule.publisher, publisher)) return false;
    if (rule.licensePattern && !patternMatches(rule.licensePattern, licenseEvidence)) return false;
    return true;
}

function matchRule(rules, namespace, publisher, licenseEvidence = '') {
    return (rules || []).find(rule => ruleMatches(rule, namespace, publisher, licenseEvidence)) || null;
}

function resolveLicense(value, source, namespace, publisher) {
    const evidence = array(value).map(entry => collapse(entry) + ' ' + htmlToText(entry)).join(' ').trim();
    if ((source.restrictedLicensePatterns || []).some(pattern => patternMatches(pattern, evidence))) {
        return { status: 'restricted-license', license: null };
    }
    const rule = matchRule(source.licenseRules, namespace, publisher, evidence);
    if (rule) return { status: 'recognized', license: rule.license };
    if (source.licenseMode !== 'record-explicit') {
        const raw = collapse(htmlToText(value));
        if (source.allowUnrecognizedLicenseUrl && /^https?:\/\//i.test(raw)) {
            return {
                status: 'recognized',
                license: { titleEn: 'Licence supplied by the publisher', titleFr: 'Licence fournie par l’éditeur', url: raw }
            };
        }
    }
    return { status: 'unlicensed', license: null };
}

function knownLicense(value, source, namespace, publisher) {
    return resolveLicense(value, source, namespace, publisher).license;
}

function authoritativePublisher(source, publisher) {
    if (!Array.isArray(source.authoritativePublishers)) return true;
    return source.authoritativePublishers.some(rule => patternMatches(rule.publisher, publisher));
}

function slugKey(value) {
    return collapse(value).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 100);
}

function selectedFields(metadata) {
    const fields = array(metadata && metadata.fields)
        .filter(field => field && field.name && !/geometry|blob|raster/i.test(field.type || ''))
        .filter(field => !/^shape(__)?(area|length)$/i.test(field.name))
        .map(field => ({ name: field.name, alias: collapse(field.alias) || field.name, type: field.type || 'text' }));
    const wanted = [];
    const add = (name) => {
        const field = fields.find(candidate => candidate.name === name);
        if (field && !wanted.some(candidate => candidate.name === field.name)) wanted.push(field);
    };
    add(metadata && metadata.objectIdField);
    add(metadata && metadata.displayField);
    for (const field of fields) {
        if (wanted.length >= 20) break;
        add(field.name);
    }
    return wanted;
}

function isNonLeaf(type) {
    return type.includes('group layer') || type.includes('annotation') ||
        ['raster layer', 'mosaic layer', 'tile layer'].includes(type);
}

function serviceIsLeaf(metadata) {
    const type = typeof metadata?.type === 'string' ? collapse(metadata.type).toLowerCase() : '';
    if (!type || isNonLeaf(type)) return false;
    return type === 'table' || (typeof metadata.geometryType === 'string' && Object.hasOwn(GEO_TYPES, metadata.geometryType));
}

function formatForDirectItem(record, item) {
    const formats = array(record.distribution).map(entry => collapse(entry && entry.format).toUpperCase());
    if (formats.includes('XLSX') || /excel/i.test(item && item.type)) return 'XLSX';
    if (formats.includes('CSV') || /^csv$/i.test(item && item.type)) return 'CSV';
    if (/\.xlsx(?:$|\?)/i.test(item && item.url)) return 'XLSX';
    if (/\.csv(?:$|\?)/i.test(item && item.url)) return 'CSV';
    return null;
}

const LINK_FORMATS = {
    pdf: 'PDF', zip: 'ZIP', csv: 'CSV', xlsx: 'XLSX', xls: 'XLS', doc: 'DOC', docx: 'DOCX', ppt: 'PPT',
    pptx: 'PPTX', txt: 'TXT', json: 'JSON', geojson: 'GeoJSON', kml: 'KML', kmz: 'KMZ', xml: 'XML',
    gpkg: 'GPKG', gdb: 'GDB', shp: 'SHP', jpg: 'JPEG', jpeg: 'JPEG', png: 'PNG', tif: 'TIFF', tiff: 'TIFF',
    las: 'LAS', laz: 'LAZ', htm: 'HTML', html: 'HTML', aspx: 'HTML', asp: 'HTML', php: 'HTML', jsp: 'HTML'
};

function httpUrl(value) {
    let url;
    try {
        url = new URL(value);
    } catch {
        return null;
    }
    return url.protocol === 'https:' || url.protocol === 'http:' ? url : null;
}

function linkFormat(url) {
    const extension = (url.pathname.match(/\.([a-z0-9]{2,5})$/i) || [])[1];
    if (extension) return LINK_FORMATS[extension.toLowerCase()] || extension.toUpperCase();
    if (/(?:^|[?&])service=wms(?:&|$)/i.test(url.search) || /\/wms(?:server)?\/?$/i.test(url.pathname)) return 'WMS';
    if (/\/rest\/services\//i.test(url.pathname)) return 'API';
    return 'HTML';
}

// The link a feed files under "ArcGIS GeoServices REST API" when it is not a feature or map service:
// a document, an archive, another kind of ArcGIS service or a web page. Kept as the record's download,
// exactly as the feed gives it; a link that is not an http(s) address gives way to the record's page.
function documentLink(record) {
    const geo = geoDistribution(record);
    const raw = String((geo && geo.accessURL) || '').trim();
    if (!raw || serviceInfo(raw)) return null;
    const url = httpUrl(raw);
    if (url) return { url: url.href, format: linkFormat(url) };
    const landing = httpUrl(String(record.landingPage || '').trim());
    return landing ? { url: landing.href, format: 'HTML' } : null;
}

function directUrl(identity, format, item, record) {
    if (format === 'CSV' && /^csv$/i.test(item && item.type)) {
        return 'https://www.arcgis.com/sharing/rest/content/items/' + identity.itemId + '/data';
    }
    const dist = distribution(record, format);
    return collapse(dist && (dist.downloadURL || dist.accessURL)) || collapse(item && item.url) || null;
}

function unavailableService(source, record, url) {
    const geo = geoDistribution(record);
    const candidates = [collapse(geo && geo.accessURL), collapse(url)].filter(Boolean);
    return (source.unavailableServicePatterns || [])
        .some(pattern => candidates.some(candidate => patternMatches(pattern, candidate)));
}

// The service layer a record's rows come from: the layer its identifier names (as before), the single
// leaf discover() resolved for a stored item-level identity, or the layer its GeoServices URL names.
function serviceLayer(record, identity) {
    const resolved = record[RESOLVED];
    if (resolved && Number.isInteger(resolved.layerId)) return { id: resolved.layerId, url: resolved.layerUrl };
    const service = geoService(record);
    if (!service) return null;
    if (identity.layerId != null) {
        return { id: identity.layerId, url: service.layerId != null ? service.url : layerUrl(service.root, identity.layerId) };
    }
    if (service.layerId != null) return { id: service.layerId, url: service.url };
    return { id: null, url: service.root };
}

async function enrichRecord(record, source, options = {}) {
    const resolved = record[RESOLVED];
    if (resolved && resolved.failed) return { status: 'failed', error: resolved.error };
    const identity = identityFor(record);
    if (!identity) return { status: 'excluded', reason: 'missing-item-id' };
    if (resolved && resolved.excluded) {
        return { status: 'excluded', reason: resolved.excluded, externalId: canonicalKey(identity) };
    }
    const itemUrl = 'https://www.arcgis.com/sharing/rest/content/items/' + identity.itemId + '?f=json';
    const fetchJson = options.fetchJson || fetchPublicJson;
    let item;
    if (resolved && resolved.shared) {
        resolved.shared.item = resolved.shared.item || fetchJson(itemUrl, options.http);
        item = await resolved.shared.item;
    } else {
        item = await fetchJson(itemUrl, options.http);
    }
    const namespace = namespaceFor(record);
    const suppliedPublisher = collapse(record.publisher && record.publisher.name);
    const publisher = publisherName(record, item, source);
    const licenseResult = resolveLicense(
        [record.license, record.rights, item.licenseInfo].filter(value => value != null),
        source,
        namespace,
        publisher
    );
    if (!licenseResult.license || !licenseResult.license.url) {
        return { status: 'excluded', reason: licenseResult.status, externalId: canonicalKey(identity) };
    }
    const licence = licenseResult.license;
    // A stored item-level identity of a service with several layers (or none) stays the service itself: a link.
    const rootLink = resolved && resolved.serviceRoot ? { url: resolved.serviceRoot, format: 'API' } : null;
    const layer = rootLink ? null : serviceLayer(record, identity);
    if ((layer || rootLink) && unavailableService(source, record, layer ? layer.url : rootLink.url)) {
        return { status: 'excluded', reason: 'unavailable-service', externalId: canonicalKey(identity) };
    }
    // Only discover() can say what a service root holds; a root it did not resolve is not judged here.
    if (layer && layer.id == null) {
        return { status: 'failed', error: new Error('ArcGIS service root without a resolved layer: ' + layer.url) };
    }
    let metadata = null;
    if (layer) {
        try {
            metadata = await fetchJson(withJson(layer.url), options.http);
        } catch (error) {
            // Nothing stored for it to keep: it waits for a run that can read it, without using the allowance.
            if (record[KNOWN] === false) return { status: 'excluded', reason: 'layer-unreadable', externalId: canonicalKey(identity) };
            throw error;
        }
        const apiError = serviceError(metadata);
        if (apiError && DEFINITIVE_ERRORS.has(apiError.code)) {
            return { status: 'excluded', reason: 'service-unavailable', externalId: canonicalKey(identity) };
        }
        if (apiError && record[KNOWN] === false) {
            // Nothing stored for it to keep: it waits for a run that can read it, without using the allowance.
            return { status: 'excluded', reason: 'layer-unreadable', externalId: canonicalKey(identity) };
        }
        // A stored layer its service no longer lists is gone: excluded, so the sweep removes it within the
        // source's usual limit. Any other error is this run's failure, and the stored layer is kept.
        if (apiError && await layerGone(fetchJson, layer, options.http, record[ROOTS])) {
            return { status: 'excluded', reason: 'layer-gone', externalId: canonicalKey(identity) };
        }
        if (apiError) return { status: 'failed', error: new Error('ArcGIS layer error ' + (apiError.code || '') + ': ' + apiError.message) };
        // An empty or partial response says nothing about whether a stored
        // layer was withdrawn. Only a confirmed non-leaf can be swept.
        const type = typeof metadata?.type === 'string' ? collapse(metadata.type).toLowerCase() : '';
        if (isNonLeaf(type)) return { status: 'excluded', reason: 'non-leaf-layer', externalId: canonicalKey(identity) };
        const validFields = Array.isArray(metadata?.fields) &&
            metadata.fields.every(field => typeof field?.name === 'string' && field.name.trim());
        if (!serviceIsLeaf(metadata) ||
            (!validFields && !await storedTileDescription(record, identity, layer, metadata, fetchJson, options.http))) {
            if (record[KNOWN] === false) return { status: 'excluded', reason: 'layer-unreadable', externalId: canonicalKey(identity) };
            return { status: 'failed', error: new Error('ArcGIS response did not describe the layer') };
        }
    }

    let format = layer ? 'CSV' : rootLink ? rootLink.format : formatForDirectItem(record, item);
    // A document, archive or other link the feed files as a GeoServices URL is kept as a download-only
    // record with that link, as the portal lists it.
    const docLink = rootLink || (!layer && !format ? documentLink(record) : null);
    if (docLink) format = docLink.format;
    if (!format) return { status: 'excluded', reason: 'not-loadable', externalId: canonicalKey(identity) };
    if (format === 'XLSX' && Number(item.size) > 20 * 1024 * 1024) {
        return { status: 'excluded', reason: 'xlsx-too-large', externalId: canonicalKey(identity) };
    }

    const placeRule = matchRule(source.placeRules, namespace, publisher);
    const ids = idsFor(identity);
    const title = collapse(record.title) || collapse(metadata && metadata.name) || collapse(item.title) || ids.datasetId;
    const description = htmlToText(record.description || item.description || item.snippet || '');
    const keywords = Array.from(new Set(array(record.keyword).concat(array(item.tags)).map(collapse).filter(Boolean)));
    const orgId = 'arcgis-publisher-' + (slugKey(publisher) || 'government-publisher');
    const geometryType = GEO_TYPES[metadata && metadata.geometryType] || null;
    const resourceUrl = layer
        ? 'https://hub.arcgis.com/api/download/v1/items/' + identity.itemId + '/csv?layers=' + layer.id
        : docLink ? docLink.url : directUrl(identity, format, item, record);
    if (!resourceUrl) return { status: 'excluded', reason: 'missing-download', externalId: canonicalKey(identity) };

    const normalized = {
        externalId: canonicalKey(identity),
        organization: {
            id: orgId,
            name: orgId,
            titleEn: publisher,
            titleFr: null,
            placeId: placeRule ? placeRule.placeId : null
        },
        dataset: {
            id: ids.datasetId,
            name: ids.datasetId,
            titleEn: title,
            titleFr: null,
            notesEn: description || null,
            notesFr: null,
            orgId,
            keywordsEn: keywords,
            keywordsFr: [],
            metadataModified: timestamp(record.modified || item.modified),
            raw: { provider: 'arcgis', item_id: identity.itemId, layer_id: identity.layerId }
        },
        source: {
            sourceId: source.id,
            externalId: canonicalKey(identity),
            datasetId: ids.datasetId,
            landingUrl: collapse(record.landingPage) || collapse(record.identifier),
            licenseTitleEn: licence.titleEn,
            licenseTitleFr: licence.titleFr || null,
            licenseUrl: licence.url,
            attributionEn: licence.attributionEn || null,
            attributionFr: licence.attributionFr || null,
            isAuthoritative: authoritativePublisher(source, publisher),
            raw: {
                identifier: record.identifier,
                namespace,
                publisher,
                supplied_publisher: isPlaceholder(suppliedPublisher) ? null : suppliedPublisher
            }
        },
        resource: {
            id: ids.resourceId,
            datasetId: ids.datasetId,
            nameEn: title,
            nameFr: null,
            format,
            url: resourceUrl,
            sizeBytes: layer || docLink ? null : (Number.isFinite(Number(item.size)) ? Number(item.size) : null),
            datastoreActive: false,
            language: 'en',
            lastModified: timestamp(record.modified || item.modified),
            raw: { provider: 'arcgis', item_id: identity.itemId, layer_id: identity.layerId }
        },
        places: placeRule ? [{
            datasetId: ids.datasetId,
            placeId: placeRule.placeId,
            relationship: placeRule.relationship,
            includesDescendants: placeRule.includesDescendants,
            assignmentMethod: 'source'
        }] : [],
        map: geometryType ? {
            resourceId: ids.resourceId,
            serviceUrl: layer.url,
            geometryType,
            extent: extentFrom(metadata, record),
            objectIdField: metadata.objectIdField || null,
            displayField: metadata.displayField || null,
            fields: selectedFields(metadata),
            maxRecordCount: Number(metadata.maxRecordCount) || null
        } : null
    };
    return { status: 'included', value: normalized };
}

async function mapLimited(rows, concurrency, callback) {
    const results = new Array(rows.length);
    let cursor = 0;
    async function worker() {
        while (cursor < rows.length) {
            const index = cursor;
            cursor += 1;
            try {
                results[index] = { ok: true, value: await callback(rows[index]) };
            } catch (error) {
                results[index] = { ok: false, error };
            }
        }
    }
    await Promise.all(Array.from({ length: Math.min(concurrency, rows.length) }, worker));
    return results;
}

function storedLayers(knownKeys) {
    const byItem = new Map();
    for (const key of knownKeys || []) {
        const [itemId, layer] = String(key).split(':');
        if (!itemId || layer == null) continue;
        if (!byItem.has(itemId)) byItem.set(itemId, new Set());
        byItem.get(itemId).add(layer);
    }
    return byItem;
}

function copyRecord(record, changes, resolved) {
    const copy = { ...record, ...changes };
    if (resolved) copy[RESOLVED] = resolved;
    return copy;
}

function layerRecord(record, itemId, leaf, root, titled, shared) {
    const url = layerUrl(root, leaf.id);
    return copyRecord(record, {
        identifier: identifierWithLayer(record.identifier, leaf.id),
        title: titled && leaf.name ? leaf.name : record.title,
        landingPage: landingForLayer(record.landingPage, itemId, leaf.id),
        distribution: array(record.distribution).map(entry =>
            entry === geoDistribution(record) ? { ...entry, accessURL: url } : entry)
    }, { shared });
}

// One record listed at service level becomes the records CanQuery stores for it:
// - an item-level identity CanQuery already stores is kept: it reads the service's single leaf, or, when the
//   service has several leaves or none, it stays a link to the service (the parent record older feeds listed);
// - an item's stored layers come back, as long as the service still lists them (other leaves are counted);
// - an item CanQuery has never stored gets every leaf, as the feeds listed them before.
// Returns null when the item has nothing to publish (no table or feature layer and nothing stored).
function expandService(record, identity, service, metadata, stored, stats, allStored = stored, covered = []) {
    const shared = { item: null };
    const known = stored || new Set();
    const leaves = service.layerId != null ? [{ id: service.layerId, name: '' }] : leavesOf(metadata);
    const output = [];
    // Layers the feed's old-form records already give back count as used.
    const used = new Set(covered);
    if (known.has('item')) {
        if (leaves.length === 1) {
            stats.kept_item_level += 1;
            used.add(leaves[0].id);
            output.push(copyRecord(record, {
                landingPage: landingForLayer(record.landingPage, identity.itemId, leaves[0].id)
            }, { layerId: leaves[0].id, layerUrl: layerUrl(service.root, leaves[0].id), shared }));
        } else {
            stats.kept_service_links += 1;
            output.push(copyRecord(record, {}, { serviceRoot: service.root, shared }));
        }
    }
    const storedLayers = new Set(Array.from(known).filter(layer => layer !== 'item'));
    const listed = leaves.filter(leaf => storedLayers.has(String(leaf.id)));
    // A service whose stored layers it no longer lists at all was renumbered: its current leaves come in.
    const everything = allStored || new Set();
    const everyLayer = Array.from(everything).filter(layer => layer !== 'item');
    const renumbered = everyLayer.length > 0 && !everything.has('item') &&
        !leaves.some(leaf => everyLayer.includes(String(leaf.id)));
    if (renumbered) stats.renumbered_services += 1;
    const chosen = known.size === 0 || renumbered ? leaves : listed;
    for (const leaf of chosen) {
        used.add(leaf.id);
        output.push(layerRecord(record, identity.itemId, leaf, service.root, leaves.length > 1, shared));
    }
    stats.expanded_layers += chosen.length;
    stats.extra_layers += leaves.filter(leaf => !used.has(leaf.id)).length;
    return output.length ? output : null;
}

// Placeholders for a service CanQuery could not read this run: one per stored identity of the item, so the
// failure counts against the run's failure limit and every stored layer survives the sweep.
function failedRecords(record, stored, error) {
    return Array.from(stored).map(layer => copyRecord(record, {
        identifier: layer === 'item' ? record.identifier : identifierWithLayer(record.identifier, layer)
    }, { failed: true, error }));
}

// An item-level key can be the only record of a real table or map. Don't
// replace it with a link during a republish. Only an explicit tile-only
// answer can confirm a stored link when both lists are empty.
function describesService(metadata, stored) {
    if (!metadata || typeof metadata !== 'object' || !('layers' in metadata || 'tables' in metadata)) return false;
    const lists = [metadata.layers, metadata.tables].filter(list => list != null);
    if (!lists.every(Array.isArray)) return false;
    const entries = lists.flat();
    if (!entries.length) {
        if (!stored?.size) return true;
        return stored.size === 1 && stored.has('item') && tilesOnly(metadata);
    }
    const seen = new Set();
    for (const entry of entries) {
        const id = entry?.id;
        if (typeof id !== 'number' && !(typeof id === 'string' && /^\d+$/.test(id))) return false;
        const number = Number(id);
        if (!Number.isSafeInteger(number) || number < 0 || seen.has(number)) return false;
        seen.add(number);
    }
    // A null sibling list cannot establish a deletion or resolve an item
    // to its sole layer. Fully identified numbered layers can still load.
    if (metadata.layers === null || metadata.tables === null) {
        // Kingston's cached imagery lists multiple leaves and no tables.
        // Its parent stays a link only when every stored layer is present.
        const leaves = new Set(leavesOf(metadata).map(leaf => leaf.id));
        for (const key of stored || []) {
            if (key === 'item') {
                if (!tilesOnly(metadata) || metadata.tables !== null || leaves.size < 2) return false;
            } else if (!leaves.has(Number(key))) return false;
        }
    }
    return true;
}

async function expandServiceRecords(records, source, options = {}) {
    const fetchJson = options.fetchJson || fetchPublicJson;
    const stored = storedLayers(options.knownKeys);
    const stats = {
        service_records: 0, kept_item_level: 0, kept_service_links: 0, expanded_layers: 0, extra_layers: 0,
        unreadable_services: 0, unreadable_new: 0, gone_services: 0, no_table_services: 0, renumbered_services: 0,
        sibling_services: 0, duplicates: 0
    };
    const parsed = records.map(record => {
        const identity = identityFor(record);
        const service = identity ? geoService(record) : null;
        return { record, identity, service, usable: Boolean(service) && !unavailableService(source, record, service.url) };
    });
    const explicitKeys = new Set();
    const explicitByItem = new Map();
    const serviceLevelItems = new Set();
    for (const entry of parsed) {
        if (!entry.identity) continue;
        if (entry.identity.layerId != null) {
            explicitKeys.add(canonicalKey(entry.identity));
            if (!explicitByItem.has(entry.identity.itemId)) explicitByItem.set(entry.identity.itemId, []);
            explicitByItem.get(entry.identity.itemId).push(entry);
        } else if (entry.usable) {
            serviceLevelItems.add(entry.identity.itemId);
        }
    }
    // Service-level records, and items listed only by old-form records that name the service root while CanQuery
    // stores more of the item (its parent record, other layers) than those records give back.
    const pending = [];
    const slots = parsed.map((entry, index) => {
        if (entry.usable && entry.identity.layerId == null) {
            stats.service_records += 1;
            pending.push({ index, record: entry.record, identity: entry.identity, service: entry.service,
                known: stored.get(entry.identity.itemId) });
            return null;
        }
        return [entry.record];
    });
    for (const [itemId, entries] of explicitByItem) {
        if (serviceLevelItems.has(itemId)) continue;
        const template = entries.find(entry => entry.usable && entry.service.layerId == null);
        const known = stored.get(itemId);
        if (!template || !known) continue;
        const listed = new Set(entries.map(entry => String(entry.identity.layerId)));
        const missing = new Set(Array.from(known).filter(layer => !listed.has(layer)));
        if (missing.size === 0) continue;
        stats.sibling_services += 1;
        const record = copyRecord(template.record, {
            identifier: collapse(template.record.identifier).replace(/[?&](?:sublayer|layers)=[0-9]+(?=&|$)/gi, ''),
            landingPage: collapse(template.record.landingPage).replace(new RegExp('(/' + itemId + ')_\\d+(?=/|$|[?#])', 'i'), '$1')
        });
        pending.push({ index: slots.length, record, identity: { itemId, layerId: null }, service: template.service,
            known: missing, allStored: known, explicit: entries });
        slots.push(null);
    }
    const roots = pending.filter(entry => entry.service.layerId == null);
    const answers = await mapLimited(roots, options.rootConcurrency || ROOT_CONCURRENCY,
        entry => fetchJson(withJson(entry.service.root), options.http));
    // The run's root answers, for enrichRecord()'s check of a stored layer that fails to read.
    const rootAnswers = new Map();
    roots.forEach((entry, position) => {
        if (!rootAnswers.has(entry.service.root)) rootAnswers.set(entry.service.root, Promise.resolve(answers[position]));
    });
    const metadataByIndex = new Map(roots.map((entry, position) => [entry.index, answers[position]]));
    for (const entry of pending) {
        const known = entry.known;
        const answer = entry.service.layerId == null ? metadataByIndex.get(entry.index) : { ok: true, value: { layers: [] } };
        const apiError = answer.ok ? serviceError(answer.value) : null;
        const unreadable = !answer.ok || apiError || (entry.service.layerId == null && !describesService(answer.value, known));
        if (unreadable) {
            // An ArcGIS error in the answer is the service's own word; a bare HTTP refusal (which a firewall or a
            // proxy can also give) counts only when the item itself is gone or private too.
            const definitive = answer.ok ? Boolean(apiError) && DEFINITIVE_ERRORS.has(apiError.code)
                : definitiveFailure(answer.error) && await itemGone(fetchJson, entry.identity.itemId, options.http);
            if (definitive) {
                stats.gone_services += 1;
                slots[entry.index] = entry.explicit ? [] : [copyRecord(entry.record, {}, { excluded: 'service-unavailable' })];
            } else if (known && known.size) {
                stats.unreadable_services += 1;
                const error = !answer.ok ? answer.error : new Error(apiError
                    ? 'ArcGIS service error ' + (apiError.code || '') + ': ' + apiError.message
                    : 'ArcGIS service root did not describe its layers');
                slots[entry.index] = failedRecords(entry.record, known, error);
            } else {
                // Nothing is stored for it, so there is nothing to keep: it waits for a run that can read it.
                stats.unreadable_new += 1;
                slots[entry.index] = [copyRecord(entry.record, {}, { excluded: 'service-unreadable' })];
            }
            continue;
        }
        const leaves = entry.service.layerId == null ? leavesOf(answer.value) : [];
        if (entry.explicit && leaves.length > 1) {
            // The old-form records of a multi-layer service carry the item's title now: give them their layer's.
            const names = new Map(leaves.map(leaf => [leaf.id, leaf.name]));
            for (const explicit of entry.explicit) {
                const name = names.get(explicit.identity.layerId);
                const position = parsed.indexOf(explicit);
                if (name && position >= 0) slots[position] = [{ ...explicit.record, title: name }];
            }
        }
        const expanded = expandService(entry.record, entry.identity, entry.service, answer.value, known, stats,
            entry.allStored || known, entry.explicit ? entry.explicit.map(explicit => explicit.identity.layerId) : []);
        if (!expanded) {
            stats.no_table_services += 1;
            slots[entry.index] = entry.explicit ? [] : [copyRecord(entry.record, {}, { excluded: 'no-table-layer' })];
            continue;
        }
        slots[entry.index] = expanded;
    }
    const seen = new Set();
    const output = [];
    for (const original of slots.flat()) {
        // A shallow copy (own symbols included), so the caller's feed records are never changed.
        const record = { ...original };
        const identity = identityFor(record);
        const key = identity ? canonicalKey(identity) : null;
        // A layer the feed still lists in the old form keeps that record; a copy never replaces it.
        if (key && (seen.has(key) || (record[RESOLVED] && explicitKeys.has(key)))) {
            stats.duplicates += 1;
            continue;
        }
        if (key) seen.add(key);
        const isStored = Boolean(identity) && Boolean(stored.get(identity.itemId)) &&
            stored.get(identity.itemId).has(identity.layerId == null ? 'item' : String(identity.layerId));
        Object.defineProperty(record, KNOWN, { value: isStored, enumerable: false, configurable: true });
        Object.defineProperty(record, ROOTS, { value: rootAnswers, enumerable: false, configurable: true });
        output.push(record);
    }
    Object.defineProperty(output, 'expansion', { value: stats, enumerable: false });
    return output;
}

async function discover(source, options = {}) {
    const feed = await (options.fetchJson || fetchPublicJson)(source.catalogUrl, options.http);
    if (!feed || !Array.isArray(feed.dataset) || feed.dataset.length === 0) {
        throw new Error('ArcGIS Hub returned an empty or invalid DCAT feed');
    }
    const records = options.limit == null ? feed.dataset : feed.dataset.slice(0, options.limit);
    return expandServiceRecords(records, source, options);
}

module.exports = {
    usesKnownKeys: true,
    discover,
    expandServiceRecords,
    serviceInfo,
    leavesOf,
    enrichRecord,
    identityFor,
    canonicalKey,
    htmlToText,
    parseSpatial,
    extentFrom,
    selectedFields,
    serviceIsLeaf,
    knownLicense,
    resolveLicense,
    publisherName,
    canonicalPublisher,
    authoritativePublisher,
    configuredPlaceholderPublisher,
    isPlaceholder,
    timestamp
};
