import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { circleMarker } from 'leaflet';
import { GeoJSON, MapContainer, TileLayer, ZoomControl, useMapEvents } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import { fetchPlace, fetchResourceMap } from '../api/catalog.js';
import useDebouncedValue from '../hooks/useDebouncedValue.js';
import { useLang } from '../i18n.jsx';
import { useTheme } from '../theme.jsx';
import { MapIcon } from './Icons.jsx';
import { track } from '../utils/analytics.js';

const GEOMETRY_TILES = 'https://maps-cartes.services.geo.ca/server2_serveur2/rest/services/BaseMaps/CBMT_CBCT_GEOM_3857/MapServer/tile/{z}/{y}/{x}';
const ENGLISH_TILES = 'https://maps-cartes.services.geo.ca/server2_serveur2/rest/services/BaseMaps/CBMT_TXT_3857/MapServer/tile/{z}/{y}/{x}';
const FRENCH_TILES = 'https://maps-cartes.services.geo.ca/server2_serveur2/rest/services/BaseMaps/CBCT_TXT_3857/MapServer/tile/{z}/{y}/{x}';
const ATTRIBUTION = '&copy; <a href="https://natural-resources.canada.ca/">Natural Resources Canada</a>, Open Government Licence - Canada';
const WORLD_BOUNDS = [[-85, -180], [85, 180]];
// Match the catalogue's Canada view when the layer has no unambiguous location.
const CANADA_VIEW = { center: [56.1304, -106.3468], zoom: 4 };
const PmtilesMapPanel = lazy(() => import('./PmtilesMapPanel.jsx'));

function viewportOf(map) {
  const bounds = map.getBounds();
  return {
    bbox: [Math.max(-180, bounds.getWest()), Math.max(-90, bounds.getSouth()),
      Math.min(180, bounds.getEast()), Math.min(90, bounds.getNorth())]
      .map(value => value.toFixed(5)).join(','),
    zoom: map.getZoom()
  };
}

function ViewportEvents({ onChange }) {
  // Leaflet pans a little to fit the popup. Replacing the feature layer on
  // that movement would dismiss it before the visitor could read it.
  const fittingPopup = useRef(false);
  const map = useMapEvents({
    autopanstart: () => { fittingPopup.current = true; },
    moveend: () => {
      if (!fittingPopup.current) onChange(viewportOf(map));
      fittingPopup.current = false;
    },
    zoomend: () => onChange(viewportOf(map))
  });
  useEffect(() => onChange(viewportOf(map)), [map, onChange]);
  return null;
}

function initialBounds(extent) {
  if (!Array.isArray(extent) || extent.length !== 4 || !extent.every(Number.isFinite)) return null;
  const [west, south, east, north] = extent;
  if (west < -180 || east > 180 || south < -90 || north > 90 || west > east || south > north) return null;
  return [[south, west], [north, east]];
}

function municipalView(location) {
  const { latitude, longitude, zoom } = location || {};
  if (!Number.isFinite(latitude) || Math.abs(latitude) > 85 ||
      !Number.isFinite(longitude) || Math.abs(longitude) > 180) return CANADA_VIEW;
  return { center: [latitude, longitude], zoom: Number.isInteger(zoom) && zoom >= 3 && zoom <= 18 ? zoom : 10 };
}

function MapLoading() {
  const { t } = useLang();
  return (
    <div role="status" className="cq-card cq-map grid place-items-center">
      <span className="loading loading-spinner loading-md" aria-hidden="true" />
      <span className="sr-only">{t('map.loading')}</span>
    </div>
  );
}

