# Backend context and continuation guide

Reviewed: **25 October 2026 (Asia/Calcutta)**. Repository HEAD at review:
`59354fc6f86731fd74f9099e4d6036690b8b2a2e`.

## Purpose and scope

**Admin reporting checks (24 December 2026).** The low-stock alert counts all
active products below 10, including the full out-of-stock count. Only the
preview is limited to five, with pack sizes for variants. An unavailable
attention check now signals unavailable rather than implying zero work.
Sales overview also reports returnedOrderValue and returnedDues to explain
the gross activity retained in Payment Info but excluded under the existing
full-return rule. These are informational fields. No balances are written.

**Main dashboard (24 December 2026).** Stores follow the current manager's
workspace even with named warehouses disabled. Active stores use store
status independently of agent login access. The order card uses eligibleOrders
and recordedPayments from the same placement cohort as orderValue. Verified
collections retain their credit date and break out earlierCollections.
Pending payments count positive balances on non-cancelled orders. Return rate
counts distinct delivered orders with goods received or processed by the office.
No stored amounts, ownership or transaction records change.

**Cash Verification (23 December 2026, local).** Main and team summary
cards follow the same collector, agent and India collection dates as the
list. Without date filters the approved card still uses decisions this month.
Agent options come from scoped payments before the list limit or the
existing restricted team roster. Verification decisions are unchanged.

**Delivery store photo preview.** Both the original assigned-order endpoint
and mobile planning list/detail return store.image.url for released apps.
For an active assignment shared between Main and teams, the partner may
receive a photo-only store object plus the storePhotoUrl alias when
the store matches the order consumer ID and its manager belongs to the
order or partner workspace. Live contacts and GPS retain their original
scope. Assigned return pickups include storeDetails.photoUrl while awaiting
pickup. Completed history has no shared photo fallback. No migration required.

**Team workspace actions and movement history (22 December 2026, local).**
Team Settings now includes canModifyTeamOrderHistory, off by default.
It includes earlier record visibility. PUT order-history/:memberId/:orderId/assign
and /cancel also require canGetAllOrders and the matching action permission.
The agent must still be on the roster. Only earlier Main or other team orders
qualify. Cancellation restores the original inventory. Assignment uses active
partners from the current team. Completion remains with the assigned partner.
Bills and invoice downloads accept billView=MEMBER_HISTORY with one current
agentId and the history and Bills grants. Only issued eligible invoices are read.
Individual agent filters in Bills and Delivery Codes include earlier records
when allowed, with a Current team option. Stores supports storeView=REGISTERED
with registration labels only for transferred stores. Rates supports category
and returns defaultRates per order unit alongside the team and agent overrides.
GET rates with agentId (empty for the team) returns only applicable overrides
and a rateVersion per product. The editor sends this as expectedVersion on PUT.
A concurrent change to pack details, defaults, restrictions or applicable rates
returns 409. Legacy callers may omit both fields. Only active approved roster
members can receive individual edits. Saving other channels preserves previously
configured prices for channels blocked by Admin. They remain unavailable until
Admin removes the block. No rate or stock migration is required.

Team Member Locations uses team-locations/AGENT/:shiftId/track or
team-locations/DELIVERY_PARTNER/:shiftId/track under the matching location
permission. Tracks use the retained readings of active current members within
the shift workspace. Team Attendance supports canViewAgentAttendance as well
as canViewDeliveryAttendance. Earlier dates use the existing attendance APIs.
These optional grants require no data backfill.

**Raw materials and employee access (22 December 2026, local).**
Admin may grant canManageManufacturing (default off) to employees for
Main production and raw materials. The separate canViewTeamDetails grant
retains read-only team browsing. The employee directory flags active
warehouse membership so the editor can explain the existing scope limit.
New all-team grants during a warehouse assignment return 409.

PATCH /products/manufacturing/materials/:materialId accepts name, unit,
reorderLevel in the destination unit, expectedUpdatedAt and requestId.
Edits run with EDIT_RAW_MATERIAL audit snapshots. Only exact kg/g
conversions are supported with stock on hand. Other unit changes require
zero stock. Purchases and usage send detailsVersion (legacy default zero)
so a rename or unit change invalidates older forms. History rows keep
their original name, quantity, unit and price. No backfill is required.

Team views open in the current workspace. Admin can grant earlier data to
a Team Leader in Team Settings. Product Sales applies the selected order
dates to current members' Main and previous-team sales and shows net sales.
Delivery Codes can include undelivered earlier orders for those same agents
with the separate reveal/export permissions. Cash history follows collection
dates and is read-only across workspaces. Earlier order access follows the
sales agent's roster regardless of the driver. Main can explicitly assign
active team drivers or map them to direct agents for automatic dispatch.
Sales and orders stay attributed to their original workspace.

Admin Manufacturing records finished batches into Main stock with the
batch number, MRP, SKU and stock-unit snapshots. Today, this month and
previous month use India time. Its priority list ranks active SKUs by
stock coverage against 30 days of non-cancelled orders in matching units.
Raw materials track purchases at their recorded unit price and manual
usage, with per-material low-stock thresholds. Stock changes and their
history entries commit in one transaction and retries are idempotent.
Product and variant creation begin at zero stock. The product edit API
rejects direct stock changes. Existing warehouse transfers, unit
conversions and order/return stock movements use their original flows.

Agent clock-out accepts a valid phone timestamp even when the device clock
has drifted. The API bounds it by server clock-in, retained GPS evidence and
receipt time. This also lets previously queued clock-outs retry successfully.

**Agent choices in Product Sales, Orders and Bills (15 December 2026, local).**
Pickers default to approved agents with active access, including approved
legacy records with no access status. Blocked, Restricted, Deactivated and
All Agents are explicit picker choices. Restricted matches explicitly stored
`RESTRICTED` records; this release adds no Agent access state or mutation.
Office options include current agents and Agents with saved orders in that
workspace. Team Leaders use the existing current team roster. Delivery Codes
also requires eligible active orders under its existing scope.

Orders, Bills and Delivery Code option endpoints accept `agentStatus` for
the Agent lookup. Named warehouses use scoped `orders/options` and
`bills/options` routes. Product Sales and Team filter options add an
`agentStatus` label. The picker status is never used to filter transaction
queries, balances, reports, or exports. Existing explicit Agent selections and
workspace grants still apply. No migration or mobile release is required.

**GST-inclusive invoice presentation (15 December 2026, local).**
`GST_INCLUSIVE_INVOICE_ENABLED=true` opts new invoices into the presentation.
Leave it unset pending GST sign-off. Newly issued invoices save the immutable
`showInclusiveRates` layout flag and copy
the GST-inclusive rate, UOM and chain size from each saved order line. The
official PDF shows inclusive line rates and amounts, and carries the existing
GST disclosure under the payable total. A saved order-level difference is
shown as an adjustment. Existing records without the flag keep their previous
layout even when downloaded again. Individual PDFs, ZIP and combined PDFs
use the same renderer. Bills detail adds the inclusive rate and UOM alongside
its existing pre-tax `unitPrice` field and keeps existing bill and balance
values. No checkout, payment, sales or incentive rules change. No data
backfill or mobile build is required.

**Team Delivery Codes (15 December 2026, local).** The existing Team sidebar
uses `/api/warehouses/:warehouseId/delivery-codes`. Team Leader lists, filter
options, individual reveals, bulk reveals and exports require the original
Agent's current membership in that team. The default view also requires
the order's saved team scope. The optional member-history view includes
Main and previous-team orders when Admin grants earlier-data access.
Admin retains access to saved team orders. The date filter uses order placement
in India time. List rows now include `createdAt` and Excel/PDF exports include
the placement date. Existing Orders and View Delivery Codes grants are
required. Exports mask codes by default. Bulk reveal and unmasked export keep
their separate opt-in grants, confirmation and audit records. No migration or
mobile build is required.

**Invoice selection and bulk downloads (15 December 2026, local).** Main,
warehouse and team Bills use the existing filters and Bills permissions.
Bulk downloads require an eligible linked order and exclude void or cancelled
invoices. Historical Bills and individual downloads keep their existing rules.
The optional `excludeDelivered=true` filter applies to listing, selection
and both bulk formats. The list returns `eligibleTotal` and each row's
`downloadEligible` flag.

`GET .../bills/selection` returns eligible invoice IDs across all filtered
pages, up to 3,000 per selection. `POST .../bills/download` accepts an explicit
`invoiceIds` array and reapplies the requested filters and workspace before
rendering. The previous GET still downloads all eligible matches. Selected
exports report excluded IDs as a count only. Bulk exports recheck rendered
invoices before sending the file. No migration or mobile build is required.

**Office Product Sales reconciliation (15 December 2026, local).**
`totals.reconciliation` version 2 on the existing office Product Sales
endpoint selects orders by placement in India time and reconstructs their
delivery, cancellation, item changes and payment verification at the end
of that period (up to the current instant). Verified receipts use the
actual receipt date and verification state at that cutoff. Incentive
backdating does not alter this snapshot. Earlier dues are gross verified
receipts from older, linked orders in the same scope. The shared sales
tables, trends, Agent App figures and incentive rules retain their current
reporting basis.

The cards use saved order totals after discounts, allocated by line value
for product filtering, and settlement in integer paise. Recorded credits
reduce net order value. Cash/online refunds are reported separately from
adjustments that only reduce amounts owed. Undelivered advances reduce
the pending-delivery balance. Goods refused at handover are excluded
from delivered quantities and unpaid, uncredited amounts stay visible
as returns awaiting financial review. Completed office-review returns
without a recorded credit do not reduce the financial balance. Legacy
terminal orders missing event dates use the order update or placement
date and show an approximation notice. No data migration or mobile build
is needed for this phase. Release the backend and shared office frontend.

**Team Catalogue (14 December 2026, local).** `GET /api/warehouses/:warehouseId/catalogue`
shows current pack sizes, rates and stock for one team. The dashboard and
Rates section link to it. It shares the existing `canManageTeamRates` grant
and team scope. The optional `agentId` applies only to the team's active
agents. The read uses shared checkout pricing and team stock, and shows the
base, team or Agent rate per store type. The selected store's location rate
can still apply at checkout when there is no applicable team/Agent override.
The response is searchable and paged and marks globally blocked variants,
store-type blocks and stock/minimum restrictions.

The page reads again after navigation, on focus and every 30 seconds while
visible. Rates are stored and entered per order unit, so chain overrides
are per chain. The catalogue may also show their per-packet equivalent.
No saved rates or historical transactions are converted. No database
migration or mobile release is required for this phase. Release the backend
and shared Admin/Employee frontend together.

**Product pack sizes and availability (14 December 2026, local).** Product
Creation can save the first size and additional sizes in one transaction.
Edit Product can add sizes to an existing SKU, edit sibling sizes and
block or unblock a size. Grouped products share a catalogue group ID and
classification. Each size retains an independent Product ID, unique SKU,
unit, price tiers, minimums, Main and warehouse stock, and team/location
rate overrides. Size photos start shared and can be replaced per SKU.
Photo cleanup checks for other product references before destroying an
old asset. Grouped sizes use an availability block in place of deletion.

`POST /products/create` accepts an optional `variants` multipart field.
`POST /products/:productId/variants` adds sizes to an existing SKU and
`PATCH /products/:productId/variant-availability` audits each block or
unblock. Both require the existing product-management grant. Team rates
can be maintained per SKU while a size is blocked. The block hides that
SKU from public and Agent catalogues and office preview, and prevents new
reservations, payment preflight and PLACED edits that keep the size.
Existing orders can still be confirmed or delivered using their snapshots.
Sales and invoices use the saved order-line values.

The group fields and unique group-size index are additive. Existing SKUs
need no data migration. Install and verify the index if automatic index
creation is disabled. Release the backend before the shared office web
build. The Agent update uses stable group IDs in size selectors. Earlier
mobile builds keep their existing name/category grouping while checkout
enforces variant blocks server-side.

**Team target achievement (14 December 2026, local).** Teams > Targets
keeps the existing Sales Target, Units ordered, Verified payment count and
Stores registered types. The existing team targets API returns per-Agent
achievement, remaining goal, percentage and combined totals. Combined
achievement credits each Agent up to their goal so one Agent's excess
does not hide another's shortfall. Closed sales goals use their original
receipt window and the existing verified-collection, team, month and
return rules. The optional `page` parameter pages the office list.

The existing team grant and scoped, revision-checked edit/delete endpoints
still govern writes. Editing an active goal recalculates the display
against existing activity. For zero-reward team goals the Agent endpoint
also reports completion against the current goal, retaining saved
completion history and incentive records. Deletion is confirmed and
audited and hides the target. No migration or mobile build is required.

**Team filters and member monitoring (14 December 2026, local).** Team
reports use current roster choices. Sales ownership is the order's Agent,
delivery workload uses the saved Delivery Partner, and staff and stock are
current snapshots. Team dashboard, orders, bills, stores, cash verification,
deliveries, targets and delivery codes accept the relevant agent, partner
and India-date filters. Sales retains its existing multi-Agent filter.
Orders use placement dates, bills invoice dates, stores registration dates,
cash collection dates, deliveries assignment dates and targets window
overlap. Bulk confirmations and downloads share the list predicates.

Team settings have opt-in grants for Delivery Codes (view, bulk reveal and
unmasked export) and Agent duty locations. The Team Member Locations route
returns one retained reading per currently assigned Agent from a shift
belonging to that same team. It distinguishes fresh on-duty fixes from
last-known fixes. Delivery partners now have their own opt-in tracking grant.

**Team mapping, employee viewing and delivery duty (20 December 2026, local).**
Team workspaces reuse GET/PUT/DELETE dispatch-mappings with order-view and
delivery-assignment grants. Mappings store the workspace, with absent or null
meaning Main. Confirmation checks the current rule inside the transaction and
keeps existing assignments. Moving an agent or moving a team partner out of a
team disables the old rule. Main can still map a direct agent to a team partner.
The mapping form sends expectedUpdatedAt (null for a new rule). A stale
save returns 409. Older clients may omit this field. Team mapping lists
omit partners who have left that team.

Main office employees with canViewTeamDetails can view all team summaries
(GET /api/warehouses/teams?summary=1) and open a team's operational records
read-only, including its bills and reports. This does not grant cash approval,
delivery codes, location, earlier member history, or team management. Existing
leader and named warehouse scopes take precedence. Team viewers receive
summary metadata without private employee IDs or team permission settings.
With the additional canOperateTeamOrders grant, Main office viewers can use
their individually granted confirmation, cancellation, dispatch and delivery
code actions in team workspaces. Removing canViewTeamDetails also clears the
extra grant. Neither grants earlier member history or team settings access.

