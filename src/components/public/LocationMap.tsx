/**
 * @fileoverview Interactive clinic location map rendered with `@vis.gl/react-google-maps`.
 * Displays a graceful offline fallback card with address and directions link whenever
 * `isOnline` is `false` or map loading/quota fails.
 */
import { useEffect, useRef, useState } from 'react';
import {
  AdvancedMarker,
  APIProvider,
  InfoWindow,
  Map as GoogleMap,
  Pin,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import { ExternalLink, MapPin, Navigation, WifiOff } from 'lucide-react';
import { BUSINESS } from '@/src/config/business.ts';

const AREA_QUERY = 'Abaita Ababiri, Entebbe Road, Entebbe, Uganda';
const DIRECTIONS_URL = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(AREA_QUERY)}`;
const SEARCH_MAPS_URL = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(AREA_QUERY)}`;
const GMP_ATTRIBUTION_ID = 'gmp_mcp_codeassist_v1_aistudio';

interface BoundsLiteral {
  north: number;
  south: number;
  east: number;
  west: number;
}

interface ResolvedArea {
  lat: number;
  lng: number;
  displayName: string;
  formattedAddress: string;
  viewport: BoundsLiteral | null;
}

interface PlaceSearchCandidate {
  location?: { lat: () => number; lng: () => number } | null;
  viewport?: { toJSON: () => BoundsLiteral } | null;
  displayName?: string | null;
  formattedAddress?: string | null;
}

function AreaViewportSync({ viewport }: { viewport: BoundsLiteral | null }) {
  const map = useMap();
  const appliedRef = useRef(false);

  useEffect(() => {
    if (!map || !viewport || appliedRef.current) return;
    appliedRef.current = true;
    map.fitBounds(viewport, 36);
  }, [map, viewport]);

  return null;
}

