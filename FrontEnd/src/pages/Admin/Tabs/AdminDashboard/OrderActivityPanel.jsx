import { useEffect, useId, useState } from "react";
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { getDashboardSummary } from "../../../../api/services";
import { readWarehouse } from "../../../../api/warehouses";
import { useChartChrome } from "../../../../theme/useChartChrome";
import { button, field, primary } from "../Stores/storeFields";

const DEFAULT_RANGE = "last-30-days";
const ranges = [
  [ "last-7-days", "Last 7 days" ], [ DEFAULT_RANGE, "Last 30 days" ],
  [ "this-month", "This month" ], [ "last-3-months", "Last 3 months" ],
  [ "last-6-months", "Last 6 months" ], [ "this-year", "This year" ], [ "custom", "Custom date range" ],
];
const grouping = { day: "Daily", week: "Weekly · Monday start", month: "Monthly" };
const series = [
  { key: "orderValue", name: "Order value", color: "#2a78d6" },
  { key: "recordedPayments", name: "Recorded payments", color: "#eb6834" },
];
const rupees = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });
const compact = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", notation: "compact", maximumFractionDigits: 1 });
const formatDate = (options) => new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", ...options });
const day = formatDate({ day: "numeric", month: "short" });
const full = formatDate({ day: "numeric", month: "short", year: "numeric" });
const month = formatDate({ month: "short", year: "numeric" });
const date = (key, formatter = full) => formatter.format(new Date(`${key}T00:00:00Z`));
const dates = (from, to) => from === to ? date(from) : `${date(from)} – ${date(to)}`;
const qualifier = (row, unit) => row.current ? unit === "month" ? "Month-to-date" : "In progress"
  : row.partial ? "Partial period" : "";

function ActivityTooltip({ active, payload, unit }) {
  const row = payload?.[0]?.payload;
  if (!active || !row) return null;
  return <div className="max-w-[240px] rounded-xl border border-slate-200 bg-white px-3 py-2 shadow-lg">
    <p className="text-xs font-semibold text-slate-700">{dates(row.from, row.through)}</p>
    {qualifier(row, unit) && <p className="text-xs text-slate-500">{qualifier(row, unit)}</p>}
    {series.map(({ key, name, color }) => <div key={key} className="mt-1 flex items-center justify-between gap-2 text-xs">
      <span className="flex items-center gap-1.5 text-slate-600"><span className="h-2 w-2 shrink-0 rounded-sm" style={{ backgroundColor: color }} />{name}</span>
      <span className="font-semibold tabular-nums text-slate-900">{rupees.format(row[key])}</span>
    </div>)}
  </div>;
}

function ActivityChart({ activity, chartType }) {
  const chrome = useChartChrome({ axis: "#626b79" });
  const isLine = chartType === "line";
  const Chart = isLine ? LineChart : BarChart;
  const { unit, buckets, from, through } = activity;
  const chartRows = buckets.map(row => ({ ...row,
    label: `${date(row.from, unit === "month" ? month : day)}${row.current && unit === "month" ? " MTD" : ""}`,
  }));
  return <>
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-xs text-slate-600">
      <p>{dates(from, through)} · {grouping[unit]} · India time</p>
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        {series.map(({ key, name, color }) => <span key={key} className="flex items-center gap-1.5">
          {isLine ? <span className="w-4 border-t-2" style={{ borderColor: color, borderTopStyle: key === "recordedPayments" ? "dashed" : "solid" }} />
            : <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: color }} />}{name}
        </span>)}
      </div>
    </div>
    {unit === "month" && buckets.some(row => row.current) && <p className="text-xs text-slate-500">MTD · Month-to-date</p>}
    {activity.range === "this-month" && <p className="text-xs text-slate-500">Month-to-date</p>}
    {buckets.some(row => row.orders) ? <div className="min-w-0">
      <ResponsiveContainer width="100%" height={286} minWidth={0} initialDimension={{ width: 360, height: 286 }}>
        <Chart data={chartRows} aria-label="Order value and recorded payments by period" margin={{ top: 8, right: 10, left: 0, bottom: 0 }}
          {...(isLine ? {} : { barSize: 26, barGap: 3 })}>
          <CartesianGrid vertical={false} stroke={chrome.grid} />
          <XAxis dataKey="label" tickLine={false} axisLine={false} minTickGap={12} tickMargin={8}
            interval="preserveStartEnd" tick={{ fill: chrome.axis, fontSize: 11 }} />
          <YAxis width={74} tickLine={false} axisLine={false} tickCount={5} tickMargin={4}
            tick={{ fill: chrome.axis, fontSize: 11 }} tickFormatter={value => compact.format(value)} />
          <Tooltip content={<ActivityTooltip unit={unit} />} cursor={isLine ? { stroke: chrome.axis, strokeDasharray: "3 3" } : { fill: chrome.cursor }} />
          {series.map(({ key, name, color }) => isLine ? <Line key={key} dataKey={key} name={name} type="linear"
            stroke={color} strokeWidth={2} strokeDasharray={key === "recordedPayments" ? "5 3" : undefined}
            dot={{ r: 2, fill: color }} activeDot={{ r: 4 }} isAnimationActive={false} /> : <Bar key={key} dataKey={key} name={name} fill={color}
            radius={[3, 3, 0, 0]} isAnimationActive={false} />)}
        </Chart>
      </ResponsiveContainer>
    </div> : <p className="rounded-xl bg-slate-50 px-4 py-10 text-center text-sm text-slate-600">No eligible orders in this date range.</p>}
    <details className="rounded-lg border border-slate-200">
      <summary className="cursor-pointer px-3 py-2 text-sm font-medium text-slate-700">View exact values</summary>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs text-slate-700">
          <thead className="bg-slate-50"><tr><th scope="col" className="px-3 py-2">Period</th>
            {series.map(({ key, name }) => <th key={key} scope="col" className="px-3 py-2 text-right">{name}</th>)}</tr></thead>
          <tbody>{buckets.map(row => <tr key={row.from} className="border-t border-slate-100">
            <th scope="row" className="px-3 py-2 font-medium">{dates(row.from, row.through)}
              {qualifier(row, unit) && <span className="block text-slate-500">{qualifier(row, unit)}</span>}</th>
            {series.map(({ key }) => <td key={key} className="px-3 py-2 text-right tabular-nums">{rupees.format(row[key])}</td>)}
          </tr>)}</tbody>
        </table>
      </div>
    </details>
  </>;
}

