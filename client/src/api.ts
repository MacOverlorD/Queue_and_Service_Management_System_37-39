export type Role = "CUSTOMER" | "OPERATOR";
export type EntryStatus = "WAITING" | "CALLED" | "SERVING" | "COMPLETED" | "CANCELLED" | "NO_SHOW";

export type User = { id: number; name: string; email: string; role: Role };
export type QueueSummary = { id: number; name: string; serviceName: string; isOpen: boolean; maxWaiting: number | null; waitingCount: number };
export type Priority = "NORMAL" | "PRIORITY";
export type Ticket = {
  id: number;
  queueId: number;
  queueName: string;
  number: number;
  status: EntryStatus;
  priority: Priority;
  peopleAhead: number | null;
  createdAt: string;
};

export type OperatorQueue = {
  id: number;
  name: string;
  isOpen: boolean;
  maxWaiting: number | null;
  waitingCount: number;
  current: { entryId: number; number: number; status: EntryStatus } | null;
  // F-12a: each counter with the entry it holds now.
  counters: Array<{ id: number; name: string; current: { entryId: number; number: number; status: EntryStatus } | null }>;
};
// One active entry of a queue as the operator sees it (customer name only, no email).
export type QueueRow = { id: number; number: number; status: EntryStatus; customerName: string; counterName: string | null; priority: Priority; createdAt: string };

export type DaySummary = {
  queueId: number;
  queueName: string;
  date: string;
  served: number;
  cancelled: number;
  noShow: number;
  called: number;
  averageWaitSeconds: number | null;
};

// Every API error has the shared shape { error: { code, message } } (Sprint 1 conventions).
export type QueueDisplay = {
  queueId: number;
  queueName: string;
  isOpen: boolean;
  currentNumber: number | null;
  currentStatus: "CALLED" | "SERVING" | null;
  // F-12a: one item per busy counter, ordered by counter name.
  nowServing: Array<{ counterName: string; number: number; status: "CALLED" | "SERVING" }>;
  waitingCount: number;
  isFull: boolean;
};

export class ApiRequestError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      credentials: "include",
      ...init,
      headers: { ...(init.body ? { "Content-Type": "application/json" } : {}), ...init.headers },
    });
  } catch {
    throw new ApiRequestError(0, "NETWORK_ERROR", "Cannot reach the server. Check your connection and try again.");
  }
  if (res.status === 204) return undefined as T;
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const error = body?.error;
    throw new ApiRequestError(res.status, error?.code ?? "UNKNOWN", error?.message ?? "Something went wrong.");
  }
  return body as T;
}

export const api = {
  me: () => request<{ user: User }>("/api/auth/me").then((r) => r.user),
  login: (email: string, password: string) =>
    request<{ user: User }>("/api/auth/login", { method: "POST", body: JSON.stringify({ email, password }) }).then(
      (r) => r.user,
    ),
  logout: () => request<void>("/api/auth/logout", { method: "POST" }),
  listQueues: () => request<{ queues: QueueSummary[] }>("/api/queues").then((r) => r.queues),
  joinQueue: (queueId: number) =>
    request<{ entry: Ticket }>(`/api/queues/${queueId}/entries`, { method: "POST" }).then((r) => r.entry),
  queueDisplay: (queueId: string) => request<QueueDisplay>(`/api/queues/${encodeURIComponent(queueId)}/display`),
  operatorQueues: () => request<{ queues: OperatorQueue[] }>("/api/operator/queues").then((r) => r.queues),
  queueEntries: (queueId: number) =>
    request<{ entries: QueueRow[] }>(`/api/queues/${queueId}/entries`).then((r) => r.entries),
  queueSummary: (queueId: number, date: string) =>
    request<DaySummary>(`/api/queues/${queueId}/summary?date=${encodeURIComponent(date)}`),
  callNext: (queueId: number, counterId: number) =>
    request<unknown>(`/api/queues/${queueId}/call-next`, { method: "POST", body: JSON.stringify({ counterId }) }),
  setPriority: (entryId: number, priority: Priority) =>
    request<unknown>(`/api/entries/${entryId}/priority`, { method: "POST", body: JSON.stringify({ priority }) }),
  startEntry: (entryId: number) => request<unknown>(`/api/entries/${entryId}/start`, { method: "POST" }),
  completeEntry: (entryId: number) => request<unknown>(`/api/entries/${entryId}/complete`, { method: "POST" }),
  setMaxWaiting: (queueId: number, maxWaiting: number | null) =>
    request<unknown>(`/api/queues/${queueId}`, { method: "PATCH", body: JSON.stringify({ maxWaiting }) }),
  setQueueOpen: (queueId: number, isOpen: boolean) =>
    request<unknown>(`/api/queues/${queueId}`, { method: "PATCH", body: JSON.stringify({ isOpen }) }),
  noShowEntry: (entryId: number) => request<unknown>(`/api/entries/${entryId}/no-show`, { method: "POST" }),
  cancelTicket: (entryId: number) => request<unknown>(`/api/me/entries/${entryId}/cancel`, { method: "POST" }),
  myActiveTickets: () => request<{ entries: Ticket[] }>("/api/me/entries?status=active").then((r) => r.entries),
};
