-- ============================================================================
-- Undal PostGIS Spatial RPCs & Operational Guard Functions
-- ============================================================================

CREATE OR REPLACE FUNCTION undal.find_zone_for_point(p_lat DOUBLE PRECISION, p_lng DOUBLE PRECISION)
RETURNS TABLE (
  zone_id UUID,
  zone_name TEXT,
  current_weather undal.weather_condition,
  base_fare_motorbike_paisa BIGINT,
  base_fare_bicycle_paisa BIGINT,
  per_km_motorbike_paisa BIGINT,
  per_km_bicycle_paisa BIGINT,
  traffic_step_paisa BIGINT
) LANGUAGE sql STABLE AS $$
  SELECT
    z.id, z.name, z.current_weather,
    z.base_fare_motorbike_paisa, z.base_fare_bicycle_paisa,
    z.per_km_motorbike_paisa, z.per_km_bicycle_paisa, z.traffic_step_paisa
  FROM undal.delivery_zones z
  WHERE z.is_active = TRUE
    AND ST_Contains(z.boundary::geometry, ST_SetSRID(ST_MakePoint(p_lng, p_lat), 4326))
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION undal.discover_vendors_in_zone(
  p_lat DOUBLE PRECISION,
  p_lng DOUBLE PRECISION,
  p_max_radius_meters DOUBLE PRECISION DEFAULT 10000
)
RETURNS TABLE (
  vendor_id UUID,
  business_name TEXT,
  slug TEXT,
  track undal.vendor_track,
  logo_url TEXT,
  cover_url TEXT,
  is_open BOOLEAN,
  is_device_online BOOLEAN,
  avg_prep_minutes INTEGER,
  rating_avg NUMERIC,
  rating_count INTEGER,
  distance_meters DOUBLE PRECISION
) LANGUAGE sql STABLE AS $$
  SELECT
    v.id, v.business_name, v.slug, v.track,
    v.logo_url, v.cover_url, v.is_open, v.is_device_online,
    v.avg_prep_minutes, v.rating_avg, v.rating_count,
    ST_Distance(
      v.location,
      ST_SetSRID(ST_MakePoint(p_lng, p_lat), 4326)::geography
    ) AS distance_meters
  FROM undal.vendors v
  JOIN undal.delivery_zones z ON z.id = v.zone_id AND z.is_active = TRUE
  WHERE v.kyc_status = 'APPROVED'
    AND v.is_emergency_paused = FALSE
    AND ST_DWithin(
      v.location,
      ST_SetSRID(ST_MakePoint(p_lng, p_lat), 4326)::geography,
      p_max_radius_meters
    )
  ORDER BY (v.is_open AND v.is_device_online) DESC, distance_meters ASC;
$$;

CREATE OR REPLACE FUNCTION undal.validate_vendor_schedule_5_days(p_vendor_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE AS $$
  SELECT COUNT(*) >= 5
  FROM undal.vendor_schedules
  WHERE vendor_id = p_vendor_id
    AND is_closed = FALSE
    AND EXTRACT(EPOCH FROM (close_time - open_time)) >= 14400;
$$;
