import { prisma } from '../storage/client';
import type { ConductorStore, JobPatch, JobQuery, StoredJob } from './conductor';

const OPEN = ['queued', 'held', 'running'];

export const conductorStore: ConductorStore = {
  createJob: (data) => prisma.conductorJob.create({ data: { ...data, holdReason: data.holdReason ?? null, result: data.result ?? null } }) as Promise<StoredJob>,
  updateJob: (id: string, data: JobPatch) => prisma.conductorJob.update({ where: { id }, data }) as Promise<StoredJob>,
  getJob: (id: string) => prisma.conductorJob.findUnique({ where: { id } }) as Promise<StoredJob | null>,
  listJobs: (query: JobQuery) => prisma.conductorJob.findMany({
    where: {
      ...(query.states ? { state: { in: query.states } } : {}),
      ...(query.weights ? { weight: { in: query.weights } } : {}),
      ...(query.kind ? { kind: query.kind } : {}),
      ...(query.ticketKey ? { ticketKey: query.ticketKey } : {}),
      ...(query.sessionId ? { sessionId: query.sessionId } : {}),
      ...(query.dedupKey ? { dedupKey: query.dedupKey } : {}),
      ...(query.since ? { createdAt: { gte: query.since } } : {}),
    },
    orderBy: { createdAt: query.newestFirst ? 'desc' : 'asc' },
    take: query.limit ?? 100,
  }) as Promise<StoredJob[]>,
  openJobFor: (kind: string, ticketKey: string) => prisma.conductorJob.findFirst({ where: { kind, ticketKey, state: { in: OPEN } }, orderBy: { createdAt: 'desc' } }) as Promise<StoredJob | null>,
  countByState: async () => Object.fromEntries((await prisma.conductorJob.groupBy({ by: ['state'], _count: { _all: true } })).map((row) => [row.state, row._count._all])),
};

/** True while a developer's Duet is set up and not paused. */
export const duetActive = async () => (await prisma.duetSession.count({ where: { paused: false } })) > 0;
