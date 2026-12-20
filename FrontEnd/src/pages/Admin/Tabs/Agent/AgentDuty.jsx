import { lazy, Suspense, useEffect, useState } from "react";
import { getPermissions } from "../../../../utils/permissionUtils";
import axios from "../../../../api/axiosInstance";
import { downloadCsv } from "../../../../utils/csv";
import { button, field } from "../Stores/storeFields";

const DutyMap = lazy(() => import("./AgentDutyMap"));
const panel = "min-w-0 rounded-xl border border-slate-200 bg-white p-4 sm:p-5";
const filterLabel = "grid min-w-0 gap-1.5 text-xs font-semibold text-slate-600";
const filterField = `${field} h-10 min-w-0`;
const india = { timeZone: "Asia/Kolkata" };
const day = date => new Intl.DateTimeFormat("en-CA", india).format(date);
const dateTime = value => value ? new Date(value).toLocaleString("en-IN", { ...india, dateStyle: "medium", timeStyle: "short" }) : "—";
const duration = seconds => `${Math.floor(seconds / 3600)}h ${Math.floor(seconds / 60) % 60}m`;
const reportColumns = delivery => [
  { header: delivery ? "Delivery partner ID" : "Agent ID", value: row => row.agentId },
  { header: delivery ? "Delivery partner" : "Agent", value: row => row.name },
  { header: "Warehouse", value: row => row.warehouseId || "Main Operations" },
  { header: "Duty started (India)", value: row => dateTime(row.startedAt) },
  { header: "Duty ended (India)", value: row => row.endedAt && dateTime(row.endedAt) },
  { header: "Duty minutes in period", value: row => row.open ? "" : Math.floor(row.seconds / 60) },
  { header: delivery ? "Deliveries completed" : "Orders placed", value: row => row.activity?.orders },
  { header: "Verified collections", value: row => row.activity?.collections },
];

export default function AgentDuty({ warehouseId, warehouseName = "Main Operations", permissions }) {
  const grants = warehouseId ? permissions : window.location.pathname.startsWith("/employee") ? getPermissions() : null;
  const agents = !grants || grants.canViewAgentAttendance;
  const partners = !grants || grants.canViewDeliveryAttendance;
  const [showPartners, setShowPartners] = useState(false);
  const delivery = !agents || (partners && showPartners);
  const base = (warehouseId ? `/api/warehouses/${encodeURIComponent(warehouseId)}` : "/admin") + (delivery ? "/delivery-duty" : "/agent-duty");
  return <DutyReport key={`${warehouseId}:${Boolean(agents)}:${Boolean(partners)}`} {...{ base, warehouseId, warehouseName, agents, partners, delivery, setShowPartners }} />;
}