function AbaitaAreaMapInner({ isOnline }: { isOnline: boolean }) {
  const placesLib = useMapsLibrary('places');
  const inFlightRef = useRef(false);
  const [resolved, setResolved] = useState<ResolvedArea | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [infoOpen, setInfoOpen] = useState(true);

  useEffect(() => {
    if (!isOnline || !placesLib || resolved || inFlightRef.current) return;
    inFlightRef.current = true;

    let cancelled = false;
    const PlaceCtor = placesLib.Place;

    PlaceCtor.searchByText({
      textQuery: AREA_QUERY,
      fields: ['displayName', 'formattedAddress', 'location', 'viewport'],
      region: 'UG',
      language: 'en',
      maxResultCount: 1,
    })
      .then(({ places }: { places: PlaceSearchCandidate[] }) => {
        if (cancelled) return;
        const first = places[0];
        if (!first?.location) {
          setLookupError('Unable to locate the Abaita Ababiri area on the interactive map.');
          return;
        }
        const vp = first.viewport?.toJSON() ?? null;
        setResolved({
          lat: first.location.lat(),
          lng: first.location.lng(),
          displayName: first.displayName ?? 'Abaita Ababiri',
          formattedAddress: first.formattedAddress ?? AREA_QUERY,
          viewport: vp,
        });
      })
      .catch(() => {
        if (!cancelled) {
          setLookupError('Map search could not load right now. Use the directions link below.');
        }
      })
      .finally(() => {
        inFlightRef.current = false;
      });

    return () => {
      cancelled = true;
    };
  }, [isOnline, placesLib, resolved]);

  if (lookupError) {
    return (
      <div className="flex h-[380px] flex-col items-center justify-center rounded-lg border border-sage-200 bg-sage-50 p-6 text-center">
        <MapPin className="h-8 w-8 text-forest-800" aria-hidden="true" />
        <p className="mt-3 font-display text-base font-semibold text-ink-900">
          {BUSINESS.location}
        </p>
        <p className="mt-1 max-w-md text-sm text-ink-600">{lookupError}</p>
        <div className="mt-5 flex flex-wrap justify-center gap-3">
          <a
            href={DIRECTIONS_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-9 items-center gap-2 rounded-md bg-forest-800 px-4 text-sm font-medium text-white hover:bg-forest-900"
          >
            <Navigation className="h-4 w-4" aria-hidden="true" />
            Get Directions
          </a>
          <a
            href={SEARCH_MAPS_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-9 items-center gap-2 rounded-md border border-sage-300 bg-white px-4 text-sm font-medium text-ink-800 hover:bg-sage-50"
          >
            <ExternalLink className="h-4 w-4" aria-hidden="true" />
            Open in Google Maps
          </a>
        </div>
      </div>
    );
  }

  if (!resolved) {
    return (
      <div className="flex h-[380px] flex-col items-center justify-center rounded-lg border border-sage-200 bg-sage-50 p-6 text-center">
        <MapPin className="h-7 w-7 text-forest-700 animate-pulse" aria-hidden="true" />
        <p className="mt-3 text-sm text-ink-600">
          Loading interactive map for Abaita Ababiri, Entebbe Road…
        </p>
      </div>
    );
  }

  const center = { lat: resolved.lat, lng: resolved.lng };

  return (
    <div className="h-[380px] w-full overflow-hidden rounded-lg border border-sage-200">
      <GoogleMap
        defaultCenter={center}
        defaultZoom={14}
        mapId="DEMO_MAP_ID"
        gestureHandling="cooperative"
        streetViewControl={false}
        mapTypeControl={false}
        fullscreenControl
        internalUsageAttributionIds={[GMP_ATTRIBUTION_ID]}
        className="h-full w-full"
      >
        <AreaViewportSync viewport={resolved.viewport} />
        <AdvancedMarker
          position={center}
          title="Abaita Ababiri general area along Entebbe Road"
          onClick={() => setInfoOpen((prev) => !prev)}
        >
          <Pin background="#1B4332" glyphColor="#FFFFFF" borderColor="#B48A3E" />
        </AdvancedMarker>
        {infoOpen && (
          <InfoWindow position={center} onCloseClick={() => setInfoOpen(false)}>
            <div className="max-w-[230px] p-1 text-left">
              <p className="text-xs font-semibold text-forest-900">
                {BUSINESS.name}
              </p>
              <p className="mt-0.5 text-[11px] leading-snug text-ink-700">
                General area: {resolved.displayName}, Entebbe Road, Entebbe, Uganda.
              </p>
              <p className="mt-1 text-[10px] text-ink-500">
                Call {BUSINESS.phones[0].display} for exact directions when visiting.
              </p>
            </div>
          </InfoWindow>
        )}
      </GoogleMap>
    </div>
  );
}

export function LocationMap({ isOnline }: { isOnline: boolean }) {
  const apiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined;

  return (
    <div className="space-y-3">
      {!isOnline ? (
        <div className="flex h-[380px] flex-col items-center justify-center rounded-lg border border-sage-200 bg-sage-50 p-6 text-center">
          <WifiOff className="h-8 w-8 text-gold-700" aria-hidden="true" />
          <p className="mt-3 font-display text-base font-semibold text-ink-900">
            Interactive map unavailable offline
          </p>
          <p className="mt-1 max-w-md text-sm text-ink-600">
            Hope Veterinary Services is located at {BUSINESS.location}. Reconnect to load the live
            map, or call {BUSINESS.phones[0].display} for directions.
          </p>
        </div>
      ) : !apiKey ? (
        <div className="flex h-[380px] flex-col items-center justify-center rounded-lg border border-sage-200 bg-sage-50 p-6 text-center">
          <MapPin className="h-8 w-8 text-forest-800" aria-hidden="true" />
          <p className="mt-3 font-display text-base font-semibold text-ink-900">
            {BUSINESS.location}
          </p>
          <p className="mt-1 max-w-md text-sm text-ink-600">
            Google Maps is not configured in this environment. Use the directions link below to
            open Abaita Ababiri in Google Maps.
          </p>
        </div>
      ) : (
        <APIProvider apiKey={apiKey} language="en" region="UG">
          <AbaitaAreaMapInner isOnline={isOnline} />
        </APIProvider>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-sage-200 bg-sage-50/70 px-4 py-3 text-xs text-ink-600">
        <p className="max-w-xl leading-relaxed">
          Map highlights the <strong>Abaita Ababiri general area</strong> along Entebbe Road — no
          unverified street number is pinned. Call{' '}
          <a href={BUSINESS.phones[0].href} className="font-mono font-semibold text-forest-900 hover:underline tabular-nums">
            {BUSINESS.phones[0].display}
          </a>{' '}
          for exact landmark guidance before travelling.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <a
            href={DIRECTIONS_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-forest-800 px-3 text-xs font-medium text-white hover:bg-forest-900 whitespace-nowrap"
          >
            <Navigation className="h-3.5 w-3.5" aria-hidden="true" />
            Get Directions
          </a>
          <a
            href={SEARCH_MAPS_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-sage-300 bg-white px-3 text-xs font-medium text-ink-800 hover:bg-sage-50 whitespace-nowrap"
          >
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            View Larger Map
          </a>
        </div>
      </div>
    </div>
  );
}
