import { lazy, Suspense, useEffect, useState } from "react";
import { readWarehouse } from "../../../../api/warehouses";
import useWarehouseData from "./useWarehouseData";
import WarehouseReadState from "./WarehouseReadState";
import { button, field } from "../Stores/storeFields";

const DutyMap = lazy(() => import("../Agent/AgentDutyMap"));
const panel = "rounded-xl border border-slate-200 bg-white p-4";
const refreshMs = 30_000;
const dateTime = value => value ? new Date(value).toLocaleString("en-IN", {
  timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short",
}) : "—";
const availability = { ON_DUTY: "On duty", OFF_DUTY: "Off duty", INACTIVE: "Inactive account", ACTIVE_ACCOUNT: "Active account" };
const locationStates = { LIVE: "Live", LAST_KNOWN: "Last known", UNAVAILABLE: "No GPS reading", NOT_TRACKED: "GPS unavailable for delivery partners" };
const memberKey = member => `${member.role}:${member.id}`;

function MemberTrack({ id, member }) {
  const request = useWarehouseData(id, `team-locations/${member.role}/${encodeURIComponent(member.shiftId)}/track`);
  const track = request.data;
  if (!track) return <WarehouseReadState request={request} />;
  return <div className={`${panel} space-y-2`}>
    <h2 className="font-semibold">{member.name} · Latest duty route</h2>
    <p className="text-sm text-slate-600">{dateTime(track.shift.startedAt)} – {track.shift.endedAt ? dateTime(track.shift.endedAt) : "On duty"}</p>
    {track.points.length ? <>
      <p className="text-sm text-slate-600">{track.points.length} readings · {(track.metres / 1000).toFixed(2)} km estimated from recorded segments{track.truncated && " · Most recent readings"}</p>
      <Suspense fallback={<p>Loading map…</p>}><DutyMap points={track.points} segments={track.segments} /></Suspense>
    </> : <p>No retained GPS readings for this shift.</p>}
  </div>;
}

export default function TeamLocations({ id }) {
  const [reply, setReply] = useState(null);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState("");
  const [showMap, setShowMap] = useState(false);
  const [trackKey, setTrackKey] = useState("");
  const [revision, refresh] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let waiting = false;
    const load = async () => {
      if (document.hidden || waiting) return;
      waiting = true;
      try {
        const data = await readWarehouse(id, "team-locations", null, controller.signal);
        if (controller.signal.aborted) return;
        setReply(data);
        setError("");
        setSelected(current => current && !data.members.some(member => memberKey(member) === current) ? "" : current);
      } catch (failure) {
        if (controller.signal.aborted) return;
        setError(failure.response?.data?.message || "Could not refresh member locations.");
        if ([401, 403, 404].includes(failure.response?.status)) setReply(null);
      } finally {
        waiting = false;
      }
    };
    void load();
    const timer = setInterval(load, refreshMs);
    document.addEventListener("visibilitychange", load);
    return () => { controller.abort(); clearInterval(timer); document.removeEventListener("visibilitychange", load); };
  }, [id, revision]);

  const members = reply?.members || [];
  const visible = selected ? members.filter(member => memberKey(member) === selected) : members;
  const tracked = !error && visible.find(member => member.shiftId && memberKey(member) === trackKey);
  const stateOf = member => error && member.locationState === "LIVE" ? "LAST_KNOWN" : member.locationState;
  const points = visible.filter(member => member.lastLocation).map(member => ({
    ...member.lastLocation, id: member.id, name: member.name, stale: stateOf(member) !== "LIVE",
  }));

  return <section className="min-w-0 space-y-4">
    <div className={`${panel} flex flex-wrap items-end gap-3`}>
      <label className="min-w-0">Team member<select className={field} value={selected} onChange={event => { setSelected(event.target.value); setTrackKey(""); }}>
        <option value="">All team members</option>
        {members.map(member => <option key={memberKey(member)} value={memberKey(member)}>{member.name} · {member.role === "AGENT" ? "Agent" : "Delivery Partner"}</option>)}
      </select></label>
      <button type="button" className={button} onClick={() => refresh(value => value + 1)}>Refresh locations</button>
      <button type="button" className={button} aria-pressed={showMap} disabled={!points.length && !showMap}
        onClick={() => setShowMap(value => !value)}>{showMap ? "Hide map" : "Show map"}</button>
      {reply && <p className="text-xs text-slate-600">Last checked {dateTime(reply.observedAt)} · India time</p>}
    </div>
    {error && <p role="alert" className={`${panel} text-sm text-rose-700`}>{error}</p>}
    {!reply && !error && <p role="status" className="text-sm text-slate-600">Loading team locations…</p>}
    {showMap && points.length > 0 && <div className={panel}>
      <p className="mb-3 text-sm text-slate-600">Green markers are recent on-duty readings. Grey markers are last-known readings.</p>
      <Suspense fallback={<p>Loading map…</p>}><DutyMap points={points} /></Suspense>
    </div>}
    {tracked && <MemberTrack key={`${tracked.shiftId}:${tracked.availability}:${tracked.lastLocation?.capturedAt}`} id={id} member={tracked} />}
    {reply && <div className={`${panel} grid gap-3 sm:grid-cols-2 xl:grid-cols-3`}>
      {visible.length ? visible.map(member => <article key={memberKey(member)} className="min-w-0 space-y-2 rounded-lg border border-slate-200 p-3">
        <h2 className="break-words font-semibold text-slate-900">{member.name}</h2>
        <p className="text-sm text-slate-600">{member.role === "AGENT" ? "Agent" : "Delivery Partner"} · {availability[member.availability]}</p>
        <p className={`text-sm font-medium ${stateOf(member) === "LIVE" ? "text-emerald-700" : "text-slate-700"}`}>{locationStates[stateOf(member)]}</p>
        {member.lastLocation && <p className="text-xs tabular-nums text-slate-600">{member.lastLocation.latitude.toFixed(5)}, {member.lastLocation.longitude.toFixed(5)} · Last update {dateTime(member.lastLocation.capturedAt)}</p>}
        {member.shiftId && !error && <button className={button} aria-pressed={tracked === member} onClick={() => setTrackKey(tracked === member ? "" : memberKey(member))}>
          {tracked === member ? "Hide route" : "View duty route"}
        </button>}
      </article>) : <p className="text-sm text-slate-600">No members are assigned to this team.</p>}
    </div>}
  </section>;
}
