// The pages a guest may open in a workspace (H7 F4.2): what is shared with
// them, and a channel, a page or a decision. The shell sends them to Shared
// with you from anywhere else; the server refuses the rest in any case.
const OPEN = [/^\/shared$/, /^\/c\/(?!new$)[^/]+$/, /^\/pages\/(?!templates$)[^/]+$/, /^\/decisions\/(?!(?:graph|health|timeline)$)[^/]+$/];

export function guestMayOpen(pathname: string): boolean {
  const inside = pathname.replace(/\/$/, "").match(/^\/workspace\/[^/]+(\/.*)?$/);
  return Boolean(inside && OPEN.some((route) => route.test(inside[1] ?? "")));
}
