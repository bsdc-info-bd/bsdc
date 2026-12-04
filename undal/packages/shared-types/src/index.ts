/**
 * @undal/shared-types — Core Domain Contracts, Enums & FSM Transitions
 */

export type UserRole =
  | 'CUSTOMER'
  | 'VENDOR_OWNER'
  | 'RIDER'
  | 'ADMIN_SUPER'
  | 'ADMIN_FINANCE'
  | 'ADMIN_DISPATCHER'
  | 'ADMIN_ONBOARDING'
  | 'ADMIN_COMPLIANCE';

export type VendorTrack = 'RESTAURANT' | 'HOME_KITCHEN';
export type KycStatus = 'DRAFT' | 'SUBMITTED' | 'UNDER_REVIEW' | 'APPROVED' | 'REJECTED' | 'SUSPENDED';
export type VehicleType = 'MOTORBIKE' | 'BICYCLE';
export type PayoutMethod = 'BKASH' | 'NAGAD' | 'BANK';
export type WeatherCondition = 'clear' | 'rain' | 'storm' | 'extreme_heat';

export type OrderStatus =
  | 'PENDING'
  | 'ACCEPTED'
  | 'PREPARING'
  | 'READY_FOR_PICKUP'
  | 'RIDER_ASSIGNED'
  | 'PICKED_UP'
  | 'DELIVERED'
  | 'CANCELLED';

export type CancelReason =
  | 'CUSTOMER_REQUEST'
  | 'VENDOR_REJECTED'
  | 'VENDOR_DEVICE_UNREACHABLE'
  | 'NO_RIDER_AVAILABLE'
  | 'ADMIN_INTERVENTION'
  | 'FRAUD_SUSPECTED';

export type InvoiceStatus = 'GENERATED' | 'VERIFIED' | 'PAID' | 'DISPUTED';
export type CodSettlementStatus = 'PENDING_REVIEW' | 'APPROVED' | 'REJECTED';

export const ALLOWED_ORDER_TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  PENDING: ['ACCEPTED', 'CANCELLED'],
  ACCEPTED: ['PREPARING', 'RIDER_ASSIGNED', 'CANCELLED'],
  PREPARING: ['READY_FOR_PICKUP', 'RIDER_ASSIGNED', 'CANCELLED'],
  READY_FOR_PICKUP: ['RIDER_ASSIGNED', 'PICKED_UP', 'CANCELLED'],
  RIDER_ASSIGNED: ['PICKED_UP', 'CANCELLED'],
  PICKED_UP: ['DELIVERED', 'CANCELLED'],
  DELIVERED: [],
  CANCELLED: []
};

export interface GeoPoint {
  lat: number;
  lng: number;
}

export interface RiderTelemetryPing {
  riderId: string;
  zoneId: string;
  vehicleType: VehicleType;
  lat: number;
  lng: number;
  heading: number;
  speedKmh: number;
  activeOrderId?: string | null;
  activeOrderCount: number;
  updatedAtMs: number;
}

/**
 * Strict FCM HTTP v1 Data-Only Alarm Payload.
 * NEVER includes a `notification` block so killed/locked Android devices
 * always invoke FirebaseMessagingService.onMessageReceived().
 */
export interface FcmDataOnlyAlarmMessage {
  message: {
    token: string;
    android: {
      priority: 'HIGH';
      ttl: string;
    };
    data: Record<string, string>;
  };
}

export interface VerifiedSession {
  firebaseUid: string;
  userId: string;
  role: UserRole;
  totpVerified: boolean;
  email?: string;
}
