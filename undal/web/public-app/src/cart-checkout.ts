/**
 * Customer COD Cart & Checkout Summary (Exact Paisa Arithmetic)
 */
import { API_ENDPOINTS } from './api';

export interface CartItem {
  menuItemId: string;
  name: string;
  unitPricePaisa: number;
  quantity: number;
  isFlashBox: boolean;
  vendorDiscountBps: number;
}

export interface CheckoutPreview {
  subtotalPaisa: number;
  promoDiscountPaisa: number;
  smallOrderFeePaisa: number;
  deliveryFeePaisa: number;
  totalCodPaisa: number;
}

export function previewCodCheckout(items: CartItem[], deliveryFeePaisa: number, isPickup: boolean): CheckoutPreview {
  let subtotalPaisa = 0;
  let promoDiscountPaisa = 0;
  for (const item of items) {
    const gross = item.unitPricePaisa * item.quantity;
    subtotalPaisa += gross;
    const bps = item.isFlashBox ? Math.max(2500, item.vendorDiscountBps) : item.vendorDiscountBps;
    promoDiscountPaisa += Math.round((gross * bps) / 10000);
  }
  const smallOrderFeePaisa = subtotalPaisa > 10000 ? 2500 : 0;
  const effDelivery = isPickup ? 0 : deliveryFeePaisa;
  const totalCodPaisa = subtotalPaisa - promoDiscountPaisa + effDelivery + smallOrderFeePaisa;
  return { subtotalPaisa, promoDiscountPaisa, smallOrderFeePaisa, deliveryFeePaisa: effDelivery, totalCodPaisa };
}

export async function placeCodOrder(payload: Record<string, unknown>, idToken: string): Promise<unknown> {
  const res = await fetch(`${API_ENDPOINTS.orders}/v1/orders`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`
    },
    body: JSON.stringify(payload)
  });
  if (!res.ok) throw new Error(`Order placement failed: ${res.status}`);
  return res.json();
}
