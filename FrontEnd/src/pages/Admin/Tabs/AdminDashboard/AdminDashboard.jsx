import reportAdminError from "../../../../utils/reportAdminError";
import React, { useCallback, useEffect, useState } from "react";
import {
  IndianRupee,
  TrendingUp,
  AlertCircle,
  RefreshCcw,
  Trophy,
  Package,
  Users,
  UserCheck,
  Store,
  ShoppingCart,
  Truck,
  CheckCircle2,
  Clock,
  XCircle,
  RotateCcw,
} from "lucide-react";
import { getDashboardSummary } from "../../../../api/services";
import NeedsAttention from "./NeedsAttention";
import useLatestRequest from "../../../../hooks/useLatestRequest";
import OrderActivityPanel from "./OrderActivityPanel";

const CHART_BLUE = "#2a78d6";
const STATUS = {
  inProgress: "#2a78d6",
  delivered: "#0ca30c",
  pending: "#fab219",
  cancelled: "#d03b3b",
  returns: "#ec835a",
};

const n = (value) => Number(value || 0);

const currency = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 0, maximumFractionDigits: 2 });
const inr = value => currency.format(n(value));

/* ------------------------------------------------------------------ *
 * Small building blocks
 * ------------------------------------------------------------------ */

const Card = ({ className = "", children }) => (
  <div
    className={`rounded-2xl bg-white border border-slate-200/80 shadow-[0_1px_2px_rgba(15,23,42,0.04),0_8px_24px_-12px_rgba(15,23,42,0.12)] ${className}`}>
    {children}
  </div>
);

const Panel = ({ title, subtitle, icon, children, className = "" }) => (
  <Card className={`p-5 ${className}`}>
    <div className="flex items-start justify-between gap-3 mb-4">
      <div className="flex items-center gap-2 min-w-0">
        {icon}
        <div className="min-w-0">
          <h2 className="font-semibold text-slate-800 text-[16px] leading-tight">
            {title}
          </h2>
          {subtitle && (
            <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>
          )}
        </div>
      </div>
    </div>
    {children}
  </Card>
);

const StatCard = ({ label, value, hint, icon, tint, ink }) => (
  <Card className="p-5">
    <div className="flex items-start justify-between gap-3">
      <p className="text-[14px] font-medium text-slate-500">{label}</p>
      <span
        className="tint-chip w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
        style={{ "--tint": tint, "--ink": ink }}>
        {icon}
      </span>
    </div>

    <p className="mt-3 text-[26px] leading-none font-semibold text-slate-900 tracking-tight tabular-nums">
      {inr(value)}
    </p>

    {hint && <p className="mt-2 text-xs text-slate-400">{hint}</p>}
  </Card>
);

const CountTile = ({ label, value, icon, tint, ink }) => (
  <Card className="p-4">
    <div className="flex items-center gap-3">
      <span
        className="tint-chip w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
        style={{ "--tint": tint, "--ink": ink }}>
        {icon}
      </span>
      <div className="min-w-0">
        <p className="text-lg font-semibold text-slate-900 leading-none tabular-nums">
          {n(value).toLocaleString("en-IN")}
        </p>
        <p className="text-xs text-slate-400 mt-1 truncate">{label}</p>
      </div>
    </div>
  </Card>
);

/** Ranked horizontal bars. Every row is labelled, so identity never depends
 *  on colour. */
const BarList = ({ rows, color, format }) => {
  if (!rows?.length) {
    return <p className="text-sm text-slate-400 py-6 text-center">No data yet</p>;
  }

  const max = Math.max(...rows.map((r) => n(r.value)), 1);

  return (
    <div className="space-y-3.5">
      {rows.map((row, i) => (
        <div key={`${row.label}-${i}`}>
          <div className="flex justify-between items-baseline gap-3 mb-1.5">
            <span className="min-w-0 break-words text-[14px] text-slate-600">{row.label}</span>
            <span className="text-[14px] font-semibold text-slate-900 tabular-nums shrink-0">
              {format(row.value)}
            </span>
          </div>
          <div className="w-full bg-slate-100 rounded-full h-1.5 overflow-hidden">
            <div
              className="h-1.5 rounded-full transition-all"
              style={{
                width: `${(Math.max(0, n(row.value)) / max) * 100}%`,
                backgroundColor: color,
              }}
            />
          </div>
        </div>
      ))}
    </div>
  );
};

