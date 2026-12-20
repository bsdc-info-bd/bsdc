import { CategorySchema, StoreCardSchema, StorePageSchema } from '@undal/shared-types';
import { z } from 'zod';

const Categories = z.object({ data: z.array(CategorySchema) });
const Stores = z.object({ data: z.array(StoreCardSchema), total: z.number().int().nonnegative() });
export type Category = z.infer<typeof CategorySchema>;
export type Store = z.infer<typeof StoreCardSchema>;
export type StorePage = z.infer<typeof StorePageSchema>;
export type StoresPage = z.infer<typeof Stores>;

export class CatalogError extends Error {
  constructor(readonly kind: 'notFound' | 'unavailable' | 'invalid') { super(kind); }
}

/** Only same-origin public endpoints. There are no credentials or simulated results. */
async function read<T extends z.ZodTypeAny>(path: string, schema: T, signal?: AbortSignal): Promise<z.output<T>> {
  let response: Response;
  try { response = await fetch(`/api/v1${path}`, { headers: { Accept: 'application/json' }, signal }); }
  catch (error) {
    if (signal?.aborted) throw error;
    throw new CatalogError('unavailable');
  }
  if (response.status === 404) throw new CatalogError('notFound');
  if (!response.ok) throw new CatalogError('unavailable');
  try { return schema.parse(await response.json()); }
  catch { throw new CatalogError('invalid'); }
}

export function categories(signal?: AbortSignal): Promise<{ data: Category[] }> {
  return read('/categories', Categories, signal);
}
export function stores(categoryId: string, offset: number, signal?: AbortSignal): Promise<StoresPage> {
  const params = new URLSearchParams({ limit: '12', offset: String(offset) });
  if (categoryId) params.set('categoryId', categoryId);
  return read(`/stores?${params}`, Stores, signal);
}
export function storePage(id: string, signal?: AbortSignal): Promise<StorePage> {
  return read(`/stores/${encodeURIComponent(id)}/page`, StorePageSchema, signal);
}
export function taka(poisha: number, locale: 'bn' | 'en'): string {
  return `৳${new Intl.NumberFormat(locale === 'bn' ? 'bn-BD' : 'en-BD', {
    minimumFractionDigits: poisha % 100 === 0 ? 0 : 2, maximumFractionDigits: 2,
  }).format(poisha / 100)}`;
}
