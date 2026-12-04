import { useState } from "react";
import { View, Text, Image, FlatList, StyleSheet } from "react-native";
import { sizedImage } from "@/utils/image";
import { LinearGradient } from "expo-linear-gradient";
import { Trophy, Crown, Sparkles, ChevronUp } from "lucide-react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { AppHeader } from "@/components/ui/AppHeader";
import { Card } from "@/components/ui/Card";
import { HeroCard, Eyebrow, SectionHeader, Pill } from "@/components/ui/HeroCard";
import { initialsOf } from "@/components/ui/ProfileAvatar";
import { LoadingState, ErrorState, EmptyState } from "@/components/ui/States";
import { useLeaderboard, useProfile } from "@/hooks/useAgent";
import { formatCurrency } from "@/utils/currency";
import { colors, gradients } from "@/theme/colors";
import { getErrorMessage } from "@/api/client";
import type { LeaderboardEntry, LeaderboardMetric } from "@/types/api";
import { usePullToRefresh } from "@/hooks/usePullToRefresh";

import { SegmentedControl } from "@/components/ui/SegmentedControl";
const metricValue = (entry: LeaderboardEntry, metric: LeaderboardMetric) => metric === "SALES" ? entry.sales : entry.earnedAmount;

type PodiumRank = 1 | 2 | 3;

const RING: Record<PodiumRank, string> = { 1: colors.gold.DEFAULT, 2: "#C9CCD1", 3: "#C4835A" };
const RANK_TEXT: Record<PodiumRank, string> = { 1: colors.white, 2: colors.ink.DEFAULT, 3: colors.white };
const PODIUM_HEIGHT: Record<PodiumRank, number> = { 1: 88, 2: 64, 3: 52 };

const styles = StyleSheet.create({
  cardShadow: { shadowColor: colors.maroon[900], shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 8, elevation: 2 },
  podiumFirst: { backgroundColor: "rgba(255,255,255,0.16)", borderTopWidth: 1, borderColor: "rgba(199,154,61,0.6)" },
  podiumOther: { backgroundColor: "rgba(255,255,255,0.08)", borderTopWidth: 1, borderColor: "rgba(255,255,255,0.15)" },
  podiumNumber: { color: "rgba(255,255,255,0.85)" },
});

function ordinal(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  switch (n % 10) {
    case 1:
      return `${n}st`;
    case 2:
      return `${n}nd`;
    case 3:
      return `${n}rd`;
    default:
      return `${n}th`;
  }
}