Delivery App /delivery-partner/duty mirrors Agent status, start, locations, end
and history. Duty and login rows use a server-derived DP: prefix plus partner ID
in the existing agentId key. No migration. Main and warehouse delivery-duty
reports require canViewDeliveryAttendance, with canTrackDeliveryLocations for
GPS and track reads. Team settings grant delivery attendance and member GPS
separately. Activity counts completed deliveries and verified collections in the
shift and saved workspace. Agent duty settings and retention also apply here.
Movement history requires current active membership in scope. Location
upload responses include open so a closed shift stops Delivery tracking.
A workspace transfer requires ending the old shift before clocking in
again. The old shift cannot receive a new clock-out fix after transfer.
Release backend and office UI before a native Delivery App build. No Agent
build is needed for these changes.

**Team Leader sign-in and navigation (14 December 2026, local).** Employee
sign-in now returns the active `teamWorkspaceId` for its landing route. It
is a navigation hint. Employee profile, assigned teams and the selected
team scope still control what the account can open. Employee deep links
on the public site or Admin host move to the Employee Portal before account
storage is read or written. Refresh uses the existing Employee session and
the team and section in the URL. Team Leaders use the shared office sidebar
with their authorized teams and sections, and the mobile drawer. Their
team list contains only active assignments. The existing one-team-per-leader
assignment rule and backend permissions still apply. Release requires the
backend and shared office web build.

**Team allocation and search filters (14 December 2026, local).** Orders and
collections are attributed to the sales Agent, and an office Employee is the
Team Leader. Team assignment keeps the original order workspace and audit
records. In Team Product Sales, `view=MEMBER_HISTORY` reports the current
Agent roster's dated sales from Main Operations and teams. This report requires
both team reporting and earlier-order access. It uses original orders and
their linked payment and return records, so roster moves need no copies or
backfill. Named warehouses, unlinked payments and unrelated members are
excluded. The default Team transactions report and its financial calculations
remain based on the stored order workspace.

Team Leader search and agent filters use the current roster in Product Sales,
Orders, Earlier orders, Bills, Stores and Cash Verification, including relevant
filtered exports and bulk previews. Historical team records still display their
original attribution. Delivery partner assignment and member results already
query only the selected team. Admin's existing transaction search remains
available. Release needs the backend and shared office web build.

**Employee management and Team Leader permissions (14 December 2026, local).**
Admin can set a new employee password at `POST /employee/:employeeId/reset-password`.
The reset hashes the password, audits the action without credential data and
invalidates old sessions immediately using the employee's session version.
`GET /employee/all?status=ALL|ACTIVE|INACTIVE` powers the directory filters.
Its default stays active-only for older callers. The existing DELETE route
deactivates, and `POST /employee/:employeeId/reactivate` restores sign-in.
Both operations keep the employee ID, saved permissions, assignments and
history, and require a fresh session.

Team settings store explicit Team Leader grants on that team. Existing teams
without grants use their established defaults, with read-only access to their
own roster. Main employee permissions remain separate while leading a team.
The scoped staff endpoint accepts only assigned staff reads for Team Leaders.
Earlier-order access has a distinct grant covering current members' earlier
records, including records from previous teams. Protected team writes recheck
the necessary grant inside their transaction. No backfill or mobile build is
required. Release the backend and office web build together.

**Product Sales agent filters and team targets (14 December 2026, local).** Office Product Sales
accepts `agentIds=A,B` in addition to `agentId=A`. The combined report applies
the selection to orders, collections, quantities, trends and exports within the
authorized Main or team/warehouse workspace. Agent choices are scoped to that
workspace and supplemented by historical agents in report rows.

Team Leaders and Admins can create a rupee-denominated Sales target per agent
in Teams > Targets. Progress is calculated from verified eligible collections
on orders placed within the target window and saved to that team, using the
existing sales-target month and return rules. The goals carry no incentives.
Scoped target PATCH changes the name or goal while active, and DELETE closes
and hides the target while keeping its stored history and audit. Standard
office target endpoints remain scoped to non-team targets. Updated Agent Apps
opt in with `includeTeamSales=true` on the existing today-target API. Legacy
clients retain their supported target types. No historical migration is needed.

**Teams and Team Leaders (12 December 2026, local).** Admin manages teams
under Teams. Each team has one active Employee as its leader, a roster of
agents and delivery partners, a scoped dashboard, orders, bills, product
sales, stock, prices and targets. Team Leaders use team permissions in their
workspace. Their employee-wide permissions are retained on the employee
record and suspended while they lead a team. Only Admin can set the roster,
move stock or grant agent-cash verification. PIN-code assignments still
use the existing Admin workflow.

Teams reuse the existing warehouse ownership field and stock ledger with
distinct `TM-…` IDs. Ordinary warehouses retain their feature flags.
Admin transfers stock from Main; checkout and cancellation transact against
the saved workspace stock. Sales and cash reports default to Main and can
select a team. Main/Team roster changes take effect for new orders even when
staff have active orders or pending payments. Existing orders retain their
original stock, rates and reporting ownership. Already assigned partners
can finish deliveries, pickups and collections after a Main/Team move.
Sequential mobile cash and offline UPI receipts release the store lock before
replying, so the next instalment can begin as soon as the prior one succeeds.
Team Leaders can view their current members' earlier orders in a read-only
history and their managed stores under Stores. The team leaderboard ranks
current agents by non-cancelled order value and current delivery partners
by completed deliveries on team orders over the past 30 days. Team rates
apply per product and channel with priority individual agent, team, location
override, then catalogue defaults. Product channel blocks apply throughout.
Team targets use existing agent progress and carry no financial reward.
ZIP/PDF bill bundles skip cancelled orders while Main bill history is kept.

Team Leaders can dispatch to existing team delivery partners. Team checkout
checks the price shown in the cart and rechecks it before committing stock,
including during concurrent rate or product changes. Payment targets use
the original order's saved workspace even if the agent has since moved.

The new fields and indexes are additive. No historical migration or mobile
API shape change is required. Release requires the backend and office web
build. Test team stock allocation with isolated stock before assigning live
agents. Keep a team-aware backend if any team orders exist.

**Agent rates and coverage (10 December 2026, local).** Assign Location accepts an empty list to revoke a state. Agent catalogue prices follow active state assignments. Checkout checks configured coverage and territory rates again during reservation. Agents without any assignment records retain legacy checkout. Existing order reads and delivery use saved records.

**Integration review (Task 17, local, 4 December 2026).** Payment preflight now checks store-type blocking. Main cash verification, delivery alerts/returns and order-linked office events apply saved order scope. Active partner collections and delivery actions check warehouse eligibility. The [regression and release report](deploy/releases/2026-12-04-integration-review.md) records test evidence, release gates, backup rehearsal and rollback. Named warehouse checkout remains intentionally gated. No production changes.

**Office dashboard charts (Task 19, local).** Main Operations and warehouse
dashboards return a default 30-day order-value and recorded-payment series.
Their existing dashboard endpoints accept `chartRange` for a chart-only
response, with inclusive `from` and `to` India dates in custom mode
(up to 366 days). The presets cover the last 7/30 days, this month, the last
3/6 calendar months including the current month, and this year. Grouping
uses India calendar days, Monday-start weeks or months. Buckets preserve
zeros inside the selected dates, stop at the current instant, and identify
partial periods. Values sum `Order.totalAmount` and `Order.paidAmount`
for non-cancelled orders by placement date. Verified-collection KPIs keep
their existing verification date and financial-adjustment rules.

The dashboard scope is fixed by the authorized route and saved order
warehouse. Main excludes named warehouse orders and their linked
transactions. Unlinked payment issues remain visible for office follow-up.
Warehouse-specific responses still require the existing warehouse dashboard
grant. The existing summary structure remains available to older clients.
Release needs the backend and shared office frontend. No migration, mobile
build or new permission.
Verified with 171 backend tests, 19 office unit tests, 50 browser tests,
office lint and the SPA build. Browser previews cover the grouped layout in
desktop light mode and narrow mobile dark mode.

**Agent dashboard and catalogue (Task 20, local).** The existing protected
`GET /agent/dashboard` accepts optional `period=day|week|month`. Reports
cover seven India-time days, eight Monday-start weeks or six calendar months.
Order metrics follow placement date and saved order balances, with cancelled
orders excluded from amounts. The current bucket is marked partial. Return
requests use their own dates and are shown separately. Registered stores,
completed targets and ledger earnings retain their lifetime definitions.
Requests without a period retain the legacy response.

Production answered HTTP 200 on `/health` and 404 on the protected
`/products/agent/catalogue` path on 4 December 2026. Local integration
tests verify the mounted route and its active-Agent authorization. The
catalogue includes default selling prices from the checkout pricing rules.
The separate managed-store picker retains current store-type restrictions,
location prices, per-product minimums and available stock. No migration.
The production route needs a backend release. The dashboard and catalogue
UI changes also need a new Agent App build.
Verified all 170 backend tests, 79 Agent App tests and TypeScript checking.
An isolated Android preview exercised period changes, chart details, a
catalogue 404 followed by a successful retry, category and SKU search,
and cart retention while filtering in new and editable PLACED orders.

**Agent attendance and live tracking (Task 18, local).** Agent mobile has
one On Duty / Off Duty control. Clock-in requires permission and a recent
GPS fix with reported accuracy within 75 metres. A unique partial index
allows one open shift per agent, and uploads bind to the original device.
Clock-out stops native tracking locally; an encrypted queue can sync it
and in-shift GPS samples later. Android uses a user-initiated location
foreground service and a visible notification. A force-stop, permission
change or reboot may interrupt location reporting. The office labels stale
locations instead of estimating missing movement.

The shared office frontend adds Attendance & Live Tracking in Main and
named warehouse workspaces. Employee grants `canViewAgentAttendance` and
`canTrackAgentLocations` default off. Warehouse routes check both current
staff scope and the saved shift warehouse. CSV exports contain attendance
and activity counts; precise GPS remains behind the tracking grant. Daily
reports split closed shifts at India midnight and show actual orders
placed and verified collections. Successful opt-in Agent App sign-ins
record first/last login separately. There is no productive-hours formula
or store-visit inference.

New collections and indexes are additive. Raw GPS expires after 30 days
by default. `AGENT_DUTY_LOCATION_DAYS` (1–90) sets the retention limit on
reads and the expiry assigned at ingest. `AGENT_DUTY_SAMPLE_SECONDS`
(60–600, default 120) sets the sample interval, subject to OS scheduling.
The backend, shared office frontend and a new Agent native build are
required. Android tracking needs the generated location foreground-service
permissions and `RECEIVE_BOOT_COMPLETED` for Expo's persisted location jobs.
Existing Agent and Delivery web clients do not start tracking.

Local verification covered all 169 backend tests, 74 Agent App tests,
19 office unit tests and seven browser tests. On the connected Android
phone, an isolated package blocked denied permission, sent a GPS update
in the background, stopped its foreground service on offline clock-out
and synced the end when the fixture API returned. Full device reboot,
battery restriction and iOS checks remain for release-device testing.

**Delivery QR payment verification (Task 23, local).** Delivery QR collection
uses single-use, fixed-amount Razorpay UPI codes. The signed
`POST /webhooks/razorpay/delivery-qr` callback can finish recording a capture
with the phone offline. It requires a dedicated
`RAZORPAY_DELIVERY_QR_WEBHOOK_SECRET` and a Razorpay subscription to
`qr_code.credited`. Register that endpoint only after an approved backend
release. The callback and existing app verification use the same claim,
order and store locks. They refetch the stored QR and require an exact
captured INR UPI payment before updating the order, invoice and payment
history. Active-order QR creation follows the partner's warehouse; eligible
post-delivery receipts retain the original order warehouse. Main Payment
Info and Store Dues exclude named warehouse orders. Warehouse Bills and
dashboard use the saved order scope. The original agent retains sales and
target credit, and the delivery partner remains the collector. Cash and
manually recorded UPI still require office verification. No migration.
The configured Razorpay test credentials returned HTTP 500 on QR creation.
Tests used simulated gateway captures, including a restart on the connected
Android phone that cleared the saved QR and showed the updated balance.
Merchant destination, UPI scanning and bank settlement require an approved
provider-backed test.

**Sales delivery quantities (Task 16, local).** Product Sales and Agent
My Sales retain the sold and financial rules. Quantity comparisons use the
same non-cancelled orders placed during the selected India-time dates.
Successful delivery credits each order line once, less goods taken back at
handover. Completed post-delivery returns are separate and reduce only net
delivered. Gross delivery remains visible after a full financial return.
Breakdowns use the saved order UOM and chain sizes. Known chains can be
combined with packets in office summaries, while unrecorded chain sizes,
weight and volume stay separate. Product and agent views and CSV exports
display the breakdown. Main Operations and warehouse access use the saved
order warehouse. Named Product Sales requires the existing warehouse report
grant. Legacy unlinked payment behavior is retained in Main while warehouse
operations are disabled. No migration or writes to historical records.
Release needs the backend, shared office frontend and a new Agent App build.
Verified 165 backend tests, 23 relevant browser tests, 19 office unit tests,
72 Agent tests, office lint/build, Agent type checking and an Android
bundle export. Fixtures cover handover returns, later completed returns,
legacy whole-order returns, historical chain sizes and warehouse isolation.

