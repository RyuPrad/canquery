import { act, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, describe, expect, test, vi } from 'vitest';

const state = vi.hoisted(() => ({ events: null, bounds: [-79, 43, -78, 44], mapOptions: null }));
vi.mock('leaflet', () => ({ circleMarker: vi.fn() }));
vi.mock('react-leaflet', () => ({
  MapContainer: ({ children, ...options }) => {
    state.mapOptions = options;
    return <div>{children}</div>;
  },
  TileLayer: () => null,
  ZoomControl: options => { state.zoomOptions = options; return null; },
  GeoJSON: function GeoJSON({ data, onEachFeature }) {
    // The installed react-leaflet GeoJSON layer reads data only on mount.
    const [initial] = useState(data);
    state.onEachFeature = onEachFeature;
    return <div data-testid="features">{initial.features[0]?.properties.name}</div>;
  },
  useMapEvents: events => {
    state.events = events;
    return state.map;
  },
}));
vi.mock('../api/catalog.js', () => ({ fetchPlace: vi.fn(), fetchResourceMap: vi.fn() }));
vi.mock('../utils/analytics.js', () => ({ track: vi.fn() }));
vi.mock('./PmtilesMapPanel.jsx', () => ({ default: () => <div>PMTiles map</div> }));

import { fetchPlace, fetchResourceMap } from '../api/catalog.js';
import MapPanel from './MapPanel.jsx';

const mapInfo = { provider: 'arcgis', extent: [-79, 43, -78, 44], fields: [] };
const noExtent = { ...mapInfo, extent: null };
const guelph = { slug: 'guelph-on', kind: 'municipality', relationship: 'direct' };
const guelphLocation = { latitude: 43.5448, longitude: -80.2482, zoom: 10 };
const canada = { center: [56.1304, -106.3468], zoom: 4 };
const response = name => ({
  data: { type: 'FeatureCollection', features: [{ type: 'Feature', properties: { name }, geometry: null }] },
  meta: { map: { returned: 1 } },
});