export default function LeaderboardScreen() {
  const [metric, setMetric] = useState<LeaderboardMetric>("INCENTIVE");
  const { data, isLoading, isError, refetch, error } = useLeaderboard(metric);
  const { pulling, onPull } = usePullToRefresh(refetch);
  const { data: agent } = useProfile();

  const entries = (data?.data ?? []).filter(entry => metric === "SALES" || entry.earnedAmount > 0);
  const rest = metric === "SALES" ? entries.slice(3) : entries;
  const maxEarned = entries[0] ? metricValue(entries[0], metric) : 0;
  const myIndex = agent ? entries.findIndex((e) => e.agentId === agent.agentId) : -1;
  const me = data?.myStanding ?? (myIndex >= 0 ? entries[myIndex] : undefined);
  const nextAbove = data?.nextAbove ?? (myIndex > 0 ? entries[myIndex - 1] : undefined);

  return (
    <SafeAreaView className="flex-1 bg-cream" edges={["top"]}>
      <AppHeader title="Leaderboard" showBack />
      <View className="px-5 pb-3">
        <SegmentedControl value={metric} onChange={setMetric} segments={[{ value: "INCENTIVE", label: "Incentive earned" }, { value: "SALES", label: "Product sales" }]} />
        <Text className="mt-2 font-sans text-xs text-ink-500">
          {metric === "SALES" ? "Non-cancelled order value, including unpaid orders, placed in the last 30 days." : "Incentives credited to the wallet in the last 30 days. Payouts do not reduce earnings."}
        </Text>
        <Text className="mt-1 font-sans text-xs text-ink-500">{metric === "INCENTIVE" ? "Positive earnings qualify for ranking. Equal amounts share a rank (1, 1, 3)." : "Equal totals are ordered by Agent ID."} Pull down to refresh.</Text>
      </View>

      {isLoading ? (
        <LoadingState message="Loading leaderboard…" />
      ) : isError ? (
        <ErrorState message={getErrorMessage(error, "Couldn't load the leaderboard.")} onRetry={refetch} />
      ) : metric === "SALES" && entries.length === 0 ? (
        <EmptyState icon={<Trophy size={24} color={colors.ink[500]} />} title="No rankings yet" subtitle="No eligible agents are available for this period." />
      ) : (
        <FlatList
          data={rest}
          keyExtractor={(item) => item.agentId}
          contentContainerStyle={{ padding: 20, paddingTop: 4, paddingBottom: 40, gap: 10 }}
          showsVerticalScrollIndicator={false}
          refreshing={pulling}
          onRefresh={onPull}
          ListHeaderComponent={
            <View className="mb-1">
              {metric === "SALES" ? <HeroCard contentStyle={{ paddingHorizontal: 14, paddingTop: 22, paddingBottom: 0 }}>
                <View className="items-center">
                  <View className="flex-row items-center gap-1.5">
                    <Sparkles size={12} color={colors.gold.DEFAULT} />
                    <Eyebrow light>Top performers · last 30 days</Eyebrow>
                  </View>
                  <Text className="mt-1 font-display-bold text-xl text-white">Hall of Fame</Text>
                </View>
                <Podium entries={entries} myAgentId={agent?.agentId} metric={metric} />
              </HeroCard> : <Card><Text className="font-display-bold text-lg text-ink">Incentives earned</Text><Text className="mt-1 font-sans text-sm text-ink-500">{entries.length ? "Ranked by positive wallet credits in the last 30 days. Equal earnings share the same position." : "No agents have earned incentives in the last 30 days yet. Rankings will appear after incentives are credited."}</Text></Card>}

              <StandingCard me={me} rank={me?.rank ?? 0} total={metric === "INCENTIVE" ? data?.rankedAgents : data?.totalAgents} nextAbove={nextAbove ?? undefined} metric={metric} />

              {rest.length > 0 ? (
                <SectionHeader title="Top rankings" subtitle={metric === "SALES" ? "Ranked by product sales" : "Ranked by incentives earned"} right={<Pill label={`Top ${entries.length}`} />} />
              ) : null}
            </View>
          }
          renderItem={({ item, index }) => <RankRow entry={item} rank={metric === "INCENTIVE" ? item.rank ?? index + 1 : index + 4} isMe={item.agentId === agent?.agentId} maxEarned={maxEarned} metric={metric} />}
        />
      )}
    </SafeAreaView>
  );
}

function Avatar({ uri, name, size }: { uri?: string | null; name: string; size: number }) {
  if (uri) {
    return <Image source={{ uri: sizedImage(uri, size) }} resizeMethod="resize" style={{ width: size, height: size, borderRadius: size / 2 }} />;
  }
  return (
    <View className="items-center justify-center bg-saffron-600" style={{ width: size, height: size, borderRadius: size / 2 }}>
      <Text className="font-display-bold text-white" style={{ fontSize: Math.round(size * 0.34) }}>
        {initialsOf(name)}
      </Text>
    </View>
  );
}

