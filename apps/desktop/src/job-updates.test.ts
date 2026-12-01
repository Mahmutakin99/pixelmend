import {expect, it, vi} from 'vitest';
import {watchJob} from './job-updates';
import type {JobSnapshot} from './bridge';

const snap = (status: string, job_id = 'j'): JobSnapshot => ({job_id, status, result_ids: []});

it('resolves from pushed snapshots of its own job without polling', async () => {
  let push: (s: JobSnapshot) => void = () => {};
  const bridge = {job: vi.fn(), onJob: vi.fn((cb: (s: JobSnapshot) => void) => { push = cb; return () => {}; })};
  const watcher = watchJob(bridge, 'j');
  const next = watcher.next();
  push(snap('running', 'other'));
  push(snap('running'));
  expect((await next).status).toBe('running');
  push(snap('completed'));
  expect((await watcher.next()).status).toBe('completed');
  expect(bridge.job).not.toHaveBeenCalled();
});

it('falls back to a safety read when no push arrives', async () => {
  vi.useFakeTimers();
  const bridge = {job: vi.fn(async () => snap('completed')), onJob: () => () => {}};
  const pending = watchJob(bridge, 'j', 100).next();
  await vi.advanceTimersByTimeAsync(100);
  expect((await pending).status).toBe('completed');
  vi.useRealTimers();
});
