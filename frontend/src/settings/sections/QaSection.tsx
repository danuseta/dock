import { useState } from 'react';
import { useMutation, useQuery } from '@apollo/client';
import { GET_QA_LOCAL } from '../../graphql/queries';
import { SET_QA_AUTO_RUN } from '../../graphql/mutations';
import { Badge, Checkbox } from '../../components/ui';
import { SettingRow, SettingsCard } from '../SettingsParts';

/** Settings › QA local: the same Run after PR switch the session panel shows, saved at once. */
export const QaSection = () => {
  const { data, loading } = useQuery<{ qaLocal: { available: boolean; autoRun: boolean } | null }>(GET_QA_LOCAL, { variables: { ticketKey: null }, fetchPolicy: 'cache-and-network' });
  const [setAutoRun, { loading: saving }] = useMutation(SET_QA_AUTO_RUN, { refetchQueries: ['GetQaLocal'], awaitRefetchQueries: true });
  const [error, setError] = useState<string | null>(null);
  const qa = data?.qaLocal;
  const toggle = (on: boolean) => {
    setError(null);
    setAutoRun({ variables: { on } }).catch((failure: unknown) => setError(failure instanceof Error ? failure.message : 'The setting was not saved'));
  };
  return (
    <SettingsCard
      title="QA local"
      caption="QA local runs a ticket's test cases on this workspace with qonflo-qa-local. A REVISION verdict goes back to the ticket's Task session, and QA starts again once the fix is pushed."
      aside={qa?.available ? <Badge variant={qa.autoRun ? 'success' : 'neutral'}>{qa.autoRun ? 'On' : 'Off'}</Badge> : undefined}
    >
      {!loading && !qa?.available
        ? <p className="text-sm text-muted-foreground">qonflo-qa-local is not installed on this machine, so QA local is off here.</p>
        : (
          <SettingRow label="Run after PR" help="Off by default. While off, QA starts only from Run QA or Run again, and failed test cases are not sent for a fix on their own. Every change saves immediately.">
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={Boolean(qa?.autoRun)} disabled={loading || saving} onChange={(event) => toggle(event.target.checked)} />
              Run QA after a pull request, and again after a fix
            </label>
          </SettingRow>
        )}
      {error && <p className="mt-2 text-xs text-status-conflict">{error}</p>}
    </SettingsCard>
  );
};
