# Backend API reference

Source snapshot: 1 November 2026, including the local ecosystem upgrade, Performance correction and test delivery-partner cleanup. Full paths include server.js mounts.
Generated offline by `node BackEnd/scripts/review-source.mjs`; no API or production state is inferred.
See [ECOSYSTEM_UPGRADE_PLAN_2026-10-31.md](ECOSYSTEM_UPGRADE_PLAN_2026-10-31.md) for current behavior and rollout requirements; PRODUCTION_ENHANCEMENTS.md covers earlier releases.

Pipeline lists middleware and final handler. ADMIN bypasses checkPermission; permission arrays mean any one.
Controller ownership checks apply in addition. `storeOperation(handler)` serializes store mutations with admin management.

## Bulk invoice downloads

GET `/admin/bills/download` and `/api/warehouses/:warehouseId/bills/download` accept
the same filters as the corresponding Bills list and ignore pagination.
Use `format=pdf` for one combined PDF or `format=zip` for separate PDFs in a
ZIP archive. Omit `format` to keep the ZIP default. The existing Bills grant
is checked in the selected workspace and the order link verifies invoice
scope. Successful downloads expose `X-Invoices-Included`,
`X-Invoices-Skipped` and `Content-Disposition`. Partial exports include
`skipped-invoices.txt` as a ZIP entry or PDF attachment. Empty results return
404. If every matching invoice is unusable or an export exceeds preparation
limits, the API returns 422 with guidance. These downloads do not create or
update invoices.

## Health

GET `/health`: database readiness, in server.js.

## Delivery App search data

The Delivery App searches locally within its existing results from
`/delivery-partner/orders`, `/returns/delivery/assigned` and
`/delivery-partner/history`. Active records require both the authenticated
partner's assignment and an order in their current warehouse. Warehouse
identity is read from the authenticated account. Completed records remain
available under the original delivery or pickup assignment. Completed pickup
rows may include `storeDetails` with the saved name, owner, phone and
formatted address. A missing or mismatched order link leaves these historical
details unavailable. No search endpoint exposes store records.

## Office delivery codes

Use `/admin/delivery-codes` for Main Operations and
`/api/warehouses/:warehouseId/delivery-codes` for a named warehouse.
Both require order-view and delivery-code-view permissions in that workspace.
The list and `GET /options` return eligible metadata. The panel masks codes
until they are deliberately revealed.
`POST /:orderId/reveal` retains the individually audited reveal.

`POST /reveal-all` takes `filters`, `confirmed: true` and `expectedCount`.
It additionally requires `canBulkRevealDeliveryCodes`.
`POST /export` takes `filters`, `format` (`xlsx` or `pdf`) and optional
`unmasked` (defaults to false). Unmasked export additionally requires
`canExportUnmaskedDeliveryCodes`, `confirmed: true` and `expectedCount`.
Bulk actions ignore page numbers and limit an operation to 2,500 matching
orders. A changed confirmation count returns 409. Downloads expose
`Content-Disposition` and `X-Delivery-Code-Count`. The server audits
successful bulk reveals and exports before returning a response and keeps
code values out of the audit record.

## Product sales quantities

`GET /admin/analytics/product-sales`, `GET /agent/sales/products` and
`GET /api/warehouses/:warehouseId/product-sales` include
`quantitiesByUnit` on product rows and totals. Office reports also include
it on their trend and agent rows. Each unit group has `uom`, nullable
`packetsPerChain`, `soldQuantity`, `deliveredQuantity`, `returnedQuantity`
and `netDeliveredQuantity`. The original `quantity` field remains available.
Dates group orders by placement in India time, with deliveries and
completed returns attributed back to the matching order. Payment dates and
financial formulas are unchanged. The named warehouse route requires
`canViewWarehouseReports`. The API derives scope from the authenticated
workspace or Agent account.

## /agent

Router: [agent.routes.js](../routes/agent.routes.js).

| Method | Full path | Pipeline and handler | Router line |
|---|---|---|---|
| POST | `/agent/apply` | `limitApplications -> inline handler -> applyAgent` | 21 |
| POST | `/agent/auth/set-password` | `limitPasswordRequests -> setPassword` | 43 |
| GET | `/agent/profile` | `protect -> isAgent -> getAgentProfile` | 46 |
| GET | `/agent/dashboard` | `protect -> isAgent -> agentDashboard` | 56 |
| GET | `/agent/leaderboard` | `protect -> isAgent -> leaderboard` | 59 |
| GET | `/agent/sales/products` | `protect -> isAgent -> getMyProductSales` | 62 |
| GET | `/agent/cash-payments` | `protect -> isAgent -> getMyCashPayments` | 65 |

## /admin

Router: [admin.routes.js](../routes/admin.routes.js).

