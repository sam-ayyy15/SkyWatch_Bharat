/** Share links go through /share/…, which serves a link preview (title, summary and
 *  a picture) to chat apps and social sites, then forwards people to the page. */
export function shareUrl(kind: "event" | "state", id: string) {
  return `${window.location.origin}/share/${kind}/${encodeURIComponent(id)}`
}
