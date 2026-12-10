import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api, OperatorQueue, QueueRow } from "../api";
import { useAuth } from "../auth";
import { EmptyState, ErrorBanner, Loading } from "../components/Feedback";
import { StatusBadge } from "../components/StatusBadge";
import { SummaryPanel } from "../components/SummaryPanel";
import { usePolling } from "../usePolling";

// Operator console (F-08b, F-10). The UI only calls the API: the server decides who may act on which queue.
export default function OperatorConsole() {
  const { handleError } = useAuth();
  const [queues, setQueues] = useState<OperatorQueue[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [toggleError, setToggleError] = useState<string | null>(null);
  const [toggling, setToggling] = useState<number | null>(null);
  // F-10 / Lab 6 #55: the selected queue lives in ?queue=<id>, so a reload keeps it.
  const [params, setParams] = useSearchParams();
  const wanted = Number(params.get("queue"));
  const selectedId = queues?.some((q) => q.id === wanted) ? wanted : (queues?.[0]?.id ?? null);
  const select = useCallback((id: number) => setParams({ queue: String(id) }, { replace: true }), [setParams]);
  // F-12a: the chosen counter lives in ?counter=<id> next to ?queue; an unknown value falls back to the first counter.
  const counters = queues?.find((q) => q.id === selectedId)?.counters ?? [];
  const wantedCounter = Number(params.get("counter"));
  const counter = counters.find((c) => c.id === wantedCounter) ?? counters[0] ?? null;

  const loadQueues = useCallback(async () => {
    try {
      setQueues(await api.operatorQueues());
      setLoadError(null);
    } catch (err) {
      setLoadError(handleError(err));
    }
  }, [handleError]);
  usePolling(loadQueues);

  // An unassigned, malformed or missing ?queue falls back to the first queue; correct the URL to match.
  const inUrl = params.get("queue");
  useEffect(() => {
    if (selectedId !== null && inUrl !== String(selectedId)) select(selectedId);
  }, [selectedId, inUrl, select]);

  // Open/close (F-10) and the waiting limit (CR-01) share one busy flag and one error line per overview.
  async function change(q: OperatorQueue, action: () => Promise<unknown>) {
    setToggleError(null);
    setToggling(q.id);
    try {
      await action();
    } catch (err) {
      setToggleError(handleError(err));
    } finally {
      setToggling(null);
    }
    await loadQueues();
  }

  return (
    <main className="card">
      <h1>Operator console</h1>
      {queues === null && !loadError && <Loading />}
      <ErrorBanner message={loadError} />
      {queues?.length === 0 && <EmptyState>No queues assigned to you.</EmptyState>}
      {queues && queues.length > 0 && (
        <>
          <ul className="list" aria-label="Overview">
            {queues.map((q) => (
              <li key={q.id} className={`list-item overview-item${q.id === selectedId ? " selected" : ""}`}>
                <div>
                  <h2>{q.name}</h2>
                  <p className="muted">
                    {q.isOpen ? "Open" : "Closed"} · {q.waitingCount}
                    {q.maxWaiting !== null && ` / ${q.maxWaiting}`} waiting ·{" "}
                    {q.counters.length > 1
                      ? q.counters.map((c) => `${c.name}: ${c.current ? `#${c.current.number} ${c.current.status === "CALLED" ? "Called" : "Serving"}` : "free"}`).join(" · ")
                      : q.current
                        ? `#${q.current.number} ${q.current.status === "CALLED" ? "Called" : "Serving"}`
                        : "No one is being served"}
                  </p>
                </div>
                <form
                  className="limit"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const v = new FormData(e.currentTarget).get("maxWaiting") as string;
                    change(q, () => api.setMaxWaiting(q.id, v === "" ? null : Number(v)));
                  }}
                >
                  {/* key: a refresh with a new saved value resets the field */}
                  <input
                    key={q.maxWaiting ?? "none"}
                    name="maxWaiting"
                    type="number"
                    min={1}
                    max={200}
                    step={1}
                    placeholder="No limit"
                    defaultValue={q.maxWaiting ?? ""}
                    aria-label={`Waiting limit for ${q.name}`}
                    className="limit-input"
                  />
                  <button type="submit" className="btn" disabled={toggling === q.id}>
                    Save limit
                  </button>
                </form>
                <button type="button" className="btn" disabled={toggling === q.id} onClick={() => change(q, () => api.setQueueOpen(q.id, !q.isOpen))}>
                  {q.isOpen ? "Close queue" : "Open queue"}
                </button>
                <button type="button" className="btn" disabled={q.id === selectedId} onClick={() => select(q.id)}>
                  Select
                </button>
              </li>
            ))}
          </ul>
          <ErrorBanner message={toggleError} />
          <label htmlFor="queue-select" className="field-label">
            Queue
          </label>
          <select
            id="queue-select"
            className="select"
            value={selectedId ?? ""}
            onChange={(e) => select(Number(e.target.value))}
          >
            {queues.map((q) => (
              <option key={q.id} value={q.id}>
                {q.name}
              </option>
            ))}
          </select>
          {counters.length > 1 && (
            <>
              <label htmlFor="counter-select" className="field-label">
                Counter
              </label>
              <select
                id="counter-select"
                className="select"
                value={counter?.id ?? ""}
                onChange={(e) => setParams({ queue: String(selectedId), counter: e.target.value }, { replace: true })}
              >
                {counters.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </>
          )}
          {/* key: switching queues remounts the panel, so it loads at once and its messages are cleared */}
          {selectedId !== null && counter && <QueuePanel key={selectedId} queueId={selectedId} counter={counter} />}
          {selectedId !== null && <SummaryPanel key={`summary-${selectedId}`} queueId={selectedId} />}
        </>
      )}
    </main>
  );
}

function QueuePanel({ queueId, counter }: { queueId: number; counter: { id: number; name: string } }) {
  const { handleError } = useAuth();
  const [rows, setRows] = useState<QueueRow[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setRows(await api.queueEntries(queueId));
      setLoadError(null);
    } catch (err) {
      setLoadError(handleError(err));
    }
  }, [queueId, handleError]);
  usePolling(load);

  // Runs one operator action, shows the API message if it is rejected, then reloads the queue.
  async function act(action: () => Promise<unknown>) {
    setActionError(null);
    setBusy(true);
    try {
      await action();
    } catch (err) {
      setActionError(handleError(err));
    } finally {
      setBusy(false);
    }
    await load();
  }

  if (rows === null) return loadError ? <ErrorBanner message={loadError} /> : <Loading />;
  // Now serving is the entry at the chosen counter (F-12a).
  const current = rows.find((r) => (r.status === "CALLED" || r.status === "SERVING") && r.counterName === counter.name);
  const waiting = rows.filter((r) => r.status === "WAITING");

  return (
    <>
      <section aria-label="Now serving" className="panel">
        <h2>Now serving</h2>
        {current ? (
          <div className="list-item">
            <div>
              <p className="ticket-number">
                #{current.number} {current.customerName}
              </p>
            </div>
            <StatusBadge status={current.status} />
            {current.status === "CALLED" && (
              <>
                <button type="button" className="btn btn-primary" disabled={busy} onClick={() => act(() => api.startEntry(current.id))}>
                  Start
                </button>
                <button type="button" className="btn" disabled={busy} onClick={() => act(() => api.noShowEntry(current.id))}>
                  No-show
                </button>
              </>
            )}
            {current.status === "SERVING" && (
              <button type="button" className="btn btn-primary" disabled={busy} onClick={() => act(() => api.completeEntry(current.id))}>
                Complete
              </button>
            )}
          </div>
        ) : (
          <EmptyState>No one is being served.</EmptyState>
        )}
      </section>

      <section className="panel">
        <h2>Waiting</h2>
        {/* Call next stays enabled when busy so the server's reason (for example COUNTER_BUSY) is shown, right here. */}
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => act(() => api.callNext(queueId, counter.id))}>
          Call next
        </button>
        <ErrorBanner message={actionError ?? loadError} />
        {waiting.length === 0 ? (
          <EmptyState>No one is waiting.</EmptyState>
        ) : (
          <ul className="list" aria-label="Waiting list">
            {waiting.map((r) => (
              <li key={r.id} className="list-item">
                <span>
                  #{r.number} {r.customerName}
                  {r.priority === "PRIORITY" && <span className="priority-badge"> Priority</span>}
                </span>
                <button
                  type="button"
                  className="btn"
                  disabled={busy}
                  onClick={() => act(() => api.setPriority(r.id, r.priority === "PRIORITY" ? "NORMAL" : "PRIORITY"))}
                >
                  {r.priority === "PRIORITY" ? "Remove priority" : "Mark priority"}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