| Method | Full path | Pipeline and handler | Router line |
|---|---|---|---|
| GET | `/admin/store-dues` | `protect -> checkPermission("canVerifyPayments") -> getStoreDues` | 48 |
| GET | `/admin/store-dues/stores/:consumerId/orders` | `protect -> checkPermission("canVerifyPayments") -> getStoreDueOrders` | 49 |
| GET | `/admin/store-dues/orders/:orderId/payments` | `protect -> checkPermission("canVerifyPayments") -> getOfficeOrderPayments` | 50 |
| POST | `/admin/store-dues/orders/:orderId/payments` | `protect -> checkPermission("canVerifyPayments") -> recordOfficeCollection` | 51 |
| GET | `/admin/delivery-codes` | `protect -> checkPermission("canGetAllOrders") -> checkPermission("canViewDeliveryCodes") -> getActiveDeliveryCodes` | 52 |
| POST | `/admin/delivery-codes/:orderId/reveal` | `protect -> checkPermission("canGetAllOrders") -> checkPermission("canViewDeliveryCodes") -> revealActiveOrderDeliveryCode` | 53 |
| GET | `/admin/bills` | `protect -> checkPermission("canViewBills") -> getBills` | 54 |
| GET | `/admin/bills/options` | `protect -> checkPermission("canViewBills") -> getBillOptions` | 55 |
| GET | `/admin/bills/download` | `protect -> checkPermission("canViewBills") -> downloadBills` | 56 |
| GET | `/admin/bills/:invoiceId` | `protect -> checkPermission("canViewBills") -> getBill` | 57 |
| GET | `/admin/delivery-partners/:partnerId/purge-preview` | `protect -> checkPermission("canManageDeliveryPartners") -> getDeliveryPartnerPurgePreview` | 58 |
| POST | `/admin/delivery-partners/:partnerId/purge` | `protect -> checkPermission("canManageDeliveryPartners") -> executeDeliveryPartnerPurge` | 59 |
| GET | `/admin/dispatch-mappings` | `protect -> checkPermission("canAssignDelivery") -> getDispatchMappings` | 60 |
| GET | `/admin/delivery-performance` | `protect -> checkPermission("canGetAllDeliveryPartners") -> getDeliveryPerformance` | 61 |
| GET | `/admin/delivery-performance/:partnerId/orders` | `protect -> checkPermission("canGetAllDeliveryPartners") -> getPartnerOrders` | 62 |
| GET | `/admin/delivery-performance/:partnerId/collections` | `protect -> checkPermission("canGetAllDeliveryPartners") -> getPartnerCollections` | 63 |
| PUT | `/admin/dispatch-mappings` | `protect -> checkPermission("canAssignDelivery") -> saveDispatchMapping` | 64 |
| DELETE | `/admin/dispatch-mappings/:agentId` | `protect -> checkPermission("canAssignDelivery") -> revokeDispatchMapping` | 65 |
| GET | `/admin/order-workspace` | `protect -> checkPermission("canGetAllOrders") -> getWorkspaceOrders` | 66 |
| GET | `/admin/order-workspace/options` | `protect -> checkPermission("canGetAllOrders") -> getWorkspaceOptions` | 67 |
| GET | `/admin/order-workspace/export` | `protect -> checkPermission("canGetAllOrders") -> exportWorkspace` | 68 |
| GET | `/admin/order-workspace/:orderId` | `protect -> checkPermission("canGetAllOrders") -> getWorkspaceOrder` | 69 |
| GET | `/admin/store-management` | `protect -> checkPermission("canManageAgents") -> getManagedStores` | 70 |
| GET | `/admin/stores` | `protect -> checkPermission("canViewStores") -> listOfficeStores` | 79 |
| GET | `/admin/stores/options` | `protect -> checkPermission("canViewStores") -> officeStoreOptions` | 80 |
| PATCH | `/admin/stores/:consumerId` | `protect -> checkPermission(["canEditStores", "canChangeStoreType"]) -> requireStorePhotoPermission -> upload.single("image") -> updateOfficeStore` | 81 |
| POST | `/admin/store-transfers/preview` | `protect -> checkPermission("canTransferStores") -> getTransferPreview` | 82 |
| POST | `/admin/store-transfers` | `protect -> checkPermission("canTransferStores") -> executeTransfer` | 83 |
| GET | `/admin/store-management/:consumerId/removal-preview` | `protect -> checkPermission("canManageAgents") -> getRemovalPreview` | 73 |
| POST | `/admin/store-management/:consumerId/remove` | `protect -> checkPermission("canManageAgents") -> executeRemoval` | 74 |
| GET | `/admin/store-management/:consumerId/purge-preview` | `protect -> checkPermission("canManageAgents") -> getStorePurgePreview` | 75 |
| POST | `/admin/store-management/:consumerId/purge` | `protect -> checkPermission("canManageAgents") -> executeStorePurge` | 76 |
| POST | `/admin/agents/:agentId/access` | `protect -> checkPermission("canManageAgents") -> setAgentAccess` | 77 |
| GET | `/admin/management-audit` | `protect -> checkPermission(["canManageAgents", "canManageDeliveryPartners"]) -> getManagementAudit` | 78 |
| GET | `/admin/agents/:agentId/purge-preview` | `protect -> checkPermission("canManageAgents") -> getAgentPurgePreview` | 79 |
| POST | `/admin/agents/:agentId/purge` | `protect -> checkPermission("canManageAgents") -> executeAgentPurge` | 80 |
| GET | `/admin/data-cleanups/:requestId` | `protect -> checkPermission(["canManageAgents", "canManageDeliveryPartners"]) -> getCleanupStatus` | 81 |
| POST | `/admin/data-cleanups/:requestId/retry-media` | `protect -> checkPermission(["canManageAgents", "canManageDeliveryPartners"]) -> retryCleanup` | 82 |
| PUT | `/admin/:employeeId/permissions` | `protect -> isAdmin -> updateEmployeePermissions` | 89 |
| POST | `/admin/agents/:agentId/approve` | `protect -> checkPermission("canManageAgents") -> approveAgent` | 96 |
| POST | `/admin/agents/:agentId/reject` | `protect -> checkPermission("canManageAgents") -> rejectAgent` | 103 |
| POST | `/admin/delivery-partners/:partnerId/approve` | `protect -> checkPermission("canManageDeliveryPartners") -> approveDeliveryPartner` | 110 |
| POST | `/admin/delivery-partners/:partnerId/reject` | `protect -> checkPermission("canManageDeliveryPartners") -> rejectDeliveryPartner` | 116 |
| GET | `/admin/agents` | `protect -> checkPermission(["canManageAgents", "canAssignLocations"]) -> getAllAgents` | 123 |
| GET | `/admin/dashboard-summary` | `protect -> checkPermission("canViewDashboardSummary") -> getDashboardSummary` | 126 |
| GET | `/admin/attention` | `protect -> checkPermission("canViewDashboardSummary") -> getAttentionSummary` | 134 |
| GET | `/admin/analytics/product-sales` | `protect -> checkPermission(["canViewDashboardSummary", "canManageAgents"]) -> getProductSales` | 142 |
| GET | `/admin/cash-payments` | `protect -> checkPermission("canVerifyPayments") -> getCashPayments` | 152 |
| POST | `/admin/cash-payments/approve` | `protect -> checkPermission("canVerifyPayments") -> approveCashBulk` | 153 |
| GET | `/admin/cash-payments/:paymentId` | `protect -> checkPermission("canVerifyPayments") -> getCashPaymentDetail` | 158 |
| POST | `/admin/cash-payments/:paymentId/approve` | `protect -> checkPermission("canVerifyPayments") -> approveCash` | 163 |
| POST | `/admin/cash-payments/:paymentId/reject` | `protect -> checkPermission("canVerifyPayments") -> rejectCash` | 168 |
| GET | `/admin/delivery/alerts` | `protect -> checkPermission("canAssignDelivery") -> getDeliveryAlerts` | 179 |
| GET | `/admin/delivery/orders/:orderId/trail` | `protect -> checkPermission(["canAssignDelivery", "canGetAllOrders"]) -> getDeliveryTrail` | 184 |
| POST | `/admin/delivery/orders/:orderId/retry` | `protect -> checkPermission("canAssignDelivery") -> retryDelivery` | 189 |
| POST | `/admin/delivery/orders/:orderId/allow-without-location` | `protect -> checkPermission("canAssignDelivery") -> allowWithoutLocation` | 194 |
| POST | `/admin/delivery/events/:eventId/review` | `protect -> checkPermission("canAssignDelivery") -> markDeliveryEventReviewed` | 199 |
| GET | `/admin/delivery/settings` | `protect -> checkPermission("canAssignDelivery") -> getDeliverySettings` | 204 |
| PUT | `/admin/delivery/settings` | `protect -> checkPermission("canAssignDelivery") -> updateDeliverySettings` | 209 |

