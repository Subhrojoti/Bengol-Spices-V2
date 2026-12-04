# Bengol Spices integration and release review

4 December 2026. Reviewed the local working tree based on Git commit `0114f74`, including the pending client updates. No push, production migration, deployment, mobile publication or real payment took place.

## Release decision

Main Operations passed a complete synthetic order lifecycle. **Hold the full warehouse rollout.** The current backend intentionally rejects new checkout for a warehouse-assigned Agent. The named warehouse router provides inventory, order reads and confirmation, codes, bills, attendance and product reporting. It lacks a complete named checkout, manual dispatch, office receipt verification and returns workflow. Both warehouse feature flags should stay off in production. Moving working Agents into a pilot at this point would interrupt their ability to take orders.

## Executed checks

| Surface | Result and evidence |
| --- | --- |
| Backend | 174 Node tests passed against disposable MongoDB databases, including replica-set transactions and HTTP permission tests. Gateway and document-storage calls used fixtures. |
| Office | 19 unit tests and 221 Chrome browser tests passed. A further 17 Employee and attendance tests passed against the final frontend rebuild. Browser business flows use intercepted synthetic API responses. |
| Agent | 80 tests passed, TypeScript passed, Android production-mode JS and asset export succeeded. |
| Delivery | 33 tests passed, TypeScript passed, Android production-mode JS and asset export succeeded. |
| Builds and lint | Vite production build and prerender succeeded. Admin lint passed. Whole-frontend ESLint has 10 outstanding findings in the legacy Agent web marketingHub screens. These include unused bindings and a hook/declaration-order finding. |
| Dependencies | Production-dependency npm audits for all four packages reported zero known advisories. This covers the installed dependency graphs at review time. |
| Performance | Browser fixtures exercised 2,000 orders, 1,000 stores, paged results and responsive screens. Three cold Chrome runs with 4× CPU throttling, 25 stores per page and 40 ms fixture API delay measured median first-page readiness of 2.27 s and median next-page time of 0.54 s. No production throughput claim follows from these measurements. |
| Backup | Ran the repository backup and restore scripts against a disposable MongoDB. Compared restored documents, IDs, timestamps, balances and saved warehouse ownership. A second restore into the populated target was refused. |

## Business coverage

| Area | What was exercised |
| --- | --- |
| Catalogue and ordering | Protected catalogue, SKU/variant/category search, reference pricing versus store-specific pricing, four store-type restrictions, Packet/Chain conversions, historical snapshots, individual and aggregate packet minima, stock reservation/rollback, zero advance, partial/full settlement, eligible draft edits and confirmation locks. Legacy amount-only online preflight has no cart to inspect. Final order creation still validates the cart. |
| Stores | Direct edits and permission denial, request approval/rejection, stale proposals, creator versus current owner, coverage, single/selected/filtered transfers, history preservation and explicit review on repricing. |
| Warehouses | Created two isolated warehouses. Tested staff grants and revocation, Main and named inventory balances, transfer preview and stale/replayed confirmations, saved order ownership after staff moves, scoped reads, confirmation, bills, codes, exports and product sales. Named transactions were seeded to exercise these paths. No bulk copy of legacy stock or transactions was run. Named-to-named stock transfer and a complete named lifecycle remain open. |
| Orders and invoices | Nearest-store grouping with missing GPS, filtered selection across pages with exclusions, resumable confirmations, duplicate prevention and stale rows. Tested individual PDF, combined PDF, ZIP, skipped documents, phone on new invoices and preserved historical snapshots. |
| Delivery and codes | Assigned-only active deliveries, search, filters, distance order, history, delivery verification, failed-attempt reporting and returns. Tested masked tabular codes, individual/bulk reveal, hide/reset, XLSX text codes with leading zeros, PDF, scoped permissions and audit records. |
| Sales and money | Sold, gross delivered, completed returns, net and historical chain conversions. Tested recorded versus verified collections, dues, credit on delivery, attribution, incentives, and concurrent payouts against a single wallet balance. A single Main order went from catalogue through zero-advance placement, confirmation, automatic assignment, delivery, partial cash receipt and office approval. Final values were ₹100 billed, ₹25 verified and ₹75 due, with one invoice and one stock deduction. |
| Additional updates | Agent-only duty permission, duty history, warehouse permissions and dashboard chart periods/types ran in their respective automated suites. Productive-hour rules remain pending approval. |

