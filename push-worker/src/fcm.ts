/**
 * Firebase Cloud Messaging (FCM) HTTP v1 delivery.
 *
 * The implementation lives in `fcm-core.ts`, the shared SDK every Worker in the
 * mesh imports: service-account RS256 JWT signing, a 50-minute OAuth2 token
 * cache (isolate memory, plus optional KV / Cache API), the pure data-only
 * flat `<string, string>` payload builder, batch dispatch, and exponential
 * backoff with jitter on `429`/`5xx`.
 *
 * This module keeps the historical import surface (`./fcm`) working for the
 * engine and its tests.
 */
export {
  TOKEN_TTL_MS,
  FCM_DATA_KEYS,
  FCM_LEGACY_DATA_KEYS,
  buildFcmMessage,
  buildFlatPushData,
  classifyFcmError,
  clearFcmTokenCache,
  fcmSendUrl,
  getFcmAccessToken,
  inferKindFromTag,
  isEphemeralPush,
  isNewOrderAlarm,
  resolveAndroidChannelId,
  sanitizeCollapseKey,
  sendFcmBatch,
  sendFcmNotification,
  signServiceAccountAssertion,
  tokenCacheFromEnv,
  workerSourceFor,
} from './fcm-core';
export type {
  AndroidChannelId,
  CachedToken,
  FcmBatchOptions,
  FcmMessageRequest,
  FcmSendRequest,
  TokenCache,
} from './fcm-core';
