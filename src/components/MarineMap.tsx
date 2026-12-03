import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import type { GpsPoint } from '../../shared/domain';

interface MarineMapProps {
  startLat?: number | null;
  startLng?: number | null;
  startLabel?: string;
  destLat?: number | null;
  destLng?: number | null;
  destLabel?: string;
  returnLat?: number | null;
  returnLng?: number | null;
  currentLat?: number | null;
  currentLng?: number | null;
  points?: GpsPoint[];
  heightClass?: string;
  onMapClick?: (lat: number, lng: number) => void;
  pickModeLabel?: string | null;
}

// Ross of Mull default center (between Fionnphort, Bendoran, and Uisken)
const ROSS_OF_MULL_CENTER: [number, number] = [56.312, -6.285];

export const MarineMap: React.FC<MarineMapProps> = ({
  startLat,
  startLng,
  startLabel = 'Launch',
  destLat,
  destLng,
  destLabel = 'Destination',
  returnLat,
  returnLng,
  currentLat,
  currentLng,
  points = [],
  heightClass = 'h-72',
  onMapClick,
  pickModeLabel,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const baseLayerRef = useRef<L.TileLayer | null>(null);
  const seamarkLayerRef = useRef<L.TileLayer | null>(null);
  const overlayGroupRef = useRef<L.LayerGroup | null>(null);
  const hasFittedBoundsRef = useRef(false);

  const [satellite, setSatellite] = useState(false);
  const [showSeamarks, setShowSeamarks] = useState(true);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: ROSS_OF_MULL_CENTER,
      zoom: 12,
      zoomControl: true,
    });

    const osm = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap',
      maxZoom: 19,
    }).addTo(map);
    baseLayerRef.current = osm;

    const seamarks = L.tileLayer('https://tiles.openseamap.org/seamark/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenSeaMap',
      maxZoom: 18,
    }).addTo(map);
    seamarkLayerRef.current = seamarks;

    overlayGroupRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (baseLayerRef.current) {
      map.removeLayer(baseLayerRef.current);
    }
    baseLayerRef.current = satellite
      ? L.tileLayer(
          'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
          { attribution: '&copy; Esri Coastal Imagery', maxZoom: 19 }
        ).addTo(map)
      : L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
          attribution: '&copy; OpenStreetMap',
          maxZoom: 19,
        }).addTo(map);

    if (seamarkLayerRef.current) {
      seamarkLayerRef.current.bringToFront();
    }
  }, [satellite]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (showSeamarks) {
      if (!seamarkLayerRef.current) {
        seamarkLayerRef.current = L.tileLayer(
          'https://tiles.openseamap.org/seamark/{z}/{x}/{y}.png',
          { attribution: '&copy; OpenSeaMap', maxZoom: 18 }
        );
      }
      seamarkLayerRef.current.addTo(map);
    } else if (seamarkLayerRef.current) {
      map.removeLayer(seamarkLayerRef.current);
    }
  }, [showSeamarks]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !onMapClick) return;
    const handler = (e: L.LeafletMouseEvent) => {
      onMapClick(
        Number(e.latlng.lat.toFixed(5)),
        Number(e.latlng.lng.toFixed(5))
      );
    };
    map.on('click', handler);
    return () => {
      map.off('click', handler);
    };
  }, [onMapClick]);

  useEffect(() => {
    const map = mapRef.current;
    const group = overlayGroupRef.current;
    if (!map || !group) return;

    group.clearLayers();
    const boundsPoints: [number, number][] = [];

    if (startLat != null && startLng != null) {
      boundsPoints.push([startLat, startLng]);
      const launchIcon = L.divIcon({
        className: '',
        html: `<div style="width:18px;height:18px;border-radius:9999px;background:#22c55e;border:3px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,.5);"></div>`,
        iconSize: [18, 18],
        iconAnchor: [9, 9],
      });
      L.marker([startLat, startLng], { icon: launchIcon })
        .bindPopup(`<strong>Launch:</strong> ${startLabel}`)
        .addTo(group);
    }

    if (returnLat != null && returnLng != null) {
      L.circle([returnLat, returnLng], {
        radius: 250,
        color: '#22c55e',
        weight: 1,
        dashArray: '4 4',
        fillColor: '#22c55e',
        fillOpacity: 0.08,
      }).addTo(group);
    }

    if (destLat != null && destLng != null) {
      boundsPoints.push([destLat, destLng]);
      const destIcon = L.divIcon({
        className: '',
        html: `<div style="width:18px;height:18px;border-radius:4px;transform:rotate(45deg);background:#f59e0b;border:3px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,.5);"></div>`,
        iconSize: [18, 18],
        iconAnchor: [9, 9],
      });
      L.marker([destLat, destLng], { icon: destIcon })
        .bindPopup(`<strong>Destination:</strong> ${destLabel}`)
        .addTo(group);

      if (startLat != null && startLng != null) {
        L.polyline(
          [
            [startLat, startLng],
            [destLat, destLng],
          ],
          {
            color: '#fbbf24',
            weight: 2.5,
            dashArray: '6 8',
            opacity: 0.85,
          }
        ).addTo(group);
      }
    }

    if (points.length > 0) {
      const latlngs: [number, number][] = points.map((p) => [p.lat, p.lng]);
      latlngs.forEach((ll) => boundsPoints.push(ll));
      L.polyline(latlngs, {
        color: '#38bdf8',
        weight: 4,
        opacity: 0.95,
      }).addTo(group);
    }

    const activeLat =
      currentLat ?? (points.length > 0 ? points[points.length - 1].lat : null);
    const activeLng =
      currentLng ?? (points.length > 0 ? points[points.length - 1].lng : null);

    if (activeLat != null && activeLng != null) {
      boundsPoints.push([activeLat, activeLng]);
      const kayakIcon = L.divIcon({
        className: '',
        html: `<div style="position:relative;width:24px;height:24px;">
          <div style="position:absolute;inset:-6px;border-radius:9999px;background:rgba(56,189,248,0.35);"></div>
          <div style="position:relative;width:24px;height:24px;border-radius:9999px;background:#0284c7;border:3px solid #facc15;box-shadow:0 2px 8px rgba(0,0,0,.6);"></div>
        </div>`,
        iconSize: [24, 24],
        iconAnchor: [12, 12],
      });
      L.marker([activeLat, activeLng], { icon: kayakIcon })
        .bindPopup(
          `<strong>Last Known Kayak Position</strong><br/>${activeLat.toFixed(5)}, ${activeLng.toFixed(5)}`
        )
        .addTo(group);
    }

    if (boundsPoints.length >= 2 && !hasFittedBoundsRef.current) {
      hasFittedBoundsRef.current = true;
      map.fitBounds(L.latLngBounds(boundsPoints), { padding: [36, 36], maxZoom: 14 });
    } else if (boundsPoints.length === 1 && !hasFittedBoundsRef.current) {
      map.setView(boundsPoints[0], 13);
    }
  }, [
    startLat,
    startLng,
    startLabel,
    destLat,
    destLng,
    destLabel,
    returnLat,
    returnLng,
    currentLat,
    currentLng,
    points,
  ]);

  return (
    <div className="relative rounded-2xl overflow-hidden border border-slate-800 shadow-lg">
      <div ref={containerRef} className={`w-full ${heightClass} z-0`} />

      {pickModeLabel && (
        <div className="absolute top-3 left-12 right-3 z-[400] bg-amber-500 text-slate-950 text-xs font-bold px-3 py-1.5 rounded-lg shadow flex items-center justify-between">
          <span>Tap anywhere on map to set: {pickModeLabel}</span>
        </div>
      )}

      <div className="absolute bottom-2.5 left-2.5 z-[400] flex gap-1.5">
        <button
          type="button"
          onClick={() => setSatellite((s) => !s)}
          className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-slate-900/90 text-slate-100 border border-slate-700 hover:bg-slate-800 backdrop-blur"
        >
          {satellite ? 'Street Map' : 'Satellite'}
        </button>
        <button
          type="button"
          onClick={() => setShowSeamarks((s) => !s)}
          className={`px-2.5 py-1 rounded-lg text-xs font-semibold border backdrop-blur ${
            showSeamarks
              ? 'bg-sky-700/90 text-white border-sky-500'
              : 'bg-slate-900/90 text-slate-300 border-slate-700'
          }`}
        >
          Nautical Marks
        </button>
      </div>
    </div>
  );
};
