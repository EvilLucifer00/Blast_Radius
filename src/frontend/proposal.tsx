import type { ApiContract, ContractField, Proposal } from "../shared/models";
import { issueKeyPattern } from "./api";

const sections = ["request", "response"] as const;
const types = ["string", "number", "integer", "boolean", "object", "array"];
const validName = /^[A-Za-z_][A-Za-z0-9_.-]{0,79}$/;
const reserved = new Set(["__proto__", "constructor", "prototype"]);
const method = /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$/;
const endpoint = /^\/(?!\/)[A-Za-z0-9_./{}~:-]{1,199}$/;
type Row = ContractField & { key: number; name: string };
export type Draft = Record<(typeof sections)[number], Row[]>;
export function proposalRows(contract: ApiContract): Draft {
  const rows = (section: keyof Draft) => Object.entries(contract[section]).map(([name, field], key) => ({ ...field, name, key }));
  return { request: rows("request"), response: rows("response") };
}
export function toProposal(source: Proposal, draft: Draft): { proposal?: Proposal; error?: string } {
  if (!issueKeyPattern.test(source.issueKey) || source.baseline.serviceId !== source.proposed.serviceId ||
    source.baseline.method !== source.proposed.method || source.baseline.endpoint !== source.proposed.endpoint ||
    !method.test(source.proposed.method) || !endpoint.test(source.proposed.endpoint)) {
    return { error: "Use the same service, supported HTTP method and endpoint in both versions." };
  }
  for (const section of sections) {
    const names = draft[section].map(row => row.name.trim());
    if (names.length > 100) return { error: "Use at most 100 fields per section." };
    if (names.some(name => !validName.test(name) || reserved.has(name))) return { error: "Use valid, non-reserved field names." };
    if (new Set(names).size !== names.length) return { error: "Each field name must be unique within its section." };
    if (draft[section].some(row => !types.includes(row.type))) return { error: "Choose a supported field type." };
  }
  const fields = (section: keyof Draft) => Object.fromEntries(draft[section].map(({ key: _key, name, ...field }) => [name.trim(), field]));
  return { proposal: { ...source, proposed: { ...source.proposed, request: fields("request"), response: fields("response") } } };
}
export function sameProposal(left: Proposal, right: Proposal) {
  const canonical = ({ request, response, ...contract }: ApiContract) => ({
    ...contract, fields: [request, response].map(section => Object.entries(section).sort(([a], [b]) => a.localeCompare(b))
      .map(([name, field]) => [name, field.type, field.required, !!field.nullable, !!field.deprecated])),
  });
  const compare = (a: ApiContract, b: ApiContract) => a.id === b.id && a.version === b.version && a.serviceId === b.serviceId &&
    a.endpoint === b.endpoint && a.method === b.method && JSON.stringify(canonical(a).fields) === JSON.stringify(canonical(b).fields);
  return left.issueKey === right.issueKey && compare(left.baseline, right.baseline) && compare(left.proposed, right.proposed);
}
function describe(field: ContractField | undefined) {
  return field ? [field.type, field.required ? "required" : "optional", field.nullable ? "nullable" : "", field.deprecated ? "deprecated" : ""]
    .filter(Boolean).join(" · ") : "—";
}
export function ContractDiff({ baseline, candidate }: { baseline: ApiContract; candidate: ApiContract }) {
  return <div className="contract-diff">{sections.map(section => <div key={section} className="table-scroll" role="region" aria-label={section + " contract diff"} tabIndex={0}>
    <table>
      <caption>{section === "request" ? "Request fields" : "Response fields"}</caption>
      <thead><tr><th scope="col">Field</th><th scope="col">Baseline · {baseline.version}</th><th scope="col">Candidate · {candidate.version}</th><th scope="col">Change</th></tr></thead>
      <tbody>{[...new Set([...Object.keys(baseline[section]), ...Object.keys(candidate[section])])].sort().map(name => {
        const before = Object.hasOwn(baseline[section], name) ? baseline[section][name] : undefined;
        const after = Object.hasOwn(candidate[section], name) ? candidate[section][name] : undefined;
        const status = !before ? "Added" : !after ? "Removed" : describe(before) === describe(after) ? "Unchanged" : "Changed";
        return <tr key={name}><th scope="row"><code>{name}</code></th><td>{describe(before)}</td><td>{describe(after)}</td>
          <td><span className="badge" data-tone={status === "Removed" ? "danger" : status === "Added" ? "good" : status === "Changed" ? "warn" : undefined}>{status}</span></td></tr>;
      })}{!Object.keys(baseline[section]).length && !Object.keys(candidate[section]).length && <tr><td colSpan={4}>No fields</td></tr>}</tbody>
    </table>
  </div>)}</div>;
}
export function ProposalEditor({ source, rows, change, editable, disabled }: {
  source: Proposal; rows: Draft; change: (draft: Draft) => void; editable: boolean; disabled: boolean;
}) {
  const validation = toProposal(source, rows);
  return <details className="card proposal">
    <summary>Review proposal</summary>
    <div className="stack">
      <p><strong>{source.proposed.serviceId}</strong> <code>{source.proposed.method} {source.proposed.endpoint}</code></p>
      {validation.error && <p role="alert">{validation.error}</p>}
      {validation.proposal && <ContractDiff baseline={source.baseline} candidate={validation.proposal.proposed} />}
      {editable && <details>
        <summary>Edit candidate fields</summary>
        {sections.map(section => <fieldset key={section} disabled={disabled}>
          <legend>{section === "request" ? "Candidate request" : "Candidate response"}</legend>
          {rows[section].map((row, index) => {
            const label = section + " field " + (index + 1);
            const update = (next: Partial<Row>) => change({ ...rows, [section]: rows[section].map(item => item.key === row.key ? { ...item, ...next } : item) });
            return <div className="field-row" key={row.key}>
              <label>Name<input aria-label={label + " name"} value={row.name} maxLength={80} onChange={event => update({ name: event.target.value })} /></label>
              <label>Type<select aria-label={label + " type"} value={row.type} onChange={event => update({ type: event.target.value })}>
                {!types.includes(row.type) && <option value={row.type}>{row.type} (unsupported)</option>}
                {types.map(type => <option key={type}>{type}</option>)}
              </select></label>
              {(["required", "nullable", "deprecated"] as const).map(flag => <label key={flag}><input type="checkbox" checked={!!row[flag]}
                onChange={event => update({ [flag]: event.target.checked })} />{flag}</label>)}
              <button aria-label={"Remove " + label} onClick={() => change({ ...rows, [section]: rows[section].filter(item => item.key !== row.key) })}>Remove</button>
            </div>;
          })}
          <button disabled={rows[section].length >= 100} onClick={() => change({ ...rows, [section]: [...rows[section], {
            key: Math.max(-1, ...rows[section].map(row => row.key)) + 1, name: "", type: "string", required: false,
          }] })}>Add {section} field</button>
        </fieldset>)}
        <button disabled={disabled} onClick={() => change(proposalRows(source.proposed))}>Reset to source proposal</button>
      </details>}
      {!editable && <p className="muted">The source proposal is read-only.</p>}
      <p className="muted">Analysis evaluates declared contract requirements and linked evidence.</p>
    </div>
  </details>;
}
