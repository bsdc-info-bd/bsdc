/**
 * Undal Public Web API Client (Dynamic Domain — Zero Demo Data)
 */

const BASE_DOMAIN = import.meta.env.VITE_UNDAL_BASE_DOMAIN || 'undal.bsdc.info.bd';

export const API_ENDPOINTS = {
  core: `https://core.api.${BASE_DOMAIN}`,
  brain: `https://brain.api.${BASE_DOMAIN}`,
  orders: `https://hybrid-core.api.${BASE_DOMAIN}`
};

export interface RankedVendor {
  vendor_id: string;
  business_name: string;
  slug: string;
  track: 'RESTAURANT' | 'HOME_KITCHEN';
  logo_url: string | null;
  cover_url: string | null;
  is_open: boolean;
  is_device_online: boolean;
  avg_prep_minutes: number;
  rating_avg: number;
  rating_count: number;
  distance_meters: number;
  ai_score?: number;
}

export interface RankedFeedResponse {
  ranked_open_vendors: RankedVendor[];
  order_again: RankedVendor[];
  try_new: RankedVendor[];
  currently_closed: RankedVendor[];
}

export async function fetchRankedFeed(lat: number, lng: number): Promise<RankedFeedResponse> {
  const res = await fetch(`${API_ENDPOINTS.brain}/v1/rank/feed?lat=${lat}&lng=${lng}`);
  if (!res.ok) {
    return { ranked_open_vendors: [], order_again: [], try_new: [], currently_closed: [] };
  }
  return (await res.json()) as RankedFeedResponse;
}

export async function searchAddressNominatim(query: string): Promise<Array<{ display_name: string; lat: string; lon: string }>> {
  const res = await fetch(
    `https://nominatim.openstreetmap.org/search?format=json&limit=5&countrycodes=bd&q=${encodeURIComponent(query)}`
  );
  if (!res.ok) return [];
  return (await res.json()) as Array<{ display_name: string; lat: string; lon: string }>;
}
