const choices = [
  ["ACTIVE", "Active Agents"],
  ["BLOCKED", "Blocked Agents"],
  ["RESTRICTED", "Restricted Agents"],
  ["DEACTIVATED", "Deactivated Agents"],
  ["ALL", "All Agents"],
];

export default function AgentStatusSelect({ value, onChange, className, disabled }) {
  return <label className="block min-w-0 text-xs font-medium text-slate-500">
    Agent Status
    <select className={className} value={value} disabled={disabled} onChange={event => onChange(event.target.value)}>
      {choices.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
    </select>
  </label>;
}
