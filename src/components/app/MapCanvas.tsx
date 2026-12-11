import { useEffect, useRef, useState } from 'react';
import { KeyRound, LoaderCircle, MapPinned, WifiOff } from 'lucide-react';
import { load } from '@2gis/mapgl';
import { Clusterer } from '@2gis/mapgl-clusterer';
import type { ClustererPointerEvent } from '@2gis/mapgl-clusterer';
import type { HtmlMarker, Map as MapGLMap, Polygon } from '@2gis/mapgl/types';
import type { Facility, MapData } from '@/lib/types';

type Props = { data: MapData; objects: Facility[]; district: string | null; onDistrict: (name: string | null) => void; onObject: (id: string) => void };

export default function MapCanvas({ data, objects, district, onDistrict, onObject }: Props) {
  const apiKey = import.meta.env.VITE_2GIS_API_KEY as string | undefined;
  const container = useRef<HTMLDivElement>(null); const map = useRef<MapGLMap | null>(null); const clusterer = useRef<Clusterer | null>(null); const markers = useRef<HtmlMarker | null>(null); const [status, setStatus] = useState<'loading' | 'ready' | 'error' | 'offline' | 'missing-key'>(apiKey ? 'loading' : 'missing-key');
  const callbacks = useRef({ onDistrict, onObject });
  useEffect(() => { callbacks.current = { onDistrict, onObject }; }, [onDistrict, onObject]);
  useEffect(() => {
    let disposed = false;
    const nextStatus = !apiKey ? 'missing-key' : !navigator.onLine ? 'offline' : 'loading';
    void Promise.resolve().then(() => { if (!disposed) setStatus(nextStatus); });
    if (!apiKey || !navigator.onLine || !container.current) return;
    load().then((api) => {
      if (disposed || !container.current) return;
      const instance = new api.Map(container.current, { key: apiKey, center: data.region.center, zoom: data.region.zoom, minZoom: 6, maxZoom: 18, pitch: 0, rotation: 0, zoomControl: 'bottomRight', copyright: 'bottomRight', enableTrackResize: true });
      map.current = instance;
      instance.once('styleload', () => { if (!disposed) setStatus('ready'); });
      instance.on('styleloaderror', () => { if (!disposed) setStatus('error'); });
    }).catch(() => { if (!disposed) setStatus(navigator.onLine ? 'error' : 'offline'); });
    return () => { disposed = true; clusterer.current?.destroy(); markers.current?.destroy(); map.current?.destroy(); clusterer.current = null; markers.current = null; map.current = null; };
  }, [apiKey, data.region.slug, data.region.center, data.region.zoom]);
  useEffect(() => {
    if (status !== 'ready' || !map.current) return;
    let active = true; const polygons: Polygon[] = []; const labels: { destroy: () => void }[] = [];
    load().then((api) => {
      if (!active || !map.current) return;
      for (const feature of data.districts.features) {
        const properties = feature.properties as { name: string; center: [number, number] }; const name = properties.name; const selected = district === name;
        const polygonsCoordinates = feature.geometry.type === 'MultiPolygon' ? feature.geometry.coordinates : feature.geometry.type === 'Polygon' ? [feature.geometry.coordinates] : [];
        for (const coordinates of polygonsCoordinates) {
          const polygon = new api.Polygon(map.current, { coordinates, color: selected ? '#0064e62b' : '#64748b0a', strokeColor: selected ? '#0064e6' : '#94a3b8', strokeWidth: selected ? 2 : 1, interactive: true, zIndex: selected ? 3 : 1 });
          polygon.on('click', () => callbacks.current.onDistrict(selected ? null : name)); polygon.on('mouseover', () => { if (map.current) map.current.getContainer().style.cursor = 'pointer'; }); polygon.on('mouseout', () => { if (map.current) map.current.getContainer().style.cursor = ''; }); polygons.push(polygon);
        }
        labels.push(new api.Label(map.current, { coordinates: properties.center, text: name.replace(' район', ''), color: selected ? '#004a9e' : '#64748b', fontSize: 11, haloColor: '#ffffff', haloRadius: 2, minZoom: 8, interactive: false, zIndex: 4 }));
      }
    });
    return () => { active = false; polygons.forEach((item) => item.destroy()); labels.forEach((item) => item.destroy()); };
  }, [status, data.districts, district]);
  useEffect(() => {
    if (status !== 'ready' || !map.current) return;
    clusterer.current = new Clusterer(map.current, { radius: 52, disableClusteringAtZoom: 17, clusterStyle: (count) => { const button = document.createElement('button'); button.className = 'map-cluster'; button.textContent = String(count); button.setAttribute('aria-label', `Приблизить к ${count} объектам`); return { type: 'html', html: button, anchor: [18, 18], preventMapInteractions: false }; } });
    clusterer.current.on('click', (event: ClustererPointerEvent) => { if (!map.current) return; if (event.target.type === 'marker') { const id = event.target.data.userData?.facilityId; if (typeof id === 'string') callbacks.current.onObject(id); } else { map.current.setCenter(event.lngLat); map.current.setZoom(Math.min(18, clusterer.current!.getClusterExpansionZoom(event.target.id) + 0.25)); } });
    return () => { clusterer.current?.destroy(); clusterer.current = null; };
  }, [status]);
  useEffect(() => {
    if (!clusterer.current) return;
    clusterer.current.load(objects.map((facility) => { const button = document.createElement('button'); button.className = `map-facility map-facility--${facility.type}`; button.textContent = '+'; button.setAttribute('aria-label', `${facility.name}, ${facility.district}`); return { type: 'html' as const, coordinates: [facility.lon, facility.lat], html: button, anchor: [16, 16], preventMapInteractions: false, userData: { facilityId: facility.id } }; }));
  }, [status, objects]);
  return <div className="relative h-full min-h-[420px] w-full overflow-hidden bg-[#eaf0f6] lg:min-h-[620px]"><div ref={container} className="absolute inset-0" role="application" aria-label="Интерактивная карта 2ГИС" />{status !== 'ready' && <div className="absolute inset-0 grid place-items-center bg-[#eaf0f6] p-6 text-center"><div><div className="mx-auto grid size-12 place-items-center rounded-full bg-white text-[#0064e6] shadow-sm">{status === 'loading' ? <LoaderCircle className="size-6 animate-spin" /> : status === 'offline' ? <WifiOff className="size-6" /> : status === 'missing-key' ? <KeyRound className="size-6" /> : <MapPinned className="size-6" />}</div><h3 className="mt-4 text-sm font-semibold text-slate-800">{status === 'loading' ? 'Загружаем карту 2ГИС…' : status === 'offline' ? 'Карта требует интернет' : status === 'missing-key' ? 'Нужен ключ 2GIS MapGL' : 'Карта временно недоступна'}</h3><p className="mx-auto mt-2 max-w-xs text-xs leading-5 text-slate-500">{status === 'missing-key' ? 'Добавьте VITE_2GIS_API_KEY в .env и перезапустите приложение. Справочник и аналитика доступны ниже.' : status === 'offline' ? 'Продажи и справочник доступны; подложка появится после восстановления сети.' : 'Проверьте ключ и соединение. Данные продаж не потеряны.'}</p></div></div>}</div>;
}
