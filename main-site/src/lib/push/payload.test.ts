import { expect, it } from 'vitest';
import { isFirebasePushPayload, readPushPayload } from './payload';

const origin = 'https://www.bsdc.info.bd';
const read = (value: unknown) => readPushPayload({ json: () => value }, origin);

it('leaves empty wakes and unrenderable payloads to the inbox fallback', () => {
  expect(readPushPayload(null, origin)).toBeNull();
  expect(read({ title: ' ' })).toBeNull();
  expect(readPushPayload({ json: () => JSON.parse('bad') as unknown }, origin)).toBeNull();
});

const flatSchema = {
  type: 'order',
  worker_source: 'push-worker',
  title: 'New order',
  body: 'Open order',
  deep_link: '/vendor/console?tab=orders&alarm=new',
  channel_id: 'bsdc_orders',
  collapse_key: 'n-123',
  timestamp: '1765756800000',
  metadata_json: '{"kind":"order","tag":"bsdc-order-n-123","topic":"n-123"}',
};

it('recognizes the flat data-only FCM envelope without classifying ordinary Web Push as FCM', () => {
  // The mesh sends no `notification` block: nine string-valued schema keys are the signature.
  expect(isFirebasePushPayload({ json: () => ({ data: flatSchema }) })).toBe(true);
  expect(isFirebasePushPayload({ json: () => flatSchema })).toBe(false);
  // A legacy FCM envelope (notification block + url + sent_at) is still recognized.
  expect(
    isFirebasePushPayload({
      json: () => ({
        notification: { title: 'New order', body: 'Open order' },
        data: { url: '/marketplace', sent_at: '123' },
      }),
    }),
  ).toBe(true);
  expect(isFirebasePushPayload({ json: () => ({ title: 'New order', body: 'Open order' }) })).toBe(
    false,
  );
  expect(isFirebasePushPayload(null)).toBe(false);
});

it('reads inline, FCM notification, FCM data-only and flat mesh payloads', () => {
  const fields = { title: 'New order', body: 'Open order', url: '/marketplace?alarm=1' };
  for (const payload of [
    fields,
    { data: fields },
    { notification: fields, data: { url: fields.url } },
  ]) {
    expect(read(payload)).toMatchObject(fields);
  }
  expect(read({ data: flatSchema })).toMatchObject({
    title: flatSchema.title,
    body: flatSchema.body,
  });
  expect(read({ data: flatSchema })).toMatchObject({
    kind: 'order',
    topic: 'n-123',
    channelId: 'bsdc_orders',
    tag: 'bsdc-order-n-123',
    url: '/vendor/console?tab=orders&alarm=new',
  });
  // A corrupt metadata_json never loses the notification.
  expect(read({ data: { ...flatSchema, metadata_json: '{bad' } })).toMatchObject({
    title: 'New order',
    url: '/vendor/console?tab=orders&alarm=new',
  });
});

it('rejects cross-origin notification targets including slash-backslash URLs', () => {
  expect(read({ title: 'Push', url: '/\\other.test/orders' })?.url).toBe('/notifications');
  expect(read({ title: 'Push', url: 'https://other.test/orders' })?.url).toBe('/notifications');
});
