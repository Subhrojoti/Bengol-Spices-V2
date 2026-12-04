const assert = require("node:assert/strict");
const test = require("node:test");
const { component } = require("./helpers/component.cjs");
const { dashboardData, dashboardDate } = require("../src/utils/dashboardData.ts");

const summary = {
  totalStoresCreated: 0, totalCollected: 0, totalIncentive: 0, targetAchievedCount: 0,
  totalSalesAmount: 0, totalDue: 0, totalOrdersDelivered: 0, totalCancelled: 0, totalReturns: 0,
};

test("dashboard chart uses proportional bars, labels the current period and shows the full date on tap", () => {
  const screen = component("../src/components/charts/PerformanceChart.tsx", {
    "@/utils/dashboardData": { dashboardDate },
  });
  const values = [0, 50, 100];
  const buckets = values.map((sales, index) => ({
    from: `2026-12-0${index + 1}`, through: `2026-12-0${index + 1}`,
    partial: index === 2, sales, collected: 0, due: 0, ordersPlaced: 0, ordersDelivered: 0,
  }));
  const data = dashboardData({
    summary: { ...summary, totalOrdersPlaced: 0 }, monthly: [],
    performance: { unit: "day", from: buckets[0].from, through: buckets[2].through, buckets },
  });
  const props = { data, metric: "sales", onMetricChange() {} };
  screen.render(props);
  assert.deepEqual(screen.nodes().flatMap(node => node.props?.style?.width ?? []), ["0%", "50%", "100%"]);
  const current = screen.nodes().find(node => node.props?.accessibilityLabel?.includes("so far"));
  assert.ok(current);
  current.props.onPress();
  screen.render(props);
  assert.match(screen.text(), /3 Dec 2026.*Sales.*100.*so far/);
  screen.render({ ...props, metric: "due" });
  assert.match(screen.text(), /No activity for this metric/);
  assert.doesNotMatch(screen.text(), /3 Dec 2026.*Outstanding/);
});

test("legacy dashboard renders only months returned by the server and retains their year", () => {
  const screen = component("../src/components/charts/PerformanceChart.tsx", {
    "@/utils/dashboardData": { dashboardDate },
  });
  const data = dashboardData({ summary, monthly: [{ month: "Dec", year: 2026, sales: 10 }] });
  screen.render({ data, metric: "sales", onMetricChange() {} });
  assert.equal(screen.nodes().filter(node => node.type === "Pressable").length, 1);
  assert.match(screen.text(), /Dec 2026/);
  assert.throws(() => dashboardData({ summary: { ...summary, totalCollected: null }, monthly: [] }), /overview response is incomplete/);
});
