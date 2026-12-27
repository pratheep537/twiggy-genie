import { useEffect, useRef } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'

const MAPBOX_TOKEN = (import.meta.env.VITE_MAPBOX_TOKEN || '').trim()

const MAPBOX_TILE_URL = `https://api.mapbox.com/styles/v1/mapbox/streets-v12/tiles/512/{z}/{x}/{y}@2x?access_token=${encodeURIComponent(MAPBOX_TOKEN)}`
const MAPBOX_TILE_ATTR =
  '&copy; <a href="https://www.mapbox.com/about/maps/" target="_blank" rel="noreferrer">Mapbox</a> &copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>'

const CARTO_TILE_URL = 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png'
const CARTO_TILE_ATTR =
  '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions" target="_blank" rel="noreferrer">CARTO</a>'

function buildCurvedRoute(start, end, steps = 40) {
  const lat1 = start.lat
  const lng1 = start.lng
  const lat2 = end.lat
  const lng2 = end.lng

  const midLat = (lat1 + lat2) / 2
  const midLng = (lng1 + lng2) / 2
  const dLat = lat2 - lat1
  const dLng = lng2 - lng1
  const dist = Math.hypot(dLat, dLng) || 0.01

  // Gentle perpendicular arc offset for a polished Swiggy-style curved route
  const offset = dist * 0.16
  const ctrlLat = midLat - (dLng / dist) * offset
  const ctrlLng = midLng + (dLat / dist) * offset

  const points = []
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps
    const inv = 1 - t
    points.push([
      inv * inv * lat1 + 2 * inv * t * ctrlLat + t * t * lat2,
      inv * inv * lng1 + 2 * inv * t * ctrlLng + t * t * lng2,
    ])
  }
  return points
}

function getProgressForStatus(status, elapsedSeconds = 0) {
  switch (status) {
    case 'PLACED':
      return 0
    case 'ACCEPTED':
      return 0.1
    case 'PREPARING':
      return 0.2
    case 'OUT_FOR_DELIVERY': {
      // Stage spans 240s..360s -> smoothly interpolate from 35% to 85%
      const clamped = Math.max(0, Math.min(1, (elapsedSeconds - 240) / 120))
      return 0.35 + clamped * 0.5
    }
    case 'DELIVERED':
      return 1
    default:
      return 0
  }
}

function pointAlongRoute(points, progress) {
  if (!points || points.length === 0) return [0, 0]
  const clamped = Math.max(0, Math.min(1, progress))
  const exact = clamped * (points.length - 1)
  const low = Math.floor(exact)
  const high = Math.min(points.length - 1, low + 1)
  const frac = exact - low
  return [
    points[low][0] + (points[high][0] - points[low][0]) * frac,
    points[low][1] + (points[high][1] - points[low][1]) * frac,
  ]
}

function createPinIcon(bg, svgInner, label) {
  return L.divIcon({
    className: 'twiggy-map-pin',
    html: `<div aria-label="${label}" style="width:32px;height:32px;border-radius:9999px;background:${bg};color:#fff;display:flex;align-items:center;justify-content:center;border:2.5px solid #fff;box-shadow:0 4px 10px rgba(15,23,42,0.28);">${svgInner}</div>`,
    iconSize: [32, 32],
    iconAnchor: [16, 16],
  })
}

function createScooterIcon() {
  return L.divIcon({
    className: 'twiggy-map-scooter',
    html: `<div style="width:36px;height:36px;border-radius:9999px;background:#111827;color:#fff;display:flex;align-items:center;justify-content:center;border:2.5px solid #FC8019;box-shadow:0 6px 14px rgba(15,23,42,0.35);transition:transform 0.6s ease;">
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <circle cx="6.5" cy="17.5" r="2.5"></circle>
        <circle cx="17.5" cy="17.5" r="2.5"></circle>
        <path d="M9 17.5h6l-1.5-6.5h-3"></path>
        <path d="M13 6.5h3l1.5 8"></path>
        <path d="M5 13.5h5"></path>
      </svg>
    </div>`,
    iconSize: [36, 36],
    iconAnchor: [18, 18],
  })
}

