import { matchPath, Navigate, useLocation } from "react-router-dom";
import Groups3Icon from "@mui/icons-material/Groups3";
import PanelLayout from "../../components/layout/PanelLayout";
import { teamSections } from "../../config/teamNavigation";
import { employeeHomePath } from "../../utils/employeeSession";
import WarehouseReadState from "../Admin/Tabs/Warehouses/WarehouseReadState";
import useWarehouseData from "../Admin/Tabs/Warehouses/useWarehouseData";

export default function TeamLeaderLayout({ teamWorkspaceId, profile, accent, onLogout, bell }) {
  const { pathname } = useLocation();
  const onTeamPage = /^\/employee\/teams(?:\/|$)/.test(pathname);
  const route = matchPath("/employee/teams/:id/:section?", pathname);
  const teams = useWarehouseData(null, "teams");
  const assigned = teams.data?.warehouses.filter(team => team.status === "ACTIVE") || [];
  const requested = assigned.find(team => team.warehouseId === route?.params.id);
  const selected = requested || assigned.find(team => team.warehouseId === teamWorkspaceId) || assigned[0];
  const id = selected?.warehouseId;
  const request = useWarehouseData(id, undefined, null, Boolean(requested || (!onTeamPage && selected)));

  if (onTeamPage && selected && !requested) return <Navigate to={employeeHomePath(id)} replace />;

  const items = [
    ...assigned.map(team => ({
      path: `teams/${team.warehouseId}/dashboard`,
      label: team.name, icon: Groups3Icon, group: "Allocated teams", teamLink: true,
      selected: team.warehouseId === id,
    })),
    ...(request.data ? teamSections(request.data).map(item => ({ ...item, path: `teams/${id}/${item.path}` })) : []),
  ];

  let content;
  if (onTeamPage && !selected) {
    content = <div className="p-4 sm:p-6">
      {teams.data ? <p className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-600">No active teams are assigned to your account.</p>
        : <WarehouseReadState request={teams} />}
    </div>;
  }

  return <PanelLayout items={items} basePath="/employee" brandTitle="Team Leader" accent={accent} storageKey="teamLeaderPanel"
    persistentNavigation navigationLabel="Team navigation" profile={profile} profilePath="/employee/profile" onLogout={onLogout} bell={bell}
    outletContext={{ teamRequest: request }}>
    {content}
  </PanelLayout>;
}