**Delivery-code table and exports (Task 15, local).** Orders > Delivery codes
uses a paginated table in Main Operations and enabled warehouses. Codes stay
masked until an individual or confirmed bulk reveal. Bulk reveal and
unmasked export have separate employee permissions, both off by default.
Masked Excel and PDF exports use the existing order and code-view grants.
All actions share the scoped active-order and valid six-digit code rules.
Revealed codes live only in the view and reset on filters, warehouse,
session changes or refresh. Sensitive responses are sent directly with
no-store headers. Audit entries capture the actor, workspace, count and
export format where applicable. Bulk actions accept up to 2,500 matching
orders and reject a changed confirmed count. Release needs the backend and
shared office frontend. No data migration or mobile build.
Verified 163 backend tests, 19 frontend unit tests, 20 relevant browser
tests, office lint and the SPA build. Inspected the office table and a
three-page PDF. Export tests verify Excel text typing, formula safety,
Bengali text and six-digit codes with leading zeros. The PDF embeds
[Noto Sans Bengali](https://github.com/google/fonts/tree/bd8f81ddb5c74d5c8897b36ad88b440266245103/ofl/notosansbengali)
when needed.

**Delivery App store search (Task 14, local).** Deliveries, Returns and the
two store-related History tabs search their authorised lists on-device.
Search matches store and owner names, phone, address, pincode and order
number. Deliveries also offers a status filter alongside agent filters and
the existing sort options. The active orders and pickups endpoints use
the authenticated partner's current warehouse and the saved order scope.
Completed history remains authorised by its original delivery or pickup
assignment, including after a warehouse move. Live store contact details
are scoped to the current warehouse. History pickup rows receive optional
store details from authorised order snapshots. There is no new global
search route or data migration. Release needs the backend and an Android
Delivery App build.
Verified 161 backend tests, 33 Delivery App tests, TypeScript checking and a
release-mode Android export. Tested search, filters and nearest sorting,
opening an order, clearing search, and Returns and History on a connected
Android phone using sample data.

**Combined invoice exports (Task 13, local).** Main and Warehouse Bills
offer Combined PDF and ZIP downloads for all filtered results. The bulk
routes accept `format=pdf` or `format=zip` and default to ZIP. Each invoice
uses the same saved snapshots and renderer as its individual download. The
combined PDF copies complete pages. ZIP contains separate PDFs with unique
names. Both formats report actual included and skipped counts and include a
`skipped-invoices.txt` report when some invoices could not be prepared.
The PDF carries this report as an attachment. Exports require the existing
Bills permission in the selected workspace and an order link to verify each
invoice's scope. There are no invoice, counter or storage writes.
ZIP is prepared on private temporary disk space. The combined PDF caps
source PDFs at 32 MiB, and both formats bound preparation time. If a combined
PDF exceeds its size limit, use ZIP or narrower filters. Deploy the backend
and shared office frontend together. No migration or mobile build.
Verified with 160 backend tests, 19 frontend unit tests, 11 Bills and
Warehouse browser tests, office lint and a production-mode SPA build.
The four sample pages matched their individual PDFs pixel for pixel.

**Store phone on invoices (Task 12, local).** Newly issued invoices add a
Store Phone row under Buyer (Bill to) using `buyer.phone` from the order's
saved delivery address. The renderer omits missing or invalid numbers and
never reads the live store phone. A marker set at invoice creation keeps
legacy PDFs in their original layout, including if the stored file needs
recovery. Individual downloads and Bills ZIP exports use the same renderer.
Only the backend needs to be deployed. No data backfill, API contract,
permission or client changes are required.
Verified all 160 backend tests and visually inspected single-page and
multi-page invoice PDFs. Tests cover individual and ZIP downloads, legacy
invoices, invalid numbers and store phone changes after issue.

**Bulk order confirmation (Task 11, local).** All Orders and Warehouse
Orders let permitted staff select PLACED orders individually or select all
filtered matches and exclude orders across pages. A batch preview freezes
up to 5,000 eligible orders and shows the total value. A shared confirmation
service retains the normal inventory, invoice, assignment and notification
flows. For bulk, the per-order ledger success commits in the same transaction
as the order and invoice. The panel advances one order per request and can
resume the latest interrupted batch in the same browser tab. Results show
confirmed, skipped and failed orders with reasons. Office permissions and
warehouse scope are checked on each advance. Existing warehouse readiness
gates are intact. Release needs the backend and shared office frontend with
no data backfill or mobile release.
Verified 159 backend tests, 31 browser tests, office lint and the office
build. The fixtures cover the 25-to-22 filtered selection, repeated
requests, warehouse permission revocation, an isolated invoice failure and
resuming an interrupted batch after a browser reload.

**Nearest delivery planning (Task 10, local).** The Main Orders workspace
adds a nearest-store view alongside the date list. It accepts an office
starting point and preserves the existing order filters. Warehouse Orders
uses the warehouse's saved coordinates and the existing warehouse grants.
The API groups and sorts stores before paginating, using only eligible
saved GPS in the workspace. Orders at a transferred store can remain in
the original warehouse while its new location stays outside that scope.
Missing GPS is listed separately. The Delivery App sorts assigned orders
from a one-time local GPS reading or an assigned store, and can suggest a
sequence on the existing map. Applying a suggestion is optional. Distances
are straight-line estimates and the existing map provides road directions.
No business writes, data migration or paid routing service. Release needs
the backend, shared office frontend and a new Delivery App build. Warehouse
planning follows the existing Task 9 feature gate.
Verified with 157 backend tests, a focused rerun of the final nearest-store
query, 21 browser tests, 30 Delivery App tests, office lint/build, Delivery
type checking and a local Android export. Device GPS was simulated.

**Warehouse Management (Task 9, local foundation).** The new warehouse
directory, independent employee permissions and staff assignments share a
warehouse workspace with scoped stores, order reads, bills, dashboard and
inventory. Main available stock remains on Product. Warehouse stock starts
at zero and movement confirmation writes the balance and audit together.
Both warehouse feature flags default to off. Named warehouse checkout is
blocked pending complete lifecycle scoping. See the
[warehouse implementation and migration plan](BackEnd/docs/WAREHOUSE_IMPLEMENTATION_PLAN.md)
for verified scope, remaining modules and rollout gates. No production
deployment or data movement has been performed.

**Store Management (Task 8, local).** Admin and permitted employees can
find Stores under Operations. The directory filters by location, type,
creator, current assignment, status and pending requests. Direct edits share
the existing detail rules and record before/after values in AdminAudit.
Changes advance the store details version, so pending Agent requests that
predate an edit can only be rejected. The office may enter GPS coordinates
manually within the existing bounds. The new permissions cover viewing,
editing details, changing type and transfer. Existing request review permission
covers the Requests view. The legacy Agent transfer workflow shares the
Transfer Stores permission, destination coverage checks and signed preview
logic. Transfers retain the existing 1,000-store limit and registration and
transaction attribution. Store-type changes apply to future orders. A draft
reprices on save only after Agent approval of the current type and total.
Existing due dates and credit policy remain attached to the original order.
Release backend first, then the shared office panel and an Agent build for
draft price review. No migration is required.

**Aggregate order minimum (Task 7, local).** Catalog → Order Minimum offers
a common count or four store-type counts. Admin and employees with
`canManageOrderMinimum` can change it. It starts disabled with zero values,
and updates write before/after settings and actor into AdminAudit in the
same transaction. Agents see the selected store's threshold and live cart
progress when placing or editing an order. Packet lines count one per unit,
Chain lines use the saved pack size, and other units contribute zero. The
backend checks the rule alongside product minima in checkout, compatible
online-payment preflight, and draft edits. Confirmation and replay of an
already placed order continue to use that order. Deploy backend before
office frontend and release a new Agent build for progress indicators.

**Packet-to-Chain conversion (Task 6, local).** In Edit Product, select Chain
for a Packet SKU to review stock, price and minimum conversions. Stock must
divide exactly. Rates convert in paise using the saved per-packet amounts.
Minimums round up to whole chains and the preview shows the packet equivalent
for confirmation. Commit verifies the preview against live data and writes the
product, territory rates and AdminAudit record in one transaction. Unfinished
orders and pending returns block conversion. Cancellation now commits the
stock release with its order status, and stale packet carts are refused.
Historical records keep their snapshots. Product Sales shows separate unit
quantities for a SKU that sold in packets and chains in the same reporting
period. Old test-agent stock restore is blocked for converted SKUs, so office
staff can reconcile goods in current units. Deploy the backend before the
office frontend. Existing Agent clients already support Chain SKUs.

**Agent order product search (Task 5, local).** The new-order picker and
eligible PLACED-order editor share category filters and indexed product
search. Store-catalogue reads include SKU and edit options include SKU,
variant title and category. Search and category selection only affect
visible rows. The cart and draft save still use product IDs and all selected
quantities. Product availability, price and order validation remain enforced
by the existing backend. The release needs the backend and a new Agent build
for full SKU and draft category search. No migration is required.

**Catalogue Preview (Task 4, local).** Both office panels have Catalog →
Catalogue Preview. Admin has access automatically. The independent employee
permission `canViewCatalogue` defaults to false and can be granted under
Employee → Manage permissions → Catalog. The read-only preview shares the
Agent store catalogue's active, blocked-type, stock and effective-minimum
checks. Each card displays prices, minimums and availability for all four
store types. The preview includes products eligible for at least one type.
Prices use the backend's default store tiers and existing discount/base
fallback, without an agent or location override. Stock and order quantities
for Chain SKUs are measured in chains. No stored records need migrating.
Release the backend and shared office frontend together or backend first.

**Store-type availability (Task 3, local).** Admin and employees with
`canManageProducts` can block or unblock any combination under Product
Creation or Edit Product → Role-Based Pricing → Store-type availability.
Store catalogues and new orders use the managed store's saved type. The
draft editor now lists blocked order lines separately and requires removal
before saving. The order-edit API rejects any submitted restricted line,
including a retained or reduced reservation. A successful edit returns the
removed quantity to stock once. Changing a restriction alone leaves orders,
invoices, payments and stock intact. No migration or backfill is required.

**Product categories (Task 2, local):** Product classification keeps the
existing `Product.category` string. Blended Spices, Whole Spices and Dry Fruits
are available immediately. Admin can add more from Product Creation or Edit;
custom names are stored in `productcategories` with a unique normalized key.
No migration, backfill, or replacement of existing labels is needed. Admin and
employees with `canManageProducts` list and assign categories. New and changed
values must come from the category list. An unchanged legacy label or omitted
field can still be saved. The read-only Agent catalogue now includes SKU for
search and displays filters for the defaults and categories represented by
visible products. All Products includes uncategorized records. Existing store
catalogue clients get an empty category string for legacy records without a
value; availability, tier prices, minimum quantities and order handling are
unchanged. Deploy backend before the Admin/Employee panel and release an Agent
build to expose its filters. No deployment or publication performed.
Validation: 147 backend tests, 67 Agent tests, 28 Admin/Employee browser tests,
Agent TypeScript, and Admin lint/build passed. The Pixel emulator verified the
category chips and combined category/SKU search with synthetic products.

**Agent Catalogue route fix (Task 1, local):** A read-only production probe
returned HTTP 404 `Route not found` for `GET /products/agent/catalogue` while the
existing `/products/public/allProduct` endpoint returned 200. The Agent Home
link, authenticated Expo Router screen, and production API host agree. The
protected endpoint already existed in the local product router/controller and
was excluded from the recorded chain-size release. Reuse that endpoint under
`protect` and `isAgent`. The app now distinguishes a missing endpoint, invalid
response and valid empty catalogue, supports retry, and retains previously
loaded results during refresh failures. It does not substitute another feed.
The read-only route needs no database migration. Release its route and handler
without bundling pending product-write, store, order or other features. Older
clients keep their existing public/store catalogue paths. An installed client
already requesting this endpoint will need only the backend release for data;
the app update is needed for the improved error/retry UI or if the installed
version has no Catalogue screen. No deployment or mobile publication was made.
Validation: 146 backend tests, 66 Agent tests, TypeScript and Android export
passed. The Pixel emulator with a synthetic API verified Home → Catalogue →
Back, HTTP 404 recovery via retry, product images and category rates/minima,
keeping loaded items after an HTTP 500 refresh, and the valid empty state.

**30 November 2026 rollback:** The owner cancelled the 28 November feature
request. Removed its local Agent category filters, Admin catalogue preview and
invoice phone rendering changes. Warehouse, aggregate minimum, direct office
store editing and Packet-to-Chain conversion were not implemented. This request
is cancelled rather than pending clarification. Earlier local work and deployed
chain-size release 8017a34 remain in place. The reverted changes had never been
pushed or deployed, so production needs no rollback.

**Editable chain size (deployed 26 November 2026, commit 8017a34):** All Products > Edit >
Classification now provides a numeric Packets per chain field for existing
Chain products. Product updates accept a changed positive integer size with
`previousPacketsPerChain` as a stale-form check. Changes are transactional and
refused while any non-delivered/non-cancelled order references the product.
Ordinary product edits keep their existing path. Checkout rechecks the saved
chain-size snapshot inside stock reservation, preventing a concurrent size edit
from committing an order with the old packing. Closed order/invoice snapshots
are not rewritten. Stock and minimums remain counts of chains; Admin must check
physical packing. Per-chain input prices stay unchanged unless edited; per-packet
input prices are submitted against the new size and converted once by the server.
The subsequent Task 6 adds guarded Packet-to-Chain conversion. Other
conversions still require a separate SKU. Existing clients'
request formats remain supported. Released to the Admin website and backend. The isolated release passed
142 backend tests and three browser checks. Live verification matched all 197 API
files and 222 website files and confirmed database and portal availability. Regression coverage: backend chain-size/checkout tests and
`FrontEnd/tests/browser/chain-size.spec.mjs`. Validation: all 145 backend tests,
9 targeted Admin browser tests, Admin lint and SPA build passed. Browser checks
also exposed and fixed narrow-screen edit-footer overflow; desktop layout stays
the same. No production data was changed.

**Incentive ranking and store-filter follow-up (26 November 2026, local):**
Incentive rankings now require a positive rounded earned amount; zero/nonpositive
amounts have `rank: null` and no medal. Positive equal amounts share competition
rank (1, 1, 3); Agent ID stabilizes display order within ties without changing
their rank. The endpoint's incentive `data` contains only earners; `totalAgents`
still counts all eligible agents, `rankedAgents` counts positive earners, and
`myStanding` retains the unranked agent. `nextAbove` skips equal earners and
identifies the nearest strictly higher earnings group. The underlying cached
snapshot retains zero earners so SALES mode still includes all agents. SALES
ranking and earnings calculation/date period are unchanged. Agent incentive
view uses a ranked list and explicit unranked/empty states instead of an
arbitrary three-person podium; Home uses the same qualification rule.
Store-type chips wrap so HoReCa is visible without horizontal scrolling.
Other segmented controls retain scrolling with padding inside the scrollable
content, avoiding clipped trailing chips. Store searches reuse normalized
strings/road keys and unchanged cards are memoized; no timing improvement is
claimed without device measurements. Prior local catalogue/restriction work
is preserved. This follow-up requires backend and Agent releases; it is not
deployed. Physical-device layout/performance checks have not been performed.

**Road filter, Agent catalogue and product restrictions (26 November 2026,
local only):** Agent My Stores adds a searchable road/area selector from the
agent's existing stores, combined with text/type filters. Whitespace/case
variants group together; different cities/states remain separate. Registration
already has assigned state/city/pincode choices; it now also suggests existing
roads in the selected city, with manual entry retained. No address/GPS rules
were relaxed. Agent Home opens a dedicated authenticated product catalogue
with images, all four default category prices/effective minimums, stock and
blocked-category indicators. The earlier local comparison inside the ordering
product modal is removed; checkout still uses the chosen store's location price.
Admin Product Creation and All Products > Edit > Role-Based Pricing add
store-type blocking. Missing `blockedStoreTypes` means unrestricted for existing
products; omission on edits preserves restrictions and `[]` clears them.
Only Admin/product-authorized employees may set restrictions. Store catalogues,
order placement, transactional stock reservation and draft edits enforce them.
Existing orders/payments/invoices are untouched. Task 3 supersedes the
original draft exception and requires blocked lines to be removed. No deployment
was requested for this change. [Details and tests](BackEnd/docs/CATALOGUE_AND_ROAD_FILTERS_2026-11-26.md).

**Leaderboard correction (25 November 2026):** `d0996d2` pushed; backend deployed
and verified on the VPS. Agent mobile source now
switches between incentive earned and product sales over the existing rolling
30-day period. Earned amounts come from completed `EARNING` ledger entries
(including monthly incentives), at credit time; payouts and pending earnings
are excluded. Product sales use non-cancelled order value by placement time,
including unpaid orders. This is booked value, not verified collections or
net revenue after refunds. Informational collections use the existing verified
collection rules. Active approved agents are ranked by the selected amount,
rounded to paise, then Agent ID for stable ties. The API keeps its `data` array
and adds metric, period, total eligible agents, personal standing and the agent
immediately above, so positions below the top ten remain visible. Mobile reads
share one 30-second period snapshot across both metrics; personalized results
are assembled per authenticated request and use `Cache-Control: no-store`.
Date-only API filters use Indian calendar boundaries; timestamps stay exact.
See `BackEnd/tests/leaderboard.test.js` and
`agent-app/tests/leaderboard.test.cjs`. A new Agent mobile release is still
required for the selector; no incentive-earning rules changed.
Validation: 140 backend tests, 58 Agent tests, Agent TypeScript check and Android
production bundle export passed. Component tests exercise both ranking modes,
personal ranks below tenth place and loading/error states. The exact selectively
staged Agent source also passed TypeScript and its three leaderboard tests;
the exact backend passed all seven focused database tests. Read-only live-data
checks matched both rankings to independent totals for 12 eligible agents.
All 197 deployed backend files matched; API/database health, unauthorized
request rejection and Admin availability passed. Settings and the unrelated HR
process were unchanged. No real-device check was performed. One existing product
preview test mock was updated for its already-added pricing/quantity helpers.
That unrelated mobile test adjustment remains local alongside the other pending
mobile work. [Deployment and rollback](deploy/releases/2026-11-25-leaderboard.md).

**Production Admin/backend release (25 November 2026):** application `8ae7193`
pushed and deployed. Paginated/searchable delivery mappings, blocked-agent
mapping enforcement, bounded catalogue images, zero-discount display correction
and Chain packet specifications are live. This release also deploys the pending
compatible backend/Chain work described below, including category-minimum API
data and mobile session/payment safeguards. Earlier local-only descriptions
remain historical; mobile UI source/builds are still separate and pending.
184 browser, 136 backend and 19 frontend unit tests passed, as did lint/build
and zero-advisory dependency audits. All deployed hashes, health/configuration
and read-only office smoke checks passed; no business record was changed for
verification. [Review and measurements](BackEnd/docs/ADMIN_REVIEW_2026-11-25.md).
[Release evidence and rollback](deploy/releases/2026-11-25-admin-review.md).

**Agent category comparison (25 November 2026, local):** Agent mobile product
details now compare Retailer, Wholesaler, Distributor and HoReCa prices and
minimum order quantities. The managed-store catalogue adds
`minimumOrderQuantities`, calculated using each category's effective minimum
before replacing the legacy `minOrderQty` with the selected store minimum.
Location prices and the existing price fallback apply to the comparison;
checkout continues using only the store's assigned category. Older APIs show
unavailable comparison minimums rather than guessing. Chain setup already
exists under Admin Product Creation → Classification → Chain → Packets per
chain; this request does not duplicate it. Backend rollout and a new Agent
build are required for the comparison. Focused validation is recorded in
the store/Chain workflow notes linked below.

**Production Admin tuning and access review (23 November):** deployed
`ac78bac` to the VPS. Dispatch reads now restrict identity and banking fields,
Bills uses one aggregation for ordinary pages, and Store Dues pages payment
history in MongoDB. Employee logout and stale-session protection, Store Details
fixes, and archived-store restoration are live. The exact candidate passed 181
browser tests and 125 backend tests. Chain pricing and the mobile work are still
local. [Release checks and rollback](deploy/releases/2026-11-23-admin-tuning.md).

**Admin and Employee Panel follow-up (23 November, local):** Employee sessions
now revoke their bearer token at logout, and delayed replies cannot clear a
replacement session or another panel's sign-in. Store Details conceals prior
delivery codes as reports change, and Store Dues recovers when a settlement
empties the current page. Employee sections load on demand.
[Review, measurements and rollout notes](BackEnd/docs/ADMIN_PRODUCTION_FOLLOW_UP_2026-11-23.md).

**Agent App production follow-up (23 November, local):** Agent sessions now
revoke individually on logout. Cash and zero-advance checkouts persist across
restarts and replay only the same order. Agent due QRs are recoverable and
reserve the outstanding balance across collectors until gateway reconciliation.
Payment confirmation requires captured INR funds. Product-ID validation at
checkout is batched and ambiguous registration replies use a scoped search.
Read the [Agent production follow-up](agent-app/docs/AGENT_PRODUCTION_FOLLOW_UP_2026-11-23.md).
The production API and installed mobile apps still need a release.

**Delivery App production review (23 November, local):** per-device logout
revocation, minimized mobile profiles, and single-order/pickup lookups on
the existing routes. An unresolved Delivery QR now blocks new offline
receipts, and abandoned codes are released only after gateway reconciliation.
The app checks recovered codes before displaying them and stops QR polling in
the background. TypeScript, Android Hermes export and regression results are
recorded in the [Delivery production review](delivery-app/docs/DELIVERY_PRODUCTION_REVIEW_2026-11-23.md).
The production API and installed apps still need a release.

**Store restoration, Chain products and delivery planning (23 November, local):**
Admin exposes the existing cancelled test-store cleanup directly and can restore
archived stores through the existing management permissions. Chain products
store inventory and order values per chain with a packet count and selectable
quote basis. Delivery mobile adds multi-agent pending-order filters, remaining
quantities by variant and a whole-order return action with office review.
[Workflow and rollout notes](BackEnd/docs/STORE_CHAIN_DELIVERY_WORKFLOWS_2026-11-23.md).

**Agent mobile production-readiness review (22 November, local):** added
compatible compact views for order lists, profile and unread notifications, a
lookup for the latest return on one order, and a shared 30-second mobile
leaderboard result. Hardened Agent password writes and fixed mobile session and
payment lifecycle issues. The Agent review documents synthetic measurements,
dependency advisories and remaining rollout limits.
[Agent review and verification](agent-app/docs/AGENT_PRODUCTION_REVIEW_2026-11-22.md).
The backend changes and new Agent build have yet to be released.

**Production office dues / Admin security release (18 November):** application
`1797cc3` pushed; backend and Admin website deployed and verified. Store dues and
office receipt/approval are live. Patched Mongoose 9.11.4, stale Employee-session
response handling and new-employee password-byte validation. Backend 121/121,
browser 176/176, units 16/16, candidate browser 21/21 and lint/build pass. All
190 API / 220 website files match; health, backups and unchanged configuration
verified. HR unchanged. No live business mutation was used for smoke. Runtime
audits are zero; unpatched build tooling and legacy identity-storage privacy
remain documented. Mobile source is pushed (Agent 45/45, Delivery 24/24 and
typechecks pass), but both apps still require separate builds. Read
[release evidence and rollback](deploy/releases/2026-11-18-office-dues-admin.md).
Earlier local/preparation entries below describe their original implementation
stage; this release establishes the live backend/website status.

**Admin release review (18 November, preparing):** fixed stale Employee 401
responses invalidating newer sessions and rejected newly created employee
passwords exceeding bcrypt's 72-byte limit. Patched Mongoose 9.11.1 → 9.11.4 and
removed an unused Tailwind/Vite plugin. Backend 121/121, full browser 176/176,
frontend units 16/16,
Agent 45/45 and Delivery 24/24/typechecks pass. Runtime dependency audits are
zero; the unpatched build-only Picomatch chain and legacy public identity-file
migration remain explicitly documented. Read [review and scope](BackEnd/docs/ADMIN_RELEASE_REVIEW_2026-11-18.md).
Deployment/live verification is not established by this preparation entry.

**Store dues / office receipts (18 November, local only):** Cash Verification
now has Store dues with paged store balances, outstanding orders and receipt
history. Admin/employees with existing `canVerifyPayments` can record a partial
or full office Cash/UPI/bank receipt, then approve it through existing verification.
Server-derived office collectors preserve original sales-agent attribution,
transaction/lock safety and retry references. No grants/backfill/mobile changes.
Backend 120/120, full Admin/Employee browser 175/175, final focused browser 14/14,
frontend units 13/13 and lint/build pass.
Read [workflow, accounting, APIs and validation](BackEnd/docs/OFFICE_STORE_DUES_2026-11-18.md).
Inventory now 191 endpoints. Not pushed/deployed; earlier local work below remains
pending too.

**Delivery runtime/registration review (7 November, local only):** made hidden
screen reads focus-aware, removed active-detail history downloads, bounded list
and photo work, added response/render/map recovery and durable item-return retry
storage. Lost QR creation reconciles recovery before another collection. Delivery
registration now has searchable offline State suggestions with custom entry;
city/pincode remain editable. API/business rules and Delivery Web unchanged.
Delivery 24/24 regressions, typecheck and Android JS/Hermes export pass; emulator
checks used 103 active/501 delivered orders and synthetic collections. Read
[findings, measurements and rollout](delivery-app/docs/DELIVERY_RUNTIME_REVIEW_2026-11-07.md).
Not pushed/deployed; a new Delivery build is required. Earlier local Agent/backend
work below remains pending too.

**Agent registration dropdowns (6 November, local only):** Create Store now uses
searchable assigned State/Pincode choices, optional/custom City suggestions and
unambiguous defaults without overwriting drafts. Added Agent-only own-coverage
read `/agent/store/my-coverage`; office permissions and registration/GPS rules
remain intact. Older-backend/network failure keeps manual entry. Backend
115/115, mobile 56/56, Agent typecheck/export and Android choice/keyboard checks
pass. Inventory now 187 endpoints. Read [behavior, privacy and rollout](BackEnd/docs/STORE_REGISTRATION_CHOICES_2026-11-06.md).
Not pushed/deployed; deploy backend then rebuild Agent. Earlier local Agent
runtime fixes below remain pending too.

**Agent runtime/performance review (6 November, local only):** reduced hidden
screen query work and redundant Payments history downloads, propagated read
cancellation, bounded list/image work, added malformed-response guards and
manual render/map recovery. Existing financial rules and backend APIs are
unchanged. Mobile regressions 52/52, Agent typecheck and final Android JS/Hermes
export pass. Disposable emulator checks used 500 stores/605 initial orders and
verified placement/back navigation, hidden-query suppression, malformed overview
recovery and map/order navigation. No customer crash trace/device details were
available; no blanket crash-free claim. Read [scope, evidence and rollout](agent-app/docs/AGENT_RUNTIME_REVIEW_2026-11-06.md).
Not pushed/deployed; a new Agent build is required. Production remains the
verified release below.

**Production returns/advances and Agent release (6 November):** application
`73a7a61` pushed; backend and Admin website deployed and verified. Full backend
113/113, Admin/Employee browser 170/170, frontend units 13/13 and lint/build pass.
All 186 API and 220 website files match release hashes; health, read-only live
Admin checks, unchanged production configuration and backups verified. Added
only the partial unique return retry index after a duplicate audit; no business
record backfill. Office financial review remains intact. Agent/Delivery source
is pushed, but both mobile apps need new builds; no signed binaries or Play
Store release performed. See [release evidence and recovery](deploy/releases/2026-11-06-item-returns-agent.md).
The local-only entries below describe their earlier implementation stage.

**Second Agent mobile review (5 November, local only):** virtualized expanded
Payments orders and stabilized grouping, added focused/foreground deadline
refresh, and prevented invoice taps from also opening order details. Fixed
delayed QR session callbacks, paid-QR retry/reopen races, expired-code polling,
stale image sizing, initial-payment cart/advance snapshots and duplicate or
mismatched checkout messages. All mobile regressions (including `.test.cjs`)
41/41, Agent typecheck and Android JS/Hermes export pass. A synthetic 601-order
store rendered 7 order lines in its first expansion commit instead of 601;
development/emulator timing details and limitations are recorded in the
[second Agent review](agent-app/docs/AGENT_SECOND_REVIEW_2026-11-05.md).
No backend/API change, push or deployment in this pass. A new Agent build is
required; the earlier pending return/advance backend must deploy first.

**Agent mobile review (5 November, local only):** fixed a store-order-history
crash on invalid dates, replaced quadratic month grouping and cached search text
only while searching. Added durable per-Agent/order return retry recovery,
preserved unsaved draft quantities across background refreshes, combined legacy
duplicate product lines correctly, refreshed stock catalogues after placement
and guarded invoice downloads against rapid taps and session changes. Current
design and backend/API behavior remain unchanged by this follow-up. See
[Agent review, measurements and validation](agent-app/docs/AGENT_REVIEW_2026-11-05.md).
Combined mobile regressions 21/21, Agent typecheck/Android JS export and emulator
history, restart/retry and background-edit checks pass. Local grouping and
search CPU measurements improved on 10,000 synthetic orders; these are not
production timings or native frame-rate claims. No push/deployment performed.
The earlier item-return/backend changes below remain pending deployment.

**Item returns and optional advances (5 November, local only):** inspected the
existing Agent typed/full-balance collection and PLACED-order editing flows;
retained them. Added Agent item/quantity return requests after delivery and
assigned-partner item returns during OUT_FOR_DELIVERY, with immutable snapshots,
quantity reservations, replay protection and an office-review accounting policy.
The owner explicitly chose to keep financial adjustments under office review;
recording/receiving these returns does not change invoices, payments, balances,
stock or incentives automatically. Order advances now default to zero in Agent
mobile and the backend supports zero without creating a fake Payment record.
Agent Web and Delivery Web remain unchanged. Both mobile apps need new builds;
deploy the compatible backend first. Read
[implementation and validation](BackEnd/docs/ITEM_RETURNS_ADVANCES_2026-11-05.md).
Backend 113/113, mobile offline 15/15, frontend units 13/13 and focused browser
3/3 pass; Admin lint/build, both mobile typechecks/Android JS exports and native
emulator return/zero-advance flows pass against disposable data.
No push, deployment or production-data change has been performed for this work.

**Production employee/code release (2 November):** application `2c40b98` pushed
and backend/website deployed. Final recheck found no additional bug: backend
106/106, full browser suite 168/168, units 13/13 and lint/build pass. All 184 API
and 220 website files match the release; live read-only Admin/permission-editor/
active-code checks, health and backups verified. Grants/configuration unchanged;
new refund permission stays default OFF. No mobile rebuild required. See
[production evidence and recovery](deploy/releases/2026-11-02-permissions-delivery-codes.md).
Earlier local-only entries below describe their original review stage.

**Active delivery-code lookup (2 November, local only):** added Orders > Delivery
codes for Admin/permitted employees. Searches and pages active orders only;
codes are deliberately revealed through the existing audited mechanism, with a
fresh active-order check and both order/code permissions enforced by the API.
Existing detail/report reveals remain. Backend 106/106, frontend units 13/13,
affected browser checks 26/26, lint/build and phone/desktop visual checks pass.
Read [behavior, permissions and validation](BackEnd/docs/ACTIVE_DELIVERY_CODES_2026-11-02.md).
Not pushed/deployed; no mobile changes or AAB rebuild required.

**Employee access and stock correction (2 November, local only):** replaced
hard-coded Admin restrictions with employee permissions across shared business
workflows, retaining Admin-only employee administration. Added a separate
default-off refund/settlement permission with actor audit. Ordering catalogues
exclude unavailable inventory and Cash/QR/checkout validate stock before writes
or gateway initiation; transactional reservation stays intact. No mobile source
change or AAB rebuild required. Read
[permission mapping, compatibility and validation](BackEnd/docs/EMPLOYEE_ACCESS_STOCK_FIX_2026-11-02.md).
Backend 103/103, frontend units 13/13, lint/build and final affected browser
checks 24/24 pass. The broad 162-case run and corrected expectation are recorded
in the linked notes; desktop/phone dark-theme screenshots were inspected.
No push/deployment performed for these changes.

**Production QR/Bills release (final verification 2 November):** application
`b074409` pushed and backend/website deployed. File hashes, health and live
read-only Admin/Bills/collector checks pass. Physical-phone QR display,
hide/resume, simulated confirmation and duplicate-verification checks pass
against disposable data. No real payment or signed mobile release performed;
installed Delivery apps require a new build. See
[release evidence and recovery](deploy/releases/2026-11-02-delivery-qr-bills.md).
The preparation/local-only entries below record earlier stages.

**Delivery UPI QR (1 November, release preparation):** missing feature added to
Delivery mobile, backed by delivery-scoped create/recover/status/verify/close
endpoints. Captured UPI evidence, exact amount and owner checked; uses existing
payment/refund/idempotency rules and original-agent credit. See
[workflow, security, test and mobile-release limits](BackEnd/docs/DELIVERY_QR_RELEASE_2026-11-01.md).

**Bills and collector tabs (1 November, local only):** added role-scoped Cash
Verification tabs and permission-controlled Bills listing/details/individual PDFs/
filtered ZIPs. Reused existing Orders delivery-code reveal. Backend 94/94,
frontend units 13/13, lint/build and final affected browser checks 9/9 pass;
broad initial browser run and corrected findings are documented. See
[implementation, API/security rules and validation](BackEnd/docs/BILLS_COLLECTOR_TABS_2026-11-01.md).

**Production release (1 November):** application `abf72b3` pushed and backend/
website deployed; files, health and normal read-only Admin smoke verified.
Mobile source pushed, no mobile binaries published. Existing local-only entries
below describe their original review stage; see
[release evidence and rollback constraints](deploy/releases/2026-11-01-ecosystem-admin.md).

**Admin release recheck (1 November, local only):** reviewed all main Admin
sections and critical workflows; added same-page retry after a collection-history
read failure. No backend/API or production changes in this follow-up. See
[review scope and validation](FrontEnd/docs/admin-audit/ADMIN_RELEASE_RECHECK_2026-11-01.md).

**Leaderboard stability (1 November, local only):** reproduced ranking/medal
changes for equal earnings when MongoDB group results arrived in another order.
The shared Agent leaderboard now breaks earnings ties by agent ID before the
limit. Earnings rules, API shape and clients remain unchanged; see
[cause, regression coverage and scope](BackEnd/docs/LEADERBOARD_STABILITY_2026-11-01.md).
Full backend suite: 91/91 pass, including both new stability regressions.

**Admin Delivery tab overlap (1 November, local only):** contained Dispatch
store-photo stacking beneath sticky section tabs without changing layout or
backend behavior. Admin lint/build and 16 targeted browser checks pass; see the
[Admin audit continuation guide](FrontEnd/docs/admin-audit/README.md).

**Final Agent/Delivery phone QA (1 November, local only):** fixed Agent stale-401
handling, malformed-date crashes, blank/full-balance collection behavior and Cash
retry/lifecycle guards; clarified recorded-money and overlapping record labels.
Rechecked both apps against the actual backend with disposable accounts/data,
including draft edit → confirmation/invoice, Cash/UPI verification, original-
Agent credit, handover, return completion and map scope. Agent 13/13 and Delivery
9/9 regressions, both typechecks, Android JS exports and native config inspection
pass. No signed AAB/APK or production deployment was performed. The backend
release and signed-build camera/GPS checks remain prerequisites for rollout; see
[final QA evidence and precise release limits](BackEnd/docs/MOBILE_RELEASE_QA_2026-11-01.md).

**Delivery Partner Performance (1 November, local only):** corrected missing
legacy previous-partner history and collector totals coupled to assignments.
Added protected, paged per-partner orders/items, assignment details and links to
existing delivery trails/Dispatch, retaining separate employee permissions and
the current Admin design. No mobile/web-portal source changes or production
business writes. Backend 89/89, Admin browser 143/143, frontend units 13/13 and
lint/build pass; see
[report behavior, access rules and final browser validation](BackEnd/docs/DELIVERY_PERFORMANCE_REVIEW_2026-11-01.md).
No deployment has been performed.

**Delivery Mobile App review (1 November, local only):** explicit collection
amounts and safe retry recovery, collection-cache refresh, invalid-date handling,
session-response guards, active map planning/order links, photo controls, action
lifecycle guards and focused layout fixes. Backend behavior and web clients are
unchanged. Typecheck, 8/8 offline regressions and Android JS export pass; connected
phone checks used isolated synthetic business records. The resumed phone pass
verified History/collections, return completion, notification date handling,
profile/help navigation and chart-axis alignment. See the
[review and precise validation limits](delivery-app/docs/DELIVERY_UI_REVIEW_2026-11-01.md).
No production deployment or business writes were performed.

**Agent Stores/Admin request UI (1 November, local only):** reorganized mobile
store cards, highlighted existing map/correction actions, synchronized map/list
selection, improved correction-form validation, pending-history checks and draft
retry identifiers. Admin request review now has responsive comparisons, clearer
reason/action controls and guarded loading/submission. No backend API behavior
change. Agent Web/Delivery Web are unchanged. Read
[UI changes and connected-phone validation](FrontEnd/docs/admin-audit/STORE_UI_AGENT_ADMIN_2026-11-01.md).
Admin 136/136 browser checks, lint/build, Agent typecheck, validation tests and
Android JS export pass. The physical phone used Expo Go and isolated business
fixtures; no production app replacement or deployment was performed.

**Delivery-partner test cleanup (1 November, local only):** owner requested a
deletion option like test-agent cleanup and confirmed linked fake business records
must also be removed. Added Admin preview/execute under Delivery Partner → Partner
Approval → Delete test partner, recent receipts and retryable file deletion.
Only reviewed cancelled test history is eligible; shared partners, active work,
online payments and affected rewards/accounting block deletion. Stores, agents
and unrelated records remain. Assignment transactions serialize with cleanup
using a hidden partner activity counter. See
[scope, safety and validation](BackEnd/docs/DELIVERY_PARTNER_TEST_CLEANUP_2026-11-01.md).
Backend 87/87 and browser 132/132 pass, with Admin lint/build and offline import
checks passing. No production account has been deleted or deployment performed.

**Store Details/Admin follow-up (1 November, local only):** removed non-search
request delays, retained inert cards during filtering, fixed whitespace searches
stuck loading, reused date formatting, added bounded thumbnails with original
previews and restored report position after paging. Mobile Target tabs/Delivery
captions wrap. CSV formula guards and the frontend follow-redirects patch are
included. No backend behavior changes or deployment. See
[review, measurements and remaining security concerns](FrontEnd/docs/admin-audit/ADMIN_STORE_DETAILS_REVIEW_2026-11-01.md).
Local three-run medians improved report readiness 21% and paging 53%; not live
production measurements. Development-only minimatch alerts and the previously
documented private identity-file migration remain open.

**Admin smoothness/layout follow-up (1 November, local only):** bounded the Agent
Performance chart and Delivery Performance cards with existing pagination;
all-report totals, rankings, scales and collection history remain intact. Fixed
mobile payment captions/search and scoped report paging scroll below sticky tabs.
Existing lazy loading/paging/read cancellation remain. See
[measurements and validation](FrontEnd/docs/admin-audit/ADMIN_SMOOTHNESS_2026-11-01.md).
Large synthetic reports loaded 26%/19% faster in three-run local medians; these
are laboratory figures. Browser 125/125, units 12/12, lint and SPA build pass.
No backend behavior change or deployment was performed.

**Admin bug review (1 November, local only):** fixed stale Orders lookup
selection, Delivery tab URL/history state, pending store-code reveal lifecycle,
cancelled extension drafts, cancelled-order active dues and missing verification
amounts displayed as zero. No backend behavior/data changes. Read the
[audit and validation notes](FrontEnd/docs/admin-audit/ADMIN_BUG_REVIEW_2026-11-01.md).
Browser regressions 121/121, frontend units 12/12, lint and SPA build pass.
No deployment has been performed for this review.

**Agent Performance report correction (1 November, local only):** direct VPS
source inspection found an older recorded-payment calculation behind newer
verified-sales labels. The report now declares its basis, consistently scopes
amounts/counts to non-cancelled orders and original sales agents, separates
verification states and flags reconciliation problems. Older API responses are
labelled Reported rather than assumed verified. Paise averages/live verification
refresh are fixed. Stored payments, targets and incentives are unchanged.
Read [report correction notes](BackEnd/docs/AGENT_PERFORMANCE_FIX_2026-11-01.md).
Backend 83/83, browser 25/25 affected cases and frontend units 12/12 pass;
lint/build pass. No production balance repair or deployment has been performed.

**Store-report/Admin follow-up (31 October, local only):** fixed Agent-tab/photo
stacking, added a minimal report-permission agent/email dropdown, store-to-orders
links with filter-preserving Back controls, and Admin-only audited mapping revoke.
Existing assignments remain intact; pause/save still works. Backend 81/81 and
frontend units 12/12 pass, lint/build pass; 109/109 full browser regressions
and 17/17 final affected navigation/workflow cases pass.
See [follow-up notes](BackEnd/docs/ADMIN_STORE_REPORT_FOLLOWUP_2026-10-31.md).
No production data, migration or deployment changes.

**New ecosystem upgrade (31 October 2026; implementation in progress locally):**
the owner supplied a cross-application brief covering store reports/approvals,
partial collections, delivery-based credit, order editing, automatic dispatch,
category minimums, optional GST, mobile GPS/maps and partner performance.
The architecture review, existing-feature matrix, compatibility findings,
pending questions and implementation/test plan are in
[the upgrade plan](BackEnd/docs/ECOSYSTEM_UPGRADE_PLAN_2026-10-31.md).
Both mobile baseline typechecks passed. Owner decisions are recorded in the
plan. Owner delegated conservative follow-up decisions: existing minima remain
the floor, old credit dates are preserved, free maps/manual stops are used.
Local reporting, collections, credit, dispatch, store requests/GST/GPS and mobile
map implementations are under test; read the plan's implementation checkpoint.
Owner clarified the workflow: new orders remain editable drafts until office
confirmation, which creates the invoice and locks agent editing. Existing issued
invoices remain protected. This workflow is now implemented locally.
The sole Agent Web exception uses saved dueDate in OverDuePayments.jsx. Delivery
Web remains excluded. Final local backend tests (79), frontend units (12), full
browser regressions (102) and final affected browser checks (40) pass; both native
typechecks/Android bundles pass. Real-device acceptance remains pending because
ADB shows no connected phone. Read [validation and continuation](BackEnd/docs/ECOSYSTEM_UPGRADE_VALIDATION_2026-10-31.md).
No production migration or deployment has been performed.

**Admin Orders workspace deployed/verified `e023118` (29 October 2026):** the owner
approved the demo layout. Admin Orders now defaults to a paginated All orders
view with global status/search/agent/store/India-date filters, compact rows,
desktop details/mobile dialog and complete filtered CSV export. By store retains
the original screen; Employee continues using that original component. Four
new Admin-only read routes leave legacy reads and mutation contracts intact.
All 61 backend, 12 frontend unit and 92 full browser regressions pass, plus four
final layout/dark-theme cases; lint/build pass. Fixture response sizes fell from
905,661 to 7,288 bytes at 1,000 orders (not a production measurement). Read
[implementation notes](BackEnd/docs/ADMIN_ORDERS_WORKSPACE.md) and the original
[organization proposal](FrontEnd/docs/admin-audit/ORDERS_ORGANIZATION_PLAN.md).
The release also includes colored order actions and aligned Agent access badges.
All 145 backend and 206 website files match the application commit/build. Normal
Admin sign-in, paged reads/filters/detail, filtered CSV, invoice, phone dialog,
By store and the live Blocked badge passed read-only verification; settings and
the unrelated HR process are unchanged. See
[release evidence](deploy/releases/2026-10-29-admin-orders-workspace.md).

**Store-only test cleanup deployed/verified `215430d` (27 October 2026):** the owner
requested deletion of one test store with a cancelled order while keeping the
agent and other stores. Added Admin-only preview/execute endpoints and a separate
review under Agents > Manage agents & stores > Stores > Delete / archive >
Review test-store cleanup. Typed store ID, DELETE TEST STORE and test-data
confirmation are required. Existing unused-store deletion/archive rules remain.
Cancellation-only cleanup preserves agent targets/settings/incentives and stock;
online-payment, shared-record and potentially affected target/monthly-accounting
cases are blocked for review. All 56 backend tests, nine frontend unit tests and
81 Admin/Employee browser tests pass; lint/build pass. Normal Admin sign-in and
the live desktop/phone preview work; 142 backend and 205 website hashes match.
Verification submitted no business mutations. CS2026-0051 was already absent
before rollout, with a pre-existing completed deletion receipt and four DELETED
file jobs. That prior state stayed unchanged. Read
[store cleanup notes](BackEnd/docs/STORE_TEST_CLEANUP.md) and
[release evidence](deploy/releases/2026-10-27-store-test-cleanup.md) before use.

**Invoice repair deployed/verified `5cf4f64` (27 October 2026):** downloads now return
PDF bytes from the authenticated API instead of redirecting credentialed requests
to storage. Current rendering includes the supplied logo and saved packet units;
financial records/calculations and access checks are unchanged. HSN remains blank
at the owner's request. All 49 backend, nine frontend unit and 76 Admin/Employee
browser tests pass; lint and the production build/prerender pass. See
[invoice repair notes](BackEnd/docs/INVOICE_DOWNLOAD_FIX.md) and
[release evidence](deploy/releases/2026-10-27-invoice-download.md). Normal Admin
sign-in and the live Orders Invoice button downloaded the reported PDF; its
logo/units/layout were visually checked. All 140 backend and 205 website file
hashes match the release. The reported order/invoice checksums and private
settings are unchanged. Employee permissions/downloads pass isolated tests;
production Employee UI smoke uses synthetic APIs, not a real employee password.

**Employee frontend repair deployed/verified `d646056` (27 October 2026):** the earlier shared
header cleanup removed the `UserRound` import while Employee's Profile menu still
used it, causing the photographed full-page error after login. The import is
restored and all 74 Admin/Employee browser cases pass. The deployed Employee
frontend now passes login/profile/reload rendering checks using synthetic API
fixtures. Permissions/backend unchanged; 205 website hashes match the release.
See [repair notes](FrontEnd/docs/admin-audit/EMPLOYEE_HEADER_FIX.md).

**Latest backend hotfix (27 October 2026, deployed/verified `73c6f99`):** removed the GPS-only
store duplicate rejection that blocks separate shops with equal captured
coordinates. Existing phone, GPS validity and assigned-coverage checks remain.
The screenshot error was reproduced before the fix; all 43 backend tests pass.
All 138 deployed backend file hashes match the release; authenticated read-only
checks and API/database health pass. No app/website deployment or data migration
was needed. Read [GPS fix notes](BackEnd/docs/STORE_GPS_REGISTRATION_FIX.md) and
[release evidence](deploy/releases/2026-10-27-store-gps-hotfix.md) for recovery.

**Previous website release:** `9d4754e` (26 October 2026), Admin store-photo
preview. See [release evidence](deploy/releases/2026-10-26-store-photo-preview.md).
This was frontend-only; the API was not reloaded.

**Previous backend/Admin release:** `ea08a37` (26 October 2026), backend and Admin
frontend audit/session hardening. See [current release record](deploy/releases/2026-10-26-admin-audit.md).
The release entries below retain the earlier deployment history.

**Admin follow-up pushed/deployed and verified:** store photos now open a responsive
modal in Orders, Returns, Payment Info and Delivery. This uses existing image
URLs; no backend behavior changed. See [preview notes](FrontEnd/docs/admin-audit/STORE_PHOTO_PREVIEW.md).

**Deployment update (26 October 2026, Asia/Calcutta):** application release
`bc05a475b04e4ac2451166d1bd93420ca2f52b94` is pushed to GitHub `main`
and deployed on the production VPS. Backend deployment completed on 25 October;
website deployment and final verification completed on 26 October after resuming
the session. See [release record](deploy/releases/2026-10-26-admin-management.md).
Earlier statements about local-only implementation are historical.

The owner asked for a complete backend review before supplying future admin
features and changes, and for repository notes that survive loss of the chat.
The initial review changed documentation only. The owner subsequently supplied
the production enhancement brief, implemented locally on the same date. Existing
unrelated ProductSales and mobile edits remain untouched.

All first-party JavaScript in `BackEnd/` was reviewed: entry point, configuration,
database setup, routes, middleware, models, controllers, services, utilities,
and operational scripts. Package manifests, relevant deployment configuration,
and client API/admin integration points were also inspected. Dependencies,
binary assets, private environment values, and credential files are outside the
source-review scope.

Read this guide first in a new session. Then use:

- [API_REFERENCE.md](BackEnd/docs/API_REFERENCE.md): every registered method,
  full path, handler, and middleware, extracted from the route syntax trees.
- [SOURCE_MAP.md](BackEnd/docs/SOURCE_MAP.md): every backend source module,
  exported symbols, local dependencies, line count, and source fingerprint.
- [PRODUCTION_ENHANCEMENTS.md](BackEnd/docs/PRODUCTION_ENHANCEMENTS.md): current
  implementation, APIs, test evidence, additive schema/index changes, deployment
  checks and rollback constraints. Read this before modifying the new features.
- [TEST_DATA_CLEANUP.md](BackEnd/docs/TEST_DATA_CLEANUP.md): follow-up permanent
  test-agent/data/media deletion, clearer UI and owner-supplied invoice logo.
  This supersedes the initial soft-delete-only and photo-reference-only choices.
- [deploy/DEPLOY.md](deploy/DEPLOY.md): existing operational guide; historical
  statements there are documentation, not confirmation of current live state.

Read the files relevant to a requested change and inspect their diff since this
snapshot. A new session can recover context from these files while this checkout
is retained; chat memory itself is not guaranteed to survive deletion. These
notes are ordinary repository files, not an off-machine backup.

## Backend security review: 26 October 2026

**Follow-up deployed and verified:** application commit `ea08a37` is pushed to
GitHub main and live on the VPS, including the Admin frontend audit. See
[release evidence](deploy/releases/2026-10-26-admin-audit.md) for backups, file
hashes, HTTPS cookie/CORS checks and real Chrome sign-in/reload/two-tab logout.
The owner subsequently authorized backend and
Admin-frontend fixes while excluding agent/delivery web changes. See
[ADMIN_SESSION_HARDENING.md](BackEnd/docs/ADMIN_SESSION_HARDENING.md). Admin login
now supports an opt-in HttpOnly opaque session cookie backed by an additive
AdminSession collection (hashed token, one-day expiry/TTL, credential rotation and
durable logout revocation). Session-info/logout endpoints and CSRF Origin/header
checks are additive; existing bearer clients keep their contracts. Event streams
recheck the matching cookie session and close on logout. No business schema or
calculation changed. Public identity files remain a separate migration; do not
claim this follow-up made existing URLs private. The earlier security release
described below refers to `841e663` and is retained as historical evidence.

Local validation: 41 backend tests, nine frontend unit tests, 64 Admin browser
tests each in Chrome/Edge and four focused StrictMode checks pass. Admin lint and
the production frontend build/prerender pass; frontend/backend dependency audits
are clean. CSS is byte-identical after the parser dependency patch. Updated source
maps cover 121 backend modules, 446 resolved imports and 143 method/path entries.
See the follow-up report for staging/release/rollback requirements. Unrelated
Employee/agent-web lint findings and mobile working-tree edits remain untouched.

**Deployed and verified:** application commit `841e663` is pushed to GitHub main
and live on the VPS. All 36 backend tests passed; production/full dependency
audits reported zero known vulnerabilities. Deployment file hashes, patched
versions, API/database health, login and authenticated read/stream smoke checks
passed. Frontend/mobile were not redeployed. See the report's release section
for backups and remaining concerns, including public identity-document URLs.

Backend-only follow-up; see
[SECURITY_REVIEW_2026-10-26.md](BackEnd/docs/SECURITY_REVIEW_2026-10-26.md) for
confirmed issues, compatibility evidence, deployment status and remaining limits.
Reset/setup links are consumed atomically; agent/partner password changes
increment session versions and cancel reset links. Legacy version-zero sessions
remain accepted until credentials/access change. DeliveryPartner now has optional
default-zero sessionVersion. Shared authenticatedUser() validates both requests
and each published live event, so revoked employee permissions do not persist on
open streams. Concurrent login checks count toward the existing account throttle.
Partial failed stock reservations compensate earlier successful decrements.
Early upload cleanup/committed-image retention and product error handling are fixed.
Cloudinary/Multer/body-parser are patched; the old Cloudinary-1.x-only Multer
adapter is replaced with utils/cloudinaryStorage.js while retaining file metadata.
There is no frontend/mobile change or bulk customer-data migration.

## Store registration coverage fix: 26 October 2026

**Deployed and verified:** backend application commit `f4a5e09` is pushed to
GitHub main and live on the VPS. Public API health/database connectivity and
read-only checks against the affected production coverage passed. The website
and mobile binaries were not redeployed for this backend-only fix.

The production refusal in the owner's screenshot was reproduced: assigned state
`WEST BENGAL` and pincode `743503` did not match the app's free-text state
`WEST BANGAL`. Read-only production inspection confirmed that agent's assignment.
Shared `utils/salesLocation.js` now canonicalizes the observed spelling, WB/W.B.,
joined West Bengal names, case and whitespace. Store authorization still requires
the authenticated agent's own pincode in the matching state. It does not guess
arbitrary spellings, infer a state from an unassigned pin or use another agent's
coverage. New store addresses and assignment writes use canonical state names;
legacy territory reads and location pricing use the same normalization. Assignment
pins are trimmed/deduplicated. Refusals identify missing coverage, state mismatch,
unassigned pin or invalid pin format. No mobile rebuild or UI changes are needed.
See [STORE_COVERAGE_FIX.md](BackEnd/docs/STORE_COVERAGE_FIX.md) for test evidence
and deployment status. Existing mobile and ProductSales edits remain unrelated.

## Dashboard product sales follow-up: 26 October 2026

The owner cancelled the duplicate dashboard product-sales addition because the
existing Admin **Product Sales** tab already provides product-wise period reports.
The local dashboard UI/API/test addition was fully reverted before deployment;
the existing Product Sales tab and its unrelated local edits were preserved.
For future feature requests, first inspect the existing UI and backend. If the
feature already exists, tell the owner its section and how to access it rather
than adding a duplicate. Implement it only when it is missing.

## Current enhancements: 25 October 2026

These changes supersede the corresponding original-review descriptions below:

- Agent approval `status` remains PENDING/APPROVED/REJECTED. Separate
  `accessStatus` ACTIVE/BLOCKED/DEACTIVATED/DELETED and `sessionVersion` enforce
  blocking and fresh-login reactivation. Missing legacy fields mean ACTIVE/0.
  Normal agent removal is soft deletion and requires no active assigned stores.
  A separately confirmed ADMIN-only test-data purge physically removes a disabled
  test agent and its unshared store/transaction/target/incentive graph. It retains
  deletion receipts, refuses shared/handed-over data and uses a durable media
  deletion outbox. See TEST_DATA_CLEANUP.md before touching this destructive path.
- Agent and delivery-partner management now includes an outstanding-work review
  for access changes and test cleanup. The same checks run again when a request
  commits. Open orders, returns, unverified receipts and unresolved online
  payments are listed separately. Normal agent account removal also requires
  current stores to be transferred or archived.
- Authorized staff can release a delivery partner's pre-dispatch assignment.
  It returns the order to Confirmed, records the release in order and delivery
  history, and preserves the invoice, inventory and payments. Orders already
  in transit and assignments with an unresolved partner QR follow their
  existing resolution workflows. Warehouse authorization applies.
- Delivery partner deactivation revokes sessions, and reactivation requires
  fresh sign-in. Account-only test partner deletion retains business history
  and files while removing the login, its dispatch mappings and personal
  notifications. Delivery performance can load retained history for the
  removed partner using the deletion receipt. Full test-data cleanup remains
  a separate guarded operation. Existing records require no data migration.
  Employee reviews hide restricted warehouse and team work while retaining
  the blocker. Full partner cleanup involving workspace orders requires Admin.
  Agent cleanup preserves named warehouse orders to avoid restoring stock
  to Main. Offline receipts and new returns recheck active collector or
  initiator access in the write transaction.
- Staff removal follow-up (19 December 2026, local). Agent access actions
  require a string. Deactivation and account removal share the registration
  lock so a store upload cannot finish after its owner was removed. Partner
  reviews flag orders with an unresolved partner payment before unassignment.
  Confirmed-date reports use the original confirmation when a release sends
  an order back to dispatch. Partner history uses saved names and retained
  account-deletion receipts. Employee performance totals, orders and collections
  require delivery-report access for the saved workspace. Unassignment audit
  entries require order access there. Admin retains the cross-workspace report.
  No migration or mobile build is required.
- Store `registeredBy` remains the original creator; `currentAgentId` is the
  responsible agent, falling back to registeredBy for legacy stores. Shared
  storeAccess.service.js governs agent operational/history access. Original
  transaction agentIds, creation targets, sales targets and incentives never
  change on transfer. New dues on old orders retain original attribution while
  Payment.collectedBy records the actual collector; verification notices go to
  that collector. Original-agent aggregate performance is retained, distinct
  from current access to individual store/order records.
- Admin-only management endpoints use expiring previews, request IDs, unique
  audit records, MongoDB transactions and shared store locks. Transfer selected
  or all eligible active stores (maximum 1000 per operation). Archive preserves
  history; operational cleanup removes the store-photo reference and queues its
  unshared cloud image for deletion with retries; normal physical
  store deletion is limited to unused stores without business dependencies.
  Open orders, unpaid orders and open returns prevent archiving. Archived
  history/invoices stay readable by the last manager, operational writes stop.
- Rejected applications can reapply with the SAME email AND phone, reusing the
  identity and unique indexes. Atomic transition to PENDING snapshots the prior
  rejection, clears credentials and increments the session/application versions.
  Approval/rejection use compare-and-set; disabled identities cannot reapply.
  Registration now normalizes new email addresses and checks legacy email case
  with collation. The frontend registration helper now correctly awaits Axios.
- Bundled backend assets/invoice-logo.png is copied from the owner's new
  All Assets/invoice logo.png and aligned beside seller details. It replaces
  the earlier generic logo and remote fetching. PDFs use "Ordered Confirm Invoice" and retain a
  secondary "Tax Invoice" description, existing geometry and calculations.
  No bulk historical PDF regeneration was added.
- Agent/store management now has Account access, Stores, Transfer stores and
  History sections, literal store search/status filters and a separately labeled
  permanent-test-data workflow. File-cleanup status/retries appear after deletion
  and in retained administrative history.
- Orders store-list scrolling follow-up is frontend-only: isolated/memoized
  OrderStoreSidebar with local search/pagination, small Cloudinary avatar previews
  with original-image fallback and asynchronous decoding, and scoped scroll/paint
  containment. Existing order APIs and calculations are unchanged. See
  [ORDERS_SCROLL_PERFORMANCE.md](FrontEnd/docs/ORDERS_SCROLL_PERFORMANCE.md) for
  source findings, tests and the remaining real-browser performance check.
- Dashboard-summary retains old fields and adds salesOverview: daily, Monday
  week, calendar month and all-time in IST. Verified payment collections use
  existing eligibility/return rules; order value, outstanding, pending and
  rejected payments are separate. Existing yearly charts remain explicitly
  labeled as order value/recorded payments, not verified collections or profit.
- Automated isolated tests now exist. Read the report for verified results and
  remaining staging checks. None of this establishes live production state.

The sections below retain the original full backend review. Use the current
enhancement report for changed behavior and SOURCE_MAP.md for current hashes.

## Architecture and startup

- Node.js, ES modules (`type: module`), Express 5, Mongoose 9/MongoDB. No separate
  application factory: importing `server.js` connects to MongoDB and listens.
- `BackEnd/package.json`: `npm run dev` uses nodemon; `npm start` runs
  `node server.js`; `npm run backup` runs the backup script. The manifest's
  `main: index.js` is stale; the actual entry is `server.js`.
- Stack: HTTP route -> authentication/role/permission/upload middleware ->
  controller -> services/utilities -> Mongoose models and external services.
  Controllers contain substantial business logic, especially `order.controller.js`.
- Local server default is port **5000**. Web client fallback and deployed PM2
  configuration use **8000**; align local environment settings when running.
- `database/db.js` constructs the URI by literal concatenation:
  `${MONGO_URI}/bengol-spices`. Initial connection retries with exponential
  backoff from 2 seconds to 60 seconds; subsequent recovery is the driver's job.
  `/health` returns 200 only when Mongoose is connected, otherwise 503.
- Startup sets trust proxy to loopback, removes `X-Powered-By`, adds basic
  response security headers, parses JSON/urlencoded bodies, recursively removes
  body keys starting with `$`, and supplies `{}` when the body is absent.
  This body cleanup is not a general query-string or multipart validator.
- CORS reads comma-separated `FRONTEND_URL`. In production, absent settings
  fall back to the two company website origins; in development to any origin.
  The first configured origin is also the base for email links.
- Configuration checks warn but do not prevent startup. A weak/missing
  `JWT_SECRET` only produces a warning. 404 and uncaught request errors return
  JSON. Shutdown closes SSE connections, allows requests 10 seconds to finish,
  then exits; PM2 permits 12 seconds. Uncaught exceptions trigger shutdown;
  unhandled native promise rejections are logged.
- Production startup schedules old invoice-file migration one minute after DB
  connection. Starting the app is therefore not a read-only verification step.

## Identities, authentication, and permissions

| Role | Login identity | Active status | JWT lifetime |
|---|---|---|---|
| ADMIN | Environment email/password | No account lookup | 1 day |
| AGENT | Business `agentId` | APPROVED | 30 days |
| EMPLOYEE | Business `employeeId` | ACTIVE | 30 days |
| DELIVERY_PARTNER | Phone | ACTIVE | 30 days |

`middleware/auth.js` verifies Bearer JWTs using HS256. Tokens carry MongoDB
`id` plus business IDs where applicable; middleware sets `req.user._id` from
`decoded.id`. For agents, employees and delivery partners it reads account
status and `passwordChangedAt` on each request. Employees' permissions and name
are refreshed from the DB. Admin JWTs contain only the role, so there is usually
**no admin `id` or `_id`**. `models/Admin.js` exists, but is not the login source.
Audit code must allow a null ID or use an explicit `admin` fallback.

`checkPermission(key)` lets admins through, and lets employees through when a
stored Boolean is exactly true. Arrays mean **any one**, not all. Role
middleware and controller-level ownership checks still apply independently.
`optionalAuth` allows absent tokens for public products but rejects invalid
tokens when supplied.

Employee permission keys (all default false):

`canManageProducts`, `canAssignDelivery`, `canConfirmOrders`, `canGetAllOrders`,
`canGetAllDeliveryPartners`, `canAssignReturn`, `canViewDashboardSummary`,
`canCancelOrders`, `canManageAgents`, `canSeePaymentInfo`, `canSetTargets`,
`canManageNotifications`, `canAssignLocations`, `canPayoutIncentives`,
`canManageDeliveryPartners`, `canVerifyPayments`.

The frontend definitions in `FrontEnd/src/config/permissions.js` must use the
same keys. Admin always bypasses employee permission gates. Creating, listing,
soft-deleting employees and editing their permissions are admin-only.

Login failures are limited per normalized account/endpoint in memory: ten
401/404 failures within 15 minutes lock login for 15 minutes. Applications
share a 30/hour IP limit; password request routes share 30/15 minutes/IP.
These maps reset on process restart and are not distributed.

Agent approval creates a SHA-256-hashed, 15-minute password setup token and
emails the raw link. Approved agents without a password can be approved again
to resend it. Forgot/reset flows use hashed 15-minute tokens and a one-minute
resend cooldown. Agent and partner passwords require six characters with a
letter and number; employee creation requires eight with upper/lower case,
number and symbol. Password changes return a new JWT and invalidate older
sessions via `passwordChangedAt`. Logout does not revoke JWTs: employee/partner
logout changes `isOnline`; generic logout simply acknowledges.

## Data model and identifiers

| Model(s) | Responsibility and relationships |
|---|---|
| Agent | Application, documents, legacy plus structured address, optional bank data, approval and password state; unique business agentId, email and phone |
| Employee | Admin-created account, employeeId, permissions, ACTIVE/INACTIVE soft deletion and isOnline |
| DeliveryPartner | Phone login, application/document/bank/address data, PENDING/ACTIVE/REJECTED and isOnline |
| Store (`models/store.js`) | consumerId, unique six-digit deliveryCode, store type, address/GPS/photo, registeredBy as business agentId |
| AgentSalesLocation | One document per agentId + state; permitted pincodes and per-product price overrides |
| Product | SKU, descriptions/images, unit, base/discount/trade prices, GST, stock and minimum order quantity |
| Order | Business orderId/consumerId/agentId, optional Store ObjectId, line and address/location snapshots, paid/due totals, status history, delivery and cancellation blocks |
| Payment | Collection event linked by business IDs, method/gateway refs, cash verification and decision history |
| GatewayPayment | Unique key `payment:<id>` or `qr:<id>`; gateway application/refund/recovery state |
| Invoice | One per business orderId; financial-year invoiceNumber, buyer/seller/item/tax snapshots and Cloudinary PDF URL |
| Return | Whole-order return/pickup history, cancellation and future refund fields |
| DeliveryEvent / DeliverySettings | Append-only delivery trail (review metadata can change); singleton location-enforcement configuration |
| Target / AgentTargetProgress | Activity target definition and one unique progress row per agentId + targetId |
| SalesTargetConfig / AgentSalesPeriod / SalesTargetChange | Default/individual monthly settings, monthly terms and achievements, append-only settings change log |
| AgentIncentiveLedger | EARNING and PAYOUT entries; references activity progress or a sales period |
| Counter / OperationLock | Atomic identifier sequences; short-lived unique-key locks with holder tokens and TTL |
| Notification / FAQ / Admin | Recipient inbox/broadcast records; active public FAQs; legacy admin schema |

Use ObjectIds for Product, delivery partner assignments, payment verification,
target editing, and event review. Most business workflows use string IDs:
`BS<year>-001`, `EMP<year>-001`, `CS<year>-0001`, `ORD<year>-0001`,
`RET<year>-0001`. Counter keys differ (`order_<year>` versus `agent-<year>`,
`employee-<year>`, `store-<year>`, `return-<year>`); do not normalize casually.
Invoices use `invoice_<YY-YY>` and `BS/26-27/1`, resetting each April in IST.
Agent/employee IDs retry collisions; order creation also catches up a lagging
counter. Other counters do not have the same repair behavior.

## Application, territories, stores, and products

- Agent application uploads Aadhaar, PAN and photo, requires legacy address
  plus state/city/street/pincode, checks email/phone duplicates, and creates
  PENDING status and a business ID. Optional bank fields are all-or-nothing.
  A matching delivery-partner phone is rejected. Partner registration similarly
  checks agent phones, takes a document and password, and starts PENDING.
  Cross-collection phone uniqueness is a best-effort check with a race window.
- Approvals/rejections save status before sending mail and report `emailSent`
  separately. Account checks enforce inactive/rejected states on later requests.
- Assigning a territory upserts on agentId + uppercase state and **replaces the
  pincode list**. Omitting `priceOverrides` preserves prices; null clears them.
  Each override names one product and any of four store-type prices. Blank/zero
  means default, not free. Read `/agent/store/locations` before replacing coverage.
- Store creation requires image, GPS and RETAILER/WHOLESALER/DISTRIBUTOR/HORECA.
  Coordinates must be valid and within the configured India bounding box. The
  deployed 27 October GPS hotfix permits separate stores at equal coordinates.
  Phone duplicates are checked in the controller but
  the schema phone index is not unique. State+pincode must be assigned to this
  agent. It creates a random unique six-digit handover code and credits store
  activity targets. There is no store OTP step or implemented store edit API.
- Prices resolve from territory override -> positive store-type product tier ->
  catalogue discount/base fallback. Store catalog uses `utils/pricing.js`.
  `order.controller.js` has its own `resolvePrice`, which also allows a sent
  price matching either base or discount when no tier is set. The two helpers
  are similar but not identical.
- Product creation needs front and back images. Descriptions pass a custom HTML
  allowlist; editable scalar fields are allowlisted. Units are kg/gm/ltr/packet.
  Product deletion is physical, but orders retain snapshots. Edits can send
  `previousStock` to apply the stock difference to current inventory rather
  than overwrite stock consumed since opening the form.
- Signed-out public catalog omits trade prices. Signed-in catalog includes
  trade tiers. Stock/SKU/internal fields are not in that public projection.

## Orders, inventory, and delivery

Normal order flow:

`PLACED -> CONFIRMED -> ASSIGNED -> SHIPPED -> OUT_FOR_DELIVERY -> DELIVERED`.

Admin/authorized staff can cancel before DELIVERED. Cancellation records its
reason/actor/history and restores stock once through a conditional transition.
It does **not** automatically refund the order's paid balance.

`placeOrder` accepts an agent's own store, up to 200 real active product lines,
enriches names/units/images/GST from the catalog, prices on the server, rounds
to paise, and requires at least Rs 1 paid and no overpayment. Due is payable
seven days later. Delivery address and coordinates come from the store, not
the agent's current position. Order totals treat line prices as GST-inclusive.

Stock is reserved through conditional `$inc` updates with `stock >= quantity`.
Insufficient stock rolls back previously taken lines. Once Order creation
succeeds, the order owns the reservation. Later work logs its own failures:
initial Payment creation, invoice generation, targets and monthly sync. A valid
cash `requestId` (16-64 letters/digits/_/-) is stored as clientRequestId under
a unique agentId+clientRequestId index to answer retries with the same order.
Verified gateway flows use payment claims instead.

Direct order placement allows CASH only. ONLINE/MIXED/QR must come through a
server-verified gateway wrapper. Confirmation and most delivery/order
transitions use conditional atomic updates to resist duplicate/stale actions.

Delivery assignment requires an ACTIVE partner and a CONFIRMED/ASSIGNED order.
A carrying partner's failed-delivery report permits reassignment, resetting
delivery state/waivers/attempt counters. The previous partner is told to return
the goods. Normal partner updates must follow the next transition and assignment.

Final delivery always requires the **store's persistent six-digit code**.
Five attempts lock confirmation for 15 minutes; attempts are claimed before
comparison. Partner order responses hide codes and financial amounts.

Each partner action can record a point-in-time position in DeliveryEvent.
This is not continuous tracking. Haversine distance uses the current store
location first, then order snapshot; up to 60 metres of reported accuracy is
allowed. Default radius is 60 m; admin can set integer 30-500 m. Blocking far
deliveries defaults false: unusual delivery locations are flagged; when enabled,
missing, mocked or far positions block final delivery unless the office grants
that order a waiver. A waiver never bypasses the delivery code.

Office tools list failed deliveries, unreviewed location events, and orders
OUT_FOR_DELIVERY over 24 hours. Staff can review an event, request retry,
reassign/cancel, or waive the location check. Settings changes are admin-only.
The broader attention dashboard also marks in-transit orders stalled at 3 days.

## Money, cash verification, and gateway recovery

There are three distinct amounts: order value, money collected, and outstanding
dues. **Order.paidAmount/dueAmount are the order-balance authority**; Payment
records explain collections and drive the newer sales calculations.

Offline due methods are CASH/UPI/CARD/BANK_TRANSFER; all require verification.
Only RAZORPAY bypasses it. Applying a due holds `order-payment:<orderId>` for
up to two minutes, checks ownership/cancellation/due, creates Payment, saves
Order, updates invoice, then credits eligible targets. Order save failure
attempts to delete the new Payment. Collections below Rs 1 are allowed only
to clear the final fractional due. This is a lock-and-compensation workflow,
not a multi-document MongoDB transaction or a durable offline request ID.

Cash verification transitions:

`PENDING -> APPROVED` or `PENDING -> REJECTED -> APPROVED`.

APPROVED is final. Rejection needs a reason; bulk approval handles at most 200
IDs individually. Lists cap at 1,000 rows (agent view 200). More than three days
pending is late. Decisions append actor/time/reason/note history. They **do not
alter Order paid/due**: the store's payment and the agent's verified credit are
different facts. Orders in agent responses include a `cashVerification` summary.

`COUNTS_AS_COLLECTED` excludes PENDING/REJECTED; legacy payments without a
verification field count. `COUNTED_ON` uses verification.countedAt or createdAt.
Approval counts from the approval instant, clamped to the last instant of the
collection month if approved later. Thus October cash approved in November can
update October's sales period. Activity PAYMENT targets are credited using the
original collection timestamp and may differ from monthly sales eligibility.

Gateway flows:

1. Checkout: create Razorpay order, then verify HMAC and fetch the actual
   payment amount/status. Currently authorized or captured status is accepted.
2. Dynamic QR: create single-use fixed INR UPI QR, expires after 20 minutes;
   client polls; verification refetches the QR and payment IDs. Initial QR checks
   agent/purpose notes; due QR checks order/purpose and local order ownership.
3. Unique GatewayPayment claim prevents repeat application. Initial verified
   payments invoke the same placeOrder controller through an internal response
   adapter. Due payments invoke applyDuePayment. Amounts come from Razorpay,
   never the client-reported paid figure.
4. Claims are PROCESSING/APPLIED/FAILED/REFUNDED/REFUND_FAILED/RESOLVED.
   FAILED or PROCESSING stale over five minutes can be retried. Unexpected
   failures and lock conflicts are retryable; business refusals request a full
   refund. Issues include failures or processing stale over ten minutes.
5. Staff with payment-info access can view issues. Only admin can refund or
   resolve with a note; the action checks whether Payment already recorded it.

There is **no registered Razorpay webhook** or queue/worker reconciling payments
that never reach verification. GatewayPayment is created on verification, not
when checkout/QR is created. The issue list is therefore not a complete view
of every payment received by the gateway.

## Returns and incentives

Only the owning agent can initiate a return, after delivery. A per-order lock
prevents simultaneous duplicate non-cancelled returns. Return is whole-order;
there is no per-line return quantity workflow.

`INITIATED -> PICKUP_ASSIGNED -> PICKED_UP -> RECEIVED_AT_WAREHOUSE -> COMPLETED`.

Office assigns an ACTIVE partner; that partner advances pickup states. Agent
can cancel only INITIATED/PICKUP_ASSIGNED; both PUT and POST cancellation are
supported for installed-app compatibility. A cancelled return can be initiated
again. Return transitions largely use document read/save, unlike atomic order
transitions. Schema refund/isClosed fields and REFUND_PROCESSED exist, but there
is no registered return-refund endpoint, no restocking on return completion,
and no automatic order paid/due adjustment.

Two independent target systems feed the same AgentIncentiveLedger:

| System | Counted event / terms | Important behavior |
|---|---|---|
| Activity Target | STORE_CREATION, ORDER, PAYMENT; DAILY 24h, WEEKLY 7d, MONTHLY calendar-window duration | All or named agents; mandatory is a label; ORDER counts UNITS or ORDERS, optional product commissions |
| Monthly sales target | Verified eligible collections on same-month orders | IST month, default settings plus individual overrides; fixed/calendar working days, weekly offs, holidays/leave; optional extra-sales reward |

Activity progress is unique per agent+target for its entire lifetime. Atomic
increments and completion flip pay the flat reward once. Product commission
can accrue on each applicable order even after completion. PAYMENT progress
counts collections, not rupees; `paymentConfig.perPaymentReward` is stored but
not used by the current service. Changes to active targets allow name/value/
reward/mandatory only; reducing value settles reached targets immediately.
Type/window/audience changes require a new target. Ending preserves earnings.
Late cash approval can credit a target that existed and was active at collection.

Monthly settings resolve own non-null -> default -> built-in (no target,
Sundays off, no incentive). Agent leave combines with company holidays. Monthly
records open and old records close lazily on reads/syncs, without cron. Running
sales are recomputed; finished months store final totals. Late verification is
an explicit exception that can refresh a closed month.

Monthly sales exclude cancelled/returned orders, and payments on orders placed
in earlier months are shown as earlier dues, not counted toward the monthly
target, daily/weekly pace or extra incentive. A warehouse-received/completed/
refunded whole-order return excludes its payments. Positive partial refund
amounts support proportional eligibility in the read-side calculations.

Daily target = remaining before today / working days left including today;
weekly targets similarly redistribute remaining sales at the week's start.
Dates/months use IST; weeks run Monday-Sunday and are split at month boundaries.
Achievement and earned reward markers are sticky: later cancellations or raised
targets do not remove earned achievements/rewards. Extra incentive eligibility
uses total sales above mandatory; `incentiveStartedAt` is a UI choice, **not a
prerequisite** in evaluate().

Settings support THIS_MONTH or NEXT_MONTH. Current achievements and already
earned incentive terms are protected; new settings apply in future months.
Every change records before/after fields, actor, effective month and notes.
Some read endpoints evaluate achievements and create periods/ledger entries;
do not assume GET means zero database writes in this design.

Wallet balance = total EARNING - total PAYOUT. Payout uses an agent-specific
lock and records a MANUAL ledger entry with actor/note; it does not initiate
a bank transfer. Agent history omits the office actor. No earnings reversal
workflow is implemented.

## Reporting, notifications, and invoice behavior

- `sales.service.js` is the newer source for verified collected sales and
  product reports. Product order quantities/value use order placement dates;
  collected amounts use payment counted dates; outstanding is the current due
  on selected-period orders. Money is allocated proportionally over line values
  with paise reconciliation. Reports separate target-eligible versus earlier
  dues, pending verification and rejected payments; can include unsold products.
  Admin filters: inclusive IST `from/to`, agentId, productId, day/week/month
  grouping; default current month, at most 800 days. Product filter narrows
  totals/trend/agent splits while keeping the full product comparison table.
- Older `dashboard.service.js`, `leaderboard.service.js`, and collection-
  performance endpoints use order totals/balances. They do not implement the
  same verification/return/date rules. Dashboard `profit` is collected minus
  refund, with no cost-of-goods model. Do not treat it as accounting profit.
  Some counts are all-time while chart/financial series use a selected year.
  Legacy date bucketing mixes server-local boundaries and MongoDB UTC months.
- Attention summary checks permissions per section and omits failing sections
  rather than fail the entire response. It covers office queues, due amounts,
  applications, low stock (<10), payment issues, cash and unpaid incentives.
- Notifications are MongoDB inbox records, not mobile push/FCM/Expo delivery.
  Custom broadcasts fan out to approved agents or active employees/partners.
  Employees cannot broadcast to employees. Broadcast UUID groups history and
  read counts; legacy records group by content/audience/minute. Inbox cap 300,
  broadcast history cap 50. Admin has no personal account inbox.
- `/api/events/stream` is authenticated SSE for admin/employees, scoped to each
  event's permission. Events: ORDER_PLACED, CASH_VERIFICATION, DELIVERY_ALERT.
  Heartbeat 25 seconds; default recycle 30 minutes to recheck sessions and
  permissions on reconnect. Clients live in memory; no persistent replay or
  cross-process event bus. Permissions on an already-open stream are a snapshot
  until reconnection, even though ordinary HTTP requests refresh them immediately.
- Invoice creation extracts GST from inclusive prices, stores one document per
  order, then generates PDFKit A4 tax invoice and uploads to Cloudinary. Payment
  updates regenerate PDF. Failures are generally logged so business writes stand.
  Download can create missing invoices/regenerate missing or old-name files.
  Allowed: admin; employees with order or payment-info permission; owning agent;
  assigned delivery partner (despite ordinary partner responses hiding money).
- Downloads redirect to Cloudinary with attachment filename. Files have an
  invoice-number plus HMAC suffix derived from JWT_SECRET; URL possession still
  grants access. Old predictable names are replaced and deleted after saving
  the new URL. Secret rotation changes future filenames as well as sessions.
- `generateInvoicePdf.js`: fixed seller identity/GST/state, tax-inclusive
  breakdown, local CGST+SGST versus interstate IGST, Indian words/date/number
  formatting, measured Tally-style layout, repeated headers, multi-page item
  planning, final-page tax totals. Logo is fetched/cached from a fixed URL with
  10-second timeout; missing logo is tolerated. Bundled Arimo subset draws Rs
  symbol. Current PDF labels quantities as pcs and does not persist product
  uom/HSN or buyer GSTIN in invoice schema, although renderer supports some fields.
- FAQs expose active records only. `seedFaqs` deletes/replaces FAQs but its
  startup call is commented out. OTP utility is an unused console SMS placeholder;
  Shiprocket service is a dummy and its shipment route is commented out.

## Integrations and deployment

| Configuration names (never store values here) | Use |
|---|---|
| MONGO_URI | Base URI concatenated by database helper; backup uses the same helper |
| JWT_SECRET | JWT signing/verification and deterministic invoice-file suffix |
| ADMIN_LOGIN_EMAIL / ADMIN_LOGIN_PASSWORD | Admin authentication |
| FRONTEND_URL | CORS origins and first-origin email link destination |
| CLOUDINARY_CLOUD_NAME / CLOUDINARY_API_KEY / CLOUDINARY_API_SECRET | Images, identity documents and invoice PDFs |
| RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET | Checkout/UPI QR, verification and failed-application refunds |
| RESEND_API_KEY | Transactional email; client is created lazily |
| ADMIN_EMAIL / ADMIN_PANEL_URL | Agent-application alert recipient/link; distinct from admin login email |
| PORT / NODE_ENV / EVENT_STREAM_MAX_MS / BACKUP_DIR | Listening port, production behaviors, SSE lifetime, backup output |

Cloudinary upload middleware accepts jpg/jpeg/png/pdf up to 5 MB each; six
files/60 fields/70 parts and 1 MB text per field. Folders depend on URL; store
images currently fall under agents because their path starts `/agent`.
Sanitized filenames include random bytes. Files remain accessible by URL;
random naming is not authenticated file storage. Most refused forms clean up
uploads, but not every error boundary is equivalent.

Razorpay and Resend initialize lazily, so absent keys fail those features
without stopping API module load. Resend sender is fixed to the company
noreply address; templates escape user data. No service connectivity was tested
in this review; no email, payment, database write or upload was performed.

Deployment source config: nginx -> PM2 `bengol-api`, fork mode, one instance,
port 8000, production, source directory `/var/www/Bengol-Spices-V2/BackEnd`.
Single process is important for in-memory SSE/limiters. Nginx supports HTTP/2,
25 MB upload bodies, JSON compression, unbuffered streams and 120-second proxy
read/send timeouts. `deploy/push.sh` uploads source and `deploy/backend.env`,
installs production dependencies, checks services, backs up DB, restarts PM2,
checks health and can restore saved source/config. Do not execute it for review.

Database backup streams each collection as gzipped canonical BSON Extended JSON
lines, with counts/index metadata in manifest; `.partial` renamed only when
complete, 14 retained by default. It is not a transactional point-in-time
snapshot across collections. Restore requires explicit `--to`; nonempty
collections require `--replace`, indexes are not explicitly restored from the
manifest. API models rebuild declared indexes at startup. Default backup cron
is 20:30 server time, intended as 02:00 IST when server timezone is UTC.

`scripts/check-services.js` contacts database, Cloudinary, Razorpay and Resend;
exit 0 accepted, 2 refused, 3 unreachable. It was read, not run.

Existing DEPLOY.md records that URI query-string placement caused the live DB
to be named `test`, and that development credentials had live payment keys.
These are **historical operational notes, not newly verified facts**. Because
URI concatenation is still present, confirm the actual resolved database name
before any future URI correction/migration; do not assume the name in code
proves where existing data lives.

## Admin and mobile change map

`FrontEnd/src/config/adminRoutes.js` defines sidebar/pages. Admin area/base and
`FrontEnd/src/api/services.js` connect pages to the backend. Employee screens
reuse admin components with permission gates; match employee route/sidebar
rules and backend gates when adding a feature. Web Axios chooses token by
current page prefix; admin/employee 401 responses clear only that panel's
session and redirect to its login. FormData content type is set by the browser.

| Admin surface under `FrontEnd/src/pages/Admin/Tabs/` | Backend starting points |
|---|---|
| AdminDashboard | admin.controller; dashboard.service; attention.service |
| Agent | agent/admin controllers; leaderboard/dashboard; incentive controller; target performance |
| EmpCreation | employee.controller; Employee permissions; admin permission route |
| Orders | order.controller; Store directory; invoice controller |
| Delivery | deliveryPartner.controller; delivery.controller; deliveryTrail.service |
| Returns | return.controller and Return model |
| ProductCreation / AllProducts | product.controller; upload middleware; pricing utilities |
| AssignLocation | agent controller location functions; AgentSalesLocation; store controller catalog |
| PaymentInfo | order payment summaries/issues; payment.service |
| CashVerification | cashVerification controller/service; paymentVerification utility |
| Targets | target controller/service; salesTarget controller/service and calendar utils |
| ProductSales | analytics.controller; sales.service |
| CustomNotification | notification controller/service and Notification |

`FrontEnd/src/hooks/useLiveOrders.jsx` reads SSE through fetch with Authorization,
announces/chimes new orders, and dispatches `live:order-placed`,
`live:cash-verification`, `live:delivery-alert` window events to refresh pages.
There is no backend event replay; lists remain the source of truth.

Mobile integration lives in `agent-app/src/api/` and `delivery-app/src/api/`;
types in each `src/types/`. Both share API behavior with the website and use
Bearer tokens. Their `baseUrl.ts` allows development EXPO_PUBLIC_API_URL;
installed builds require HTTPS or fall back to the company live API. Retain
backwards compatibility for installed builds when changing contracts.

## Observations to revisit when relevant

These are source-review findings, not fixes made or a complete penetration/
concurrency audit. Reproduce and choose scope before implementation.

1. **Multi-document failure gaps:** no DB transactions/outbox. Order may exist
   without initial Payment; progress/achievement can be marked before its ledger
   entry; due Payment can exist before Order update if the process crashes.
   Compensation/logging is helpful but not durable reconciliation. Missing
   initial payment records are currently a manual-repair case.
2. **Payment completion depends on client:** no webhook/reconciliation for paid
   QR/checkout never submitted to verify. Checkout creation does not bind purpose/
   agent/order via server-stored intent as QR notes do. Claims use separate QR
   versus payment keys; gateway Payment reference indexes are sparse, not unique.
   Check cross-flow identity, ownership, currency/capture policy, and crash
   recovery before expanding payment APIs.
3. **Offline retries:** per-order locks serialize collections but do not prevent
   a later retry of a partial cash collection from recording it twice when due
   still permits it. Payouts likewise have no durable client request ID.
   Existing payment/payout locks expire after two minutes without renewal;
   new store-management locks use a ten-minute lease.
4. **Returns lack settlement:** no implemented return restocking/refund/credit
   note; returns use read/save transitions. Cancellation restores order stock
   even when a partner is carrying goods, before warehouse handback is recorded.
5. **Metrics differ:** dashboards/leaderboard/collection performance are not
   verified-sales reports. Collection performance aggregates all orders including
   cancelled ones and accepts no date filter despite its comment. Activity
   rewards are not reversed for later cancellations/returns. Monthly achievements
   deliberately remain sticky. Agree metric definitions before changing labels.
6. **Inventory validation:** Product.minOrderQty is stored/exposed but is not
   enforced in placeOrder. Fractional quantities >=1 are accepted even for
   packet products. Stock-edit protection depends on client sending previousStock.
7. **Registration edges:** The Agent email unique index is still case-sensitive;
   current application lookup uses case-insensitive collation and new emails
   are normalized. Existing phone uniqueness remains enforced.
   Store phone duplicates are checked without a unique DB index. The deployed
   27 October hotfix removes the incorrect GPS-only uniqueness check.
   Store upload ID is assigned only after early validations, so an early refusal
   can leave an upload orphaned. Verify multipart cleanup if editing forms.
8. **Access inconsistencies:** delivery partners can still download assigned
   invoices with financial details. Admin tokens have no account/revocation
   lookup. Ordinary HTTP permission refresh is immediate, SSE refresh waits
   until recycle/reconnect. Frontend local permissions are display state only.
9. **Large lists:** orders/products/stores/agents/returns and many histories are
   unpaginated; cash/notification lists have fixed caps. Reports use MongoDB
   aggregates including `$dateTrunc`; actual server compatibility is unverified.
10. **Legacy client helpers:** services.js still defines verifyStoreOtp and
    updateProductPermission targeting absent routes; no callers found in src.
    agentRegistration's missing await was fixed for reapplication; its caller
    now receives response.data. Do not copy the absent-route helpers as patterns.
11. **Operational/schema drift:** URI assembly and historical DB-name caveat;
    package main mismatch; optional invoice renderer fields missing from schema;
    old progress index migration is not performed by code. Verify actual indexes
    before relying on historical schema changes in a live database.

## Validation and next session

Current syntax/static-link checks, route extraction and source fingerprints are
recorded in SOURCE_MAP.md. `npm test` in BackEnd runs isolated regression tests
using synthetic records, a temporary MongoDB replica set and rendered invoice
samples. It never imports server.js or loads .env. The implementation report
records test/build results and explicitly untested integrations. The production
entry point, service-check, seed, backup, restore and deploy scripts were not run.

Next session: read PRODUCTION_ENHANCEMENTS.md before further feature changes or
deployment. For each change, read its mapped code, preserve client contracts and
working-tree edits, implement the requested behavior, verify it appropriately,
then update these notes and affected endpoint/source references.

### December 2026 client updates (local implementation)
- Pack sizes are optional product labels. Each size uses its own existing SKU, stock, applicable prices and minimum. The mobile catalogue groups explicitly sized products with the same name and category. Order lines snapshot the chosen size in the name.
- Product Sales reconciliation uses the selected placement population and the historical cutoff described above. Period receipts on earlier orders are identified separately.
- Mobile devices register through authenticated PUT /api/notifications/device. New Agent and DeliveryPartner inbox records schedule a durable Expo push attempt. Session expiry, revocation and account status are checked before sending. Existing inbox records are not backfilled. Public rate changes notify active approved agents; individual coverage rates notify the affected agent.
- For Android, each EAS project needs its matching Firebase configuration (GOOGLE_SERVICES_JSON file variable or local google-services.json), FCM v1 credentials and a new native build. The API optionally accepts EXPO_ACCESS_TOKEN for Expo enhanced push security. Acceptance by Expo is not confirmation of device delivery.
