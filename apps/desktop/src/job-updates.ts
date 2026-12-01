import type {DesktopBridge, JobSnapshot} from './bridge';

/** Await pushed snapshots for one job; a slow safety re-read covers a dropped stream. */
export function watchJob(bridge: Pick<DesktopBridge, 'job'> & Partial<Pick<DesktopBridge, 'onJob'>>, jobId: string, safetyMs = 5000) {
  let latest: JobSnapshot | undefined;
  let waiter: ((snapshot: JobSnapshot) => void) | undefined;
  const deliver = (snapshot: JobSnapshot) => {
    if (snapshot.job_id !== jobId) return;
    if (waiter) { const resolve = waiter; waiter = undefined; resolve(snapshot); }
    else latest = snapshot;
  };
  const stop = bridge.onJob ? bridge.onJob(deliver) : () => {};
  const interval = bridge.onJob ? safetyMs : 1000;
  return {
    next(): Promise<JobSnapshot> {
      if (latest) { const value = latest; latest = undefined; return Promise.resolve(value); }
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { waiter = undefined; bridge.job(jobId).then(resolve, reject); }, interval);
        waiter = snapshot => { clearTimeout(timer); resolve(snapshot); };
      });
    },
    close: stop,
  };
}