Store Management (Task 8). `GET /admin/stores` accepts `page`, `search`,
`location`, `creator`, `manager`, `storeType`, `status` and `pending`
(YES/NO). `GET /admin/stores/options` lists Agent choices. Both require
`canViewStores` for employees. `PATCH /admin/stores/:consumerId` accepts
`changes`, `expectedDetailsVersion` and `expectedOwnershipVersion`.
Multipart uploads use `image` (JPG or PNG) and JSON-encoded `changes`.
Store type needs `canChangeStoreType` and other fields, including a new
photo, need `canEditStores`. When an address
changes, the new state and pincode must be assigned to the current Agent.
The existing office request list accepts an optional `consumerId` and
marks stale pending approvals. Transfer preview accepts selected IDs or
`{ all: true, filters }` with `destinationAgentId`. Preview and confirm
require `canTransferStores` and check destination coverage. The legacy
source-Agent transfer format still works. When a store type changes, edit
details returns `pricingReview` and the edit save requires
`reviewedStoreTypeVersion` plus the current `expectedTotal`.

Nearest-order planning (Task 10). `GET /admin/order-workspace/nearest`
requires Admin or `canGetAllOrders` and accepts the same search, status,
Agent, store, date and pagination filters as Order Workspace plus decimal
`latitude` and `longitude`. `GET /api/warehouses/:warehouseId/orders/nearest`
requires the selected warehouse's order-view grant (or Admin) and always
uses its saved GPS. Both return paged `stores` with `consumerId`,
`storeName`, `orderCount`, up to 12 recent matching order references,
`distanceKm` (straight line), and `missingGps`. Totals count groups,
including stores without usable GPS. Missing and out-of-scope store
coordinates are never used as an origin or a fabricated distance.

