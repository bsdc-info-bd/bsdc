import { afterEach, describe, expect, it } from 'vitest';
import {
  buildApp,
  call,
  requests,
  storeRow,
  ITEM,
  OTHER_STORE,
  STORE,
} from './vendor-harness.js';

/* ------------------------------------------------------------------------- */

const GROUP = '55555555-5555-4555-8555-555555555555';
const VARIANT = '66666666-6666-4666-8666-666666666666';

function groupRow(overrides: Record<string, unknown> = {}) {
  return {
    id: GROUP,
    item_id: ITEM,
    name: 'Portion',
    required: true,
    position: 0,
    ...overrides,
  };
}

function variantRow(overrides: Record<string, unknown> = {}) {
  return {
    id: VARIANT,
    group_id: GROUP,
    name: 'Full',
    price_delta_poisha: 6000,
    available: true,
    position: 1,
    ...overrides,
  };
}

describe('vendor menu variants', () => {
  it('loads the options for one item, owned by the caller', async () => {
    const app = buildApp({
      script: [
        { method: 'GET', match: /undal_menu_items/, body: [{ id: ITEM, store_id: STORE, name: 'Kacchi', description: '', price_poisha: 12000, image_url: '', available: true, updated_at: '2026-01-01T00:00:00.000Z' }] },
        { method: 'GET', match: /undal_stores/, body: [storeRow()] },
        { method: 'GET', match: /undal_menu_variant_groups/, body: [groupRow()] },
        { method: 'GET', match: /undal_menu_variants/, body: [variantRow()] },
      ],
    });

    const response = await call(app, `/vendor/menu/${ITEM}/variants`);
    expect(response.status).toBe(200);
    const payload = (await response.json()) as {
      data: Array<{ name: string; variants: Array<{ name: string; priceDeltaPoisha: number }> }>;
    };
    expect(payload.data).toHaveLength(1);
    expect(payload.data[0]!.variants[0]).toMatchObject({ name: 'Full', priceDeltaPoisha: 6000 });
  });

  it('refuses to read another store’s options', async () => {
    const app = buildApp({
      script: [
        { method: 'GET', match: /undal_menu_items/, body: [{ id: ITEM, store_id: OTHER_STORE, name: 'Kacchi', description: '', price_poisha: 12000, image_url: '', available: true, updated_at: '2026-01-01T00:00:00.000Z' }] },
        { method: 'GET', match: /undal_stores/, body: [storeRow({ id: OTHER_STORE, owner_uid: 'vend-2' })] },
      ],
    });

    const response = await call(app, `/vendor/menu/${ITEM}/variants`);
    expect(response.status).toBe(403);
  });

  it('refuses a required group with fewer than two options', async () => {
    const app = buildApp({
      script: [
        { method: 'GET', match: /undal_menu_items/, body: [{ id: ITEM, store_id: STORE, name: 'Kacchi', description: '', price_poisha: 12000, image_url: '', available: true, updated_at: '2026-01-01T00:00:00.000Z' }] },
        { method: 'GET', match: /undal_stores/, body: [storeRow()] },
      ],
    });

    const response = await call(app, `/vendor/menu/${ITEM}/variants`, {
      method: 'PUT',
      body: {
        groups: [
          {
            name: 'Portion',
            required: true,
            variants: [{ name: 'Full', priceDeltaPoisha: 0 }],
          },
        ],
      },
    });

    // "A required group needs at least two options, or it is not a choice." A one-option
    // required group is a cart that can never be wrong and never needs asking.
    expect(response.status).toBe(400);
    const payload = (await response.json()) as { error: { details?: Array<{ message: string }> } };
    expect(JSON.stringify(payload)).toContain('at least two options');
  });

  it('refuses two options with the same name in one group', async () => {
    const app = buildApp({
      script: [
        { method: 'GET', match: /undal_menu_items/, body: [{ id: ITEM, store_id: STORE, name: 'Kacchi', description: '', price_poisha: 12000, image_url: '', available: true, updated_at: '2026-01-01T00:00:00.000Z' }] },
        { method: 'GET', match: /undal_stores/, body: [storeRow()] },
      ],
    });

    const response = await call(app, `/vendor/menu/${ITEM}/variants`, {
      method: 'PUT',
      body: {
        groups: [
          {
            name: 'Portion',
            variants: [
              { name: 'Full', priceDeltaPoisha: 6000 },
              { name: 'full', priceDeltaPoisha: 0 },
            ],
          },
        ],
      },
    });
    expect(response.status).toBe(400);
  });

  it('refuses a negative delta, before it reaches the database', async () => {
    const app = buildApp({
      script: [
        { method: 'GET', match: /undal_menu_items/, body: [{ id: ITEM, store_id: STORE, name: 'Kacchi', description: '', price_poisha: 12000, image_url: '', available: true, updated_at: '2026-01-01T00:00:00.000Z' }] },
        { method: 'GET', match: /undal_stores/, body: [storeRow()] },
      ],
    });

    const response = await call(app, `/vendor/menu/${ITEM}/variants`, {
      method: 'PUT',
      body: { groups: [{ name: 'Portion', variants: [{ name: 'Discount', priceDeltaPoisha: -1000 }] }] },
    });
    expect(response.status).toBe(400);
  });

  it('replaces an item’s options: keeps what the body names, deletes what it omits', async () => {
    const app = buildApp({
      script: [
        { method: 'GET', match: /undal_menu_items/, body: [{ id: ITEM, store_id: STORE, name: 'Kacchi', description: '', price_poisha: 12000, image_url: '', available: true, updated_at: '2026-01-01T00:00:00.000Z' }] },
        { method: 'GET', match: /undal_stores/, body: [storeRow()] },
        { method: 'GET', match: /undal_menu_variant_groups/, body: [groupRow()] },
        { method: 'GET', match: /undal_menu_variants/, body: [variantRow()] },
      ],
    });

    const response = await call(app, `/vendor/menu/${ITEM}/variants`, {
      method: 'PUT',
      body: {
        groups: [
          {
            id: GROUP,
            name: 'Portion',
            required: true,
            variants: [
              { id: VARIANT, name: 'Full plate', priceDeltaPoisha: 7000 },
              { name: 'Family', priceDeltaPoisha: 15000 },
            ],
          },
        ],
      },
    });
    expect(response.status).toBe(200);
    // The kept option is updated, the new one inserted, and the group itself patched
    // rather than deleted and recreated — recreating it would cascade the options away.
    const methods = requests.map((request) => `${request.method} ${request.url}`);
    expect(methods.some((line) => line.startsWith('PATCH') && line.includes('undal_menu_variants'))).toBe(true);
    expect(methods.some((line) => line.startsWith('POST') && line.includes('undal_menu_variants'))).toBe(true);
    expect(methods.some((line) => line.startsWith('PATCH') && line.includes('undal_menu_variant_groups'))).toBe(true);
    // No DELETE of the group, and no DELETE of the option the body kept.
    expect(requests.filter((request) => request.method === 'DELETE' && request.url.includes(GROUP))).toHaveLength(0);
  });

  it('refuses a group id that belongs to another item', async () => {
    const app = buildApp({
      script: [
        { method: 'GET', match: /undal_menu_items/, body: [{ id: ITEM, store_id: STORE, name: 'Kacchi', description: '', price_poisha: 12000, image_url: '', available: true, updated_at: '2026-01-01T00:00:00.000Z' }] },
        { method: 'GET', match: /undal_stores/, body: [storeRow()] },
        { method: 'GET', match: /undal_menu_variant_groups/, body: [] },
      ],
    });

    const response = await call(app, `/vendor/menu/${ITEM}/variants`, {
      method: 'PUT',
      body: {
        groups: [
          {
            id: GROUP,
            name: 'Portion',
            variants: [
              { name: 'Half', priceDeltaPoisha: 0 },
              { name: 'Full', priceDeltaPoisha: 6000 },
            ],
          },
        ],
      },
    });
    // Without this check the service would patch nothing and then insert a duplicate group
    // with the same name, which the unique index would reject with a 500.
    expect(response.status).toBe(400);
    expect(JSON.stringify(await response.json())).toContain('another item');
  });
});
