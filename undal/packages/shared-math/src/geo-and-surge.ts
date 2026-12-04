/**
 * @undal/shared-math — Geospatial Haversine (>=100m D1 Filter),
 * Dynamic Rider Surge/Fare Engine & AI Prep-Time Predictor
 */
import type { GeoPoint, VehicleType, WeatherCondition } from '@undal/shared-types';

const EARTH_RADIUS_METERS = 6371000;
export const D1_GPS_MIN_DISPLACEMENT_METERS = 100;
export const BICYCLE_MAX_RADIUS_KM = 4.0;
export const BATCH_BUNDLE_BONUS_PAISA = 1000; // +10.00 BDT

export function haversineMeters(a: GeoPoint, b: GeoPoint): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.sqrt(h));
}

export function shouldUploadGpsDelta(prev: GeoPoint | null, next: GeoPoint): boolean {
  if (!prev) return true;
  return haversineMeters(prev, next) >= D1_GPS_MIN_DISPLACEMENT_METERS;
}

export interface RiderFareInput {
  vehicleType: VehicleType;
  baseFarePaisa: number;
  perKmPaisa: number;
  travelDistanceKm: number;
  trafficDelayMinutes: number;
  trafficStepPaisa: number;
  activeOrdersInZone: number;
  activeRidersInZone: number;
  weatherCondition: WeatherCondition;
  isBatchedSecondary: boolean;
}

export interface RiderFareResult {
  sdr: number;
  surgeMultiplier: number;
  weatherMultiplier: number;
  baseComponentPaisa: number;
  distanceComponentPaisa: number;
  trafficComponentPaisa: number;
  bundleBonusPaisa: number;
  totalRiderFarePaisa: number;
}

export function calculateSdr(activeRiders: number, activeOrders: number): number {
  if (activeOrders <= 0) return 2.0;
  return activeRiders / Math.max(1, activeOrders);
}

export function calculateSurgeMultiplier(sdr: number): number {
  if (sdr < 0.5) {
    return Math.min(2.2, Math.max(1.5, 1.5 + (0.5 - sdr) * 1.4));
  }
  if (sdr <= 1.0) {
    return 1.2 + (1.0 - sdr) * 0.4;
  }
  return 1.0;
}

export function getWeatherMultiplier(weather: WeatherCondition): number {
  switch (weather) {
    case 'rain': return 1.2;
    case 'storm': return 1.4;
    case 'extreme_heat': return 1.1;
    case 'clear':
    default: return 1.0;
  }
}

export function calculateRiderFare(input: RiderFareInput): RiderFareResult {
  const sdr = calculateSdr(input.activeRidersInZone, input.activeOrdersInZone);
  const surgeMultiplier = calculateSurgeMultiplier(sdr);
  const weatherMultiplier = getWeatherMultiplier(input.weatherCondition);

  const batchFactor = input.isBatchedSecondary ? 0.75 : 1.0;
  const baseComponentPaisa = Math.round(input.baseFarePaisa * batchFactor * surgeMultiplier);
  const billableKm = Math.max(0, input.travelDistanceKm - 2.0);
  const distanceComponentPaisa = Math.round(billableKm * input.perKmPaisa);
  const trafficSteps = Math.floor(Math.max(0, input.trafficDelayMinutes) / 5);
  const trafficComponentPaisa = trafficSteps * input.trafficStepPaisa;
  const bundleBonusPaisa = input.isBatchedSecondary ? BATCH_BUNDLE_BONUS_PAISA : 0;

  const subtotal = baseComponentPaisa + distanceComponentPaisa + trafficComponentPaisa;
  const totalRiderFarePaisa = Math.round(subtotal * weatherMultiplier) + bundleBonusPaisa;

  return {
    sdr,
    surgeMultiplier,
    weatherMultiplier,
    baseComponentPaisa,
    distanceComponentPaisa,
    trafficComponentPaisa,
    bundleBonusPaisa,
    totalRiderFarePaisa
  };
}

export function predictPrepMinutes(
  vendorHistMinutes: number,
  activeVendorOrders: number,
  itemCount: number,
  weather: WeatherCondition
): number {
  const loadFactor = 1 + 0.08 * Math.max(0, activeVendorOrders);
  const itemDelta = 2 * Math.max(0, itemCount - 2);
  const weatherDelta = weather === 'storm' ? 6 : weather === 'rain' ? 3 : 0;
  const raw = Math.round(vendorHistMinutes * loadFactor + itemDelta + weatherDelta);
  return Math.min(200, Math.max(5, raw));
}