Bulk confirmation (Task 11). The base paths are
`/admin/order-workspace/bulk-confirmation` and
`/api/warehouses/:warehouseId/orders/bulk-confirmation`. Both require view
orders and confirm orders within the active scope. `POST /preview` accepts
`{ orderIds }` or `{ allFiltered: true, filters, excludedOrderIds }` and
saves a review with the order count and total amount. The maximum is 5,000
orders per batch. `POST /:batchId/advance` receives `{ offset }`, the last
acknowledged processed count, and advances one order. Replaying an old
offset returns progress without advancing another order. `GET /:batchId`
returns progress and paginated results for the requested `outcome`
(`CONFIRMED`, `SKIPPED`, or `FAILED`) and `page`. `PUT
/api/warehouses/:warehouseId/orders/:orderId/confirm` also uses shared
confirmation. Backfill is unnecessary. An unstarted preview expires after
an hour. Started batches keep their per-order outcome history.

## /employee

Router: [employee.routes.js](../routes/employee.routes.js).

| Method | Full path | Pipeline and handler | Router line |
|---|---|---|---|
| POST | `/employee/create` | `protect -> isAdmin -> upload.single("profilePic") -> createEmployee` | 15 |
| DELETE | `/employee/delete/:employeeId` | `protect -> isAdmin -> deleteEmployee` | 23 |
| GET | `/employee/all` | `protect -> isAdmin -> getAllEmployees` | 25 |
| GET | `/employee/profile` | `protect -> isEmployee -> getEmployeeProfile` | 27 |

## /auth

Router: [auth.routes.js](../routes/auth.routes.js).

| Method | Full path | Pipeline and handler | Router line |
|---|---|---|---|
| POST | `/auth/agent/login` | `limitLoginAttempts("agentId") -> agentLogin` | 20 |
| POST | `/auth/admin/login` | `limitLoginAttempts("email") -> adminLogin` | 21 |
| GET | `/auth/admin/session` | `protect -> adminSessionInfo` | 22 |
| POST | `/auth/admin/logout` | `protect -> adminLogout` | 23 |
| POST | `/auth/employee/login` | `limitLoginAttempts("employeeId") -> employeeLogin` | 24 |
| POST | `/auth/agent/forgot-password` | `limitPasswordRequests -> agentForgotPassword` | 27 |
| POST | `/auth/agent/reset-password` | `limitPasswordRequests -> agentResetPassword` | 28 |
| POST | `/auth/delivery-partner/forgot-password` | `limitPasswordRequests -> deliveryPartnerForgotPassword` | 29 |
| POST | `/auth/delivery-partner/reset-password` | `limitPasswordRequests -> deliveryPartnerResetPassword` | 34 |
| POST | `/auth/logout` | `protect -> logout` | 41 |
| POST | `/auth/employee/logout` | `protect -> employeeLogout` | 44 |
| POST | `/auth/change-password` | `protect -> changePassword` | 47 |

## /agent/store

Router: [store.routes.js](../routes/store.routes.js).

| Method | Full path | Pipeline and handler | Router line |
|---|---|---|---|
| GET | `/agent/store/my-coverage` | `protect -> isAgent -> getMySalesCoverage` | 23 |
| GET | `/agent/store/reports` | `protect -> checkPermission("canViewStoreReports") -> getStoreReport` | 25 |
| GET | `/agent/store/reports/agents` | `protect -> checkPermission("canViewStoreReports") -> getStoreReportAgents` | 26 |
| POST | `/agent/store/:consumerId/delivery-code` | `protect -> checkPermission("canViewDeliveryCodes") -> revealStoreDeliveryCode` | 27 |
| GET | `/agent/store/change-requests` | `protect -> checkPermission("canReviewStoreChanges") -> listStoreChanges` | 28 |
| PUT | `/agent/store/change-requests/:requestId` | `protect -> checkPermission("canReviewStoreChanges") -> reviewStoreChanges` | 29 |
| GET | `/agent/store/:consumerId/change-requests` | `protect -> isAgent -> listStoreChanges` | 30 |
| POST | `/agent/store/:consumerId/change-requests` | `protect -> isAgent -> upload.single("image") -> submitStoreChanges` | 31 |
| POST | `/agent/store/register` | `protect -> isAgent -> agentStoreCreation -> upload.single("image") -> createStore` | 34 |
| GET | `/agent/store/my-stores` | `protect -> isAgent -> getMyStores` | 37 |
| GET | `/agent/store/:consumerId/products` | `protect -> isAgent -> getStoreCatalog` | 40 |
| POST | `/agent/store/assign-location` | `protect -> checkPermission("canAssignLocations") -> assignSalesLocation` | 43 |
| GET | `/agent/store/locations` | `protect -> checkPermission("canAssignLocations") -> getSalesLocations` | 55 |
| GET | `/agent/store/all` | `protect -> checkPermission([ "canGetAllOrders", "canAssignReturn", "canSeePaymentInfo", "canAssignDelivery", "canGetAllDeliveryPartners", "canManageDeliveryPartners", ]) -> getAllStores` | 66 |

