/**
 * The empty states, as data.
 *
 * `docs/undal/README.md` §2.4 and every build response since R3 make the same
 * promise: a screen with nothing in it renders a **designed sentence**, never a
 * blank panel and never a fabricated row. That promise is easy to keep in a
 * component you are writing and easy to lose in a component you are not — so the
 * list lives here, once, and two mechanisms read it:
 *
 *   * `packages/shared-ui/test/empty-states.test.ts` proves every key exists in
 *     both languages and that the Bengali is not the English;
 *   * `apps/site/test/empty-states.test.ts` imports the pages a customer
 *     actually reaches and asserts each state's sentence is in the HTML or in
 *     the controller's string table.
 *
 * A key in this table that nothing renders is a sentence nobody will ever read;
 * a screen with an empty state that is *not* in this table is a sentence with no
 * translation. Both are failures, and both were real before this file existed.
 */

export interface EmptyState {
  /** The message key. `t()` throws on a key the catalogues do not have. */
  readonly key: string;
  /** Where the state is rendered, for the failure message. */
  readonly screen: string;
  /**
   * The file that renders it, relative to `undal/`. Checked to exist, so a
   * renamed module breaks the gate instead of quietly dropping the assertion.
   */
  readonly renderedBy: string;
}

/**
 * Every empty state the product ships.
 *
 * Deliberately short. A long list here is not thoroughness — it is a sign that
 * empty states are being invented per screen instead of designed once.
 */
export const EMPTY_STATES: readonly EmptyState[] = [
  { key: 'empty.vendors.title', screen: 'category listing, home screen', renderedBy: 'apps/site/src/pages.ts' },
  { key: 'empty.menu.title', screen: 'a store with no available dish', renderedBy: 'apps/site/src/browse-pages.ts' },
  { key: 'empty.orders.customer', screen: 'order history for a new customer', renderedBy: 'apps/site/src/checkout-pages.ts' },
  // One key, not two: `empty.orders.vendor` was written in R3 and the board was
  // given `vendor.board.empty` in R8, and only the second was ever rendered. The
  // gate found the duplicate by name; the sentence that survived is the one a
  // cook has already been reading.
  { key: 'vendor.board.empty', screen: 'the vendor board with no ticket', renderedBy: 'apps/site/src/vendor-board-pages.ts' },
  { key: 'empty.notifications', screen: 'the inbox', renderedBy: 'apps/site/src/checkout-pages.ts' },
  { key: 'empty.invoices.rider', screen: 'a rider before their first Friday', renderedBy: 'apps/site/src/billing-pages.ts' },
  { key: 'empty.invoices.vendor', screen: 'a kitchen before its first Saturday', renderedBy: 'apps/site/src/billing-pages.ts' },
  // The dispatch board's "no rider online nearby" state. `empty.riders` was written
  // in R3 for the rider app's own board, which is R15's Kotlin screen and reads the
  // same sentence from the Worker's 422 message; naming it here records that the
  // string has an owner instead of leaving it to be discovered as an orphan.
  { key: 'empty.riders', screen: 'dispatch with no rider in range', renderedBy: 'workers/dispatch/src/routes/dispatch.ts' },
  { key: 'empty.outsideArea', screen: 'an address outside every delivery polygon', renderedBy: 'apps/site/src/auth-pages.ts' },
  { key: 'checkout.empty', screen: 'an empty cart', renderedBy: 'apps/site/src/checkout-pages.ts' },
] as const;