function Podium({ entries, myAgentId, metric }: { entries: LeaderboardEntry[]; myAgentId?: string; metric: LeaderboardMetric }) {
  // Visual order is 2nd · 1st · 3rd so the winner stands in the middle.
  const slots: { entry?: LeaderboardEntry; rank: PodiumRank }[] = [
    { entry: entries[1], rank: 2 },
    { entry: entries[0], rank: 1 },
    { entry: entries[2], rank: 3 },
  ];
  return (
    <View className="mt-5 flex-row items-end justify-center gap-2">
      {slots.map(({ entry, rank }) =>
        entry ? (
          <PodiumColumn key={entry.agentId} entry={entry} rank={rank} isMe={entry.agentId === myAgentId} metric={metric} />
        ) : (
          <View key={`slot-${rank}`} className="flex-1" />
        ),
      )}
    </View>
  );
}

function PodiumColumn({ entry, rank, isMe, metric }: { entry: LeaderboardEntry; rank: PodiumRank; isMe: boolean; metric: LeaderboardMetric }) {
  const first = rank === 1;
  const avatarSize = first ? 72 : 56;
  return (
    <View className="flex-1 items-center">
      {first ? <Crown size={22} color={colors.gold.DEFAULT} style={{ marginBottom: 4 }} /> : <View style={{ height: 26 }} />}

      <View style={{ padding: 3, borderRadius: 999, borderWidth: first ? 3 : 2, borderColor: RING[rank] }}>
        <Avatar uri={entry.profileImage} name={entry.name} size={avatarSize} />
      </View>
      <View
        className="-mt-3 h-6 min-w-[24px] items-center justify-center rounded-full border-2 px-1.5"
        style={{ backgroundColor: RING[rank], borderColor: colors.maroon[900] }}
      >
        <Text className="font-sans-bold text-[11px]" style={{ color: RANK_TEXT[rank] }}>
          {rank}
        </Text>
      </View>

      <Text className="mt-2 font-sans-bold text-sm text-white" numberOfLines={1}>
        {entry.name.split(" ")[0]}
        {isMe ? " (You)" : ""}
      </Text>
      <Text className="font-display-bold text-base text-saffron-100" numberOfLines={1} adjustsFontSizeToFit>
        {formatCurrency(metricValue(entry, metric))}
      </Text>

      <View className="mt-3 w-full items-center rounded-t-2xl pt-2" style={[{ height: PODIUM_HEIGHT[rank] }, first ? styles.podiumFirst : styles.podiumOther]}>
        <Text className="font-display-black text-2xl" style={styles.podiumNumber}>
          {rank}
        </Text>
        <Text className="font-sans text-[10px] text-saffron-100">{entry.ordersDelivered} orders</Text>
      </View>
    </View>
  );
}

