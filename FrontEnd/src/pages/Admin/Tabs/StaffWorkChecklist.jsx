import { Link } from "react-router-dom";
import usePanelBasePath from "../../../hooks/usePanelBasePath";
import usePanelPermission from "../../../hooks/usePanelPermission";

const action = "inline-block rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 disabled:opacity-50";

export default function StaffWorkChecklist({ review, partner = false, onUnassign, busy = false, onTransfer }) {
  const base = usePanelBasePath();
  const canViewOrders = usePanelPermission("canGetAllOrders");
  const canAssign = usePanelPermission("canAssignDelivery");
  const canVerify = usePanelPermission("canVerifyPayments");
  const canReturns = usePanelPermission("canAssignReturn");
  const canSeePaymentInfo = usePanelPermission("canSeePaymentInfo");
  if (!review) return null;
  if (review.allowed) return <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">No outstanding work was found for this action.</p>;
  const groups = [
    ["orders", "Open orders", partner ? "Unassign before dispatch or use the normal handover and reassignment workflow for deliveries already on the road." : "Review each order. Confirm and complete real orders or cancel test orders through Orders."],
    ["returns", "Open returns and pickups", "Complete the return or reassign the pickup in Return management."],
    ["cash", "Cash awaiting verification", "Review each payment in Cash Verification."],
    ["payments", "Unresolved online payments or QR codes", "Review the payment in Payment Info before continuing."],
    ["stores", "Active stores", "Transfer or archive the stores before removing the account."],
  ];
  const orderLink = row => {
    const key = encodeURIComponent(row.orderId);
    if (!row.warehouseId) return `${base}/order-management?order=${key}`;
    const area = row.warehouseId.startsWith("TM-") ? "teams" : "warehouses";
    return `${base}/${area}/${encodeURIComponent(row.warehouseId)}/orders?q=${key}`;
  };
  return <section aria-label="Outstanding work checklist" className="space-y-3 rounded-xl border border-amber-200 bg-amber-50/40 p-3 text-sm text-slate-700">
    <h3 className="font-semibold text-slate-900">Outstanding work checklist</h3>
    {review.restricted && <p>Some outstanding work belongs to a restricted team or warehouse. Ask Admin to review those records.</p>}
    {groups.map(([key, title, description]) => {
      const group = review[key];
      if (!group?.rows.length) return null;
      return <section key={key} className="space-y-1">
        <h4 className="font-semibold">{title} ({group.rows.length}{group.more ? "+" : ""})</h4>
        <p className="text-xs text-slate-600">{description}</p>
        <ul className="max-h-52 space-y-1 overflow-y-auto">
          {group.rows.map(row => <li className="flex flex-wrap items-center gap-2 rounded-lg bg-white p-2" key={row._id}>
            <span className="min-w-0 flex-1 break-words">
              <strong>{row.returnId || row.orderId || row.consumerId || row.key || row._id}</strong>
              {row.returnId && row.orderId ? ` · ${row.orderId}` : ""}
              {row.deliveryAddress?.storeName || row.storeName ? ` · ${row.deliveryAddress?.storeName || row.storeName}` : ""}
              {row.status || row.verification?.status ? ` · ${(row.status || row.verification.status).replaceAll("_", " ")}` : ""}
              {key === "orders" && row.unassignBlocker && <span className="block text-xs text-amber-800">{row.unassignBlocker}</span>}
            </span>
            {key === "orders" && canViewOrders && <Link className={action} to={orderLink(row)}>Open order</Link>}
            {key === "orders" && partner && canAssign && row.canUnassign !== false && onUnassign && ["ASSIGNED", "CONFIRMED"].includes(row.status) &&
              <button type="button" className={action} disabled={busy} onClick={() => onUnassign(row)}>Unassign</button>}
          </li>)}
        </ul>
        {group.more && <p className="text-xs text-slate-500">Refresh after resolving these records to see more.</p>}
        {key === "stores" && onTransfer && <button type="button" className={action} disabled={busy} onClick={onTransfer}>Transfer stores</button>}
        {key === "returns" && canReturns && <Link className={action} to={`${base}/return-management`}>Open returns</Link>}
        {key === "cash" && canVerify && <Link className={action} to={`${base}/cash-verification`}>Open cash verification</Link>}
        {key === "payments" && canSeePaymentInfo && <Link className={action} to={`${base}/payment-summary`}>Open payment info</Link>}
      </section>;
    })}
  </section>;
}
