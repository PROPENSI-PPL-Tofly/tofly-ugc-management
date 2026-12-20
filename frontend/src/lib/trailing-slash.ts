/**
 * A base URL without the slashes at its end, so a path can be joined with exactly one. A loop,
 * not /\/+$/: that pattern backtracks on a long run of slashes that does not end the string.
 */
export function withoutTrailingSlashes(url: string): string {
  let end = url.length;
  while (end > 0 && url[end - 1] === "/") end -= 1;
  return url.slice(0, end);
}
