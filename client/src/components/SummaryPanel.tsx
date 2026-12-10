import { useCallback, useState } from "react";
import { api, DaySummary } from "../api";
import { useAuth } from "../auth";
import { usePolling } from "../usePolling";
import { ErrorBanner, Loading } from "./Feedback";

// A summary day is a Bangkok day (R-F13-1); en-CA formats it as YYYY-MM-DD.
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" }).format(new Date());

function formatWait(seconds: number | null): string {
  if (seconds === null) return "–";
  if (seconds < 60) return `${seconds} s`;
  return `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
}

// F-13 (FR-20): counts and average wait of the selected queue for one day.
export function SummaryPanel({ queueId }: { queueId: number }) {
  const [date, setDate] = useState(today);
  return (
    <section aria-label="Daily summary" className="panel">
      <h2>Daily summary</h2>
      <label htmlFor="summary-date" className="field-label">
        Date
      </label>
      <input
        id="summary-date"
        type="date"
        className="select"
        value={date}
        onChange={(e) => setDate(e.target.value || today())}
      />
      {/* key: a new date reloads at once instead of showing the old day's numbers */}
      <Figures key={date} queueId={queueId} date={date} />
    </section>
  );
}

function Figures({ queueId, date }: { queueId: number; date: string }) {
  const { handleError } = useAuth();
  const [summary, setSummary] = useState<DaySummary | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setSummary(await api.queueSummary(queueId, date));
      setError(null);
    } catch (err) {
      setError(handleError(err));
    }
  }, [queueId, date, handleError]);
  usePolling(load);

  if (summary === null) return error ? <ErrorBanner message={error} /> : <Loading />;
  const figures: [string, string | number][] = [
    ["Served", summary.served],
    ["Called", summary.called],
    ["Cancelled", summary.cancelled],
    ["No-show", summary.noShow],
    ["Average wait", formatWait(summary.averageWaitSeconds)],
  ];
  return (
    <>
      <ErrorBanner message={error} />
      <dl className="figures">
        {figures.map(([label, value]) => (
          <div key={label}>
            <dt className="muted">{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}