describe('bounded viewport map', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.mapOptions = null;
    state.bounds = [-79, 43, -78, 44];
    state.map = {
      getBounds: () => ({
        getWest: () => state.bounds[0], getSouth: () => state.bounds[1],
        getEast: () => state.bounds[2], getNorth: () => state.bounds[3],
      }),
      getZoom: () => state.mapOptions?.zoom ?? 11,
    };
    fetchResourceMap.mockResolvedValue(response('current'));
    fetchPlace.mockResolvedValue({ data: { location: guelphLocation } });
  });

  test('keeps the layer bounds without a place request', () => {
    render(<MapPanel resourceId="r1" map={mapInfo} places={[guelph]} />);
    expect(state.mapOptions.bounds).toEqual([[43, -79], [44, -78]]);
    expect(fetchPlace).not.toHaveBeenCalled();
  });

  test('leaves PMTiles positioning to the tile panel', async () => {
    render(<MapPanel resourceId="r1" map={{ provider: 'pmtiles' }} places={[guelph]} />);
    expect(await screen.findByText('PMTiles map')).toBeInTheDocument();
    expect(fetchPlace).not.toHaveBeenCalled();
    expect(fetchResourceMap).not.toHaveBeenCalled();
  });

  test('waits for the direct municipality before the first viewport request', async () => {
    let finish;
    fetchPlace.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const places = [{ ...guelph, slug: 'other', relationship: 'coverage' }, guelph];
    render(<MapPanel resourceId="ponds" map={noExtent} places={places} />);
    expect(fetchPlace).toHaveBeenCalledWith('guelph-on', expect.objectContaining({ signal: expect.anything() }));
    expect(screen.getByRole('status')).toBeInTheDocument();
    expect(state.mapOptions).toBeNull();
    expect(fetchResourceMap).not.toHaveBeenCalled();
    state.bounds = [-80.37, 43.45, -80.15, 43.62];
    await act(async () => finish({ data: { location: guelphLocation } }));
    expect(state.mapOptions).toMatchObject({ center: [43.5448, -80.2482], zoom: 10 });
    await waitFor(() => expect(fetchResourceMap).toHaveBeenCalledTimes(1));
    expect(fetchResourceMap).toHaveBeenCalledWith('ponds', expect.objectContaining({
      bbox: '-80.37000,43.45000,-80.15000,43.62000', zoom: 10
    }));
  });

  test.each([[null, 10], [8, 8]])('uses municipal zoom %s with a default of 10 for an invalid extent', async (zoom, expected) => {
    fetchPlace.mockResolvedValueOnce({ data: { location: { ...guelphLocation, zoom } } });
    const reversed = { ...mapInfo, extent: [-80, 45, -81, 46] };
    const view = render(<MapPanel resourceId="r1" map={reversed} places={[guelph]} />);
    await screen.findByRole('region');
    expect(state.mapOptions).toMatchObject({ center: [43.5448, -80.2482], zoom: expected });
    view.rerender(<MapPanel resourceId="r1" map={{ ...reversed }} places={[{ ...guelph }]} />);
    expect(fetchPlace).toHaveBeenCalledTimes(1);
  });

  test.each([
    ['no place', undefined],
    ['coverage only', [{ ...guelph, relationship: 'coverage' }]],
    ['multiple municipalities', [guelph, { ...guelph, slug: 'other' }]],
  ])('starts at Canada with %s and no layer bounds', (_case, places) => {
    render(<MapPanel resourceId="r1" map={noExtent} places={places} />);
    expect(state.mapOptions).toMatchObject(canada);
    expect(fetchPlace).not.toHaveBeenCalled();
  });

  test.each([null, { latitude: 43, longitude: null }, { latitude: 999, longitude: -80 }])(
    'ignores unusable municipal coordinates %j', async location => {
      fetchPlace.mockResolvedValueOnce({ data: { location } });
      render(<MapPanel resourceId="r1" map={noExtent} places={[guelph]} />);
      await screen.findByRole('region');
      expect(state.mapOptions).toMatchObject(canada);
    });

  test('still opens the map when the place lookup fails', async () => {
    fetchPlace.mockRejectedValueOnce(new Error('Place unavailable'));
    render(<MapPanel resourceId="r1" map={noExtent} places={[guelph]} />);
    await screen.findByRole('region');
    expect(state.mapOptions).toMatchObject(canada);
  });

  test('a stalled place lookup cannot block the map or move it after timeout', async () => {
    vi.useFakeTimers();
    try {
      let finish;
      fetchPlace.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
      render(<MapPanel resourceId="r1" map={noExtent} places={[guelph]} />);
      await act(async () => vi.advanceTimersByTimeAsync(5000));
      expect(fetchPlace.mock.calls[0][1].signal.aborted).toBe(true);
      expect(state.mapOptions).toMatchObject(canada);
      await act(async () => finish({ data: { location: guelphLocation } }));
      expect(state.mapOptions).toMatchObject(canada);
    } finally {
      vi.useRealTimers();
    }
  });

  test('cancels a pending city request when switching to a different resource', async () => {
    let finish;
    fetchPlace.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const view = render(<MapPanel resourceId="ponds" map={noExtent} places={[guelph]} />);
    view.rerender(<MapPanel resourceId="permits" map={mapInfo} />);
    expect(fetchPlace.mock.calls[0][1].signal.aborted).toBe(true);
    await act(async () => finish({ data: { location: guelphLocation } }));
    expect(state.mapOptions.bounds).toEqual([[43, -79], [44, -78]]);
    await waitFor(() => expect(fetchResourceMap).toHaveBeenCalledTimes(1));
    expect(fetchResourceMap.mock.calls[0][0]).toBe('permits');
  });

  test('clips viewport queries to the WGS84 API bounds', async () => {
    state.bounds = [-185, -92, 185, 92];
    render(<MapPanel resourceId="r1" map={mapInfo} />);
    await waitFor(() => expect(fetchResourceMap).toHaveBeenCalled());
    expect(fetchResourceMap.mock.calls[0][1].bbox).toBe('-180.00000,-90.00000,180.00000,90.00000');
    expect(state.mapOptions.maxBounds).toEqual([[-85, -180], [85, 180]]);
  });

  test('keeps a popup open through its automatic pan and reads again on a manual move', async () => {
    vi.useFakeTimers();
    try {
      render(<MapPanel resourceId="r1" map={mapInfo} />);
      await act(async () => vi.advanceTimersByTimeAsync(400));
      expect(fetchResourceMap).toHaveBeenCalledTimes(1);
      state.bounds = [-79, 43.1, -78, 44.1];
      act(() => { state.events.autopanstart(); state.events.moveend(); });
      await act(async () => vi.advanceTimersByTimeAsync(400));
      expect(fetchResourceMap).toHaveBeenCalledTimes(1);
      state.bounds = [-79, 43.2, -78, 44.2];
      act(() => state.events.moveend());
      await act(async () => vi.advanceTimersByTimeAsync(400));
      expect(fetchResourceMap).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  test('draws the newly received features after zooming a map that already had results', async () => {
    fetchResourceMap.mockResolvedValueOnce(response('old viewport'));
    render(<MapPanel resourceId="r1" map={mapInfo} />);
    expect(await screen.findByText('old viewport')).toBeInTheDocument();
    state.bounds = [-78.8, 43.2, -78.5, 43.7];
    act(() => state.events.zoomend());
    expect(await screen.findByText('current')).toBeInTheDocument();
  });

  test('keeps guide field names visible in the ten-entry popup regardless of order or aliases', async () => {
    const map = { ...mapInfo, fields: [{ name: 'SWMPONDID', alias: 'ID' }, { name: 'f0', alias: 'Area' }] };
    render(<MapPanel resourceId="r1" map={map} guideFields={[{ name: 'SWMPONDID' }, { name: 'TYPE' }]} />);
    await screen.findByText('current');
    const layer = { on: vi.fn(), bindPopup: vi.fn() };
    const extra = Object.fromEntries(Array.from({ length: 11 }, (_, i) => ['f' + i, i]));
    state.onEachFeature({ properties: { ...extra, TYPE: 'Dry', SWMPONDID: 12 } }, layer);
    const popup = layer.bindPopup.mock.calls[0][0];
    const terms = [...popup.querySelectorAll('dt')].map(el => el.textContent);
    expect(terms).toHaveLength(10);
    expect(terms.slice(0, 3)).toEqual(['SWMPONDID', 'TYPE', 'Area']);
  });

  test('ignores a superseded viewport response even when abort arrives after its body', async () => {
    let finishOld;
    fetchResourceMap.mockImplementationOnce(() => new Promise(resolve => { finishOld = resolve; }));
    render(<MapPanel resourceId="r1" map={mapInfo} />);
    await waitFor(() => expect(fetchResourceMap).toHaveBeenCalledTimes(1));
    state.bounds = [-80, 43, -79, 44];
    act(() => state.events.moveend());
    await waitFor(() => expect(fetchResourceMap).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByTestId('features')).toHaveTextContent('current'));
    await act(async () => finishOld(response('stale')));
    expect(screen.getByTestId('features')).toHaveTextContent('current');
  });

  test('ignores errors from superseded viewport requests', async () => {
    let failOld;
    fetchResourceMap.mockImplementationOnce(() => new Promise((resolve, reject) => { failOld = reject; }));
    render(<MapPanel resourceId="r1" map={mapInfo} />);
    await waitFor(() => expect(fetchResourceMap).toHaveBeenCalledTimes(1));
    state.bounds = [-80, 43, -79, 44];
    act(() => state.events.moveend());
    await waitFor(() => expect(fetchResourceMap).toHaveBeenCalledTimes(2));
    await act(async () => failOld(new Error('Old failure')));
    expect(screen.queryByText(/temporarily unavailable/)).not.toBeInTheDocument();
  });
});