export default function OrderDeliveryMap({ order, elapsedSeconds = 0 }) {
  const containerRef = useRef(null)
  const mapRef = useRef(null)
  const routeLineRef = useRef(null)
  const scooterRef = useRef(null)
  const routePointsRef = useRef([])

  const restCoords = order?.restaurant_coords
  const deliveryCoords = order?.delivery_coords
  const hasCoords =
    restCoords &&
    deliveryCoords &&
    Number.isFinite(Number(restCoords.lat)) &&
    Number.isFinite(Number(restCoords.lng)) &&
    Number.isFinite(Number(deliveryCoords.lat)) &&
    Number.isFinite(Number(deliveryCoords.lng))

  const restName = order?.restaurant_name || order?.restaurant?.name || 'Restaurant'
  const isCancelled = order?.status === 'CANCELLED'
  const status = order?.status || 'PLACED'

  const startLat = hasCoords ? Number(restCoords.lat) : null
  const startLng = hasCoords ? Number(restCoords.lng) : null
  const endLat = hasCoords ? Number(deliveryCoords.lat) : null
  const endLng = hasCoords ? Number(deliveryCoords.lng) : null

  // Initialize Leaflet map once per order route (StrictMode-safe cleanup)
  useEffect(() => {
    const el = containerRef.current
    if (!el || startLat === null || startLng === null || endLat === null || endLng === null) {
      return undefined
    }
    const start = { lat: startLat, lng: startLng }
    const end = { lat: endLat, lng: endLng }

    const map = L.map(el, {
      zoomControl: false,
      attributionControl: true,
      scrollWheelZoom: false,
    })
    mapRef.current = map

    const addCartoLayer = () =>
      L.tileLayer(CARTO_TILE_URL, {
        attribution: CARTO_TILE_ATTR,
        subdomains: 'abcd',
        maxZoom: 19,
      }).addTo(map)

    if (MAPBOX_TOKEN) {
      const mapboxLayer = L.tileLayer(MAPBOX_TILE_URL, {
        attribution: MAPBOX_TILE_ATTR,
        tileSize: 512,
        zoomOffset: -1,
        maxZoom: 20,
      }).addTo(map)

      let fellBack = false
      mapboxLayer.on('tileerror', () => {
        if (fellBack || !mapRef.current) return
        fellBack = true
        map.removeLayer(mapboxLayer)
        addCartoLayer()
      })
    } else {
      addCartoLayer()
    }

    const points = buildCurvedRoute(start, end)
    routePointsRef.current = points

    const polyline = L.polyline(points, {
      color: isCancelled ? '#94A3B8' : '#FC8019',
      weight: 3.5,
      opacity: isCancelled ? 0.65 : 0.9,
      dashArray: '6, 8',
      lineCap: 'round',
    }).addTo(map)
    routeLineRef.current = polyline

    const storeIcon = createPinIcon(
      '#FC8019',
      `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9.5 4.8 4h14.4L21 9.5"/><path d="M3 9.5a3 3 0 0 0 6 0 3 3 0 0 0 6 0 3 3 0 0 0 6 0"/><path d="M5 12v8h14v-8"/></svg>`,
      restName
    )
    L.marker([start.lat, start.lng], { icon: storeIcon })
      .addTo(map)
      .bindTooltip(restName, { direction: 'top', offset: [0, -14] })

    const homeIcon = createPinIcon(
      '#0F8A65',
      `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V20h14V9.5"/></svg>`,
      'Your delivery address'
    )
    L.marker([end.lat, end.lng], { icon: homeIcon })
      .addTo(map)
      .bindTooltip('Your delivery address', { direction: 'top', offset: [0, -14] })

    const initialPos = pointAlongRoute(points, getProgressForStatus(status, elapsedSeconds))
    const scooter = L.marker(initialPos, {
      icon: createScooterIcon(),
      zIndexOffset: 500,
    }).addTo(map)
    if (isCancelled) {
      scooter.setOpacity(0)
    }
    scooterRef.current = scooter

    const fit = () => {
      const bounds = L.latLngBounds(
        [start.lat, start.lng],
        [end.lat, end.lng]
      ).extend(polyline.getBounds())
      map.fitBounds(bounds, { padding: [32, 32], maxZoom: 15, animate: false })
    }
    fit()

    // Ensure crisp tiles when mounted inside a native <dialog> modal
    const timer = setTimeout(() => {
      map.invalidateSize()
      fit()
    }, 120)

    return () => {
      clearTimeout(timer)
      map.remove()
      mapRef.current = null
      routeLineRef.current = null
      scooterRef.current = null
      routePointsRef.current = []
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [order?.order_id, startLat, startLng, endLat, endLng, restName])

  // Update route styling and scooter position smoothly on SSE status/elapsed updates
  useEffect(() => {
    const polyline = routeLineRef.current
    const scooter = scooterRef.current
    const points = routePointsRef.current
    if (!polyline || !scooter || points.length === 0) return

    polyline.setStyle({
      color: isCancelled ? '#94A3B8' : '#FC8019',
      opacity: isCancelled ? 0.65 : 0.9,
    })

    if (isCancelled) {
      scooter.setOpacity(0)
    } else {
      scooter.setOpacity(1)
      const progress = getProgressForStatus(status, elapsedSeconds)
      scooter.setLatLng(pointAlongRoute(points, progress))
    }
  }, [status, elapsedSeconds, isCancelled])

  if (!hasCoords) return null

  const progressPct = isCancelled
    ? 0
    : Math.round(getProgressForStatus(status, elapsedSeconds) * 100)

  return (
    <div className="relative h-52 sm:h-56 w-full rounded-2xl overflow-hidden border border-slate-200 bg-slate-100 isolate z-0">
      <div ref={containerRef} className="w-full h-full z-0" />
      <div className="absolute top-2.5 left-2.5 z-[400] pointer-events-none flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/95 backdrop-blur border border-slate-200/80 shadow-xs text-[11px] font-bold text-slate-800">
        <span
          className={`w-2 h-2 rounded-full ${
            isCancelled
              ? 'bg-slate-400'
              : status === 'DELIVERED'
                ? 'bg-[#0F8A65]'
                : 'bg-[#FC8019] animate-pulse'
          }`}
        />
        <span>
          {isCancelled
            ? 'Route cancelled'
            : status === 'DELIVERED'
              ? 'Arrived at your door'
              : `Live route • ${progressPct}%`}
        </span>
      </div>
    </div>
  )
}
