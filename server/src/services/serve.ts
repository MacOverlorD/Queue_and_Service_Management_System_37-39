import { EntryStatus, PrismaClient, QueueEntry } from "@prisma/client";
import { ApiError } from "./queues";

export type ServeAction = "start" | "complete" | "noShow";
export type EntryAction = ServeAction | "cancel";

// Every allowed transition after "call next" (BR-04, BR-11; F-09 adds cancel and no-show, BR-12, BR-13).
const TRANSITIONS: Record<EntryAction, { from: EntryStatus; to: EntryStatus; refused: string }> = {
  start: { from: "CALLED", to: "SERVING", refused: "This ticket cannot be moved to SERVING." },
  complete: { from: "SERVING", to: "COMPLETED", refused: "This ticket cannot be moved to COMPLETED." },
  noShow: { from: "CALLED", to: "NO_SHOW", refused: "Only a called ticket can be marked as no-show." },
  cancel: { from: "WAITING", to: "CANCELLED", refused: "Only a waiting ticket can be cancelled." },
};

export function nextStatus(current: EntryStatus, action: EntryAction): EntryStatus | null {
  return TRANSITIONS[action].from === current ? TRANSITIONS[action].to : null;
}

// R-F12-3: after this many priority calls in a row, one normal entry goes first. The only place the limit lives.
export const PRIORITY_RUN_LIMIT = 3;

type Class = "NORMAL" | "PRIORITY";

const lowest = <T extends { number: number }>(list: T[]): T | null =>
  list.reduce<T | null>((best, e) => (best === null || e.number < best.number ? e : best), null);

// The only place the call order lives (BR-03, BR-14, R-F12-2, R-F12-3). recentCalls is the class of the queue's
// latest calls, newest first. An entry without a priority counts as NORMAL (Sprint 1/2 callers).
export function pickNext<T extends { number: number; priority?: Class }>(waiting: T[], recentCalls: Class[] = []): T | null {
  const priority = waiting.filter((e) => e.priority === "PRIORITY");
  const normal = waiting.filter((e) => e.priority !== "PRIORITY");
  const runOfPriority = recentCalls.length >= PRIORITY_RUN_LIMIT && recentCalls.slice(0, PRIORITY_RUN_LIMIT).every((c) => c === "PRIORITY");
  if (priority.length === 0 || (runOfPriority && normal.length > 0)) return lowest(normal);
  return lowest(priority);
}

// Operator-facing entry shape (F-06 contract): customer name, never email or hash.
async function operatorView(prisma: PrismaClient, entry: QueueEntry) {
  const customer = await prisma.user.findUniqueOrThrow({ where: { id: entry.customerId }, select: { name: true } });
  const counter = entry.counterId === null ? null : await prisma.counter.findUniqueOrThrow({ where: { id: entry.counterId }, select: { id: true, name: true } });
  return {
    id: entry.id,
    queueId: entry.queueId,
    number: entry.number,
    status: entry.status,
    customerName: customer.name,
    priority: entry.priority,
    counter,
    calledAt: entry.calledAt,
    servingAt: entry.servingAt,
    completedAt: entry.completedAt,
  };
}

// F-10 open/close (BR-10) and CR-01 waiting limit (BR-15). Entries are untouched; writing the same value is a no-op.
export async function updateQueue(prisma: PrismaClient, queueId: number, data: { isOpen: boolean } | { maxWaiting: number | null }) {
  return prisma.queue.update({ where: { id: queueId }, data, select: { id: true, name: true, isOpen: true, maxWaiting: true } });
}

// F-12a: the queue-row lock serializes call-next on a queue (so two counters never take the same entry, NFR-03);
// the counter-row lock and the partial unique index keep BR-05 (one CALLED/SERVING entry per counter, G-02).
// counterId may be omitted only when the queue has exactly one counter (Sprint 1/2 clients).
export async function callNext(prisma: PrismaClient, queueId: number, operatorId: number, counterId?: number) {
  const entry = await prisma.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Queue" WHERE id = ${queueId} FOR UPDATE`;
      const counters = await tx.counter.findMany({ where: { queueId }, select: { id: true }, orderBy: { name: "asc" } });
      if (counterId === undefined && counters.length > 1) throw new ApiError(400, "COUNTER_REQUIRED", "Choose a counter.");
      const counter = counterId === undefined ? counters[0] : counters.find((c) => c.id === counterId);
      if (!counter) throw new ApiError(400, "VALIDATION_ERROR", "Choose a counter of this queue.");
      await tx.$queryRaw`SELECT id FROM "Counter" WHERE id = ${counter.id} FOR UPDATE`;
      const busy = await tx.queueEntry.count({ where: { counterId: counter.id, status: { in: ["CALLED", "SERVING"] } } });
      if (busy > 0) throw new ApiError(409, "COUNTER_BUSY", "Finish the current customer at this counter first.");
      const recent = await tx.entryEvent.findMany({
        where: { toStatus: "CALLED", entry: { queueId } },
        orderBy: [{ at: "desc" }, { id: "desc" }],
        take: PRIORITY_RUN_LIMIT,
        select: { entry: { select: { priority: true } } },
      });
      const head = pickNext(
        await tx.queueEntry.findMany({ where: { queueId, status: "WAITING" }, select: { id: true, number: true, priority: true } }),
        recent.map((r) => r.entry.priority),
      );
      if (!head) throw new ApiError(409, "NO_WAITING_ENTRY", "Nobody is waiting in this queue.");
      const called = await tx.queueEntry.update({
        where: { id: head.id },
        data: { status: "CALLED", calledAt: new Date(), handledByOperatorId: operatorId, counterId: counter.id },
      });
      await tx.entryEvent.create({ data: { entryId: called.id, fromStatus: "WAITING", toStatus: "CALLED", actorId: operatorId } });
      return called;
    },
    { maxWait: 15_000, timeout: 15_000 },
  );
  return operatorView(prisma, entry);
}

