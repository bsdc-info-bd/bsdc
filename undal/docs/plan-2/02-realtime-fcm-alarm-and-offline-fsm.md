# Undal Platform — Plan 2 of 2 (Part 2): Real-Time, FCM v1 Alarm, Offline Watchdog & COD Lock State Machines

---

## 1. FCM HTTP v1 Data-Only Continuous Alarm State Machine

To wake force-stopped, backgrounded, or locked Android devices reliably on Vendor and Rider phones:

1. **Edge Dispatch (`notifications.api.undal.bsdc.info.bd`):**
   - Mints a 55-minute Google OAuth2 access token from `FIREBASE_SERVICE_ACCOUNT_JSON` using Web Crypto `RSASSA-PKCS1-v1_5` SHA-256 JWT signing.
   - Posts to `https://fcm.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/messages:send` with **ZERO `"notification"` object**:
     ```json
     {
       "message": {
         "token": "<device_fcm_token>",
         "android": { "priority": "HIGH", "ttl": "60s" },
         "data": {
           "event_type": "INCOMING_ORDER_ALARM",
           "order_id": "<uuid>",
           "order_code": "UND-2026-0001",
           "role_target": "VENDOR",
           "default_prep_minutes": "20",
           "expires_at_ms": "1796370120000"
         }
       }
     }
     ```
2. **Android Client (`core-alarm`):**
   - `UndalFirebaseMessagingService.onMessageReceived()` always fires (even when killed/locked).
   - Acquires partial `PowerManager.WakeLock` (timeout 125s), starts `OrderAlarmForegroundService` (`FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK`), posts a `CATEGORY_ALARM` notification with `setFullScreenIntent(alarmActivityPendingIntent, true)`.
   - Plays `res/raw/undal_order_alarm.ogg` on `AudioAttributes.USAGE_ALARM` with `MediaPlayer.isLooping = true` (overrides silent/vibrate).
   - **Exit Transitions:** Alarm stops **only** upon explicit Vendor `ACCEPT` (with `+`/`-` prep time up to 200 min) / `REJECT`, Rider `ACCEPT` / `REJECT` (blocked if backup riders == 0), or server `ORDER_CANCELLED` push.

---

## 2. 2-Second Presence Heartbeat & 2-Minute Unreachable Watchdog

```text
[ONLINE] --(WS ping every 1.5s)--> [ONLINE]
[ONLINE] --(No ping > 2,000ms)---> [OFFLINE] (D1 + Supabase updated; push alert to re-check in)

New Order Placed -> Insert D1 order_reachability_watchdogs(deadline = now + 120,000ms)
  ├── T+0s:   Send FCM v1 High-Priority Data-Only Alarm #1
  ├── T+30s:  If still PENDING, send FCM v1 Alarm #2
  ├── T+60s:  If still PENDING, send FCM v1 Alarm #3
  ├── T+90s:  If still PENDING, send FCM v1 Alarm #4
  └── T+120s: If still PENDING -> Auto-cancel order (reason = VENDOR_DEVICE_UNREACHABLE),
              flip vendor is_device_online = FALSE, hard-delete watchdog row,
              notify customer with one-tap alternative nearby vendors.
```

---

## 3. Order Lifecycle & QR Pickup Handshake State Machine

```text
PENDING
  ├──(Vendor Accepts + Prep Time 1..200m)--> ACCEPTED -> PREPARING -> READY_FOR_PICKUP
  │                                            └──(dispatch.api assigns rider)--> RIDER_ASSIGNED
  ├──(Vendor Rejects / 2m Timeout)---------> CANCELLED
RIDER_ASSIGNED
  ├──(Rider Rejects: requires reason & backup_riders > 0)--> Re-dispatch to next rider
  └──(Rider scans Vendor QR via CameraX + ZXing/ML Kit & backend verifies pickup_qr_token)
        └──> PICKED_UP --(Rider marks Delivered + COD cash added to cod_cash_held_paisa)--> DELIVERED
```

- **Google Maps Turn-by-Turn Deep Link:**
  `https://www.google.com/maps/dir/?api=1&origin=${riderLat},${riderLng}&waypoints=${vendorLat},${vendorLng}&destination=${custLat},${custLng}&travelmode=driving`

---

## 4. Rider COD Cash-Collection Lock Screen State Machine

1. **Trigger Condition:** `(now >= shift_ends_at - 1 hour AND cod_cash_held_paisa > 0)` OR `(cod_cash_held_paisa >= cod_limit_paisa)`.
2. **Locked State (`is_cod_locked = TRUE`):**
   - Rider App displays non-dismissible full-screen `CodSettlementLockScreen` with continuous looping tick-tock/alert sound.
   - Displays exact `cod_cash_held_paisa` (formatted in `৳`) and `UNDAL_OFFICIAL_BKASH_NUMBER` (bKash Send Money — zero cash-out fee).
   - Requires 4 mandatory proofs before `Submit`: (1) Live front-camera selfie -> ImgBB, (2) `bkash_trx_id`, (3) bKash confirmation screenshot -> ImgBB, (4) Sender bKash number + account holder name.
3. **Unlock Transition:** Admin approves in `admin.undal.bsdc.info.bd` -> `cod_settlements.status = 'APPROVED'`, `riders.cod_cash_held_paisa = 0`, `riders.is_cod_locked = FALSE` -> FCM data push unlocks Rider App immediately.