function DutyReport({ base, warehouseId, warehouseName, agents, partners, delivery, setShowPartners }) {
  const today = day(new Date());
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [agent, setAgent] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [selectedId, setSelected] = useState(null);
  const selected = result?.canTrack && result.shifts.find(row => row.id === selectedId && row.lastLocation);
  const [track, setTrack] = useState(null);
  const [trackError, setTrackError] = useState("");
  const [showMap, setShowMap] = useState(false);
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    const controller = new AbortController();
    let running = false;
    const load = async () => {
      if (running || document.hidden) return;
      running = true;
      try {
        const { data } = await axios.get(base, { params: { from, to, agentId: agent || undefined, status: status || undefined, page }, signal: controller.signal });
        if (!controller.signal.aborted) {
          setResult(data); setError(""); setNow(Date.now());
          setSelected(current => data.canTrack && data.shifts.some(row => row.id === current && row.lastLocation) ? current : null);
          if (!data.canTrack) { setShowMap(false); setTrack(null); setTrackError(""); }
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          setError(err.response?.data?.message || "Could not load attendance.");
          if ([401, 403, 404].includes(err.response?.status)) { setResult(null); setSelected(null); setTrack(null); setShowMap(false); }
        }
      } finally { running = false; }
    };
    void load();
    const timer = setInterval(load, 30_000);
    document.addEventListener("visibilitychange", load);
    return () => { controller.abort(); clearInterval(timer); document.removeEventListener("visibilitychange", load); };
  }, [base, from, to, agent, status, page, refresh]);

  useEffect(() => {
    if (!selected || !result?.canTrack) return;
    const controller = new AbortController();
    axios.get(`${base}/${encodeURIComponent(selected.id)}/track`, { signal: controller.signal })
      .then(({ data }) => { if (!controller.signal.aborted) setTrack(data); })
      .catch(err => {
        if (controller.signal.aborted) return;
        setTrack(null);
        if ([401, 403, 404].includes(err.response?.status)) {
          setSelected(null); setResult(null); setShowMap(false); setRefresh(value => value + 1);
        } else setTrackError(err.response?.data?.message || "Could not load location history.");
      });
    return () => controller.abort();
  }, [base, selected, result?.canTrack]);

  const reset = () => { setPage(1); setResult(null); setSelected(null); setTrack(null); setTrackError(""); };
  const period = days => {
    reset();
    setTo(today);
    setFrom(day(new Date(Date.now() - (days - 1) * 86_400_000)));
  };
  const selectTrack = shift => { setTrack(null); setTrackError(""); setSelected(shift.id); };
  const exportRows = async () => {
    setExporting(true);
    setError("");
    try {
      const params = { from, to, agentId: agent || undefined, status: status || undefined };
      const first = (await axios.get(base, { params })).data;
      if (first.pages > 100) throw new Error("Choose a shorter period or a single person for this report.");
      const rows = [...first.shifts];
      for (let number = 2; number <= first.pages; number += 1) {
        const { data } = await axios.get(base, { params: { ...params, page: number } });
        rows.push(...data.shifts);
      }
      downloadCsv(`${delivery ? "delivery" : "agent"}-attendance-${today}.csv`, reportColumns(delivery), rows);
    } catch (err) { setError(err.response?.data?.message || err.message || "Could not export attendance."); }
    finally { setExporting(false); }
  };
  const markers = (result?.shifts || []).filter(row => row.open && row.lastLocation).map(row => ({
    ...row.lastLocation, id: row.id, name: row.name,
    stale: Boolean(error) || now - Date.parse(row.lastLocation.capturedAt) > Math.max(300, result.intervalSeconds * 3) * 1000,
  }));

  return <section className={`min-w-0 space-y-5 ${warehouseId ? "" : "p-4 sm:p-6"}`}>
    <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 sm:items-center">
      <div className="min-w-0">
        <h1 className="text-xl font-semibold text-slate-900">Attendance & Live Tracking</h1>
        <p className="mt-1 text-sm text-slate-500">{warehouseName} · {delivery ? "Delivery partners" : "Agents"} · India time</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={button} onClick={() => setRefresh(value => value + 1)}>Refresh</button>
        <button type="button" className={button} disabled={!result?.total || exporting} onClick={exportRows}>{exporting ? "Preparing report…" : "Export attendance"}</button>
        {result?.canTrack && <button type="button" className={button} aria-pressed={showMap} onClick={() => setShowMap(value => !value)}>{showMap ? "Hide live map" : "Show live map"}</button>}
      </div>
    </header>
    <div className={`${panel} space-y-4`}>
      <div className="flex flex-wrap gap-2">
        {agents && partners && <select aria-label="Staff type" className={button} value={delivery ? "delivery" : "agent"}
          onChange={event => { reset(); setAgent(""); setShowMap(false); setShowPartners(event.target.value === "delivery"); }}>
          <option value="agent">Agents</option><option value="delivery">Delivery partners</option>
        </select>}
        {[["Today", 1], ["Last 7 days", 7], ["Last 30 days", 30]].map(([label, days]) =>
          <button key={days} className={button} type="button" onClick={() => period(days)}>{label}</button>)}
      </div>
      <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2 xl:grid-cols-4">
        <label className={filterLabel}>From<input className={filterField} type="date" value={from} onChange={event => { reset(); setFrom(event.target.value); }} /></label>
        <label className={filterLabel}>To<input className={filterField} type="date" value={to} onChange={event => { reset(); setTo(event.target.value); }} /></label>
        <label className={filterLabel}>{delivery ? "Delivery partner" : "Agent"}<select className={filterField} value={agent} onChange={event => { reset(); setAgent(event.target.value); }}>
          <option value="">{delivery ? "All delivery partners" : "All agents"}</option>
          {(result?.agents || []).map(option => <option key={option.id} value={option.id}>{option.name} · {option.id}</option>)}
        </select></label>
        <label className={filterLabel}>Shift status<select className={filterField} value={status} onChange={event => { reset(); setStatus(event.target.value); }}>
          <option value="">All shifts</option><option value="on">On duty</option><option value="off">Ended shifts</option>
        </select></label>
      </div>
    </div>
    {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
    {result?.canTrack && showMap && <div className={panel}>
      <h2 className="mb-1 font-semibold text-slate-900">On-duty locations</h2>
      <p className="mb-3 text-xs text-slate-500">Locations on this page. Grey markers show a stale GPS reading.</p>
      {markers.length ? <Suspense fallback={<p>Loading map…</p>}><DutyMap points={markers} /></Suspense> : <p className="text-sm text-slate-500">No on-duty location readings match these filters.</p>}
    </div>}
    <div className="min-w-0 overflow-x-auto rounded-xl border border-slate-200 bg-white">
      {result?.shifts.length ? <table className="w-full text-left text-sm">
        <thead className="border-b border-slate-200 bg-slate-50 text-xs text-slate-600"><tr>
          {[delivery ? "Delivery partner" : "Agent", "Shift", "Clock-in", "Clock-out", "Closed duty time", "Sign-ins on start date", "Activity", ...(result.canTrack ? ["Last GPS", ""] : [])].map(label => <th className="whitespace-nowrap px-4 py-3" key={label} scope="col">{label}</th>)}
        </tr></thead>
        <tbody className="divide-y divide-slate-200">
          {result.shifts.map(shift => <tr key={shift.id}>
            <td className="whitespace-nowrap px-4 py-3 font-semibold text-slate-900">{shift.name}<span className="block font-normal text-slate-500">{shift.agentId}</span></td>
            <td className="whitespace-nowrap px-4 py-3"><span className={`rounded-full px-2 py-1 text-xs font-medium ${shift.open ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-600"}`}>{shift.open ? "On duty" : "Off duty"}</span></td>
            <td className="whitespace-nowrap px-4 py-3">{dateTime(shift.startedAt)}</td><td className="whitespace-nowrap px-4 py-3">{dateTime(shift.endedAt)}</td>
            <td className="whitespace-nowrap px-4 py-3">{shift.open ? "Open shift" : duration(shift.seconds)}</td>
            <td className="whitespace-nowrap px-4 py-3 text-xs text-slate-600">{shift.login ? <>
              <span className="block">First {dateTime(shift.login.firstAt)}</span>
              <span className="block">Last {dateTime(shift.login.lastAt)}</span>
            </> : "—"}</td>
            <td className="whitespace-nowrap px-4 py-3 text-xs text-slate-600">{shift.activity ? <>
              <span className="block">{shift.activity.orders} {delivery ? "deliveries completed" : "orders placed"}</span>
              <span className="block">{shift.activity.collections} verified collections</span>
            </> : "—"}</td>
            {result.canTrack && <>
              <td className="whitespace-nowrap px-4 py-3">{shift.lastLocation ? dateTime(shift.lastLocation.capturedAt) : "Unavailable"}
                {shift.open && shift.lastLocation && now - Date.parse(shift.lastLocation.capturedAt) > Math.max(300, result.intervalSeconds * 3) * 1000 && <span className="block text-xs text-slate-500">Stale reading</span>}</td>
              <td className="px-4 py-3">{shift.lastLocation && <button type="button" className={button} onClick={() => selectTrack(shift)}>View track</button>}</td>
            </>}
          </tr>)}
        </tbody>
      </table> : <p className="px-4 py-6 text-sm text-slate-500 sm:px-6">{result ? "No duty shifts match these filters." : error ? "Attendance unavailable." : "Loading attendance…"}</p>}
    </div>
    {result?.pages > 1 && <div className="flex items-center justify-between gap-2">
      <button type="button" className={button} disabled={page <= 1} onClick={() => setPage(value => value - 1)}>Previous</button>
      <span className="text-sm text-slate-500">Page {page} of {result.pages}</span>
      <button type="button" className={button} disabled={page >= result.pages} onClick={() => setPage(value => value + 1)}>Next</button>
    </div>}
    {selected && result?.canTrack && <div className={panel}>
      <header className="mb-3 flex items-center justify-between gap-2">
        <h2 className="font-semibold text-slate-900">{selected.name} · Movement history</h2>
        <button type="button" className={button} onClick={() => { setSelected(null); setTrack(null); setTrackError(""); }}>Close</button>
      </header>
      {trackError ? <p role="alert" className="text-sm text-rose-700">{trackError}</p> : track ? (
        track.points.length ? <>
          <p className="mb-3 text-sm text-slate-500">{track.points.length} location readings · {(track.metres / 1000).toFixed(2)} km estimated from recorded segments{track.truncated ? " · Most recent readings" : ""}</p>
          <Suspense fallback={<p>Loading map…</p>}><DutyMap points={track.points} segments={track.segments} /></Suspense>
        </> : <p className="text-sm text-slate-500">No retained GPS readings for this shift.</p>
      ) : <p className="text-sm text-slate-500">Loading location history…</p>}
    </div>}
  </section>;
}
