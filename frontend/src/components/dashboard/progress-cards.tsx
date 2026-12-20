import Link from "next/link";
import {
  earningsLabel,
  periodLabel,
  sentLabel,
  type CreatorDashboardCards,
} from "@/lib/creator-dashboard-cards";
import { CARD, LABEL, VALUE } from "./stat-cards";

// The creator's progress and earnings this period (PBI-24, subtask 24.4, AC 11-13), in the same
// card idiom as the task cards under them: a label over a large value, on the firmer edge.
const PLAIN_CARD = `${CARD} border-rule bg-surface shadow-whisper`;
const LINK_CARD = `${PLAIN_CARD} transition-colors hover:border-ink-2 active:bg-surface-2`;
const NOTE = "mt-1 text-xs text-muted";
const GRID = "mb-3.5 grid grid-cols-1 gap-3.5 sm:grid-cols-2";

const SENT_ID = "creator-card-sent";
const EARNINGS_ID = "creator-card-earnings";

/** A native progress bar, so its value is read out and not carried by colour alone. */
function SentBar({ sent, quota }: Readonly<{ sent: number; quota: number }>) {
  return (
    <progress
      value={Math.min(sent, quota)}
      max={quota}
      aria-label={`Konten terkirim ${sent} dari ${quota}`}
      className="mt-3 block h-1.5 w-full appearance-none overflow-hidden rounded-full bg-surface-2 [&::-moz-progress-bar]:bg-accent [&::-webkit-progress-bar]:bg-surface-2 [&::-webkit-progress-value]:bg-accent"
    />
  );
}

/** Konten Terkirim and Estimasi Pendapatan, from GET /me/dashboard. */
export function ProgressCards({ cards }: Readonly<{ cards: CreatorDashboardCards }>) {
  const earnings = earningsLabel(cards);

  return (
    <ul className={GRID}>
      <li aria-labelledby={SENT_ID}>
        <div className={PLAIN_CARD}>
          <p id={SENT_ID} className={`${LABEL} text-ink-2`}>
            Konten Terkirim
          </p>
          <p className={`${VALUE} text-ink`}>{sentLabel(cards)}</p>
          <p className={NOTE}>{periodLabel(cards)}</p>
          {cards.period && cards.quota > 0 ? <SentBar sent={cards.sent} quota={cards.quota} /> : null}
        </div>
      </li>
      <li aria-labelledby={EARNINGS_ID}>
        <Link href={cards.paymentsHref} className={LINK_CARD}>
          <p id={EARNINGS_ID} className={`${LABEL} text-ink-2`}>
            Estimasi Pendapatan
          </p>
          {earnings.full === earnings.short ? (
            <p className={`${VALUE} text-ink`}>{earnings.short}</p>
          ) : (
            <p className={`${VALUE} text-ink`}>
              {/* Short on the card, the full value on hover and to screen readers (AC 13). */}
              <span title={earnings.full} aria-hidden="true">
                {earnings.short}
              </span>
              <span className="sr-only">{earnings.full}</span>
            </p>
          )}
          <p className={NOTE}>Estimasi dari invoice berjalan</p>
        </Link>
      </li>
    </ul>
  );
}

const TITLES = [
  { id: SENT_ID, label: "Konten Terkirim" },
  { id: EARNINGS_ID, label: "Estimasi Pendapatan" },
] as const;

/** Each card says it could not be loaded; no number, since a zero would claim one was counted. */
export function ProgressCardsFailed() {
  return (
    <ul className={GRID}>
      {TITLES.map(({ id, label }) => (
        <li key={id} aria-labelledby={id}>
          <div className={PLAIN_CARD}>
            <p id={id} className={`${LABEL} text-ink-2`}>
              {label}
            </p>
            <p className="text-sm font-semibold text-ink">Tidak bisa dimuat</p>
            <p className={NOTE}>Coba muat ulang halaman.</p>
          </div>
        </li>
      ))}
    </ul>
  );
}

/** Each card's place while it loads: its label over a placeholder, never a number. */
export function ProgressCardsLoading() {
  return (
    <ul className={GRID}>
      {TITLES.map(({ id, label }) => (
        <li key={id}>
          <div className={PLAIN_CARD}>
            <p className={`${LABEL} text-ink-2`}>{label}</p>
            <span className="block h-8 w-24 rounded-(--radius-control) bg-surface-2 motion-safe:animate-pulse" />
          </div>
        </li>
      ))}
    </ul>
  );
}
