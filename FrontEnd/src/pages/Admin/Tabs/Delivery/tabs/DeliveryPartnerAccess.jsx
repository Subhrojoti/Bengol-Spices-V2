import { useCallback, useEffect, useId, useRef, useState } from "react";
import api from "../../../../../api/axiosInstance";
import ConfirmDialog from "../../../../../components/common/ConfirmDialog";
import useLatestRequest from "../../../../../hooks/useLatestRequest";
import StaffWorkChecklist from "../../StaffWorkChecklist";

const button = "rounded-lg border border-slate-200 px-3 py-2 text-sm font-medium text-slate-700 disabled:opacity-50";
const field = "mt-1 block w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm";

export default function DeliveryPartnerAccess({ partner, initialOrder = null, onBack, onChanged }) {
  const path = `/admin/delivery-partners/${encodeURIComponent(partner._id)}`;
  const actionId = useId();
  const running = useRef(false);
  const begin = useLatestRequest();
  const [review, setReview] = useState(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [reason, setReason] = useState("");
  const [testAccount, setTestAccount] = useState(false);
  const [identifier, setIdentifier] = useState("");
  const [busy, setBusy] = useState(false);
  const [target, setTarget] = useState(initialOrder);
  const [action, setAction] = useState("");
  const chooseAction = next => {
    setAction(next);
    setReason("");
    setIdentifier("");
    setTestAccount(false);
  };
  const load = useCallback(async () => {
    const request = begin();
    setReview(null);
    try {
      const { data } = await api.get(`${path}/access-review`, { signal: request.signal });
      if (request.current()) setReview(data);
    } catch (failure) {
      if (request.current()) setError(failure.response?.data?.message || "Could not load outstanding work. Retry the review.");
    }
  }, [begin, path]);
  useEffect(() => { void load(); }, [load]);

  const apply = async () => {
    if (running.current) return;
    running.current = true;
    setBusy(true); setError(""); setMessage("");
    try {
      const { data } = await api.post(target ? `${path}/orders/${encodeURIComponent(target.orderId)}/unassign` : `${path}/access`,
        { requestId: crypto.randomUUID(), action, reason, confirmIdentifier: identifier, testDataConfirmed: testAccount });
      setMessage(data.message);
      if (target) window.dispatchEvent(new Event("admin:management-changed"));
      if (!target) {
        onChanged(data.status);
        chooseAction("");
        if (data.status === "DELETED") return;
      }
      await load();
    } catch (failure) {
      setError(failure.response?.data?.message || "Could not update the account or assignment. Refresh before retrying.");
      chooseAction("");
      await load();
    } finally {
      running.current = false;
      setBusy(false); setTarget(null);
    }
  };
  const removing = action === "DELETE_TEST_ACCOUNT";
  const label = removing ? "Delete test account only" : action === "REACTIVATE" ? "Reactivate" : "Deactivate";
  return <div className="space-y-3">
    <div className="flex flex-wrap gap-2"><button className={button} disabled={busy} onClick={onBack}>Full test data cleanup</button>
      <button className={button} disabled={busy} onClick={() => { chooseAction(""); setMessage(""); setError(""); void load(); }}>Refresh review</button></div>
    {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
    {message && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p>}
    {!review && !error && <p role="status" className="text-sm text-slate-600">Reviewing outstanding work…</p>}
    {review && <>
      <StaffWorkChecklist review={review} partner busy={busy} onUnassign={setTarget} />
      <fieldset disabled={busy} className="space-y-3 rounded-xl border border-slate-200 p-3">
        <legend className="px-1 text-sm font-semibold text-slate-900">Account action</legend>
        <div><label htmlFor={actionId} className="block text-sm text-slate-700">Action</label><select id={actionId} className={field} value={action} onChange={e => chooseAction(e.target.value)}>
          <option value="">Choose an action</option>
          {review.partner.status === "ACTIVE" && <option value="DEACTIVATE">Deactivate access</option>}
          {review.partner.status === "INACTIVE" && <option value="REACTIVATE">Reactivate access</option>}
          <option value="DELETE_TEST_ACCOUNT">Delete test account only · keep business history</option>
        </select></div>
        {action && <><label className="block text-sm text-slate-700">Reason<textarea className={field} value={reason} maxLength={500} onChange={e => setReason(e.target.value)} /></label>
          {removing && <>
            <p className="text-sm text-slate-600">Orders, delivery history, payments, returns and stored files are retained. This removes the test login and its dispatch mappings.</p>
            <label className="block text-sm text-slate-700">Type partner ID {partner._id}<input className={field} value={identifier} onChange={e => setIdentifier(e.target.value)} /></label>
            <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={testAccount} onChange={e => setTestAccount(e.target.checked)} />I confirm this is a test account and its removal is permanent.</label>
          </>}
          <button className={button} disabled={!reason.trim() || (action !== "REACTIVATE" && !review.allowed) || (removing && (!testAccount || identifier !== partner._id))}
            onClick={apply}>{label}</button>
        </>}
      </fieldset>
    </>}
    {target && <ConfirmDialog open busy={busy} title={`Unassign ${target.orderId}?`} description="The order will return to Confirmed and can be assigned again in Dispatch."
      confirmLabel="Unassign order" onClose={() => setTarget(null)} onConfirm={apply} />}
  </div>;
}