## /agent/orders

Router: [order.routes.js](../routes/order.routes.js).

| Method | Full path | Pipeline and handler | Router line |
|---|---|---|---|
| POST | `/agent/orders` | `protect -> isAgent -> storeOperation(placeOrder)` | 44 |
| GET | `/agent/orders/store/:consumerId` | `protect -> getOrdersByStoreConsumerId` | 46 |
| GET | `/agent/orders/my-orders` | `protect -> isAgent -> getMyOrders` | 48 |
| GET | `/agent/orders/mine/:orderId` | `protect -> isAgent -> getMyOrder` | 50 |
| GET | `/agent/orders/mine/:orderId/payments` | `protect -> isAgent -> getMobilePaymentHistory` | 51 |
| GET | `/agent/orders/mine/:orderId/edit` | `protect -> isAgent -> getOrderEditDetails` | 52 |
| PUT | `/agent/orders/mine/:orderId/edit` | `protect -> isAgent -> storeOperation(editPlacedOrder)` | 53 |
| GET | `/agent/orders/mine/:orderId/modifications` | `protect -> isAgent -> getOrderModifications` | 54 |
| GET | `/agent/orders/:orderId/modifications` | `protect -> checkPermission("canGetAllOrders") -> getOrderModifications` | 55 |
| PUT | `/agent/orders/:orderId/due-date` | `protect -> checkPermission("canExtendDueDates") -> storeOperation(extendOrderDueDate)` | 56 |
| GET | `/agent/orders/all` | `protect -> checkPermission("canGetAllOrders") -> getAllOrders` | 58 |
| GET | `/agent/orders/active` | `protect -> checkPermission(["canGetAllOrders", "canAssignDelivery"]) -> getActiveOrders` | 61 |
| PUT | `/agent/orders/:orderId/confirm` | `protect -> checkPermission("canConfirmOrders") -> storeOperation(confirmOrder)` | 69 |
| PUT | `/agent/orders/:orderId/cancel` | `protect -> checkPermission("canCancelOrders") -> storeOperation(cancelOrder)` | 75 |
| PUT | `/agent/orders/:orderId/assign` | `protect -> checkPermission("canAssignDelivery") -> storeOperation(assignDeliveryPartner)` | 82 |
| PUT | `/agent/orders/:orderId/delivery-status` | `protect -> isDeliveryPartner -> storeOperation(updateDeliveryStatus)` | 89 |
| POST | `/agent/orders/:orderId/could-not-deliver` | `protect -> isDeliveryPartner -> reportCouldNotDeliver` | 96 |
| POST | `/agent/orders/:orderId/collect-payment` | `protect -> isAgent -> storeOperation(collectPayment)` | 104 |
| GET | `/agent/orders/:orderId/payments` | `protect -> checkPermission("canSeePaymentInfo") -> getOrderPayments` | 107 |
| GET | `/agent/orders/due-orders` | `protect -> isAgent -> getAgentDueOrders` | 115 |
| GET | `/agent/orders/complete-payment-summary` | `protect -> checkPermission("canSeePaymentInfo") -> getCompletePaymentSummary` | 118 |
| GET | `/agent/orders/agent-collection-performance` | `protect -> checkPermission("canSeePaymentInfo") -> getAgentCollectionPerformance` | 126 |
| POST | `/agent/orders/razorpay/create` | `protect -> isAgent -> storeOperation(createRazorpayOrder)` | 134 |
| POST | `/agent/orders/razorpay/verify` | `protect -> isAgent -> storeOperation(verifyRazorpayPayment)` | 135 |
| POST | `/agent/orders/razorpay/create-initial-payment` | `protect -> isAgent -> createOrderPayment` | 138 |
| POST | `/agent/orders/razorpay/verify-initial-payment` | `protect -> isAgent -> storeOperation(verifyPaymentAndPlaceOrder)` | 144 |
| POST | `/agent/orders/razorpay/create-initial-qr` | `protect -> isAgent -> createInitialPaymentQr` | 151 |
| POST | `/agent/orders/razorpay/create-due-qr` | `protect -> isAgent -> storeOperation(createDuePaymentQr)` | 157 |
| GET | `/agent/orders/razorpay/qr-status/:qrCodeId` | `protect -> isAgent -> checkQrPaymentStatus` | 158 |
| POST | `/agent/orders/razorpay/verify-qr-and-place-order` | `protect -> isAgent -> storeOperation(verifyQrAndPlaceOrder)` | 164 |
| POST | `/agent/orders/razorpay/verify-due-qr` | `protect -> isAgent -> storeOperation(verifyDueQrPayment)` | 170 |
| GET | `/agent/orders/payment-issues` | `protect -> checkPermission("canSeePaymentInfo") -> getPaymentIssues` | 173 |
| POST | `/agent/orders/payment-issues/:id/refund` | `protect -> checkPermission("canSeePaymentInfo") -> checkPermission("canResolvePaymentIssues") -> refundPaymentIssue` | 180 |
| POST | `/agent/orders/payment-issues/:id/resolve` | `protect -> checkPermission("canSeePaymentInfo") -> checkPermission("canResolvePaymentIssues") -> resolvePaymentIssue` | 181 |

