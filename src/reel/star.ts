/** The "Star on GitHub" buttons, the prompt in the corner, and Venmo.
 *
 * A star button opens the repo in a new tab, where the visitor stars it.
 * A website cannot star on someone's behalf without a GitHub sign-in,
 * and asking for one loses more people than it saves clicks.
 *
 * The prompt shows once per visitor. A minute on the page, or copying a
 * link, makes it due; it then waits for a quiet moment to ask. Watching
 * the film through three times without copying a link asks at once, or
 * as soon as the visitor stops typing. Closing it or clicking through is
 * an answer, and it is not asked again.
 *
 * Venmo on a phone is its profile link, which opens the Venmo app where
 * it is installed. On a computer it is a QR code to scan with the phone.
 */
import { act } from "../pico/analytics";

const PROMPTED = "star-prompted";

const stored = (key: string) => { try { return localStorage.getItem(key) !== null; } catch { return false; } };
const store = (key: string) => { try { localStorage.setItem(key, "1"); } catch { /* private mode */ } };

export function startStar(): { prompt: (soon?: boolean) => void } {
  const toast = document.getElementById("star-toast")!;
  for (const b of document.querySelectorAll<HTMLAnchorElement>("[data-star]")) {
    // The link opens the repo in a new tab on its own (target="_blank").
    b.addEventListener("click", () => {
      act("Star clicked", { from: b.closest("#star-toast") ? "prompt" : "thanks" });
      store(PROMPTED);
      toast.hidden = true;
    });
  }

  const venmo = document.getElementById("venmo")!;
  const qr = document.getElementById("venmo-qr") as HTMLDialogElement;
  const ua = navigator.userAgent;
  const phone = (navigator as { userAgentData?: { mobile: boolean } }).userAgentData?.mobile
    ?? (/Android|iPhone|iPad|iPod/i.test(ua) || (navigator.maxTouchPoints > 1 && /Mac/.test(ua)));
  venmo.addEventListener("click", (ev) => {
    act("Venmo clicked", { phone });
    if (phone) return;
    ev.preventDefault();
    qr.showModal();
  });
  // A click on the backdrop closes it.
  qr.addEventListener("click", (ev) => { if (ev.target === qr) qr.close(); });

  document.getElementById("star-toast-close")!.addEventListener("click", () => {
    act("Star prompt dismissed");
    toast.hidden = true;
  });

  // Asked when the visitor is idle, not in the middle of typing or
  // clicking: once eligible, it waits for IDLE_MS with no input and the
  // tab in focus. Watching the film counts as idle.
  const IDLE_MS = 15_000;
  /** For an ask that is not to wait: just long enough not to come up
   * under a visitor's hands. */
  const SOON_MS = 2_000;
  let idleMs = IDLE_MS;
  let lastActive = Date.now();
  let waiting = 0;
  const active = () => { lastActive = Date.now(); };
  const events = ["pointerdown", "keydown", "wheel", "touchstart"] as const;
  const stop = () => {
    clearInterval(waiting);
    for (const e of events) removeEventListener(e, active);
  };
  /** Make the prompt due; `soon` to ask without the long wait, or to cut
   * short one already under way. */
  const prompt = (soon = false) => {
    if (soon) idleMs = SOON_MS;
    if (waiting || stored(PROMPTED)) return;
    if (!soon) active();
    for (const e of events) addEventListener(e, active, { passive: true });
    waiting = window.setInterval(() => {
      if (Date.now() - lastActive < idleMs || !document.hasFocus()) return;
      stop();
      if (stored(PROMPTED)) return;
      store(PROMPTED);
      toast.hidden = false;
    }, 1000);
  };
  setTimeout(() => prompt(), 60_000);
  return { prompt };
}