export default function MapPanel({ resourceId, map: mapInfo, places, guideFields }) {
  if (mapInfo?.provider === 'pmtiles') {
    return (
      <Suspense fallback={<MapLoading />}>
        <PmtilesMapPanel resourceId={resourceId} map={mapInfo} />
      </Suspense>
    );
  }
  const layer = { resourceId, mapInfo, guideFields };
  const bounds = initialBounds(mapInfo?.extent);
  if (!bounds && Array.isArray(places)) {
    const cities = places.filter(place => place?.kind === 'municipality' && place.relationship === 'direct');
    const city = cities.length === 1 && (cities[0].slug || cities[0].id);
    if (city) return <MunicipalMap key={resourceId + ':' + city} city={city} {...layer} />;
  }
  return <LegacyMapPanel key={resourceId} {...layer} initialView={bounds ? { bounds } : CANADA_VIEW} />;
}

// Leaflet takes its initial view on mount. Wait for the city before mounting
// so the first overlay request already covers the right area.
function MunicipalMap({ city, ...layer }) {
  const [view, setView] = useState(null);
  useEffect(() => {
    const controller = new AbortController();
    const timeout = setTimeout(() => {
      controller.abort();
      setView(CANADA_VIEW);
    }, 5000);
    fetchPlace(city, { signal: controller.signal })
      .then(env => {
        if (!controller.signal.aborted) setView(municipalView(env?.data?.location));
      })
      .catch(() => {
        if (!controller.signal.aborted) setView(CANADA_VIEW);
      })
      .finally(() => clearTimeout(timeout));
    return () => {
      clearTimeout(timeout);
      controller.abort();
    };
  }, [city]);
  if (!view) return <MapLoading />;
  return <LegacyMapPanel {...layer} initialView={view} />;
}

