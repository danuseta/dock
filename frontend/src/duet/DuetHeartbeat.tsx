import { useEffect } from 'react';
import { useMutation } from '@apollo/client';
import { DUET_ACTIVITY } from '../graphql/mutations';
import { doneToday } from './doneToday';
import { HEARTBEAT_MS } from './types';

/** Tells Duet the developer has DOCK open: once on load, then every 5 minutes while the tab is visible, until "Done for today". */
export const DuetHeartbeat: React.FC = () => {
  const [report] = useMutation(DUET_ACTIVITY);
  useEffect(() => {
    const beat = () => { if (document.visibilityState === 'visible' && !doneToday()) void report({ variables: { kind: 'active' } }).catch(() => undefined); };
    beat();
    const timer = window.setInterval(beat, HEARTBEAT_MS);
    document.addEventListener('visibilitychange', beat);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', beat); };
  }, [report]);
  return null;
};
