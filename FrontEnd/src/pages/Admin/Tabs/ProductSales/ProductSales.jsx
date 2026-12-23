import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import useLatestRequest from "../../../../hooks/useLatestRequest";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  AlertCircle,
  ArrowLeft,
  Download,
  HandCoins,
  Hourglass,
  Info,
  Package,
  RefreshCcw,
  Trophy,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import { getProductSales } from "../../../../api/services";
import Pagination from "../../../../components/common/Pagination";
import usePagination from "../../../../hooks/usePagination";
import { useChartChrome } from "../../../../theme/useChartChrome";
import { downloadCsv } from "../../../../utils/csv";
import { quantityWithUnit } from "../../../../utils/uom";
import { SALES_QUANTITY_FIELDS, salesQuantityLabels } from "../../../../utils/salesQuantities";
import AgentStatusSelect from "../Orders/AgentStatusSelect";

/* Single-series bar: validated categorical slot 1. One series at a time
   needs no legend — the switch above the chart names what is drawn. */
const BAR = "#2a78d6";

const n = (v) => Number(v || 0);
const inr = (v) => `₹${n(v).toLocaleString("en-IN")}`;
const indiaDate = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium" });

function reconciliationFormula(report) {
  const components = ["verified collected on selected orders", "awaiting verification", "outstanding on delivered orders", "unpaid pending delivery"];
  if (report?.prePeriodCollections) components.push("pre-period receipts");
  if (report?.returnReviewBalance) components.push("returns awaiting financial review");
  if (report?.unfundedRefunds) components.push("refunds without matching receipts");
  let formula = components.join(" + ");
  if (report?.refundsPaid) formula += " − refunds paid";
  if (report?.excessCollections) formula += " − excess collections";
  return `Net order value = ${formula}.`;
}
const inrCompact = (v) => {
  const val = n(v);
  const abs = Math.abs(val);
  if (abs >= 1e7) return `₹${(val / 1e7).toFixed(2)}Cr`;
  if (abs >= 1e5) return `₹${(val / 1e5).toFixed(2)}L`;
  if (abs >= 1e3) return `₹${(val / 1e3).toFixed(1)}K`;
  return `₹${val}`;
};

const pad = (x) => String(x).padStart(2, "0");
const iso = (d) => d.toISOString().slice(0, 10);
const indiaDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" });
const indiaToday = () => {
  const parts = Object.fromEntries(indiaDay.formatToParts(new Date()).map(({ type, value }) => [type, Number(value)]));
  return new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-10-09" → "09 Oct", "2026-10" → "Oct 2026" */
const periodLabel = (period) => {
  const [y, m, d] = String(period).split("-").map(Number);
  return d ? `${pad(d)} ${MONTHS[m - 1]}` : `${MONTHS[m - 1]} ${y}`;
};

/* The ready-made periods. Each gives the two dates and the step the trend
   reads best in. */
const PRESETS = [
  {
    key: "today",
    label: "Today",
    range: () => {
      const t = indiaToday();
      return { from: iso(t), to: iso(t), groupBy: "day" };
    },
  },
  {
    key: "week",
    label: "This week",
    range: () => {
      const t = indiaToday();
      const monday = new Date(t);
      monday.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7));
      return { from: iso(monday), to: iso(t), groupBy: "day" };
    },
  },
  {
    key: "month",
    label: "This month",
    range: () => {
      const t = indiaToday();
      return {
        from: iso(new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), 1))),
        to: iso(t),
        groupBy: "day",
      };
    },
  },
  {
    key: "lastMonth",
    label: "Last month",
    range: () => {
      const t = indiaToday();
      return {
        from: iso(new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() - 1, 1))),
        to: iso(new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), 0))),
        groupBy: "day",
      };
    },
  },
  {
    key: "year",
    label: "Last 12 months",
    range: () => {
      const t = indiaToday();
      return {
        from: iso(new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() - 11, 1))),
        to: iso(t),
        groupBy: "month",
      };
    },
  },
];

/* Every step of the period, in order, with zero where nothing happened.
   The report only carries the days (weeks, months) that had an order or a
   payment; drawn as they come, two busy days a fortnight apart would sit
   side by side and read as consecutive. */
const fillTrend = (trend, from, to, groupBy) => {
  if (!from || !to || from > to) return trend;

  const have = new Map(trend.map((row) => [row.period, row]));
  const [fy, fm, fd] = from.split("-").map(Number);
  const [ty, tm, td] = to.split("-").map(Number);
  const end = Date.UTC(ty, tm - 1, td);
  const steps = [];
  const cursor = new Date(Date.UTC(fy, fm - 1, fd));

  if (groupBy === "month") {
    cursor.setUTCDate(1);
    while (cursor.getTime() <= end) {
      steps.push(iso(cursor).slice(0, 7));
      cursor.setUTCMonth(cursor.getUTCMonth() + 1);
    }
  } else {
    // a week is named by its Monday
    if (groupBy === "week") {
      cursor.setUTCDate(cursor.getUTCDate() - ((cursor.getUTCDay() + 6) % 7));
    }
    const stride = groupBy === "week" ? 7 : 1;
    while (cursor.getTime() <= end) {
      steps.push(iso(cursor));
      cursor.setUTCDate(cursor.getUTCDate() + stride);
    }
  }

  return steps.map(
    (period) =>
      have.get(period) || { period, orderValue: 0, collected: 0, quantity: 0 },
  );
};

