export interface Env {
  SUPABASE_URL: string;
  SUPABASE_ANON_KEY: string;
  ALLOWED_ORIGINS: string;
}

export interface CatalogItem {
  id: string;
  slug: string;
  name: string;
  vendor_type: 'restaurant' | 'home_kitchen' | 'cloud_kitchen';
  category_key: string;
  category_label_en: string;
  category_label_bn: string;
  distance_m: number;
}

export interface CatalogRpcResult {
  items: CatalogItem[];
  has_more: boolean;
}

export interface CatalogResponse {
  items: CatalogItem[];
  has_more: boolean;
  next_cursor: string | null;
  availability: 'AVAILABLE' | 'NO_VENDORS';
  message_key: 'catalog.no_vendors' | null;
}

export interface ApiError {
  error: {
    code: string;
    message: string;
    request_id: string;
    retryable: boolean;
  };
}

export class ApiFault extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly retryable = false,
  ) {
    super(message);
    this.name = 'ApiFault';
  }
}
