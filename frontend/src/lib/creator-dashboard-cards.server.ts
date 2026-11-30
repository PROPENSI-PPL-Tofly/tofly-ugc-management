// Server-side only: the creator dashboard's progress and earnings cards (PBI-24, 24.4), fetched
// while the dashboard renders, with the browser's session through backendGet.

import { backendGet } from "./backend.server";
import { readCreatorDashboardCards, type CreatorDashboardCards } from "./creator-dashboard-cards";

/**
 * GET /me/dashboard. Any refusal or unreadable answer throws one plain error without the server's
 * text, so the page can drop these two cards and keep the rest of the dashboard (OWASP A10:2025).
 */
export async function fetchCreatorDashboardCards(): Promise<CreatorDashboardCards> {
  const unreadable = () => new Error("Creator dashboard cards could not be read");
  const response = await backendGet("/me/dashboard");
  if (!response.ok) throw unreadable();

  let raw: unknown;
  try {
    raw = await response.json();
  } catch {
    throw unreadable();
  }

  const cards = readCreatorDashboardCards(raw);
  if (!cards) throw unreadable();
  return cards;
}
