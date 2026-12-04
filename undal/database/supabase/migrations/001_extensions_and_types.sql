-- ============================================================================
-- Undal Migration 001: Extensions, Schema & Domain Enums (Idempotent)
-- ============================================================================
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS citext;

CREATE SCHEMA IF NOT EXISTS undal;

DO $$ BEGIN
  CREATE TYPE undal.user_role AS ENUM (
    'CUSTOMER', 'VENDOR_OWNER', 'RIDER',
    'ADMIN_SUPER', 'ADMIN_FINANCE', 'ADMIN_DISPATCHER',
    'ADMIN_ONBOARDING', 'ADMIN_COMPLIANCE'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE undal.vendor_track AS ENUM ('RESTAURANT', 'HOME_KITCHEN');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE undal.kyc_status AS ENUM (
    'DRAFT', 'SUBMITTED', 'UNDER_REVIEW', 'APPROVED', 'REJECTED', 'SUSPENDED'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE undal.vehicle_type AS ENUM ('MOTORBIKE', 'BICYCLE');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE undal.payout_method AS ENUM ('BKASH', 'NAGAD', 'BANK');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE undal.weather_condition AS ENUM ('clear', 'rain', 'storm', 'extreme_heat');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE undal.order_status AS ENUM (
    'PENDING', 'ACCEPTED', 'PREPARING', 'READY_FOR_PICKUP',
    'RIDER_ASSIGNED', 'PICKED_UP', 'DELIVERED', 'CANCELLED'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE undal.cancel_reason AS ENUM (
    'CUSTOMER_REQUEST', 'VENDOR_REJECTED', 'VENDOR_DEVICE_UNREACHABLE',
    'NO_RIDER_AVAILABLE', 'ADMIN_INTERVENTION', 'FRAUD_SUSPECTED'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE undal.invoice_status AS ENUM ('GENERATED', 'VERIFIED', 'PAID', 'DISPUTED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE undal.cod_settlement_status AS ENUM ('PENDING_REVIEW', 'APPROVED', 'REJECTED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
