import { api } from "./client";
import { unwrapList, unwrapObject } from "./unwrap";
import { dashboardData } from "@/utils/dashboardData";
import type { Agent, AgentDashboardData, DashboardPeriod, LeaderboardReport, LeaderboardMetric } from "@/types/api";

export const agentApi = {
  getProfile: (signal?: AbortSignal): Promise<Agent> =>
    api.get("/agent/profile", { params: { view: "mobile" }, signal }).then((r) => {
      // Profile is critical, foundational data used across the whole app —
      // if the shape doesn't match what's expected, treat it as a real
      // error (so screens show "couldn't load" + retry) rather than
      // silently succeeding with a fake/empty profile.
      const agent = (r.data ?? {}).agent ?? unwrapObject<Agent>(r.data);
      if (!agent || typeof agent._id !== "string" || typeof agent.name !== "string" || typeof agent.agentId !== "string") throw new Error("Couldn't load your profile. Please try again.");
      const { _id, agentId, name, email, phone, address, status, role } = agent;
      return { _id, agentId, name, email, phone, address, status, role, documents: { photo: agent.documents?.photo } };
    }),

  getDashboard: (from?: string, to?: string, signal?: AbortSignal, period?: DashboardPeriod): Promise<AgentDashboardData> =>
    api.get("/agent/dashboard", { params: { from, to, period }, signal }).then((r) => {
      const data = unwrapObject<AgentDashboardData>(r.data);
      return dashboardData(data);
    }),

  getLeaderboard: (from?: string, to?: string, limit = 10, signal?: AbortSignal, metric: LeaderboardMetric = "INCENTIVE"): Promise<LeaderboardReport> =>
    api.get("/agent/leaderboard", { params: { from, to, limit, metric, view: "mobile" }, signal }).then((r) => {
      if (metric === "SALES" && r.data?.metric !== metric) throw new Error("Sales ranking needs the latest server update. Please contact the office.");
      return { ...r.data, data: unwrapList(r.data), metric };
    }),
};
