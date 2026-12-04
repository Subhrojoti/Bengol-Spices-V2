import { View, Text, Image, Pressable, StyleSheet } from "react-native";
import { useState } from "react";
import { LinearGradient } from "expo-linear-gradient";
import { useRouter } from "expo-router";
import type { LucideIcon } from "lucide-react-native";
import {
  Store,
  Wallet2,
  Target,
  HandCoins,
  Bell,
  ShoppingBag,
  TrendingUp,
  PackageCheck,
  CirclePlus,
  Trophy,
  Undo2,
  HelpCircle,
  ChevronRight,
  Sparkles,
  Crown,
} from "lucide-react-native";
import { Screen, ScreenPadding } from "@/components/ui/Screen";
import { IconButton } from "@/components/ui/Button";
import { ProfileAvatar } from "@/components/ui/ProfileAvatar";
import { Card } from "@/components/ui/Card";
import { StatCard } from "@/components/ui/StatCard";
import { HeroCard, HeroDivider, HeroStat, Eyebrow, SectionHeader } from "@/components/ui/HeroCard";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { LoadingState, ErrorState } from "@/components/ui/States";
import { PerformanceChart, type DashboardMetric } from "@/components/charts/PerformanceChart";
import { OrderActivityChart } from "@/components/charts/OrderActivityChart";
import { useDashboard, useLeaderboard, useProfile } from "@/hooks/useAgent";
import { useUnreadNotifications } from "@/hooks/useNotifications";
import { formatCurrency } from "@/utils/currency";
import { colors, gradients } from "@/theme/colors";
import { getErrorMessage } from "@/api/client";
import type { DashboardPeriod, LeaderboardEntry } from "@/types/api";
import { dashboardDate } from "@/utils/dashboardData";
import { usePullToRefresh } from "@/hooks/usePullToRefresh";
import { AgentDutyCard } from "@/components/duty/AgentDutyCard";

const styles = StyleSheet.create({
  tileShadow: { shadowColor: colors.maroon[900], shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 8, elevation: 2 },
  track: { backgroundColor: "rgba(255,255,255,0.15)" },
});