const STEPS = [
  { key: "day", label: "Day" },
  { key: "week", label: "Week" },
  { key: "month", label: "Month" },
];

/* The two things the chart can draw, one at a time (never two scales on
   one chart) */
const MEASURES = [
  { key: "collected", label: "Collected" },
  { key: "orderValue", label: "Order value" },
];

const Card = ({ className = "", children, role }) => (
  <div
    role={role}
    className={`rounded-2xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04),0_8px_24px_-12px_rgba(15,23,42,0.12)] ${className}`}>
    {children}
  </div>
);

/* `name` is for a tile whose value is a product's name rather than a
   figure: set smaller and kept to one line, so a long name does not push
   the row of tiles out of step. */
const Stat = ({ label, value, hint, icon, tint, ink, name = false }) => (
  <Card className="p-5">
    <div className="flex items-start justify-between gap-3">
      <p className="text-[14px] font-medium text-slate-500">{label}</p>
      <span
        className="tint-chip grid h-9 w-9 shrink-0 place-items-center rounded-xl"
        style={{ "--tint": tint, "--ink": ink }}>
        {icon}
      </span>
    </div>
    <p
      title={name ? String(value) : undefined}
      className={
        name
          ? "mt-3 truncate text-[18px] font-semibold leading-tight tracking-tight text-slate-900"
          : "mt-3 text-[24px] font-semibold leading-none tracking-tight tabular-nums text-slate-900"
      }>
      {value}
    </p>
    {hint && <p className="mt-2 text-xs leading-snug text-slate-400">{hint}</p>}
  </Card>
);

const selectClass =
  "rounded-xl border border-slate-200 bg-white px-3 py-2 text-[13.5px] text-slate-800 outline-none transition focus:border-blue-400 focus:ring-2 focus:ring-blue-100";

const Segmented = ({ label, options, value, onChange }) => (
  <div
    role="radiogroup"
    aria-label={label}
    className="inline-flex flex-wrap items-center gap-1 rounded-xl bg-slate-200/60 p-1">
    {options.map((option) => (
      <button
        key={option.key}
        type="button"
        role="radio"
        aria-checked={value === option.key}
        onClick={() => onChange(option.key)}
        className={`rounded-lg px-3 py-1.5 text-[13px] font-medium transition-all ${
          value === option.key
            ? "bg-white text-slate-900 shadow-sm"
            : "text-slate-600 hover:text-slate-900"
        }`}>
        {option.label}
      </button>
    ))}
  </div>
);

const TrendTooltip = ({ active, payload, label }) => {
  if (!active || !payload?.length) return null;
  const row = payload[0].payload;

  return (
    <div className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-[12.5px] shadow-lg">
      <p className="font-semibold text-slate-900">{periodLabel(label)}</p>
      <p className="mt-0.5 tabular-nums text-slate-600">
        Collected {inr(row.collected)}
      </p>
      <p className="tabular-nums text-slate-600">
        Ordered {inr(row.orderValue)}
      </p>
      {SALES_QUANTITY_FIELDS.slice(0, 3).map(([metric, label]) => (
        <p key={metric} className="tabular-nums text-slate-600">{label} · {salesQuantityLabels(row, metric, true).join(" + ")}</p>
      ))}
    </div>
  );
};

/* ------------------------------------------------------------------ */

/**
 * Product-wise business, with three figures kept apart:
 *
 *   ORDER VALUE   what was ordered in the period, and how much of it
 *   COLLECTED     the payments actually received in the period (what the
 *                 agents' sales targets are measured on)
 *   OUTSTANDING   what stores still owe on the period's orders
 *
 * for the whole business or one agent. Cancelled orders and orders that
 * came back as returns are left out of all three.
 */
function QuantityCells({ row, aggregate = false }) {
  return SALES_QUANTITY_FIELDS.map(([metric]) => (
    <td key={metric} className="px-3 py-3 text-right align-top tabular-nums text-slate-800">
      {salesQuantityLabels(row, metric, aggregate).map(value => <div key={value}>{value}</div>)}
    </td>
  ));
}

function SalesAgentFilter({ options, selected, onChange }) {
  const [search, setSearch] = useState("");
  const [agentStatus, setAgentStatus] = useState("ACTIVE");
  const query = search.trim().toLowerCase();
  const matches = options.filter(agent => (agentStatus === "ALL" || (agent.agentStatus ?? "ACTIVE") === agentStatus) &&
    `${agent.name} ${agent.agentId}`.toLowerCase().includes(query));
  const checked = new Set(selected);
  return <details className="relative w-full sm:w-auto">
    <summary className={`${selectClass} cursor-pointer`}>Agents · {selected.length ? `${selected.length} selected` : "All agents"}</summary>
    <div className="absolute z-20 mt-2 w-full space-y-2 rounded-xl border border-slate-200 bg-white p-3 shadow-lg sm:w-72">
      <AgentStatusSelect value={agentStatus} onChange={setAgentStatus} className={`${selectClass} mt-1 w-full`} />
      <input type="search" aria-label="Find agents" placeholder="Search name or ID" value={search} onChange={event => setSearch(event.target.value)} className={`${selectClass} w-full`} />
      <button type="button" disabled={!selected.length} onClick={() => onChange([])} className="text-sm font-medium text-blue-700 disabled:opacity-50">Clear selection</button>
      <fieldset className="max-h-56 overflow-y-auto text-sm text-slate-700">
        <legend className="sr-only">Agents to include in product sales</legend>
        {matches.map(({ agentId, name }) => <label key={agentId} className="flex items-start gap-2 rounded-md p-2 hover:bg-slate-50">
          <input type="checkbox" className="mt-1" checked={checked.has(agentId)} disabled={selected.length >= 200 && !checked.has(agentId)}
            onChange={event => onChange(event.target.checked ? [...selected, agentId] : selected.filter(id => id !== agentId))} />
          <span className="min-w-0 break-words">{name}{name !== agentId && <span className="block text-xs text-slate-500">{agentId}</span>}</span>
        </label>)}
        {!matches.length && <p className="px-2 py-3 text-slate-500">No matching agents.</p>}
      </fieldset>
      {selected.length >= 200 && <p className="text-xs text-slate-500">Up to 200 agents can be selected.</p>}
    </div>
  </details>;
}

