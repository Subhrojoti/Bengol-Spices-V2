import { useRef, useState } from "react";
import { Dialog, DialogActions, DialogContent, DialogTitle } from "@mui/material";
import { toast } from "sonner";
import { updateOfficeStore } from "../../../../api/services";
import { field, button, primary, storeTypes } from "./storeFields";

const fields = { storeName: "Store name", ownerName: "Owner name", phone: "Phone number", gstNumber: "GST number",
  street: "Street address", city: "City", state: "State", pincode: "Pincode", latitude: "Latitude", longitude: "Longitude" };
const contactKeys = ["storeName", "ownerName", "phone", "gstNumber"];
const addressKeys = ["street", "city", "state", "pincode"];
const gpsKeys = ["latitude", "longitude"];
const maxLength = { storeName: 120, ownerName: 120, phone: 10, gstNumber: 15, pincode: 6 };

function initialForm(store) {
  return Object.fromEntries(Object.keys(fields).concat("storeType")
    .map(key => [key, String(store[key] ?? store.address?.[key] ?? store.location?.[key] ?? "")]));
}

export default function StoreEditDialog({ store, canEdit, canChangeType, onClose, onSaved }) {
  const [initial] = useState(() => initialForm(store));
  const [form, setForm] = useState(initial);
  const [photo, setPhoto] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const running = useRef(false);
  const typeChanged = form.storeType !== initial.storeType;
  const dirty = photo || Object.keys(form).some(key => form[key] !== initial[key]);
  const save = async event => {
    event.preventDefault();
    if (running.current || !dirty || (typeChanged && !confirmed)) return;
    const changes = {};
    if (typeChanged) changes.storeType = form.storeType;
    if (canEdit) {
      for (const key of contactKeys) if (form[key] !== initial[key]) changes[key] = form[key].trim();
      if (addressKeys.some(key => form[key] !== initial[key])) {
        changes.address = Object.fromEntries(addressKeys.map(key => [key, form[key].trim()]));
      }
      if (gpsKeys.some(key => form[key] !== initial[key])) {
        changes.location = Object.fromEntries(gpsKeys.map(key => [key, form[key].trim() ? Number(form[key]) : null]));
      }
    }
    const versions = { expectedDetailsVersion: store.detailsVersion ?? 0, expectedOwnershipVersion: store.ownershipVersion ?? 0 };
    let body = { changes, ...versions };
    if (photo) {
      body = new FormData();
      body.append("changes", JSON.stringify(changes));
      for (const [key, value] of Object.entries(versions)) body.append(key, String(value));
      body.append("image", photo);
    }
    running.current = true;
    setBusy(true);
    setError("");
    try {
      await updateOfficeStore(store.consumerId, body);
      toast.success("Store details saved");
      onSaved();
    } catch (failure) {
      setError(failure.response?.data?.message || "Could not save the store details.");
    } finally {
      running.current = false;
      setBusy(false);
    }
  };
  const input = key => <label className="space-y-1 text-sm font-medium text-slate-700" key={key}>{fields[key]}
    <input value={form[key]} onChange={event => setForm(current => ({ ...current, [key]: event.target.value }))}
      maxLength={maxLength[key] ?? 300} inputMode={gpsKeys.includes(key) ? "decimal" : ["phone", "pincode"].includes(key) ? "numeric" : undefined}
      className={field} />
  </label>;
  return <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="sm" aria-labelledby="edit-store-title">
    <DialogTitle id="edit-store-title">Edit {store.storeName}</DialogTitle>
    <DialogContent dividers>
      <form id="edit-office-store" onSubmit={save}>
        <fieldset disabled={busy} className="space-y-4">
          {canEdit && <>
            <div className="grid gap-3 sm:grid-cols-2">{[...contactKeys, ...addressKeys].map(input)}</div>
            <div className="grid gap-3 sm:grid-cols-2">{gpsKeys.map(input)}</div>
            <label className="block space-y-1 text-sm font-medium text-slate-700">Replace store photograph
              <input type="file" accept="image/jpeg,image/png" className={field} onChange={event => setPhoto(event.target.files?.[0] ?? null)} />
            </label>
          </>}
          {canChangeType && <label className="block space-y-1 text-sm font-medium text-slate-700">Store type
            <select value={form.storeType} className={field} onChange={event => {
              setForm(current => ({ ...current, storeType: event.target.value }));
              setConfirmed(false);
            }}>
              {Object.entries(storeTypes).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
          </label>}
          {typeChanged && <label className="flex gap-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/50 dark:text-amber-100">
            <input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />
            <span>Use the new store type for future orders. Agents will review current prices when editing an existing draft.</span>
          </label>}
          {error && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{error}</p>}
        </fieldset>
      </form>
    </DialogContent>
    <DialogActions>
      <button type="button" className={button} disabled={busy} onClick={onClose}>Cancel</button>
      <button type="submit" form="edit-office-store" className={primary} disabled={busy || !dirty || (typeChanged && !confirmed)}>
        {busy ? "Saving…" : "Save store details"}
      </button>
    </DialogActions>
  </Dialog>;
}