function greetingForNow(): string {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

const periods = [
  { value: "day", label: "Daily" }, { value: "week", label: "Weekly" }, { value: "month", label: "Monthly" },
] satisfies { value: DashboardPeriod; label: string }[];

export default function OverviewScreen() {
  const router = useRouter();
  const [period, setPeriod] = useState<DashboardPeriod>("day");
  const [metric, setMetric] = useState<DashboardMetric>("sales");
  const { data, isPending, isPaused, isError, refetch, error } = useDashboard(period);
  // What the office does (confirming an order, approving cash) moves these too
  const { data: agent } = useProfile();
  const { data: unreadCount = 0 } = useUnreadNotifications();
  const { data: board, refetch: refetchBoard } = useLeaderboard();
  const { pulling, onPull } = usePullToRefresh(refetch, refetchBoard);
  const firstName = agent?.name?.split(" ")[0];

  const summary = data?.summary;
  const totalSales = summary?.totalSalesAmount ?? 0;
  const collectedPct = totalSales > 0 ? Math.max(0, Math.min(100, Math.round(((summary?.totalCollected ?? 0) / totalSales) * 100))) : 0;
  const report = data?.performance;
  const rangeLabel = report
    ? `${dashboardDate(report.from, report.from.slice(0, 4) === report.through.slice(0, 4) ? "day" : "full")} – ${dashboardDate(report.through, "full")}`
    : "Dashboard period";
  const myEntry = board?.myStanding ?? board?.data.find(e => e.agentId === agent?.agentId);
  const myRank = myEntry && myEntry.earnedAmount > 0 ? myEntry.rank ?? 0 : 0;

  return (
    <Screen onRefresh={onPull} refreshing={pulling}>
      <View className="flex-row items-center justify-between px-5 pb-3 pt-2">
        <View className="flex-1 pr-2">
          <Eyebrow color={colors.saffron[700]}>{greetingForNow()}</Eyebrow>
          <Text className="mt-0.5 font-display-bold text-2xl text-ink" numberOfLines={1}>
            Hi, {firstName ?? "there"} 👋
          </Text>
        </View>

        <Image source={require("../../assets/images/logo.png")} style={{ width: 64, height: 43 }} resizeMode="contain" />

        <View className="ml-3 flex-row items-center gap-2.5">
          <IconButton onPress={() => router.push("/notifications")} className="bg-white">
            <View>
              <Bell size={19} color={colors.ink[700]} />
              {unreadCount > 0 ? (
                <View className="absolute -right-1 -top-1 h-4 w-4 items-center justify-center rounded-full bg-chili-600">
                  <Text className="font-sans-bold text-[9px] text-white">{unreadCount > 9 ? "9+" : unreadCount}</Text>
                </View>
              ) : null}
            </View>
          </IconButton>
          <ProfileAvatar />
        </View>
      </View>

      <AgentDutyCard />
      <ScreenPadding>
        {(!data || report) && <View className="mb-3">
          <SegmentedControl segments={periods} value={period} onChange={setPeriod} wrap />
        </View>}
        {data && summary && <>
          {(isError || isPaused) && <Text accessibilityRole="alert" className="mb-3 font-sans text-xs text-chili-700">
            Showing the last loaded figures. Pull down to refresh when connected.
          </Text>}
          <HeroCard>
            <View pointerEvents="none" className="absolute -bottom-6 -right-4 opacity-[0.08]">
              <TrendingUp size={160} color={colors.saffron[100]} />
            </View>

            <View className="flex-row flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
              <View className="max-w-full shrink flex-row items-center gap-1.5">
                <Sparkles size={12} color={colors.gold.DEFAULT} />
                <Eyebrow light>Total sales · {rangeLabel}</Eyebrow>
              </View>
            </View>

            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.6}
              className="mt-3 font-display-black text-[40px] text-white"
              style={{ lineHeight: 46 }}
            >
              {formatCurrency(totalSales)}
            </Text>

            <View className="mt-5">
              <View className="flex-row items-center justify-between">
                <Text className="font-sans text-xs text-saffron-100">Collections recorded</Text>
                <Text className="font-sans-bold text-xs text-white">{collectedPct}%</Text>
              </View>
              <View className="mt-2 h-2 overflow-hidden rounded-full" style={styles.track}>
                <LinearGradient
                  colors={[colors.saffron[400], colors.gold.DEFAULT]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 0 }}
                  style={{ width: `${collectedPct}%`, height: "100%", borderRadius: 999 }}
                />
              </View>
            </View>

            <View className="my-5">
              <HeroDivider />
            </View>

            <View className="flex-row items-center">
              <HeroStat icon={HandCoins} label="Recorded" value={formatCurrency(summary.totalCollected)} className="pr-4" />
              <HeroDivider vertical />
              <HeroStat icon={Wallet2} label="Due" value={formatCurrency(summary.totalDue)} className="pl-4" />
            </View>
          </HeroCard>

          <View className="mt-4 flex-row gap-2.5">
            <QuickAction icon={CirclePlus} label="Add Store" onPress={() => router.push("/new-store")} />
            <QuickAction icon={Trophy} label="Leaderboard" onPress={() => router.push("/leaderboard")} />
            <QuickAction icon={Undo2} label="Returns" onPress={() => router.push("/returns")} />
            <QuickAction icon={HelpCircle} label="Help" onPress={() => router.push("/help")} />
          </View>
        </>}

          <Pressable accessibilityRole="button" accessibilityLabel="Open product catalogue" onPress={() => router.push("/catalogue")} className="mt-4 flex-row items-center gap-3 rounded-2xl border border-sand bg-white p-4">
            <PackageCheck size={24} color={colors.saffron[600]} /><View className="flex-1"><Text className="font-display-bold text-base text-ink">Product catalogue</Text><Text className="mt-1 font-sans text-xs text-ink-500">Images, prices and minimums for all store types</Text></View>
          </Pressable>

        {!data || !summary ? (isPaused || isError
          ? <ErrorState message={isPaused ? "Check your connection to load the dashboard." : getErrorMessage(error, "Couldn't load your dashboard.")} onRetry={refetch} />
          : isPending ? <LoadingState message="Loading your overview…" /> : null) : <>
          <SectionHeader title="Your Overview" />
          <View className="flex-row gap-3">
            <StatCard
              icon={<Store size={18} color={colors.white} />}
              watermarkIcon={<Store size={64} color={colors.saffron[600]} />}
              label="Stores Created"
              value={String(summary.totalStoresCreated)}
              caption="All time"
            />
            <StatCard
              icon={<PackageCheck size={18} color={colors.white} />}
              watermarkIcon={<PackageCheck size={64} color={colors.saffron[600]} />}
              label="Orders Delivered"
              value={String(summary.totalOrdersDelivered)}
              caption="Of orders placed in this period"
            />
          </View>
          <View className="mt-3 flex-row gap-3">
            <StatCard
              icon={<HandCoins size={18} color={colors.white} />}
              watermarkIcon={<Wallet2 size={64} color={colors.saffron[600]} />}
              label="Incentive Earned"
              value={formatCurrency(summary.totalIncentive)}
              valueClassName="text-cardamom-700"
              caption="All time"
            />
            <StatCard
              icon={<Target size={18} color={colors.white} />}
              watermarkIcon={<Target size={64} color={colors.saffron[600]} />}
              label="Targets Achieved"
              value={String(summary.targetAchievedCount)}
              caption="All time"
            />
          </View>

          {board && (board.data.length > 0 || board.myStanding) ? (
            <StandingCard rank={myRank} entry={myEntry} total={board.rankedAgents} onPress={() => router.push("/leaderboard")} />
          ) : null}

          <SectionHeader title="Performance" subtitle={rangeLabel} />
          <Card>
            <PerformanceChart data={data} metric={metric} onMetricChange={setMetric} />
          </Card>

          <SectionHeader title="Order Status" subtitle="Current status of orders placed in this period" />
          <Card className="relative mb-4 overflow-hidden">
            <View className="absolute -bottom-6 -right-6 opacity-[0.05]" pointerEvents="none">
              <ShoppingBag size={140} color={colors.maroon[900]} />
            </View>
            <OrderActivityChart placed={summary.totalOrdersPlaced} delivered={summary.totalOrdersDelivered} cancelled={summary.totalCancelled} returns={summary.totalReturns} />
          </Card>
        </>}
      </ScreenPadding>
    </Screen>
  );
}

