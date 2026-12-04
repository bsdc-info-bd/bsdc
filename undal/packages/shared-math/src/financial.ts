/**
 * @undal/shared-math — Exact Integer Paisa Financial Engine (100 paisa = 1.00 BDT)
 * Zero floating-point drift; all outputs are exact integer paisa values.
 */

export const SMALL_ORDER_THRESHOLD_PAISA = 10000; // > 100.00 BDT per specification
export const SMALL_ORDER_FEE_PAISA = 2500;        // 25.00 BDT
export const SMALL_ORDER_VENDOR_SHARE_PAISA = 500;
export const SMALL_ORDER_RIDER_SHARE_PAISA = 500;
export const SMALL_ORDER_PLATFORM_SHARE_PAISA = 1500;

export const VENDOR_COMMISSION_BPS = 1500; // 15%
export const VENDOR_TAX_BPS = 500;         // 5%
export const RIDER_TAX_BONUS_BPS = 300;    // 3% funded strictly from 5% vendor tax pool
export const FLASH_BOX_DISCOUNT_BPS = 2500; // 25%

export interface OrderItemInput {
  unitPricePaisa: number;
  quantity: number;
  isFlashBox: boolean;
  vendorDiscountBps: number;
}

export interface OrderLedgerInput {
  items: OrderItemInput[];
  deliveryFeePaisa: number;
  riderBaseFareWithSurgePaisa: number;
  riderBundleBonusPaisa: number;
}

export interface OrderLedgerBreakdown {
  itemSubtotalPaisa: number;
  vendorPromoDeductionPaisa: number;
  smallOrderFeePaisa: number;
  smallOrderVendorSharePaisa: number;
  smallOrderRiderSharePaisa: number;
  smallOrderPlatformSharePaisa: number;
  deliveryFeePaisa: number;
  vendorCommissionPaisa: number;
  vendorTaxPaisa: number;
  riderTaxBonusPaisa: number;
  platformRetainedTaxPaisa: number;
  riderBasePayoutPaisa: number;
  riderBundleBonusPaisa: number;
  customerTotalCodPaisa: number;
  vendorNetPayoutPaisa: number;
  riderNetPayoutPaisa: number;
}

export function applyBps(amountPaisa: number, bps: number): number {
  return Math.round((amountPaisa * bps) / 10000);
}

export function formatBdt(paisa: number): string {
  const sign = paisa < 0 ? '-' : '';
  const abs = Math.abs(Math.round(paisa));
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, '0');
  return `${sign}৳${whole}.${frac}`;
}

export function calculateOrderLedger(input: OrderLedgerInput): OrderLedgerBreakdown {
  let itemSubtotalPaisa = 0;
  let vendorPromoDeductionPaisa = 0;

  for (const item of input.items) {
    if (!Number.isInteger(item.unitPricePaisa) || item.unitPricePaisa <= 0) {
      throw new Error('unitPricePaisa must be a positive integer');
    }
    if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
      throw new Error('quantity must be a positive integer');
    }
    const lineGross = item.unitPricePaisa * item.quantity;
    itemSubtotalPaisa += lineGross;
    const effectiveDiscountBps = item.isFlashBox
      ? Math.max(FLASH_BOX_DISCOUNT_BPS, item.vendorDiscountBps)
      : item.vendorDiscountBps;
    vendorPromoDeductionPaisa += applyBps(lineGross, effectiveDiscountBps);
  }

  const smallOrderApplies = itemSubtotalPaisa > SMALL_ORDER_THRESHOLD_PAISA;
  const smallOrderFeePaisa = smallOrderApplies ? SMALL_ORDER_FEE_PAISA : 0;
  const smallOrderVendorSharePaisa = smallOrderApplies ? SMALL_ORDER_VENDOR_SHARE_PAISA : 0;
  const smallOrderRiderSharePaisa = smallOrderApplies ? SMALL_ORDER_RIDER_SHARE_PAISA : 0;
  const smallOrderPlatformSharePaisa = smallOrderApplies ? SMALL_ORDER_PLATFORM_SHARE_PAISA : 0;

  const vendorCommissionPaisa = applyBps(itemSubtotalPaisa, VENDOR_COMMISSION_BPS);
  const vendorTaxPaisa = applyBps(itemSubtotalPaisa, VENDOR_TAX_BPS);
  const riderTaxBonusPaisa = applyBps(itemSubtotalPaisa, RIDER_TAX_BONUS_BPS);
  const platformRetainedTaxPaisa = vendorTaxPaisa - riderTaxBonusPaisa;

  const netFoodPaisa = itemSubtotalPaisa - vendorPromoDeductionPaisa;
  const customerTotalCodPaisa = netFoodPaisa + input.deliveryFeePaisa + smallOrderFeePaisa;
  const vendorNetPayoutPaisa =
    netFoodPaisa - vendorCommissionPaisa - vendorTaxPaisa + smallOrderVendorSharePaisa;
  const riderNetPayoutPaisa =
    input.riderBaseFareWithSurgePaisa +
    input.riderBundleBonusPaisa +
    riderTaxBonusPaisa +
    smallOrderRiderSharePaisa;

  return {
    itemSubtotalPaisa,
    vendorPromoDeductionPaisa,
    smallOrderFeePaisa,
    smallOrderVendorSharePaisa,
    smallOrderRiderSharePaisa,
    smallOrderPlatformSharePaisa,
    deliveryFeePaisa: input.deliveryFeePaisa,
    vendorCommissionPaisa,
    vendorTaxPaisa,
    riderTaxBonusPaisa,
    platformRetainedTaxPaisa,
    riderBasePayoutPaisa: input.riderBaseFareWithSurgePaisa,
    riderBundleBonusPaisa: input.riderBundleBonusPaisa,
    customerTotalCodPaisa,
    vendorNetPayoutPaisa,
    riderNetPayoutPaisa
  };
}
