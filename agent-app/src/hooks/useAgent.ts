import { useIsFocused } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import { agentApi } from "@/api/agent.api";
import type { DashboardPeriod, LeaderboardMetric } from "@/types/api";

export function useProfile() {
  return useQuery({
    queryKey: ["profile"],
    queryFn: ({ signal }) => agentApi.getProfile(signal),
    staleTime: 5 * 60 * 1000,
  });
}

export function useDashboard(period: DashboardPeriod = "day") {
  const focused = useIsFocused();
  return useQuery({
    queryKey: ["dashboard", period],
    queryFn: ({ signal }) => agentApi.getDashboard(undefined, undefined, signal, period),
    enabled: focused,
    staleTime: 0,
    refetchInterval: focused ? 60_000 : false,
  });
}

export function useLeaderboard(metric: LeaderboardMetric = "INCENTIVE") {
  const focused = useIsFocused();
  return useQuery({
    queryKey: ["leaderboard", metric],
    queryFn: ({ signal }) => agentApi.getLeaderboard(undefined, undefined, 10, signal, metric),
    enabled: focused,
  });
}