function QuickAction({ icon: Icon, label, onPress }: { icon: LucideIcon; label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} className="flex-1 items-center rounded-2xl border border-sand bg-white py-3 active:opacity-80" style={styles.tileShadow}>
      <View className="h-10 w-10 items-center justify-center rounded-xl bg-saffron-50">
        <Icon size={18} color={colors.saffron[700]} />
      </View>
      <Text className="mt-2 font-sans-semibold text-[11px] text-ink-700" numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

function StandingCard({ rank, entry, total, onPress }: { rank: number; entry?: LeaderboardEntry; total?: number; onPress: () => void }) {
  const ranked = !!entry && entry.earnedAmount > 0 && rank > 0;
  const title = ranked ? (entry.tied ? `Joint incentive rank #${rank}` : rank === 1 ? "You're leading the board" : `You're ranked #${rank}${total !== undefined ? ` of ${total}` : ""}`) : entry ? "No incentives earned this period" : "Your standing is unavailable";
  const subtitle =
    entry && ranked
      ? `${formatCurrency(entry.earnedAmount)} earned · ${entry.ordersDelivered} orders delivered`
      : "Complete targets to earn your place on the leaderboard.";

  return (
    <Card onPress={onPress} className="mt-4 flex-row items-center gap-3">
      {ranked ? (
        <LinearGradient
          colors={gradients.saffronWash}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={{ width: 48, height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center" }}
        >
          <Text className="font-display-bold text-base text-white">#{rank}</Text>
        </LinearGradient>
      ) : (
        <View className="h-12 w-12 items-center justify-center rounded-full bg-sand">
          <Trophy size={20} color={colors.ink[500]} />
        </View>
      )}
      <View className="flex-1">
        <Text className="font-sans-bold text-sm text-ink">{title}</Text>
        <Text className="mt-0.5 font-sans text-xs text-ink-500" numberOfLines={1}>
          {subtitle}
        </Text>
      </View>
      {ranked && rank === 1 ? <Crown size={18} color={colors.gold.DEFAULT} /> : <ChevronRight size={16} color={colors.ink[500]} />}
    </Card>
  );
}