## /delivery-partner

Router: [deliveryPartner.routes.js](../routes/deliveryPartner.routes.js).

| Method | Full path | Pipeline and handler | Router line |
|---|---|---|---|
| POST | `/delivery-partner/register` | `limitApplications -> upload.single("document") -> registerDeliveryPartner` | 27 |
| POST | `/delivery-partner/login` | `limitLoginAttempts("phone") -> loginDeliveryPartner` | 34 |
| POST | `/delivery-partner/logout` | `protect -> isDeliveryPartner -> logoutDeliveryPartner` | 35 |
| GET | `/delivery-partner/all` | `protect -> checkPermission(["canGetAllDeliveryPartners", "canManageDeliveryPartners", "canAssignDelivery", "canAssignReturn"]) -> getAllDeliveryPartners` | 36 |
| GET | `/delivery-partner/orders` | `protect -> isDeliveryPartner -> getMyAssignedOrders` | 42 |
| GET | `/delivery-partner/collections` | `protect -> isDeliveryPartner -> getPartnerCollections` | 43 |
| GET | `/delivery-partner/orders/:orderId/payments` | `protect -> isDeliveryPartner -> getMobilePaymentHistory` | 44 |
| POST | `/delivery-partner/orders/:orderId/payments` | `protect -> isDeliveryPartner -> storeOperation(collectDeliveryPayment)` | 45 |
| POST | `/delivery-partner/orders/:orderId/payment-qr` | `protect -> isDeliveryPartner -> storeOperation(createDeliveryQr)` | 46 |
| GET | `/delivery-partner/orders/:orderId/payment-qr` | `protect -> isDeliveryPartner -> recoverDeliveryQr` | 47 |
| GET | `/delivery-partner/orders/:orderId/payment-qr/:qrCodeId` | `protect -> isDeliveryPartner -> deliveryQrStatus` | 48 |
| POST | `/delivery-partner/orders/:orderId/payment-qr/:qrCodeId/verify` | `protect -> isDeliveryPartner -> storeOperation(verifyDeliveryQr)` | 49 |
| POST | `/delivery-partner/orders/:orderId/payment-qr/:qrCodeId/close` | `protect -> isDeliveryPartner -> closeDeliveryQr` | 50 |
| GET | `/delivery-partner/dashboard` | `protect -> isDeliveryPartner -> getDeliveryPartnerDashboard` | 51 |
| GET | `/delivery-partner/history` | `protect -> isDeliveryPartner -> getMyDeliveryHistory` | 59 |
| GET | `/delivery-partner/:partnerId/history` | `protect -> checkPermission("canGetAllDeliveryPartners") -> getDeliveryPartnerHistory` | 62 |
| GET | `/delivery-partner/profile` | `protect -> isDeliveryPartner -> getProfile` | 69 |
| POST | `/delivery-partner/change-password` | `protect -> isDeliveryPartner -> changeDeliveryPartnerPassword` | 72 |

## /products

Aggregate order minimum (Task 7). `GET /admin/order-minimum` returns
`{ success, settings }` with `enabled`, `mode` (COMMON or STORE_TYPE),
`common`, `byStoreType` and `revision`. `PUT /admin/order-minimum` accepts
the same settings with `expectedRevision` in place of `revision`. All
quantities are non-negative safe integers. Both endpoints require Admin or
`canManageOrderMinimum`. Updates use AdminAudit and return 409 for a stale
revision. `GET /agent/store/:consumerId/order-minimum` returns
`{ success, requiredPackets }` to the managing Agent. The existing edit
details response also includes `requiredPackets`. A zero means the
aggregate rule is inactive for that store. New orders and edits below
the aggregate minimum return 400 with the additional packets required.

Packet-to-Chain conversion (Task 6).
`POST /products/:productId/packet-to-chain/preview` accepts
`{ packetsPerChain, pricingUnit }` and returns a preview and review token.
`POST /products/:productId/packet-to-chain` accepts the same configuration,
`reviewToken` and `confirmed: true`. Both routes require Admin or an employee
with `canManageProducts`. The preview includes exact stock, old and proposed
prices for default and location tiers, and whole-chain minimums. Commit
rechecks the preview and records the update and audit together. A stale
preview or unfinished business returns 409. Invalid packing returns 400.
Subsequent stock, price and minimum edits for converted products send
`previousUom: "chain"`. Territory edits for converted products send the
product's unit and pack size alongside prices and the assignment's prior
`updatedAt` value to reject stale price forms.

Agent order search (Task 5). Product rows from
`GET /agent/store/:consumerId/products` now include `sku`. Editable products
from `GET /agent/orders/mine/:orderId/edit` include `sku`, `title` and
`category` where saved. These are read-only search fields.

