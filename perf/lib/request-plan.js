// Pure request planning for the k6 flows. No `k6/...` import: how a request is named, tagged and
// addressed is unit-tested with plain Node. The flows call `requestDescriptor` and then just
// hand the result to `http.get`, so a new endpoint is one descriptor here, not a new client.

/**
 * Join the backend root and a path exactly once: a trailing slash on the root or a leading one
 * on the path must not produce `//` in the middle of a URL.
 */
export function joinUrl(base, path) {
  const root = base.replace(/\/+$/, "");
  if (path === "/" || path === "") return `${root}/`;
  return `${root}/${path.replace(/^\/+/, "")}`;
}

/**
 * A tagged request descriptor. `tags` ride on every request so the report can attribute each
 * latency to the flow and endpoint that caused it; query values are URL-encoded, never trusted
 * raw into the address.
 */
export function requestDescriptor({ base, method, path, flow, endpoint, query }) {
  const url = joinUrl(base, path);
  const search = query ? new URLSearchParams(query).toString() : "";
  return {
    method,
    url: search ? `${url}?${search}` : url,
    tags: { flow, endpoint },
  };
}