export default function OrderActivityPanel({ initial, warehouseId, refreshing = false, agentId, lockedRange = false }) {
  const titleId = useId();
  const [chartType, setChartType] = useState("bar");
  const [range, setRange] = useState(DEFAULT_RANGE);
  const [draft, setDraft] = useState(null);
  const [custom, setCustom] = useState(null);
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState(null);
  const from = range === "custom" ? custom?.from : undefined;
  const to = range === "custom" ? custom?.to : undefined;
  const shouldFetch = !lockedRange && range !== DEFAULT_RANGE && (range !== "custom" || Boolean(from && to));
  const key = JSON.stringify([warehouseId, agentId, range, from, to, retry, refreshing, initial?.today]);

  useEffect(() => {
    if (!shouldFetch || refreshing) return;
    const controller = new AbortController();
    const params = { chartRange: range, from, to, agentId };
    const request = warehouseId ? readWarehouse(warehouseId, "dashboard", params, controller.signal)
      : getDashboardSummary({ params, signal: controller.signal });
    request.then(({ activity }) => {
      if (!activity || !Array.isArray(activity.buckets)) throw new Error("Missing chart data");
      if (!controller.signal.aborted) setResult({ key, activity });
    }).catch(error => {
      if (!controller.signal.aborted) setResult({ key, error: error.response?.data?.message || "Could not load chart data. Try again." });
    });
    return () => controller.abort();
  }, [warehouseId, agentId, range, from, to, key, shouldFetch, refreshing]);

  const shown = lockedRange || range === DEFAULT_RANGE ? initial : result?.key === key ? result.activity : null;
  const error = result?.key === key && result.error;
  const datesInForm = draft || { from: initial?.from || "", to: initial?.today || "" };
  const invalid = !datesInForm.from || !datesInForm.to || datesInForm.from > datesInForm.to;

  return <section aria-labelledby={titleId} className="min-w-0 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 shadow-sm space-y-3">
    <header className="grid items-start gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
      <div>
        <h2 id={titleId} className="text-base font-semibold text-slate-800">Order Value &amp; Recorded Payments</h2>
        <p className="mt-1 text-xs leading-relaxed text-slate-600">Grouped by order placement date. This chart includes returned orders and excludes cancellations. Recorded payments can include amounts awaiting verification.</p>
      </div>
      <div className="flex flex-wrap gap-3">
        <label className="text-xs font-medium text-slate-700">Chart type
          <select className={`${field} mt-1`} value={chartType} onChange={event => setChartType(event.target.value)}>
            <option value="bar">Grouped bars</option>
            <option value="line">Line</option>
          </select>
        </label>
        {!lockedRange && <label className="text-xs font-medium text-slate-700">Chart date range
          <select className={`${field} mt-1`} value={range} onChange={event => setRange(event.target.value)}>
            {ranges.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
          </select>
        </label>}
      </div>
    </header>
    {!lockedRange && range === "custom" && <form className="flex flex-wrap items-end gap-3" onSubmit={event => { event.preventDefault(); setCustom(datesInForm); setRetry(value => value + 1); }}>
      <label className="text-xs font-medium text-slate-700">From date<input type="date" className={field} required
        max={datesInForm.to || initial?.today} value={datesInForm.from} onChange={event => setDraft({ ...datesInForm, from: event.target.value })} /></label>
      <label className="text-xs font-medium text-slate-700">To date<input type="date" className={field} required
        min={datesInForm.from || undefined} max={initial?.today} value={datesInForm.to} onChange={event => setDraft({ ...datesInForm, to: event.target.value })} /></label>
      <button className={primary} disabled={invalid}>Apply dates</button>
    </form>}
    {shown ? <ActivityChart activity={shown} chartType={chartType} /> : error ? <div role="alert" className="flex flex-wrap items-center gap-3 py-4 text-sm text-slate-700">
      <p>{error}</p><button className={button} onClick={() => setRetry(value => value + 1)}>Retry chart</button>
    </div> : range === DEFAULT_RANGE && !refreshing ? <p className="py-6 text-sm text-slate-600">Chart data is unavailable.</p>
      : shouldFetch ? <p role="status" className="py-10 text-sm text-slate-600">Loading chart data…</p>
        : <p className="py-4 text-sm text-slate-600">Apply a date range to load the chart.</p>}
  </section>;
}