`GET /products/catalogue-preview` returns `{ success, products }` for Admin
or an employee with `canViewCatalogue`. The response includes products
available for at least one store type. Each row has the product ID, name,
title, SKU, category, front image URL and UOM. Chain rows also carry packing
and pricing units. The row's `storeTypes` object contains the selling price,
effective minimum and availability for RETAILER, WHOLESALER, DISTRIBUTOR and
HORECA. Availability is AVAILABLE, BLOCKED or BELOW_MINIMUM. A missing
applicable default price is returned as null. If
the Agent reference card displays a different amount (an explicit zero),
`agentDisplayPrice` supplies that amount alongside the backend selling price.
This uncached read uses Agent order-picker availability and default prices.
It performs no order, invoice or inventory writes.
The optional `?storeType=RETAILER` query retains the single-tier response
`{ success, storeType, products }` with selling price and minimum at row level.
Invalid store types return 400.

26 November 2026 addition (local): `GET /products/agent/catalogue` uses
`protect -> isAgent -> getAgentCatalogue`. It returns all ACTIVE products,
including out-of-stock and category-blocked entries for reference, with
`minimumOrderQuantities` and `blockedStoreTypes`. It requires Agent login;
it does not replace store-specific checkout catalogues or authorize ordering.
Product create/update accepts `blockedStoreTypes` as an array or JSON array
string for multipart forms. Omitted on update preserves saved restrictions;
an empty array clears them. Only product-management-authorized callers may
change it. See [catalogue/restriction notes](CATALOGUE_AND_ROAD_FILTERS_2026-11-26.md).

Store-type availability (Task 3, local). `GET /agent/orders/mine/:orderId/edit`
returns orderable choices in `products` and any blocked lines already in the
order in `restrictedProducts: [{ productId, name }]`. Submit the complete
revised list to the existing PUT endpoint, omitting removed items. A blocked
product in the submitted list returns HTTP 400 even if its quantity stayed
the same or decreased. The existing payment floor and revision checks apply.

Product categories (Task 2, local): `GET /products/categories` returns
`{ success, categories: string[] }` to Admin and employees with `canManageProducts`.
`POST /products/categories` accepts `{ name: string }` from Admin only and
returns `201 { success, category }`. Invalid names and store types return 400;
case/spacing-insensitive duplicates return 409. Product create and category
changes use a listed name; unchanged legacy labels and omitted edit values are
preserved. The authenticated Agent catalogue adds `sku` for search.

Chain-size editing (local): `PUT /products/update/:productId` accepts a positive
integer `packetsPerChain` and the original `previousPacketsPerChain`. Changes
require no unfinished orders referencing that product; a stale size or open
order returns 400 with an explanation. The guard and product save share a
transaction. Stock/minimums remain in chains and historical order/invoice
snapshots are preserved. Omitted price fields retain canonical per-chain prices;
explicit prices with `pricingUnit: "packet"` use the new packet count. Conversion
between Chain and other units remains unsupported for existing SKUs.

Router: [product.routes.js](../routes/product.routes.js).

| Method | Full path | Pipeline and handler | Router line |
|---|---|---|---|
| POST | `/products/create` | `protect -> checkPermission("canManageProducts") -> upload.fields([ { name: "frontImage", maxCount: 1 }, { name: "backImage", maxCount: 1 }, ]) -> createProduct` | 17 |
| GET | `/products/all` | `protect -> checkPermission(["canManageProducts", "canSetTargets"]) -> getAllProductsInternal` | 31 |
| GET | `/products/single/:productId` | `protect -> checkPermission("canManageProducts") -> getProductById` | 38 |
| PUT | `/products/update/:productId` | `protect -> checkPermission("canManageProducts") -> upload.fields([ { name: "frontImage", maxCount: 1 }, { name: "backImage", maxCount: 1 }, ]) -> updateProduct` | 44 |
| DELETE | `/products/delete/:productId` | `protect -> checkPermission("canManageProducts") -> deleteProduct` | 55 |
| GET | `/products/public/allProduct` | `optionalAuth -> getAllPublicProducts` | 64 |
| GET | `/products/public/:productId` | `optionalAuth -> getSinglePublicProduct` | 65 |

## /returns

Router: [return.routes.js](../routes/return.routes.js).

| Method | Full path | Pipeline and handler | Router line |
|---|---|---|---|
| GET | `/returns/:orderId/options` | `protect -> getReturnOptions` | 21 |
| POST | `/returns/delivery/:orderId/initiate` | `protect -> isDeliveryPartner -> storeOperation(initiateReturn)` | 22 |
| POST | `/returns/:orderId/initiate` | `protect -> isAgent -> storeOperation(initiateReturn)` | 24 |
| PUT | `/returns/:returnId/assign-pickup` | `protect -> checkPermission("canAssignReturn") -> storeOperation(assignReturnPickup)` | 25 |
| GET | `/returns/my-returns` | `protect -> isAgent -> getMyReturns` | 32 |
| GET | `/returns/delivery/assigned` | `protect -> isDeliveryPartner -> getAssignedReturns` | 35 |
| PUT | `/returns/delivery/:returnId/status` | `protect -> isDeliveryPartner -> storeOperation(updateReturnStatus)` | 43 |
| GET | `/returns/all` | `protect -> checkPermission("canAssignReturn") -> getAllReturns` | 51 |
| GET | `/returns/active` | `protect -> checkPermission("canAssignReturn") -> getActiveReturns` | 54 |
| PUT | `/returns/:returnId/cancel` | `protect -> isAgent -> storeOperation(cancelReturn)` | 62 |
| POST | `/returns/:returnId/cancel` | `protect -> isAgent -> storeOperation(cancelReturn)` | 65 |

