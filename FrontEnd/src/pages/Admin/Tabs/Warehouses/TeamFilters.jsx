import { useState } from "react";
import { button, field, primary } from "../Stores/storeFields";
import AgentStatusSelect from "../Orders/AgentStatusSelect";

const matchesStatus = (agent, status) => status === "ALL" ? agent.agentStatus !== "DELETED" : (agent.agentStatus ?? "ACTIVE") === status;

export default function TeamFilters({ fields, options, filters, onApply, initialAgentStatus = "ACTIVE" }) {
  const [error, setError] = useState("");
  const [agentStatus, setAgentStatus] = useState(initialAgentStatus);
  const [agentId, setAgentId] = useState(filters.agentId || "");
  const roster = options.data?.agents || [];
  const agents = fields.agentStatus ? roster.filter(agent => matchesStatus(agent, agentStatus)) : roster;
  const changeStatus = status => {
    setAgentStatus(status);
    if (!roster.some(agent => agent.agentId === agentId && matchesStatus(agent, status))) setAgentId("");
  };
  const submit = event => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    const { from, to } = values;
    if ((fields.paired && Boolean(from) !== Boolean(to)) || (from && to && from > to)) {
      setError("Choose a start and end date in order.");
      return;
    }
    setError("");
    onApply({ ...values, ...(fields.agentStatus && { agentStatus }) });
  };
  return <form onSubmit={submit} aria-label="Team filters" className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
    <div className={`grid items-end gap-3 sm:grid-cols-2 ${fields.agentStatus && fields.partner ? "xl:grid-cols-5" : "xl:grid-cols-4"}`}>
      {fields.agentStatus && <AgentStatusSelect value={agentStatus} onChange={changeStatus} className={field} disabled={!options.data} />}
      {fields.agent && <label>Sales Agent<select name="agentId" className={field} value={agentId} onChange={event => setAgentId(event.target.value)} disabled={!options.data}>
        <option value="">All agents</option>
        {fields.agentStatus && agentId && !agents.some(agent => agent.agentId === agentId) &&
          <option value={agentId} hidden>{roster.find(agent => agent.agentId === agentId)?.name || agentId}</option>}
        {agents.map(agent => <option key={agent.agentId} value={agent.agentId}>{agent.name} · {agent.agentId}</option>)}
      </select></label>}
      {fields.partner && <label>Delivery Partner<select name="partnerId" className={field} defaultValue={filters.partnerId || ""} disabled={!options.data}>
        <option value="">All delivery partners</option>
        {(options.data?.partners || []).map(partner => <option key={partner.id} value={partner.id}>{partner.name}</option>)}
      </select></label>}
      <label>Start date<input name="from" type="date" className={field} defaultValue={filters.from || ""} /></label>
      <label>End date<input name="to" type="date" className={field} defaultValue={filters.to || ""} /></label>
    </div>
    <div className="flex flex-wrap items-center gap-2">
      <button type="submit" className={primary}>Apply filters</button>
      <button type="button" className={button} onClick={event => { event.currentTarget.form.reset(); setError(""); setAgentStatus("ACTIVE"); setAgentId(""); onApply({}, true); }}>Reset filters</button>
      <p className="text-xs text-slate-600">{fields.dateBasis} · India time</p>
    </div>
    {options.error && (fields.agent || fields.partner) && <p role="alert" className="text-sm text-rose-700">
      Could not load team members. <button type="button" className={button} onClick={options.refresh}>Retry</button>
    </p>}
    {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
  </form>;
}