const Skeleton = () => (
  <div className="p-6 lg:p-8 space-y-6 animate-pulse">
    <div className="h-8 w-48 bg-slate-200 rounded-lg" />
    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
      {Array.from({ length: 4 }).map((_, i) => (
        <div key={i} className="h-32 bg-slate-200/70 rounded-2xl" />
      ))}
    </div>
    <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-4">
      {Array.from({ length: 6 }).map((_, i) => (
        <div key={i} className="h-20 bg-slate-200/70 rounded-2xl" />
      ))}
    </div>
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
      <div className="lg:col-span-2 h-80 bg-slate-200/70 rounded-2xl" />
      <div className="h-80 bg-slate-200/70 rounded-2xl" />
    </div>
  </div>
);

/* ------------------------------------------------------------------ */

export default function AdminDashboard() {
  const beginRequest = useLatestRequest();
  const [data, setData] = useState(null);
  const [meta, setMeta] = useState(null);
  const [status, setStatus] = useState("loading"); // loading | ready | error
  const [refreshing, setRefreshing] = useState(false);
  // Bumped by Refresh, so the "needs attention" block reloads with the rest
  const [refreshKey, setRefreshKey] = useState(0);
  const [salesPeriod, setSalesPeriod] = useState("daily");

  const load = useCallback(async (isRefresh = false) => {
    const request = beginRequest();
    if (isRefresh) {
      setRefreshing(true);
      setRefreshKey((key) => key + 1);
    } else setStatus("loading");

    try {
      const res = await getDashboardSummary({ signal: request.signal });
      if (!request.current()) return;

      if (res?.success && res.data) {
        setData(res.data);
        setMeta(res.meta || null);
        setStatus("ready");
      } else {
        setStatus("error");
      }
    } catch (error) {
      if (!request.current()) return;
      reportAdminError("Dashboard load failed:", error);
      setStatus("error");
    } finally {
      if (request.current()) setRefreshing(false);
    }
  }, [beginRequest]);

  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => {
    const refresh = () => { if (document.visibilityState === "visible") load(true); };
    const timer = setInterval(refresh, 60000);
    const events = ["live:order-placed", "live:cash-verification", "live:delivery-alert", "admin:management-changed"];
    events.forEach((name) => window.addEventListener(name, refresh));
    document.addEventListener("visibilitychange", refresh);
    return () => { clearInterval(timer); events.forEach((name) => window.removeEventListener(name, refresh)); document.removeEventListener("visibilitychange", refresh); };
  }, [load]);

  if (status === "loading") return <Skeleton />;

  if (status === "error") {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-8">
        <Card className="p-8 max-w-md text-center">
          <AlertCircle size={28} className="mx-auto text-slate-400" />
          <h2 className="mt-3 font-semibold text-slate-800">
            Could not load the dashboard
          </h2>
          <p className="mt-1.5 text-sm text-slate-500">
            The summary could not be fetched. Check your connection and try again.
          </p>
          <button
            onClick={() => load()}
            className="mt-5 inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 transition">
            <RefreshCcw size={15} />
            Retry
          </button>
        </Card>
      </div>
    );
  }

  const counts = data?.counts || {};
  const orderStats = data?.orderStats || {};
  const charts = data?.charts || {};
  const insights = data?.insights || {};
  const financials = data?.financials || {};
  const salesOverview = data?.salesOverview;
  const periodSales = salesOverview?.[salesPeriod] || {};
  const included = n(periodSales.eligibleOrders ?? periodSales.ordersPlaced);
  const excluded = n(periodSales.ordersPlaced) - included;


  const yearLabel = meta?.year || "Reporting year";
  const generatedAt = meta?.generatedAt ? new Date(meta.generatedAt) : null;

  const totalOrders = n(counts.orders);
  /* Every order is in exactly one of these, so the rows add up to the total
     and their shares to 100%. Payment pending and returns used to sit in the
     same list, but they overlap with these (a delivered order can still owe
     money), so the rows added up to more than the total. */
  const breakdown = [
    {
      key: "inProgress",
      label: "In progress",
      value: n(orderStats.inProgress),
      color: STATUS.inProgress,
      icon: <Truck size={15} />,
    },
    {
      key: "delivered",
      label: "Delivered",
      value: n(orderStats.delivered),
      color: STATUS.delivered,
      icon: <CheckCircle2 size={15} />,
    },
    {
      key: "cancelled",
      label: "Cancelled",
      value: n(orderStats.cancelled),
      color: STATUS.cancelled,
      icon: <XCircle size={15} />,
    },
  ];

  const countMeta = {
    orders: { label: "Orders", icon: <Package size={17} />, tint: "#eaf1fc", ink: "#2a78d6" },
    agents: { label: "Agents", icon: <UserCheck size={17} />, tint: "#e6f7f0", ink: "#12805a" },
    employees: { label: "Employees", icon: <Users size={17} />, tint: "#f0edfd", ink: "#5b4bc4" },
    stores: { label: "Stores", icon: <Store size={17} />, tint: "#fdeee7", ink: "#c2532a" },
    products: { label: "Products", icon: <ShoppingCart size={17} />, tint: "#fdecf2", ink: "#c2456e" },
    deliveryPartners: { label: "Delivery Partners", icon: <Truck size={17} />, tint: "#e8f3fd", ink: "#1f6fb2" },
  };

  return (
    <div className="min-h-screen bg-slate-50 p-5 lg:p-8 space-y-6">
      {/* ===== HEADER ===== */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">
            Dashboard
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Main Operations
          </p>
        </div>

        <div className="flex items-center gap-3">
          {generatedAt && (
            <span className="text-xs text-slate-400">
              Updated {generatedAt.toLocaleTimeString("en-IN", {
                hour: "2-digit",
                minute: "2-digit",
                timeZone: "Asia/Kolkata",
              })}
            </span>
          )}
          <button
            onClick={() => load(true)}
            disabled={refreshing}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-[14px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 transition">
            <RefreshCcw size={14} className={refreshing ? "animate-spin" : ""} />
            Refresh
          </button>
        </div>
      </div>

      {/* ===== WHAT IS WAITING ON THE OFFICE ===== */}
      <NeedsAttention refreshKey={refreshKey} />

      {/* ===== FINANCIAL KPIs ===== */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Sales period">
          {[["daily", "Daily"], ["weekly", "Weekly"], ["monthly", "Monthly"], ["allTime", "All time"]].map(([key, label]) => <button key={key} aria-pressed={salesPeriod === key} onClick={() => setSalesPeriod(key)} className={`rounded-lg px-3 py-1.5 text-sm font-medium ring-1 ring-inset ${salesPeriod === key ? "bg-blue-600 text-white ring-blue-600" : "bg-white text-slate-600 ring-slate-200"}`}>{label}</button>)}
        </div>
        <p className="text-xs text-slate-500">India time · Weeks start Monday · {n(salesOverview?.activeAgents)} active agents · {n(salesOverview?.activeStores)} active stores</p>
      </div>
      <p className="text-xs text-slate-500">{salesPeriod === "allTime" ? "All time. " : periodSales.from ? `${new Date(periodSales.from).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })} to now. ` : ""}Collections use the date credited. Order value and dues use the order placement date.</p>
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <StatCard
          label="Verified Collections"
          value={periodSales.collected}
          hint={periodSales.earlierCollections > 0 ? `Includes ${inr(periodSales.earlierCollections)} from earlier orders` : "Cash counts only after office verification"}
          icon={<IndianRupee size={17} />}
          tint="#eaf1fc"
          ink="#2a78d6"
        />
        <StatCard
          label="Order Value"
          value={periodSales.orderValue}
          hint={`${included.toLocaleString("en-IN")} ${included === 1 ? "order" : "orders"} included${excluded > 0 ? ` · ${excluded} excluded` : ""}`}
          icon={<TrendingUp size={17} />}
          tint="#e6f7f0"
          ink="#12805a"
        />
        <StatCard
          label="Outstanding Due"
          value={periodSales.outstanding}
          hint={periodSales.recordedPayments != null ? `${inr(periodSales.recordedPayments)} recorded against these orders` : "Still owed on this period's eligible orders"}
          icon={<AlertCircle size={17} />}
          tint="#fdf3e0"
          ink="#a06c00"
        />
        <StatCard
          label="Awaiting Verification"
          value={periodSales.awaitingVerification}
          hint={`${inr(periodSales.rejected)} rejected; excluded from collections`}
          icon={<RefreshCcw size={17} />}
          tint="#fdeaea"
          ink="#c02f2f"
        />
      </div>
      {periodSales.returnedOrderValue > 0 && (
        <p className="text-xs text-slate-600">
          These sales cards exclude {inr(periodSales.returnedOrderValue)} in fully returned orders
          {" "}and {inr(periodSales.returnedDues)} in associated dues. Payment Info retains the original balances.
        </p>
      )}
      <p className="text-xs text-slate-500">Recorded refunds on returns requested in {meta?.year}: {inr(financials.totalRefund)} · All-time return rate: {n(orderStats.returnRate)}%.</p>

      {/* ===== COUNTS ===== */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-4">
        {Object.entries(countMeta).map(([key, cfg]) => (
          <CountTile
            key={key}
            label={cfg.label}
            value={counts[key]}
            icon={cfg.icon}
            tint={cfg.tint}
            ink={cfg.ink}
          />
        ))}
      </div>

      {/* ===== REVENUE + ORDER BREAKDOWN ===== */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="min-w-0 lg:col-span-2">
          <OrderActivityPanel initial={charts.activity} refreshing={refreshing} />
        </div>

        {/* Labelled bars rather than a pie: the three order statuses map to
            red/amber/green, which colourblind readers cannot separate. */}
        <Panel title="Order Breakdown" subtitle={`${totalOrders.toLocaleString("en-IN")} orders · All time`}>
          <div className="space-y-4">
            {breakdown.map((row) => {
              const share = totalOrders ? (row.value / totalOrders) * 100 : 0;

              return (
                <div key={row.key}>
                  <div className="flex items-center gap-2 mb-1.5">
                    <span style={{ color: row.color }} className="shrink-0">
                      {row.icon}
                    </span>
                    <span className="text-[14px] text-slate-600">{row.label}</span>
                    <span className="ml-auto text-[14px] font-semibold text-slate-900 tabular-nums">
                      {row.value.toLocaleString("en-IN")}
                    </span>
                    <span className="text-xs text-slate-400 tabular-nums w-11 text-right">
                      {share.toFixed(1)}%
                    </span>
                  </div>
                  <div className="w-full bg-slate-100 rounded-full h-1.5 overflow-hidden">
                    <div
                      className="h-1.5 rounded-full"
                      style={{
                        width: `${share}%`,
                        backgroundColor: row.color,
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          {/* Measured separately: these overlap with the rows above */}
          <div className="mt-5 pt-4 border-t border-slate-100 space-y-3">
            <div className="flex items-center gap-2">
              <span style={{ color: STATUS.pending }} className="shrink-0">
                <Clock size={15} />
              </span>
              <span className="text-[14px] text-slate-600">Payment pending</span>
              <span className="ml-auto text-[14px] font-semibold text-slate-900 tabular-nums">
                {n(orderStats.pendingPayments).toLocaleString("en-IN")}
              </span>
              <span className="text-xs text-slate-400 w-16 text-right">
                {n(orderStats.pendingPayments) === 1 ? "order" : "orders"}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <span style={{ color: STATUS.returns }} className="shrink-0">
                <RotateCcw size={15} />
              </span>
              <span className="text-[14px] text-slate-600">Return rate</span>
              <span className="ml-auto text-[14px] font-semibold text-slate-900 tabular-nums">
                {n(orderStats.returnRate)}%
              </span>
              <span className="text-xs text-slate-400 w-16 text-right tabular-nums">
                {n(orderStats.totalReturns)} of {n(orderStats.delivered)}
              </span>
            </div>
            <p className="text-xs text-slate-400">
              Delivered orders with goods received back by the office. Each order counts once.
            </p>
          </div>
        </Panel>
      </div>

      {/* ===== INSIGHTS ===== */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <Panel
          title="Top Products"
          subtitle={`By product line value · ${yearLabel}`}
          icon={<Package size={16} className="text-slate-400 shrink-0" />}>
          <BarList
            rows={(insights.topProducts || []).map((p) => ({
              label: p._id,
              value: p.revenue,
            }))}
            color={CHART_BLUE}
            format={inr}
          />
        </Panel>

        <Panel
          title="Top Agents"
          subtitle={`By delivered order value · ${yearLabel}`}
          icon={<Trophy size={16} className="text-slate-400 shrink-0" />}>
          <BarList
            rows={(insights.topAgents || []).map((a) => ({
              label: a._id,
              value: a.sales,
            }))}
            color={CHART_BLUE}
            format={inr}
          />
        </Panel>

        <Panel title="Sales by State" subtitle={`Non-cancelled order value · ${yearLabel}`}>
          <BarList rows={(insights.stateSales || []).map(row => ({ label: row._id || "State not recorded", value: row.sales }))}
            color={CHART_BLUE} format={inr} />
        </Panel>
      </div>
    </div>
  );
}