// F-12b (BR-14): only a WAITING entry can change class. Zero rows updated means it is not waiting (or a call won the race).
export async function setPriority(prisma: PrismaClient, entryId: number, priority: Class, operatorId: number) {
  const { count } = await prisma.queueEntry.updateMany({
    where: { id: entryId, status: "WAITING" },
    data: { priority, priorityMarkedById: operatorId },
  });
  if (count === 0) throw new ApiError(409, "INVALID_TRANSITION", "Only a waiting ticket can change priority.");
  return operatorView(prisma, await prisma.queueEntry.findUniqueOrThrow({ where: { id: entryId } }));
}

// Conditional update: zero rows means the entry is not in the expected status (or a concurrent request won).
export async function transition(prisma: PrismaClient, entryId: number, action: ServeAction, operatorId: number) {
  const { from, to, refused } = TRANSITIONS[action];
  const now = new Date();
  const times = action === "start" ? { servingAt: now } : action === "complete" ? { completedAt: now } : {};
  const entry = await prisma.$transaction(async (tx) => {
    const { count } = await tx.queueEntry.updateMany({
      where: { id: entryId, status: from },
      data: { status: to, handledByOperatorId: operatorId, ...times },
    });
    if (count === 0) throw new ApiError(409, "INVALID_TRANSITION", refused);
    await tx.entryEvent.create({ data: { entryId, fromStatus: from, toStatus: to, actorId: operatorId } });
    return tx.queueEntry.findUniqueOrThrow({ where: { id: entryId } });
  });
  return operatorView(prisma, entry);
}

export async function operatorQueues(prisma: PrismaClient, operatorId: number) {
  const queues = await prisma.queue.findMany({
    where: { operators: { some: { userId: operatorId } } },
    orderBy: { name: "asc" },
    include: {
      _count: { select: { entries: { where: { status: "WAITING" } } } },
      counters: {
        orderBy: { name: "asc" },
        select: { id: true, name: true, entries: { where: { status: { in: ["CALLED", "SERVING"] } }, take: 1, select: { id: true, number: true, status: true } } },
      },
    },
  });
  return queues.map((q) => {
    const counters = q.counters.map((c) => ({
      id: c.id,
      name: c.name,
      current: c.entries[0] ? { entryId: c.entries[0].id, number: c.entries[0].number, status: c.entries[0].status } : null,
    }));
    return {
      id: q.id,
      name: q.name,
      isOpen: q.isOpen,
      maxWaiting: q.maxWaiting,
      waitingCount: q._count.entries,
      // Sprint 1/2 field: the first busy counter by name; the console reads counters.
      current: counters.find((c) => c.current)?.current ?? null,
      counters,
    };
  });
}

// F-09 cancel: owner only (others look missing, BR-07), WAITING only (BR-12). Locking the queue row first
// serializes with call-next, so a cancel and a call of the same entry cannot both succeed.
export async function cancelEntry(prisma: PrismaClient, entryId: number, customerId: number) {
  const { from, to, refused } = TRANSITIONS.cancel;
  return prisma.$transaction(
    async (tx) => {
      const owned = await tx.queueEntry.findFirst({ where: { id: entryId, customerId }, select: { queueId: true } });
      if (!owned) throw new ApiError(404, "NOT_FOUND", "Ticket not found.");
      await tx.$queryRaw`SELECT id FROM "Queue" WHERE id = ${owned.queueId} FOR UPDATE`;
      const { count } = await tx.queueEntry.updateMany({ where: { id: entryId, customerId, status: from }, data: { status: to } });
      if (count === 0) throw new ApiError(409, "INVALID_TRANSITION", refused);
      await tx.entryEvent.create({ data: { entryId, fromStatus: from, toStatus: to, actorId: customerId } });
      return tx.queueEntry.findUniqueOrThrow({ where: { id: entryId }, include: { queue: { select: { name: true } } } });
    },
    { maxWait: 15_000, timeout: 15_000 },
  );
}
