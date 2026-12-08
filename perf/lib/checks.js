// Pure response-shape checks used by the k6 flows. No `k6/...` import: the rules that decide
// whether an answer under load is *correct* (not just 200) are unit-tested with plain Node.
// A run that returns fast but wrong data is a failed run; these functions are how a flow knows.

const KPI_KEYS = [
  "totalSpending",
  "unpaidAmount",
  "totalViews",
  "costPer1000Views",
  "onTimeRate",
  "engagementRate",
];

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Problems with a `GET /admin/dashboard` body. Returns [] for a good answer. A KPI's `value`
 * may be `null` — that is a zero denominator (no previous window, no views yet) and the API is
 * right to leave it out rather than divide by zero; the UI renders it as "—".
 */
export function dashboardProblems(body) {
  const problems = [];

  if (!isObject(body)) {
    return ["answer is not an object"];
  }
  if (!isObject(body.kpis)) {
    problems.push("kpis: missing or not an object");
  } else {
    for (const key of KPI_KEYS) {
      const kpi = body.kpis[key];
      if (!isObject(kpi)) {
        problems.push(`kpis.${key}: missing`);
        continue;
      }
      const value = kpi.value;
      if (!(value === null || (typeof value === "number" && Number.isFinite(value)))) {
        problems.push(`kpis.${key}.value: expected a number or null`);
      }
    }
  }

  const links = body.missingViewLinks;
  if (!(Number.isInteger(links) && links >= 0)) {
    problems.push("missingViewLinks: expected a whole number of links");
  }

  return problems;
}

/**
 * The filename a Content-Disposition header names. RFC 5987 (`filename*=UTF-8''…`) wins over
 * the plain `filename="…"`; a bare `filename=token` is accepted too. No name, no invention:
 * the caller gets `null` and falls back to its own default rather than guessing.
 */
export function parseContentDisposition(value) {
  if (typeof value !== "string" || value === "") {
    return null;
  }

  const extended = /filename\*\s*=\s*[^']*'[^']*'([^;]+)/i.exec(value);
  if (extended) {
    try {
      const decoded = decodeURIComponent(extended[1].trim().replace(/^"|"$/g, ""));
      if (decoded) return decoded;
    } catch {
      // fall through to the plain forms below
    }
  }

  const quoted = /filename\s*=\s*"([^"]+)"/i.exec(value);
  if (quoted) return quoted[1];

  const bare = /filename\s*=\s*([^;]+)/i.exec(value);
  if (bare) {
    const trimmed = bare[1].trim().replace(/^"|"$/g, "");
    return trimmed || null;
  }

  return null;
}

/**
 * The export's filename from a response's headers. Accepts both a plain header map (k6's
 * `res.headers`) and a `Headers` instance (what `fetch` returns), because the pure layer is
 * exercised over real `fetch` as well as k6.
 */
export function exportFilename(headers) {
  if (!headers) return null;
  if (typeof headers.get === "function") {
    return parseContentDisposition(headers.get("content-disposition"));
  }
  if (typeof headers !== "object") return null;
  const key = Object.keys(headers).find((name) => name.toLowerCase() === "content-disposition");
  return key ? parseContentDisposition(headers[key]) : null;
}
