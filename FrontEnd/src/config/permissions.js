/**
 * The employee permission set, grouped for readability.
 *
 * Keys must match the `permissions` paths on the Employee model exactly — a
 * typo here silently grants nothing. Kept in one file because both the admin
 * editor and an employee's own profile render this list, and two copies
 * would drift.
 */
export const PERMISSION_GROUPS = [
  {
    group: "Operations",
    items: [
      { key: "canManageManufacturing", label: "Manage Manufacturing and raw materials" },
      { key: "canViewTeamDetails", label: "View Team Details (all teams, read only by default)" },
      { key: "canOperateTeamOrders", label: "Apply order and delivery code permissions in Teams (requires View Team Details)" },
    ],
  },
  {
    group: "Orders",
    items: [
      { key: "canGetAllOrders", label: "View All Orders" },
      { key: "canViewBills", label: "View Bills & Download Invoices" },
      { key: "canConfirmOrders", label: "Confirm Orders" },
      { key: "canCancelOrders", label: "Cancel Orders" },
      { key: "canAssignDelivery", label: "Assign Delivery" },
      { key: "canAssignReturn", label: "Assign Returns" },
    ],
  },
  {
    group: "People",
    items: [
      { key: "canManageAgents", label: "Manage Agents" },
      { key: "canViewStoreReports", label: "View Store Reports" },
      { key: "canViewDeliveryAttendance", label: "View Delivery Partner Attendance" },
      { key: "canTrackDeliveryLocations", label: "View Precise Delivery Partner Locations" },
      { key: "canViewAgentAttendance", label: "View Agent Attendance" },
      { key: "canTrackAgentLocations", label: "View Precise Agent Locations" },
      { key: "canViewStores", label: "View Stores" },
      { key: "canEditStores", label: "Edit Store Details" },
      { key: "canChangeStoreType", label: "Change Store Type" },
      { key: "canTransferStores", label: "Transfer Stores" },
      { key: "canViewDeliveryCodes", label: "View Delivery Verification Codes" },
      { key: "canBulkRevealDeliveryCodes", label: "Reveal All Filtered Delivery Codes" },
      { key: "canExportUnmaskedDeliveryCodes", label: "Export Unmasked Delivery Codes" },
      { key: "canReviewStoreChanges", label: "Review Store Change Requests" },
      { key: "canAssignLocations", label: "Assign Locations" },
      { key: "canPayoutIncentives", label: "Manage Incentives" },
      { key: "canGetAllDeliveryPartners", label: "View Delivery Partners" },
      { key: "canManageDeliveryPartners", label: "Manage Delivery Partners" },
    ],
  },
  {
    group: "Catalog",
    items: [
      { key: "canManageProducts", label: "Manage Products" },
      { key: "canViewCatalogue", label: "View Catalogue Preview" },
      { key: "canManageOrderMinimum", label: "Manage Aggregate Order Minimum" },
    ],
  },
  {
    group: "Performance",
    items: [
      { key: "canViewDashboardSummary", label: "View Dashboard Summary" },
      { key: "canSeePaymentInfo", label: "View Payment Info" },
      { key: "canResolvePaymentIssues", label: "Refund & Resolve Online Payment Issues" },
      { key: "canExtendDueDates", label: "Extend Payment Due Dates" },
      { key: "canVerifyPayments", label: "Verify Payments & Record Office Receipts" },
      { key: "canSetTargets", label: "Manage Daily Targets" },
      { key: "canManageNotifications", label: "Manage Notifications" },
    ],
  },
];

export const PERMISSION_KEYS = PERMISSION_GROUPS.flatMap((g) =>
  g.items.map((i) => i.key),
);
