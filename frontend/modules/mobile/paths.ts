/** Next static export serves /m/quotes/ . Comparisons use the path without the last slash. */
export function phonePath(pathname: string): string {
  if (pathname.length > 1 && pathname.endsWith("/")) return pathname.slice(0, -1);
  return pathname;
}