## Defects corrected during this review

- Online payment preflight now rejects a product blocked for the selected store type before gateway setup when the client supplies a cart.
- Active delivery receipts, payment history, delivery status, failed-attempt reporting, pickup status and handover returns now enforce the relevant warehouse boundary. Cash collection checks current partner membership inside the write transaction. Delivered-order collection and already-captured QR reconciliation retain their existing semantics.
- Main office cash-verification list, summary, detail and approval/rejection use the saved order scope. Main returns, delivery alerts, trails, review actions and partner history also enforce scope. The Main office event stream checks the related order before emitting business data. Scoped dashboard pickup counts follow the linked order.
- The Agent order screen now shows its retry state when payment history arrives incomplete. The Employee profile retry/loading flow discards late results after leaving the screen.
- Stabilized two regression checks that measured during a sidebar transition or issued a sequential replay while the previous request was still releasing its store lock. Added explicit stock/financial restore, wallet contention, event isolation and cross-role order lifecycle coverage.

Implementation changes are in the backend delivery, return, mobile collection and cash-verification controllers/services, warehouse access, order preflight, payment, live events and associated tests. Frontend changes are in Employee Profile and the attendance browser test. Agent changes are in OrderPayments and payment component tests. No Delivery App source change was required in this review.

## Physical device and remaining gates

On the connected Motorola Edge 70 Fusion, local fixtures served the current mobile code. Signed into Agent QA, opened the catalogue, selected Dry Fruits, searched by SKU and returned to the dashboard. Signed into the Delivery preview, searched for one store with two orders, confirmed a different store disappeared, then opened Returns and History. Removed the temporary Agent QA package and USB port forwards. The installed production apps were preserved.

Before release, run the signed release candidates and supported previous Play Store versions against staging. Exercise camera, GPS denial and recovery, background duty across reboot/battery restrictions, offline restart and resync, push notifications and navigation. Scan a provider-backed sandbox QR and reconcile destination, capture, callback replay, history and settlement. Gateway mocks establish application behavior only. Verify actual staging PDF storage/downloads and retained historical files. Run concurrent load and maximum supported export/batch tests on a production-sized anonymized restore. The warehouse rollout also needs a full role-by-role review of remaining legacy reports, financial operations and event paths before enabling memberships. No live database duplicate census was performed.

## Deployment, backup and rollback

1. Prepare a reviewed release manifest from the dirty working tree. Exclude credentials, local QA output and unrelated edits. Record the current server revision, frontend artifacts, mobile versions, feature flags, index definitions and database restore point.
2. On staging, restore a transaction-consistent database snapshot into an empty database. The repository's per-collection dump was rehearsed with quiescent data. Use a provider point-in-time snapshot or quiesce writes for a consistent multi-collection cut. Protect invoice/media storage and rehearse access to historical files separately.
3. Compare before/after counts and identifiers for orders, payments, invoices and returns, per-SKU Main plus warehouse stock, verified/pending/due balances and payout ledger totals. Check duplicate business IDs and index conflicts before creating the additive model indexes. Restore custom indexes separately if needed. **No historical rewrite or automatic stock migration is required.**
4. After staging sign-off and explicit approval, release the backward-compatible backend first with warehouse flags off, then the shared Admin/Employee frontend. The accumulated changes require **new Agent and Delivery Android builds**. Distribute signed builds through an internal track before staged rollout. Configure the verified QR webhook and its secret through the deployment environment. No signing or store publication was performed here.
5. After deployment, check API health, existing and new client login, catalogue, Main order placement/confirmation, one invoice, role-limited Bills/codes, warehouse exclusion, dashboard totals, pending/verified receipts and returns. Use approved QA accounts. Reconcile stock and ledger totals and monitor errors, duplicate invoices/payments, callback failures and mobile crash/ANR reports.
6. If a regression appears, pause mobile rollout and new affected operations, retain logs and restore the previous compatible frontend/API artifacts. Keep a warehouse-aware API once any named records exist. Preserve live writes and reconcile money and stock through audited corrections. Restore into a separate database first for comparison. A wholesale production restore requires an explicit recovery decision and reconciliation of transactions since backup.

Local run evidence is under `tmp/pdfs/task17-review/`. Relevant logs include `backend-verified.log`, `browser-final.log`, `employee-final.log`, `agent-final.log`, `delivery-app-tests.log`, `store-performance.json` and `global-lint-complete.log`.