export default function ProductSales({ warehouseId, warehouseName, canViewMemberHistory = false, teamFiltersOnly = false }) {
  const beginRequest = useLatestRequest();
  const chrome = useChartChrome();

  const initial = PRESETS[2].range();
  const [preset, setPreset] = useState("month");
  const [from, setFrom] = useState(initial.from);
  const [to, setTo] = useState(initial.to);
  const [groupBy, setGroupBy] = useState(initial.groupBy);
  const [measure, setMeasure] = useState("collected");
  const [productId, setProductId] = useState("");
  const [view, setView] = useState("WORKSPACE");
  const memberHistory = canViewMemberHistory && view === "MEMBER_HISTORY";

  /* The agent being looked at lives in the address (?agent=BS2026-001).
     Opening one from the "By agent" table adds a step to the browser's
     history, so the browser's own Back (or a mouse's back button) returns
     to every agent, as the Back button on the page does. It used to be a
     plain value on the page: there was no way back but the agent box, and
     the browser's Back left Product Sales altogether. Choosing an agent in
     the box is a change of filter and adds no step. */
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const selectedAgents = useMemo(() => [...new Set(searchParams.getAll("agent").filter(Boolean))].sort(), [searchParams]);
  const agentId = selectedAgents.length === 1 ? selectedAgents[0] : "";

  const setSelectedAgents = useCallback(
    (ids, fromTable = false) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.delete("agent");
          ids.forEach(id => next.append("agent", id));
          return next;
        },
        fromTable ? { state: { fromAgentTable: true, fromSelection: selectedAgents.length > 1 } } : { replace: true },
      );
    },
    [selectedAgents.length, setSearchParams],
  );

  const pageTop = useRef(null);
  // The "By agent" table's heading (the pager's own ref is a callback, with
  // no element to scroll to)
  const agentTableTop = useRef(null);
  const openedFromTable = useRef(false);
  const scrollToTable = useRef(false);

  const openAgent = (id) => {
    openedFromTable.current = true;
    setSelectedAgents([id], true);
    // The agent's figures start at the top of the page, not at the table
    pageTop.current?.scrollIntoView({ block: "start" });
  };

  const backToAllAgents = () => {
    // One step back in the browser when the agent was opened from the
    // table, so the browser's Back does not then return to the agent
    if (location.state?.fromAgentTable) navigate(-1);
    else setSelectedAgents([]);
  };

  // Leaving an agent opened from the table, by either Back: return to the table
  const previousAgent = useRef(agentId);
  useEffect(() => {
    if (previousAgent.current && !agentId && openedFromTable.current) {
      openedFromTable.current = false;
      scrollToTable.current = true;
    }
    previousAgent.current = agentId;
  }, [agentId]);

  const [report, setReport] = useState(null);
  const [status, setStatus] = useState("loading");
  const [refreshing, setRefreshing] = useState(false);
  const [loadedQuery, setLoadedQuery] = useState(null);
  const dateError = !from || !to ? "Choose both dates to view sales."
    : from > to ? "The start date must be on or before the end date."
      : to > iso(indiaToday()) ? "Choose an end date no later than today in India." : "";
  // Grouping changes the chart, not the set of orders. Leave the step
  // controls available so a slower request can be superseded.
  const reportQuery = JSON.stringify([warehouseId, memberHistory, from, to, selectedAgents, productId]);
  const staleFilters = loadedQuery?.key !== reportQuery;
  const staleReport = staleFilters || loadedQuery?.groupBy !== groupBy;

  const load = useCallback(
    async (isRefresh = false) => {
      const request = beginRequest();
      if (dateError) { setRefreshing(false); return; }

      setRefreshing(true);
      if (!isRefresh) setStatus((prev) => (prev === "ready" ? "ready" : "loading"));

      try {
        const res = await getProductSales({
          from,
          to,
          groupBy,
          ...(agentId ? { agentId } : {}),
          ...(selectedAgents.length > 1 ? { agentIds: selectedAgents.join(",") } : {}),
          ...(productId ? { productId } : {}),
          ...(memberHistory ? { view: "MEMBER_HISTORY" } : {}),
        }, { signal: request.signal }, warehouseId);
        if (!request.current()) return;
        setReport(res);
        setLoadedQuery({ key: reportQuery, groupBy, memberHistory });
        setStatus("ready");
      } catch (error) {
        if (!request.current()) return;
        const response = error?.response?.data;
        const message = response?.message;
        if (response?.code === "TEAM_AGENT_FILTER" && Array.isArray(response.agentOptions)) {
          const allowed = new Set(response.agentOptions.map(agent => agent.agentId));
          const selection = selectedAgents.filter(id => allowed.has(id));
          if (selection.length !== selectedAgents.length) {
            setSelectedAgents(selection);
            toast.error(message);
            return;
          }
        }
        if (message && error.response.status === 400) toast.error(message);
        setStatus("error");
      } finally {
        if (request.current()) setRefreshing(false);
      }
    },
    [from, to, groupBy, agentId, selectedAgents, productId, warehouseId, memberHistory, reportQuery, dateError, beginRequest, setSelectedAgents],
  );

  useEffect(() => {
    load();
  }, [load]);

  const choosePreset = (key) => {
    const range = PRESETS.find((p) => p.key === key).range();
    setPreset(key);
    setFrom(range.from);
    setTo(range.to);
    setGroupBy(range.groupBy);
  };

  const switchingSalesView = loadedQuery && loadedQuery.memberHistory !== memberHistory;
  const data = switchingSalesView ? null : report?.data;
  const products = useMemo(() => data?.products || [], [data]);

  // Drawn from the report's own dates and step, so the chart never shows
  // one period's bars on another period's axis while a new report loads
  const trend = useMemo(
    () =>
      fillTrend(data?.trend || [], report?.from, report?.to, report?.groupBy),
    [data, report],
  );

  const rosterOnly = teamFiltersOnly || memberHistory;
  const agentOptions = report?.agentOptions;
  const selectableAgentIds = useMemo(() => new Set(agentOptions?.map(agent => agent.agentId)), [agentOptions]);
  const canOpenAgent = id => !rosterOnly || selectableAgentIds.has(id);

  const ordered = useMemo(() => products.filter((p) => p.quantity > 0), [products]);
  // Nothing ordered and nothing collected in the period
  const reconciliation = data?.totals?.reconciliation?.version === 2 ? data.totals.reconciliation : null;
  const cutoffDate = reconciliation?.cutoff ? indiaDate.format(new Date(Date.parse(reconciliation.cutoff) - 1)) : report?.to;
  const hasDelivered = p => p.quantitiesByUnit?.some(unit => unit.deliveredQuantity > 0);
  const idle = products.filter((p) => p.quantity === 0 && p.collected === 0 && !hasDelivered(p)).length;
  const best = ordered[0] || null;
  // The weakest product that was still ordered; with one product it is the best too
  const weakest = ordered.length > 1 ? ordered[ordered.length - 1] : null;

  const [pager, pagerTop] = usePagination(products, {
    resetKey: reportQuery,
  });
  const [agentPager, agentPagerTop] = usePagination(data?.agents || [], {
    resetKey: `${from}|${to}|${productId}`,
  });

  /* Back at the table only once the report for every agent has arrived:
     the figures above the table change length when it does. The table
     keeps the page it was on. */
  useEffect(() => {
    if (!scrollToTable.current || !report || report.agentId) return;
    scrollToTable.current = false;
    requestAnimationFrame(() =>
      agentTableTop.current?.scrollIntoView({ block: "start" }),
    );
  }, [report]);

  const agentName =
    agentOptions?.find((a) => a.agentId === agentId)?.name || agentId;
  const productName = products.find((p) => p.productId === productId)?.name;

  const exportCsv = () => {
    if (refreshing || staleReport || dateError || status !== "ready") return;
    const count = downloadCsv(
      `product-sales-${warehouseId ? `${warehouseId}-` : ""}${memberHistory ? "member-history-" : ""}${from}-to-${to}${agentId ? `-${agentId}` : selectedAgents.length > 1 ? `-${selectedAgents.length}-agents` : ""}.csv`,
      [
        { header: "Product", value: (p) => p.name },
        { header: "Unit", value: (p) => p.quantityByUnit ? "Mixed" : p.uom },
        { header: "Quantity ordered", value: (p) => p.quantityByUnit
          ? p.quantityByUnit.map(item => quantityWithUnit(item.quantity, item.uom)).join(" + ") : p.quantity },
        ...SALES_QUANTITY_FIELDS.map(([metric, label]) => ({ header: label, value: p => salesQuantityLabels(p, metric).join(" + ") })),
        { header: "Order value", value: (p) => p.orderValue },
        { header: "Collected", value: (p) => p.collected },
        { header: "Outstanding", value: (p) => p.outstanding },
        { header: "Orders", value: (p) => p.orders },
        { header: "Share of order value %", value: (p) => p.share },
      ],
      productId ? products.filter(product => product.productId === productId) : products,
    );
    toast.success(`${count} products exported`);
  };

  if (status === "loading") {
    return (
      <div className="min-h-screen bg-slate-50 px-5 pb-10 pt-5 lg:px-8 lg:pt-6">
        <div className="animate-pulse space-y-4">
          <div className="h-16 rounded-2xl bg-slate-200/70" />
          <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="h-28 rounded-2xl bg-slate-200/70" />
            ))}
          </div>
          <div className="h-80 rounded-2xl bg-slate-200/70" />
        </div>
      </div>
    );
  }

  const who = agentId ? agentName : selectedAgents.length ? `${selectedAgents.length} selected agents` : "All agents";

  return (
    <div
      ref={pageTop}
      className={`min-w-0 scroll-mt-24 space-y-4 ${warehouseId ? "" : "min-h-screen bg-slate-50 px-5 pb-10 pt-5 lg:px-8 lg:pt-6"}`}>
      {/* ===== ONE AGENT: the way back to every agent ===== */}
      {agentId && (
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={backToAllAgents}
            className="group inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-[13.5px] font-medium text-slate-700 transition hover:bg-slate-50">
            <ArrowLeft
              size={15}
              className="transition-transform group-hover:-translate-x-0.5"
            />
            {location.state?.fromSelection ? "Back to selected agents" : "Back to all agents"}
          </button>
          <span className="text-[13.5px] text-slate-500">
            Showing{" "}
            <span className="font-semibold text-slate-800">{agentName}</span>
            <span className="ml-2 font-mono text-[12.5px] text-slate-500">
              {agentId}
            </span>
          </span>
        </div>
      )}

      {/* ===== FILTERS — one row above everything they change ===== */}
      <Card className="p-4">
        <div className="flex flex-wrap items-center gap-3">
          <Segmented
            label="Period"
            options={PRESETS}
            value={preset}
            onChange={choosePreset}
          />

          <div className="flex items-center gap-2 text-[13px] text-slate-500">
            <input
              type="date"
              value={from}
              max={to || undefined}
              onChange={(e) => {
                setPreset("custom");
                setFrom(e.target.value);
              }}
              aria-label="From date"
              className={selectClass}
            />
            <span>to</span>
            <input
              type="date"
              value={to}
              min={from || undefined}
              max={iso(indiaToday())}
              onChange={(e) => {
                setPreset("custom");
                setTo(e.target.value);
              }}
              aria-label="To date"
              className={selectClass}
            />
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-3">
          {canViewMemberHistory && <select aria-label="Sales view" className={selectClass} value={view} onChange={event => {
            setView(event.target.value);
            setSelectedAgents([]);
          }}>
            <option value="WORKSPACE">Team transactions</option>
            <option value="MEMBER_HISTORY">Current members’ sales history</option>
          </select>}
          <SalesAgentFilter options={agentOptions || []} selected={selectedAgents} onChange={setSelectedAgents} />

          <select
            value={productId}
            onChange={(e) => setProductId(e.target.value)}
            aria-label="Product"
            className={selectClass}>
            <option value="">All products</option>
            {products
              .filter((p) => p.productId)
              .slice()
              .sort((a, b) => String(a.name).localeCompare(String(b.name)))
              .map((p) => (
                <option key={p.productId} value={p.productId}>
                  {p.name}
                </option>
              ))}
          </select>

          <div className="ml-auto flex items-center gap-2">
            {(teamFiltersOnly || canViewMemberHistory) && <button type="button" className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-700"
              onClick={() => { choosePreset("month"); setSelectedAgents([]); setProductId(""); setView("WORKSPACE"); }}>Reset filters</button>}
            <button
              onClick={exportCsv}
              disabled={products.length === 0 || refreshing || staleReport || Boolean(dateError) || status !== "ready"}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-[13.5px] font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-50">
              <Download size={14} />
              Export
            </button>
            <button
              onClick={() => load(true)}
              disabled={refreshing}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-[13.5px] font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-60">
              <RefreshCcw size={14} className={refreshing ? "animate-spin" : ""} />
              Refresh
            </button>
          </div>
        </div>

        {memberHistory && <p className="mt-3 text-[12.5px] text-slate-500">
          Includes sales by current members from Main Operations and previous teams. Use Team transactions for the team’s own financial totals.
        </p>}
        <p className="mt-3 flex items-start gap-2 text-[12.5px] leading-relaxed text-slate-500">
          <Info size={13} className="mt-0.5 shrink-0 text-slate-400" />
          <span>
            {warehouseName && <strong>{warehouseName} · </strong>}
            {reconciliationFormula(reconciliation)} Cards use orders placed in the selected period and events recorded through its end date (India time). Earlier dues are shown separately. Pending delivery is reduced by advances already included in collections or awaiting verification.
          </span>
        </p>
      </Card>

      {dateError ? (
        <Card className="p-8 text-center text-sm text-slate-600" role="status">{dateError}</Card>
      ) : switchingSalesView && status !== "error" ? (
        <Card className="p-8 text-center text-sm text-slate-600"><p role="status">Loading sales for this view…</p></Card>
      ) : status === "error" || !data ? (
        <Card className="p-12 text-center">
          <AlertCircle size={26} className="mx-auto text-slate-400" />
          <h3 className="mt-3 font-semibold text-slate-800">
            Could not load product sales
          </h3>
          <button
            onClick={() => load()}
            className="mt-5 inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white transition hover:bg-slate-800">
            <RefreshCcw size={14} />
            Retry
          </button>
        </Card>
      ) : staleFilters ? (
        <Card className="p-8 text-center text-sm text-slate-600" role="status">Loading sales for the selected filters…</Card>
      ) : (
        <>
          {/* ===== THE THREE FIGURES ===== */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Stat
              label={memberHistory ? "Net sales value" : "Order value"}
              value={inr((memberHistory ? reconciliation?.netOrderValue : reconciliation?.orderValue) ?? data.totals.orderValue)}
              hint={reconciliation ? <>
                <span className="block">{inr(reconciliation.delivered)} delivered · {inr(reconciliation.undelivered)} pending delivery</span>
                {reconciliation.handoverReturns > 0 && <span className="block">{inr(reconciliation.handoverReturns)} returned at delivery</span>}
                {reconciliation.credits > 0 && <span className="block">−{inr(reconciliation.credits)} recorded return credits or adjustments · Net order value {inr(reconciliation.netOrderValue)}</span>}
              </> : `${n(data.totals.orders).toLocaleString("en-IN")} order${data.totals.orders === 1 ? "" : "s"} placed`}
              icon={<Package size={17} />}
              tint="#f0edfd"
              ink="#5b4bc4"
            />
            <Stat
              label="Collected sales"
              value={inr(reconciliation?.collected ?? data.totals.collected)}
              hint={reconciliation ? <>
                <span className="block">+{inr(reconciliation.earlierDues)} earlier dues collected</span>
                <span className="block">Total verified collected {inr(reconciliation.totalVerifiedCollected)}</span>
                <span className="block">{inr(reconciliation.pendingVerification)} awaiting cash or offline payment verification on selected orders</span>
              </> :
                [
                  // How it divides, when some of it was earlier months' dues
                  !memberHistory && n(data.totals.earlierDues) > 0
                    ? `${inr(data.totals.towardTarget)} toward targets · ${inr(data.totals.earlierDues)} earlier months' dues`
                    : null,
                  n(data.totals.awaitingVerification) > 0
                    ? `+ ${inr(data.totals.awaitingVerification)} in cash awaiting verification`
                    : null,
                ]
                  .filter(Boolean)
                  .join(" · ") || "payments received in this period"
              }
              icon={<HandCoins size={17} />}
              tint="#e6f7f0"
              ink="#12805a"
            />
            <Stat
              label="Outstanding"
              value={inr(reconciliation?.deliveredBalance ?? data.totals.outstanding)}
              hint={reconciliation ? `Delivered balance as of ${cutoffDate} · excludes amounts awaiting verification` : "still owed on this period's orders"}
              icon={<Hourglass size={17} />}
              tint="#fdf3e0"
              ink="#a06c00"
            />
            <Stat
              label="Most ordered"
              name
              value={best ? best.name : "—"}
              hint={
                best
                  ? `${inr(best.orderValue)} ordered · ${idle > 0 ? `${idle} product${idle === 1 ? "" : "s"} with no order` : "every product ordered"}`
                  : "Nothing ordered in this period"
              }
              icon={<Trophy size={17} />}
              tint="#eaf1fc"
              ink="#2a78d6"
            />
          </div>

          {/* ===== TREND ===== */}
          <Card className="p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-[15px] font-semibold text-slate-900">
                  {measure === "collected" ? "Collected over time" : "Order value over time"}
                </h2>
                <p className="mt-0.5 text-[13px] text-slate-500">
                  {productName || "All products"} ·{" "}
                  {measure === "collected"
                    ? `${inr(data.totals.collected)} collected, by the day it was received`
                    : `${inr(data.totals.orderValue)} ordered, by the day the order was placed`}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Segmented
                  label="Figure"
                  options={MEASURES}
                  value={measure}
                  onChange={setMeasure}
                />
                <Segmented
                  label="Step"
                  options={STEPS}
                  value={groupBy}
                  onChange={setGroupBy}
                />
              </div>
            </div>

            {staleReport ? (
              <p role="status" className="grid h-64 place-items-center text-sm text-slate-500">Updating chart…</p>
            ) : data.trend.length === 0 ? (
              <p className="py-14 text-center text-[14px] text-slate-400">
                Nothing ordered or collected in this period.
              </p>
            ) : (
              <div className="mt-4">
                <ResponsiveContainer
                  width="100%"
                  height={256}
                  initialDimension={{ width: 640, height: 256 }}>
                  <BarChart
                    data={trend}
                    margin={{ top: 8, right: 8, bottom: 0, left: 0 }}
                    barCategoryGap={trend.length > 20 ? 2 : "20%"}>
                    <CartesianGrid vertical={false} stroke={chrome.grid} />
                    <XAxis
                      dataKey="period"
                      tickFormatter={periodLabel}
                      tickLine={false}
                      axisLine={false}
                      minTickGap={18}
                      tick={{ fontSize: 12, fill: chrome.axis }}
                    />
                    <YAxis
                      tickFormatter={inrCompact}
                      tickLine={false}
                      axisLine={false}
                      width={62}
                      tick={{ fontSize: 12, fill: chrome.axis }}
                    />
                    <Tooltip
                      cursor={{ fill: chrome.cursor }}
                      content={<TrendTooltip />}
                    />
                    <Bar
                      dataKey={measure}
                      fill={BAR}
                      radius={[4, 4, 0, 0]}
                      maxBarSize={36}
                      isAnimationActive={false}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </Card>

          <Card className="grid grid-cols-2 gap-3 p-4 lg:grid-cols-4">
            {SALES_QUANTITY_FIELDS.map(([metric, label]) => <div key={metric} className="min-w-0">
              <div className="text-xs font-semibold text-slate-500">{label}</div>
              {salesQuantityLabels(reconciliation ?? data.totals, metric, true).map(value => <div key={value} className="mt-0.5 break-words text-sm font-semibold tabular-nums text-slate-900">{value}</div>)}
            </div>)}
          </Card>

          {reconciliation && <Card className="space-y-2 p-4 text-sm">
            <p><strong>Pending delivery</strong> · {salesQuantityLabels({ quantitiesByUnit: reconciliation.pendingUnits }, "soldQuantity", true).join(" + ")} ({inr(reconciliation.undelivered)}) · {inr(reconciliation.pendingBalance)} unpaid</p>
            {reconciliation.pendingAdvances > 0 && <p>{inr(reconciliation.pendingAdvances)} in advances applied to pending deliveries</p>}
            {reconciliation.returnReviewBalance > 0 && <p>{inr(reconciliation.returnReviewBalance)} in returns awaiting financial review</p>}
            {reconciliation.refundsPaid > 0 && <p>{inr(reconciliation.refundsPaid)} in refunds paid</p>}
            {reconciliation.excessCollections > 0 && <p>{inr(reconciliation.excessCollections)} in excess collections or customer credit</p>}
            {reconciliation.prePeriodCollections > 0 && <p>{inr(reconciliation.prePeriodCollections)} verified before the selected period</p>}
            {reconciliation.unfundedRefunds > 0 && <p>{inr(reconciliation.unfundedRefunds)} in refunds without matching receipts</p>}
            {reconciliation.legacyStatusOrders > 0 && <p className="text-slate-500">Some older orders lack a delivery or cancellation timestamp. The report uses the last recorded order update, or the placement time if it is the only date.</p>}
          </Card>}

          {/* ===== PRODUCTS ===== */}
          <Card className="overflow-hidden">
            <div className="border-b border-slate-100 px-5 py-4">
              <h2 className="text-[15px] font-semibold text-slate-900">
                Product-wise
              </h2>
              <p className="mt-0.5 text-[13px] text-slate-500">
                {who} · most ordered first · {ordered.length} of {products.length}{" "}
                products ordered
              </p>
              {reconciliation && <p className="mt-1 text-xs text-slate-500">The breakdown tables use current order balances and the existing sales reporting rules. Use the cards above for balances at the selected cutoff.</p>}
            </div>

            <div ref={pagerTop} className="scroll-mt-24 overflow-x-auto">
              <table className="w-full min-w-[76rem] text-[13.5px]">
                <thead>
                  <tr className="border-b border-slate-100 bg-slate-50/60 text-left text-[11.5px] font-bold uppercase tracking-wide text-slate-400">
                    <th className="px-5 py-2.5">Product</th>
                    {SALES_QUANTITY_FIELDS.map(([metric, label]) => <th key={metric} className="px-3 py-2.5 text-right">{label}</th>)}
                    <th className="px-3 py-2.5 text-right">Order value</th>
                    <th className="px-3 py-2.5 text-right">Collected</th>
                    <th className="px-3 py-2.5 text-right">Outstanding</th>
                    <th className="px-3 py-2.5 text-right">Orders</th>
                    <th className="px-5 py-2.5">Share of order value</th>
                  </tr>
                </thead>
                <tbody>
                  {pager.pageItems.map((p) => {
                    const top = best && p === best && ordered.length > 1;
                    const low = weakest && p === weakest;
                    const none = p.quantity === 0 && p.collected === 0 && !hasDelivered(p);

                    return (
                      <tr
                        key={p.productId || p.name}
                        className={`border-b border-slate-100 last:border-0 ${
                          productId && p.productId === productId ? "bg-blue-50/50" : ""
                        }`}>
                        <td className="px-5 py-3">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`font-semibold ${none ? "text-slate-500" : "text-slate-900"}`}>
                              {p.name}
                            </span>
                            {top && (
                              <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 ring-1 ring-inset ring-emerald-600/20">
                                Most ordered
                              </span>
                            )}
                            {low && (
                              <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-700 ring-1 ring-inset ring-amber-600/20">
                                Least ordered
                              </span>
                            )}
                            {none && (
                              <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700 ring-1 ring-inset ring-rose-600/20">
                                No orders
                              </span>
                            )}
                          </div>
                        </td>
                        <QuantityCells row={p} />
                        <td className="px-3 py-3 text-right tabular-nums text-slate-800">
                          {inr(p.orderValue)}
                        </td>
                        <td className="px-3 py-3 text-right font-semibold tabular-nums text-slate-900">
                          {inr(p.collected)}
                        </td>
                        <td
                          className={`px-3 py-3 text-right tabular-nums ${p.outstanding > 0 ? "text-amber-700" : "text-slate-400"}`}>
                          {inr(p.outstanding)}
                        </td>
                        <td className="px-3 py-3 text-right tabular-nums text-slate-600">
                          {p.orders}
                        </td>
                        <td className="px-5 py-3">
                          <div className="flex items-center gap-2.5">
                            <div className="h-1.5 w-24 overflow-hidden rounded-full bg-slate-100">
                              <div
                                className="h-full rounded-full"
                                style={{ width: `${Math.min(100, p.share)}%`, backgroundColor: BAR }}
                              />
                            </div>
                            <span className="w-12 text-[12.5px] tabular-nums text-slate-500">
                              {p.share}%
                            </span>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                {products.length > 0 && (
                  <tfoot>
                    <tr className="border-t border-slate-200 bg-slate-50/60 font-semibold">
                      <td className="px-5 py-3 text-slate-800">
                        {productName ? productName : "All products"}
                      </td>
                      <QuantityCells row={data.totals} aggregate />
                      <td className="px-3 py-3 text-right tabular-nums text-slate-900">
                        {inr(data.totals.orderValue)}
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums text-slate-900">
                        {inr(data.totals.collected)}
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums text-amber-700">
                        {inr(data.totals.outstanding)}
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums text-slate-700">
                        {data.totals.orders}
                      </td>
                      <td className="px-5 py-3" />
                    </tr>
                  </tfoot>
                )}
              </table>

              {products.length === 0 && (
                <p className="py-14 text-center text-[14px] text-slate-400">
                  No products to show.
                </p>
              )}
            </div>

            <Pagination
              {...pager.controls}
              label="products"
              className="border-t border-slate-100 px-5 py-3"
            />
          </Card>

          {/* ===== BY AGENT (business view only) ===== */}
          {!agentId && (
            <Card className="overflow-hidden">
              <div
                ref={agentTableTop}
                className="flex scroll-mt-24 items-center gap-3 border-b border-slate-100 px-5 py-4">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-blue-50 text-blue-600">
                  <Users size={16} />
                </span>
                <div>
                  <h2 className="text-[15px] font-semibold text-slate-900">
                    {productName ? `${productName}, by agent` : "By agent"}
                  </h2>
                  <p className="mt-0.5 text-[13px] text-slate-500">
                    {rosterOnly ? "Most collected first. Select a current team member to see their product-wise figures."
                      : "Most collected first. Click an agent to see their product-wise figures."}
                  </p>
                </div>
              </div>

              <div ref={agentPagerTop} className="scroll-mt-24 overflow-x-auto">
                <table className="w-full min-w-[67rem] text-[13.5px]">
                  <thead>
                    <tr className="border-b border-slate-100 bg-slate-50/60 text-left text-[11.5px] font-bold uppercase tracking-wide text-slate-400">
                      <th className="px-5 py-2.5">Agent</th>
                      {SALES_QUANTITY_FIELDS.map(([metric, label]) => <th key={metric} className="px-3 py-2.5 text-right">{label}</th>)}
                      <th className="px-3 py-2.5 text-right">Order value</th>
                      <th className="px-3 py-2.5 text-right">Collected</th>
                      <th className="px-3 py-2.5 text-right">Outstanding</th>
                      <th className="px-3 py-2.5 text-right">Awaiting verification</th>
                      <th className="px-5 py-2.5 text-right">Orders</th>
                    </tr>
                  </thead>
                  <tbody>
                    {agentPager.pageItems.map((a) => (
                      <tr
                        key={a.agentId}
                        onClick={canOpenAgent(a.agentId) ? () => openAgent(a.agentId) : undefined}
                        className={`border-b border-slate-100 transition last:border-0 ${canOpenAgent(a.agentId) ? "cursor-pointer hover:bg-slate-50/70" : ""}`}>
                        <td className="px-5 py-3">
                          <button
                            type="button"
                            disabled={!canOpenAgent(a.agentId)}
                            onClick={(e) => {
                              e.stopPropagation();
                              openAgent(a.agentId);
                            }}
                            className="text-left">
                            <span className="font-semibold text-slate-900">
                              {a.name || a.agentId}
                            </span>
                            <span className="ml-2 font-mono text-[12px] tabular-nums text-slate-500">
                              {a.agentId}
                            </span>
                          </button>
                        </td>
                        <QuantityCells row={a} aggregate />
                        <td className="px-3 py-3 text-right tabular-nums text-slate-800">
                          {inr(a.orderValue)}
                        </td>
                        <td className="px-3 py-3 text-right font-semibold tabular-nums text-slate-900">
                          {inr(a.collected)}
                          {/* Less than all of it when some was earlier months' dues */}
                          {!memberHistory && n(a.towardTarget) < n(a.collected) && (
                            <span className="block text-[11.5px] font-normal text-slate-400">
                              {inr(a.towardTarget)} toward target
                            </span>
                          )}
                        </td>
                        <td
                          className={`px-3 py-3 text-right tabular-nums ${a.outstanding > 0 ? "text-amber-700" : "text-slate-400"}`}>
                          {inr(a.outstanding)}
                        </td>
                        <td
                          className={`px-3 py-3 text-right tabular-nums ${n(a.awaitingVerification) > 0 ? "text-amber-700" : "text-slate-400"}`}>
                          {inr(a.awaitingVerification)}
                        </td>
                        <td className="px-5 py-3 text-right tabular-nums text-slate-600">
                          {a.orders}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                {(data.agents || []).length === 0 && (
                  <p className="py-10 text-center text-[14px] text-slate-400">
                    No agent took an order or a payment in this period.
                  </p>
                )}
              </div>

              <Pagination
                {...agentPager.controls}
                label="agents"
                className="border-t border-slate-100 px-5 py-3"
              />
            </Card>
          )}
        </>
      )}
    </div>
  );
}
