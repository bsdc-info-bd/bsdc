# 19 — Menu variants: one level deep, priced by the database

> **R34 of ten.** The first web-and-backend response after the Android trio, and the first
> time since R7 that the cart's pricing rule changed.
>
> The brief asks for "vendor menu with variants". The gap was real and not cosmetic:
> `undal_menu_items` had a single `price_poisha`, so a biryani could not be half or full,
> and a shop selling by plate had to create two items — which then counted as two menu
> entries, split their sales in the vendor's statement, and let a customer add both because
> nothing said they were the same dish.

---

## 1. The model, and why it stops at one level

```
item  ──▶  group ("Portion", required)  ──▶  option ("Half +৳0", "Full +৳60")
```

One level, because a second level is a matrix (size × spice × drink) and the arithmetic of
pricing one stops being explainable to a shopkeeper in a sentence. Every example the brief
gives — a portion, a size, a set — is one level.

An option's price is the item's **base plus a delta**, never an absolute price. That is the
decision with the most consequences:

| Consequence | Why it is the right one |
|---|---|
| Raising the base by ৳10 raises every size | one edit, not four |
| A delta can never be negative (a `CHECK`) | a negative delta is an option cheaper than the item, which is a discount the pricing engine never sees |
| The base is a real, buyable price | an item with no option chosen is priced at the base, so a menu with no variants behaves exactly as before |
| The editor shows `৳120 + ৳60 = ৳180` | the platform stores a delta; the shopkeeper reasons in the third number |

## 2. Five decisions, each a defect avoided

### 2.1 A required group must be answered

Half-or-full is not optional. `undal.cart_missing_choices(cart_id)` returns the groups a
cart has a line for but no option in; checkout refuses while it is non-empty. It is a
**function, not a trigger**, because "the cart is complete" is a property of the whole cart:
the row trigger sees one line at a time and cannot know whether the customer still has to
choose a size.

The cart screen shows it immediately — *"Choose a portion before checking out"* — by calling
the same function through `GET /cart`. Two implementations of "is this cart complete" is how
a cart shows `canCheckout: true` and then gets a 422.

### 2.2 The price is still the database's

`guard_cart_item()` was **replaced**, not shadowed, keeping every rule 0161 established and
adding three:

```sql
select g.item_id, v.available, v.price_delta_poisha ...   -- the option must exist
if v_variant_item is distinct from new.item_id then ...   -- and belong to *this* item
if not v_variant_available then ...                      -- and still be for sale
v_price := v_price + v_delta;                            -- the client's number is overwritten
```

The join through the group is what stops a cheap item's cart line carrying a costly item's
option id. Without it, the price would come out of the wrong kitchen's menu — and the
`create or replace` is deliberate, because a second function with a different signature
would leave 0161's version live and unused.

### 2.3 An option held by an open cart cannot be archived

Deleting or archiving an option that a cart holds would turn a customer's large biryani into
a small one at the next re-price, and they would find out at the door. The trigger refuses
and **counts the carts**, because *"this option is in 3 open cart(s); take it off the menu
instead"* is a sentence a shopkeeper can act on. Renaming a held option is a normal edit and
passes.

### 2.4 Two sizes are two lines; one size twice is a quantity

A partial unique index on `(cart_id, item_id, variant_id) where variant_id is not null` makes
half and full two lines of one cart and the same size twice a quantity change. The `where`
clause matters: without it, two lines of the same item with *no* option would also collide,
and a customer could not add two plain borhanis.

### 2.5 A stale price check compares against base **plus** the option

The first version of this compared the stored price against the item's base alone, so every
line with a priced option was marked stale on every read — a permanent "prices changed"
banner that trains the customer to ignore the one that matters. `getCart` now computes
`base + delta` and compares that; a test pins it.

## 3. The write path: a whole-set replace

`PUT /vendor/menu/:itemId/variants` takes every group and every option, and an option the
body omits is **deleted**. A `PUT`, not a `PATCH`, because a merge makes "remove Full"
impossible to express and turns five edits into five requests — a partial failure leaving a
dish with three sizes of which two saved, which the customer discovers by not being able to
order the family size.

Options the body still names are **updated**; the group itself is patched rather than deleted
and recreated, because recreating it would cascade its options away. A group id belonging to
another item is refused before anything is written, rather than producing a duplicate group
that the unique index rejects as a 500.

The draft schema refuses, with a sentence, the three shapes that are always mistakes:

- a **required group with fewer than two options** — the customer is asked to choose from
  nothing;
- **two options with the same name** in one group (case-insensitive);
- a **negative delta**.

## 4. The Android editor

`VariantsViewModel` (in the vendor flavour) is a whole-set editor with the same three rules,
in the same order, worded the same — because a vendor who sees two different sentences for
one rule learns to distrust both. It refuses to save a body it knows the server will refuse,
naming the group under the group.

Amounts are parsed from strings, never from doubles: `"60"` → 6000, `"60.5"` → 6050,
`"60.555"` → **null**. A vendor typing a price must not be able to produce a float.

An offline save keeps every edit on screen and says so — a shopkeeper on a 3G handover must
not retype six prices.

## 5. The proof, and what is not proved here

`prove-menu-variants.sql` asserts seventeen claims against a real Postgres: the delta
arithmetic, the ownership check, the availability check, the archive guard and its count, the
completeness function (with the group named), the two-lines rule, and the three constraint
refusals.

**This sandbox has no Postgres binary this session.** The proof has not been run here, and it
is not claimed to have been. What *is* verified: `apps/site/test/menu-variants.test.ts` — 14
tests — asserts the migration's structural properties that actually break
(`create or replace` rather than a second function, all five of 0161's sentences surviving
the rewrite, the `on delete restrict`, the partial index's `where`), and that the proof
exercises every rule and inserts only columns the real schema has. The database-level run is
the authority, and it runs in Undal CI.

## 6. Counts

**161 routes** (159 → 161: two variant endpoints). **80 test files / 1575 tests**, all green.
**21 proofs.** 14 lint gates. Two files crossed the 700-line budget during this response and
both were split by concern, not by length: `catalog.ts` → `menu-variants.ts`, and the 899-line
`vendor-routes.test.ts` → a `vendor-harness.ts` with the scripted PostgREST and two suites.