## /targets

Router: [target.routes.js](../routes/target.routes.js).

| Method | Full path | Pipeline and handler | Router line |
|---|---|---|---|
| GET | `/targets/agent/sales-target` | `protect -> isAgent -> getMySalesTarget` | 34 |
| GET | `/targets/agent/sales-target/history` | `protect -> isAgent -> getMySalesTargetHistory` | 35 |
| POST | `/targets/agent/sales-target/incentive/start` | `protect -> isAgent -> startMyIncentive` | 41 |
| GET | `/targets/admin/sales-target` | `protect -> canSeeSalesTargets -> getSalesTargetOverview` | 51 |
| GET | `/targets/admin/sales-target/changes` | `protect -> canSeeSalesTargets -> getSalesTargetChanges` | 52 |
| GET | `/targets/admin/sales-target/agents/:agentId` | `protect -> canSeeSalesTargets -> getAgentSalesTarget` | 58 |
| PUT | `/targets/admin/sales-target/default` | `protect -> checkPermission("canSetTargets") -> saveDefaultSalesTarget` | 66 |
| PUT | `/targets/admin/sales-target/agents/:agentId` | `protect -> checkPermission("canSetTargets") -> saveAgentSalesTarget` | 72 |
| POST | `/targets/admin/create` | `protect -> checkPermission("canSetTargets") -> createTarget` | 80 |
| GET | `/targets/admin/all` | `protect -> checkPermission(["canSetTargets", "canManageAgents"]) -> getAllTargets` | 88 |
| GET | `/targets/admin/agents` | `protect -> checkPermission(["canSetTargets", "canManageAgents"]) -> getTargetAgents` | 96 |
| PATCH | `/targets/admin/:id` | `protect -> checkPermission("canSetTargets") -> updateTarget` | 104 |
| POST | `/targets/admin/:id/end` | `protect -> checkPermission("canSetTargets") -> endTarget` | 112 |
| GET | `/targets/agent/today-target` | `protect -> isAgent -> getTodayTarget` | 120 |
| GET | `/targets/admin/performance` | `protect -> checkPermission(["canSetTargets", "canManageAgents"]) -> getTargetPerformance` | 126 |

## /api/notifications

Router: [notification.routes.js](../routes/notification.routes.js).

| Method | Full path | Pipeline and handler | Router line |
|---|---|---|---|
| GET | `/api/notifications` | `protect -> getMyNotifications` | 15 |
| PATCH | `/api/notifications/:id/read` | `protect -> markAsRead` | 16 |
| GET | `/api/notifications/audience` | `protect -> checkPermission("canManageNotifications") -> getNotificationAudience` | 19 |
| GET | `/api/notifications/sent` | `protect -> checkPermission("canManageNotifications") -> getSentNotifications` | 27 |
| POST | `/api/notifications/send` | `protect -> checkPermission("canManageNotifications") -> sendCustomNotification` | 34 |

## /api/faqs

Router: [faq.routes.js](../routes/faq.routes.js).

| Method | Full path | Pipeline and handler | Router line |
|---|---|---|---|
| GET | `/api/faqs` | `getFAQs` | 6 |

## /api/invoice

Router: [invoice.routes.js](../routes/invoice.routes.js).

| Method | Full path | Pipeline and handler | Router line |
|---|---|---|---|
| GET | `/api/invoice/download/:orderId` | `protect -> storeOperation(downloadInvoice)` | 8 |

## /api/incentives

Router: [incentive.routes.js](../routes/incentive.routes.js).

| Method | Full path | Pipeline and handler | Router line |
|---|---|---|---|
| GET | `/api/incentives/list` | `protect -> checkPermission("canPayoutIncentives") -> getAgentIncentiveList` | 15 |
| GET | `/api/incentives/summary` | `protect -> isAgent -> getAgentIncentiveSummary` | 23 |
| POST | `/api/incentives/payout` | `protect -> checkPermission("canPayoutIncentives") -> payoutIncentive` | 25 |
| GET | `/api/incentives/history` | `protect -> isAgent -> getIncentiveHistory` | 32 |

## /api/events

Router: [events.routes.js](../routes/events.routes.js).

| Method | Full path | Pipeline and handler | Router line |
|---|---|---|---|
| GET | `/api/events/stream` | `protect -> isAdminOrEmployee -> openEventStream` | 10 |

Registered method/path entries: **191**, including health. Commented routes are excluded.