function StandingCard({ me, rank, total, nextAbove, metric }: { me?: LeaderboardEntry; rank: number; total?: number; nextAbove?: LeaderboardEntry; metric: LeaderboardMetric }) {
  if (me && metric === "INCENTIVE" && me.earnedAmount <= 0) {
    return <Card className="mt-4"><Eyebrow>Your standing</Eyebrow><Text className="mt-1 font-display-bold text-lg text-ink">Not ranked yet</Text><Text className="mt-1 font-sans text-sm text-ink-500">No incentives earned this period. Complete eligible targets to earn incentives; your rank will appear after the credit reaches your wallet.</Text></Card>;
  }
  if (!me) {
    return (
      <Card className="mt-4 flex-row items-center gap-3">
        <View className="h-12 w-12 items-center justify-center rounded-full bg-sand">
          <Trophy size={20} color={colors.ink[500]} />
        </View>
        <View className="flex-1">
          <Text className="font-sans-bold text-sm text-ink">Your standing is unavailable</Text>
          <Text className="mt-0.5 font-sans text-xs text-ink-500">Refresh to check your standing. Only active approved agents are ranked.</Text>
        </View>
      </Card>
    );
  }

  const gap = nextAbove ? Math.max(0, metricValue(nextAbove, metric) - metricValue(me, metric)) : 0;

  return (
    <View className="mt-4 overflow-hidden rounded-2xl border border-saffron-400/60 bg-saffron-50" style={styles.cardShadow}>
      <View className="flex-row items-center gap-3 p-4">
        <LinearGradient
          colors={gradients.saffronWash}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={{ width: 52, height: 52, borderRadius: 26, alignItems: "center", justifyContent: "center" }}
        >
          <Text className="font-display-bold text-base text-white">#{rank}</Text>
        </LinearGradient>

        <View className="flex-1">
          <Eyebrow>Your standing</Eyebrow>
          <Text className="mt-0.5 font-display-bold text-lg text-ink">
            {me.tied ? `Joint #${rank}` : ordinal(rank)}{total !== undefined ? ` of ${total}` : ""}
          </Text>
          <Text className="font-sans text-xs text-ink-500" numberOfLines={1}>
            {formatCurrency(metricValue(me, metric))} {metric === "SALES" ? "sales" : "earned"} · {me.ordersDelivered} orders · {me.completedTargets} targets
          </Text>
        </View>

        <View className="items-end">
          {rank === 1 ? (
            <>
              <Crown size={20} color={colors.gold.DEFAULT} />
              <Text className="mt-1 font-sans-bold text-[11px] text-saffron-700">{me.tied ? "Joint lead" : "On top"}</Text>
            </>
          ) : gap > 0 ? (
            <>
              <View className="flex-row items-center gap-0.5">
                <ChevronUp size={14} color={colors.cardamom[700]} />
                <Text className="font-sans-bold text-sm text-cardamom-700">{formatCurrency(gap)}</Text>
              </View>
              <Text className="font-sans text-[10px] text-ink-500">to reach #{nextAbove?.rank ?? rank - 1}</Text>
            </>
          ) : (
            <Text className="font-sans-bold text-[11px] text-saffron-700">Tied with #{rank - 1}</Text>
          )}
        </View>
      </View>
    </View>
  );
}

function RankRow({ entry, rank, isMe, maxEarned, metric }: { entry: LeaderboardEntry; rank: number; isMe: boolean; maxEarned: number; metric: LeaderboardMetric }) {
  // Relative bar against the leader, floored so tiny earners still show a sliver.
  const share = maxEarned > 0 ? Math.max(4, Math.round((metricValue(entry, metric) / maxEarned) * 100)) : 0;

  return (
    <View className={`overflow-hidden rounded-2xl border bg-white ${isMe ? "border-saffron-400" : "border-sand"}`} style={styles.cardShadow}>
      <View className="flex-row items-center gap-3 p-3.5">
        <View className="h-9 w-9 items-center justify-center rounded-full bg-cream-100">
          <Text accessibilityLabel={metric === "INCENTIVE" && entry.tied ? `Joint rank ${rank}` : `Rank ${rank}`} className="font-sans-bold text-xs text-ink-700">{metric === "INCENTIVE" && entry.tied ? `=${rank}` : rank}</Text>
        </View>
        <Avatar uri={entry.profileImage} name={entry.name} size={42} />
        <View className="flex-1">
          <View className="flex-row items-center gap-2">
            <Text className="shrink font-sans-bold text-sm text-ink" numberOfLines={1}>
              {entry.name}
            </Text>
            {isMe ? (
              <View className="rounded-full bg-saffron-100 px-2 py-0.5">
                <Text className="font-sans-bold text-[10px] text-saffron-700">YOU</Text>
              </View>
            ) : null}
          </View>
          <Text className="font-sans text-xs text-ink-500" numberOfLines={1}>
            {entry.agentId} · {entry.state}
          </Text>
        </View>
        <View className="items-end">
          <Text className="font-display-bold text-sm text-saffron-700">{formatCurrency(metricValue(entry, metric))}</Text>
          <Text className="font-sans text-[10px] text-ink-500">
            {entry.ordersDelivered} orders · {entry.completedTargets} targets
          </Text>
        </View>
      </View>
      <View className="h-1 bg-cream-100">
        <View className="h-full bg-gold" style={{ width: `${share}%` }} />
      </View>
    </View>
  );
}