function LegacyMapPanel({ resourceId, mapInfo, initialView, guideFields }) {
  const { lang, t } = useLang();
  const { dark } = useTheme();
  const [viewport, setViewport] = useState(null);
  const debouncedViewport = useDebouncedValue(viewport, 300);
  const [features, setFeatures] = useState(null);
  const [meta, setMeta] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const reportViewport = useCallback(next => setViewport(current =>
    current?.bbox === next.bbox && current?.zoom === next.zoom ? current : next
  ), []);

  useEffect(() => {
    if (!debouncedViewport) return undefined;
    const controller = new AbortController();
    setLoading(true);
    fetchResourceMap(resourceId, { ...debouncedViewport, limit: 1000, signal: controller.signal })
      .then(env => {
        if (controller.signal.aborted) return;
        // Leaflet reads GeoJSON on mount. Remount when the answer arrives,
        // or a zoom would draw the previous viewport under the new key.
        setFeatures(previous => ({ data: env.data, revision: (previous?.revision ?? 0) + 1 }));
        setMeta(env.meta?.map || null);
        setError(null);
        track('map_viewport', {
          resource_id: resourceId,
          bbox: debouncedViewport.bbox,
          zoom: debouncedViewport.zoom,
          returned: Number(env.meta?.map?.returned) || 0,
          truncated: Boolean(env.meta?.map?.truncated),
          status: 'success',
        });
      })
      .catch(err => {
        if (!controller.signal.aborted && err?.name !== 'AbortError') {
          track('map_viewport', {
            resource_id: resourceId,
            bbox: debouncedViewport.bbox,
            zoom: debouncedViewport.zoom,
            status: err?.status === 413 ? 'too_broad' : 'failed',
          });
          setError(err);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [resourceId, debouncedViewport]);

  const layerStyle = useCallback(() => ({
    color: dark ? '#5eead4' : '#087f73',
    weight: 2,
    opacity: 0.9,
    fillColor: dark ? '#2dd4bf' : '#15998a',
    fillOpacity: 0.22
  }), [dark]);
  const aliases = useMemo(() => new Map((mapInfo?.fields || []).map(field =>
    [field.name, field.alias || field.name])), [mapInfo?.fields]);
  const order = useMemo(() => new Map(guideFields?.map((field, index) => [field.name, index])), [guideFields]);
  const bindFeatureDetails = useCallback((feature, layer) => {
    const entries = Object.entries(feature?.properties || {})
      .filter(([, value]) => value !== null && value !== undefined && typeof value !== 'object');
    if (!entries.length) return;
    // Keep the guide's three keys visible under the same names even when
    // ArcGIS changes the property order or publishes human-readable aliases.
    if (order.size) entries.sort(([a], [b]) => (order.get(a) ?? order.size) - (order.get(b) ?? order.size));
    const container = document.createElement('dl');
    container.className = 'cq-map-popup';
    for (const [key, value] of entries.slice(0, 10)) {
      const term = document.createElement('dt');
      const detail = document.createElement('dd');
      term.textContent = order.has(key) ? key : aliases.get(key) || key;
      detail.textContent = String(value);
      container.append(term, detail);
    }
    layer.bindPopup(container, {
      maxWidth: 300, maxHeight: 225,
      autoPanPaddingTopLeft: [8, 64], autoPanPaddingBottomRight: [8, 40]
    });
    layer.on('popupopen', event => {
      const closeButton = event.popup.getElement()?.querySelector('.leaflet-popup-close-button');
      closeButton?.setAttribute('aria-label', t('map.close_popup'));
      track('map_feature_open', {
        resource_id: resourceId,
        geometry_type: feature?.geometry?.type || mapInfo?.geometry_type || '',
      });
    });
  }, [aliases, order, mapInfo?.geometry_type, resourceId, t]);

  return (
    <div role="region" aria-label={t('map.live')} className="cq-card overflow-hidden relative">
      <MapContainer {...initialView} maxBounds={WORLD_BOUNDS} maxBoundsViscosity={1} maxZoom={18} minZoom={3} zoomControl={false} scrollWheelZoom className="cq-map" preferCanvas>
        <ZoomControl key={lang} zoomInTitle={t('map.zoom_in_control')} zoomOutTitle={t('map.zoom_out_control')} />
        <TileLayer url={GEOMETRY_TILES} attribution={ATTRIBUTION} maxZoom={18} noWrap />
        <TileLayer url={lang === 'fr' ? FRENCH_TILES : ENGLISH_TILES} maxZoom={18} noWrap />
        <ViewportEvents onChange={reportViewport} />
        {features && (
          <GeoJSON
            key={resourceId + ':' + features.revision + ':' + dark + ':' + lang}
            data={features.data}
            style={layerStyle}
            onEachFeature={bindFeatureDetails}
            pointToLayer={(feature, latlng) => circleMarker(latlng, {
              radius: 5,
              color: dark ? '#e9f2ff' : '#14233a',
              weight: 1.5,
              fillColor: '#d52b1e',
              fillOpacity: 0.9
            })}
          />
        )}
      </MapContainer>
      <div className="absolute left-16 right-3 top-3 z-[500] flex flex-col items-end gap-2 pointer-events-none">
        <div className="max-w-full flex items-center gap-2 rounded-lg border border-base-content/10 bg-base-100/90 backdrop-blur px-3 py-2 text-xs shadow-lg">
          {loading ? <span className="loading loading-spinner loading-xs" /> : <MapIcon size={13} className="text-secondary" />}
          {loading ? t('map.loading') : meta ? meta.returned.toLocaleString(lang === 'fr' ? 'fr-CA' : 'en-CA') +
            ' ' + t(meta.returned === 1 ? 'map.feature' : 'map.features') : t('map.live')}
        </div>
        {meta?.truncated && (
          <div className="max-w-full rounded-lg bg-warning/90 text-warning-content px-3 py-2 text-xs shadow-lg">
            {t('map.zoom_in')}
          </div>
        )}
      </div>
      {error && (
        <div role="alert" className="absolute inset-x-4 bottom-8 z-[500] alert alert-error text-sm shadow-xl">
          {error.status === 413 ? t('map.zoom_in') : t('map.failed')}
        </div>
      )}
    </div>
  );
}
