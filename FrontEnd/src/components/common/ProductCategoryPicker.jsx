import { useEffect, useState } from "react";
import { addProductCategory, getProductCategories } from "../../api/services";
import usePanelBasePath from "../../hooks/usePanelBasePath";

export default function ProductCategoryPicker({ value, onSelect, className }) {
  const canAdd = usePanelBasePath() === "/admin";
  const [categories, setCategories] = useState([]);
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState("loading");
  const [draft, setDraft] = useState(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    getProductCategories({ signal: controller.signal }).then(list => {
      if (controller.signal.aborted) return;
      setCategories(list);
      setStatus("ready");
    }).catch(() => { if (!controller.signal.aborted) setStatus("error"); });
    return () => controller.abort();
  }, [attempt]);

  async function addCategory() {
    if (saving || !draft?.trim()) return;
    setSaving(true);
    setSaveError("");
    try {
      const name = await addProductCategory(draft);
      setCategories(previous => [...new Set([...previous, name])]);
      onSelect(name);
      setDraft(null);
    } catch (error) {
      setSaveError(error.response?.data?.message || "Could not add the category. Try again.");
    } finally {
      setSaving(false);
    }
  }

  return <div className="min-w-0 space-y-2">
    <select aria-label="Product category" value={value} onChange={e => onSelect(e.target.value)} className={className}>
      <option value="" disabled>{status === "loading" ? "Loading categories…" : "Select a category"}</option>
      {value && !categories.includes(value) && <option value={value}>{value} (current)</option>}
      {categories.map(name => <option key={name} value={name}>{name}</option>)}
    </select>
    {status === "error" && <div role="alert" className="text-sm text-slate-600">Could not load categories. <button className="text-blue-700 underline" type="button" onClick={() => { setStatus("loading"); setAttempt(n => n + 1); }}>Retry</button></div>}
    {canAdd && status === "ready" && (draft === null ? (
      <button type="button" onClick={() => setDraft("")} className="text-sm font-medium text-blue-700">+ Add category</button>
    ) : (
      <div className="space-y-2 rounded-lg border border-slate-200 p-2">
        <input aria-label="New category name" placeholder="New category name" maxLength={60} value={draft} onChange={e => setDraft(e.target.value)} disabled={saving} className={className} onKeyDown={event => {
          if (event.key === "Enter") { event.preventDefault(); void addCategory(); }
        }} />
        {saveError && <p role="alert" className="text-xs text-rose-600">{saveError}</p>}
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-sm">
          <button type="button" disabled={saving || !draft.trim()} onClick={addCategory} className="font-medium text-blue-700 disabled:opacity-50">{saving ? "Adding…" : "Add category"}</button>
          <button type="button" disabled={saving} onClick={() => { setDraft(null); setSaveError(""); }} className="text-slate-600">Cancel</button>
        </div>
      </div>
    ))}
  </div>;
}
