# 20 — A line's whole choice: the second group, the note, and the receipt

> **R35 of ten.** The response that closes the limitation R34 shipped on purpose, and the
> first one where the *customer app* is the deliverer rather than the backend.
>
> R34 gave a dish its sizes. It then said, in writing, that the cart could carry **one**
> option: a dish with a portion *and* a drink sent the portion, priced the drink into the
> total, and labelled the row with the portion. The arithmetic was right; the record was not.
> The kitchen read "Full" and never saw the borhani, and the receipt said ৳210 next to a
> dish whose menu price was ৳150.

---

## 1. What changed, in one table

| Layer | Before (R34) | After (R35) |
|---|---|---|
| Schema | `cart_items.variant_id uuid` | `cart_item_selections (cart_item_id, group_id, variant_id, price_delta_poisha)`, one row per group |
| Line price | `base + one delta` (trigger) | `base + Σ deltas` (`undal.reprice_cart_line`) |
| Line label | the only option | **derived**: the option whose group has the lowest `position` |
| Completeness | any option of the group on any line | the line holds an option **of that group** |
| Archive guard | counted `cart_items.variant_id` | counts selections, so a second group counts too |
| Order | `order_items(name, qty, price)` | plus `note`, `variant_name`, and `order_item_options` (frozen names + deltas) |
| API | `variantId` | `selections: [{groupId, variantId}]`, `note`, `PUT /cart/lines/:id/note` |
| App | tap → add | tap → picker sheet → whole choice |

## 2. One row per group, and why the identity moved

A cart line is now identified by **its whole choice**, not by one id:

```
kacchi#full                → Kacchi Biryani · Full               ৳180
kacchi#full+borhani        → Kacchi Biryani · Full  + Borhani   ৳210
kacchi#half                → Kacchi Biryani · Half               ৳120
```

`lineKey()` in `cart-write.ts` sorts the option ids before joining them, so the same choice
tapped in a different order is the same line. Without the sort, "Full then Borhani" and
"Borhani then Full" would be two lines of the same thing — the classic duplicate-line bug,
reachable by a customer who changes their mind on the sheet in the wrong order.

The old `(cart_id, item_id, variant_id)` partial unique index from 0177 is still there and
still correct: `variant_id` is now the **derived headline**, so it keeps two lines of the same
headline from colliding while leaving configured and unconfigured lines distinct.

### 2.1 Why the headline is derived, not sent

A client can say whatever it likes about `variantId`; the trigger overwrites it from the
selection with the lowest `(group.position, variant.position)`. Two consequences, both
deliberate:

- The cart row's label and the price are computed by the same function
  (`reprice_cart_line`), so a line can never be *labelled* Full while being *charged* Half.
- The label is deterministic across reads. A cart that says "Full" on Tuesday and "Borhani"
  on Wednesday because a sort changed is a support ticket, not a feature.

## 3. The service split, by concern

R35 took three files past the 700-line budget and split them by what they do, not by line
count:

| File | Was | Now | The cut |
|---|---|---|---|
| `services/cart.ts` | 761 | 528 | **reading** — basket, checkout money, lookups |
| `services/cart-write.ts` | — | 234 | **writing** — add, quantity, remove, note |
| `services/checkout.ts` | 703 | ~404 | **pricing** — quotes, fares, discounts (reversible) |
| `services/order-place.ts` | — | 253 | **committing** — insert, snapshot, clear (not reversible) |
| `services/tokens.ts` | — | 43 | the QR primitives both sides use |
| `test/cart.test.ts` | 990 | 590 | the basket |
| `test/cart-selections.test.ts` | — | 494 | one line's configuration |

The rule the split enforces: **a read is called on every screen; a write is called on a tap**.
They fail differently, they are tested differently, and putting them in one file means a
change to one is reviewed against the other's 300 lines of context.

## 4. The note is per line, not per order

`undal_order_items.note` and `cart_items.note`, both capped at 280 characters **at the
column**. The order keeps an order-level note too (`undal_orders.note`, 300 chars) — the two
are different sentences and a customer means both:

- order note: "call when you reach the gate"
- line note: "no onions" — on the biryani, *not* on the borhani

`PUT /cart/lines/:lineId/note` is a separate endpoint from `PUT /cart/items` because a note
request that carried a quantity would race a stepper tap and could resurrect a number the
customer already changed. The service also distinguishes `note: null` (**clear it**) from
`note` absent (**leave it alone**) — collapsing the two is how a quantity change silently
deletes an instruction to the kitchen.

## 5. The customer app: the sheet, and honest arithmetic

`VariantPickerState` (pure Kotlin, `browse/VariantPicker.kt`) holds the decision; the sheet
(`browse/VariantSheet.kt`) only draws it. That split is what lets the arithmetic be tested
with no Compose and no device — and the number under the Add button is the number the
customer is agreeing to.

The rules the state encodes, each a test in `VariantPickerTest`:

1. **Nothing is pre-selected.** Pre-selecting Full lets a hurried tap buy ৳180; pre-selecting
   Half denies the shop the upsell it earns by making the choice deliberate.
2. **A sold-out option is shown, struck through, dimmed, sorted last.** Hiding the family
   size looks like the shop shrank the menu, and the customer asks support instead of
   ordering.
3. **A required group blocks Add and is *named*** — "Choose a portion", not "incomplete".
4. **The price is an equation, not a total** when there is a delta: `৳120 + ৳60 = ৳180`.
   The customer chose the second number a moment ago; showing only ৳180 asks them to
   remember it.
5. **Deltas sum.** Two groups means two deltas; `maxOf` silently drops one.

The sheet survives the store page's recomposition because it is held in `CustomerApp`
(`MainActivity`), not inside the page — and it closes with the page it belongs to.

### 5.1 The R34 limitation, closed

R34's `cartVariantId` returned the first chosen option and the second was "folded into the
price". It now returns the headline *and* `selections()` returns the whole list, which the
request carries and the server stores. The limitation is gone; what remains is a label that
can only show one option, which is what a row title is for — the rest are listed underneath,
from the server's `selections`, with their own deltas.

## 6. The receipt is a snapshot

`undal_order_item_options` stores **names and deltas as text**, with the ids kept nullable for
reporting. That is the point of a snapshot: deleting a dish tomorrow must leave yesterday's
receipt readable, and renaming "Full" to "Large" must not rewrite what a customer was sold.
A trigger refuses `UPDATE` and `DELETE` on the table — not against a hostile client (an order
is written by one service function) but against a repair script six months from now.

## 7. Proofs and tests

| Claim | Where it is proven |
|---|---|
| `base + Σ deltas`, not `base + one` | `prove-cart-selections.sql` §1; `cart-selections.test.ts` |
| one option per group per line | the unique constraint; `prove-cart-selections.sql` §2 |
| a second-group option cannot be archived | `prove-cart-selections.sql` §3 |
| a sold-out selection is refused, not dropped | `prove-cart-selections.sql` §4 |
| required groups are per group | `prove-cart-selections.sql` §5 |
| a line deletion cascades to its own selections only | `prove-cart-selections.sql` §6 |
| the column caps the note | `prove-cart-selections.sql` §7; `cart-routes.test.ts` |
| a backfilled line keeps its price | `prove-cart-selections.sql` §8 |
| whole-choice identity | `cart-selections.test.ts` (two lines of one dish) |
| the picker's arithmetic | `VariantPickerTest.kt` |

## 8. What this cost, honestly

- **+2,700 TS/Kotlin lines** across schema, service, split modules, tests, sheet and this
  document; three files were split to stay under the 700-line cap, and four new modules came
  out of those splits.
- **+1 migration** (0178) and **+1** (0179 for the order snapshot), **+1 proof**.
- Nothing was padded: the two migrations are ~640 lines together and every one of them is a
  decision, a constraint or a refusal.

---

*Response 35 of 40 · See `docs/undal/README.md` §7 for Commit / CI-CD Status.*
