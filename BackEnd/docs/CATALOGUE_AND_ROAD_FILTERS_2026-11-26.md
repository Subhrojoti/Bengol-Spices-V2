# Agent catalogue, road filters and category availability

Status: local implementation, not pushed or deployed.

## Where to use it

- Agent mobile Home > Product catalogue: images and Retailer, Wholesaler,
  Distributor and HoReCa prices/minimums. Prices are company defaults; the
  explanatory text distinguishes location-specific checkout prices. Chain
  quotes retain packet/chain labels and minimums remain in order units.
- Agent My Stores > Road / area: searchable existing street labels with city
  and state. Combines with store-type and free-text searches. All roads clears
  that constraint. Only stores supplied by the existing ownership-scoped API
  are used; no other agents' stores are fetched.
- Agent Create Store: existing assigned state/city/pincode dropdowns remain.
  Street choices use the agent's existing stores in the chosen city/state.
  Agents can type a new street, and fields remain manual if choices are absent.
  Suggestions do not overwrite typed addresses. Photo/GPS freshness, accuracy,
  coverage and duplicate-registration safeguards are unchanged.
- Admin Product Creation or All Products > product > Edit > Role-Based Pricing
  > Store-type availability. Check categories to block and save; uncheck to
  allow them again. Product detail also lists blocked categories. Employees
  require the existing `canManageProducts` permission.

## Data and safeguards

`Product.blockedStoreTypes` is an enum array, empty by default. No migration or
change to existing records is needed. Create/update accepts JSON arrays or
multipart JSON strings, rejects invalid categories/types, deduplicates in a
fixed order and distinguishes omission from clearing. Older product-edit
clients that omit the field cannot accidentally remove restrictions.

The protected `GET /products/agent/catalogue` includes ACTIVE products even
when stock is zero or a category is blocked, because it is a reference list.
It exposes prices/minimums only after Agent authentication. No order action is
offered there. The previous local cross-category comparison was removed from
`ProductDetailModal`; that modal retains the selected-store price, minimum,
description, category/GST and quantity controls.

Store-specific order pickers exclude category-blocked products. Order placement
checks the stored store type, and initial order transactions recheck restrictions
while reserving stock. Under Task 3 draft edits reject every blocked line,
including previously reserved quantities. The edit screen lists those items
for removal before saving. No automatic cancellation, refund or rewriting of existing orders or
invoices occurs. Restrictions also protect older mobile/web submissions, even
if a client still displays a stale product. Delivery code is unchanged.

Road grouping uses the saved street string, normalized for whitespace and case,
plus city/state. It does not infer road names from an unstructured address or
guess that abbreviations identify the same road. Typing consistent street names
or choosing suggestions improves grouping without modifying existing addresses.

## Verification

- 142 isolated backend tests passed, including protected catalogue access,
  effective category minimums, stale-cart rejection without stock/payment
  changes, transactional restrictions, Admin/employee access, malformed input,
  omission/unblocking behavior and safe edits to already reserved items.
- 63 Agent tests passed, including prices, Chain/zero-price display, missing
  minimums, selected-store-only modal, combined road/type/text filters,
  city-specific suggestions, custom street entry and registration fallbacks.
- 17 product-related Admin browser tests and 19 frontend unit tests passed.
  Browser coverage includes block/unblock save payloads, category minimums,
  Chain creation, employee access and narrow layouts. New controls were visually
  inspected at desktop and 390px widths with synthetic data.
- Admin lint, explicit new-component lint, Admin SPA build, Agent TypeScript
  and Android production bundle export passed. Existing large-chunk build
  warnings remain. No physical-device or production mutation checks were run.

Backend and Admin need deployment; Agent UI changes require a new mobile build.
Existing Agent Web and Delivery Web interfaces were not modified.
