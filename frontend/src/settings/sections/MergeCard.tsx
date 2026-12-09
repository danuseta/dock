import { MERGE_RULES } from '../../lib/mergeGate';
import { SettingsCard } from '../SettingsParts';

export const MergeCard = () => (
  <SettingsCard title="Merge" caption="Approvals needed follow the Reviewer tag the PR asked for. Counted from distinct GitHub reviewers.">
    <table className="w-full border-collapse text-sm" aria-label="Approvals needed">
      <thead>
        <tr className="text-left font-mono text-[0.62rem] uppercase tracking-[0.1em] text-muted-foreground">
          <th className="border-b border-border py-2 font-bold">Type</th>
          <th className="border-b border-border py-2 font-bold">Needs</th>
        </tr>
      </thead>
      <tbody>
        {MERGE_RULES.map(([type, needs]) => (
          <tr key={type}>
            <td className="border-b border-border py-2">{type}</td>
            <td className="border-b border-border py-2 font-mono">{needs}</td>
          </tr>
        ))}
      </tbody>
    </table>
    <p className="mt-3 text-xs text-muted-foreground">When CI passes, there is no conflict and approvals are complete, DOCK merges and moves the ticket to UAT MERGED. With Ask me before merging on, it asks first.</p>
  </SettingsCard>
);
