import { useEffect, useState } from "react";
import { getUser } from "../data/api";

const KEY = "litrium-welcome";

/** Call right after a sign-in or sign-up: the next screen plays the welcome animation once. */
export function markWelcome(kind: "new" | "back") {
  try {
    sessionStorage.setItem(KEY, kind);
  } catch {
    /* storage unavailable: no animation, nothing else changes */
  }
}

/** True when the sign-in welcome is about to play (the light opening animation then stays off). */
export function welcomePending() {
  try {
    return !!sessionStorage.getItem(KEY);
  } catch {
    return false;
  }
}

let introPlayed = false;
/**
 * The light opening animation: once per opening of the site (not on every page change),
 * never over the sign-in welcome, never when the device asks for less motion.
 */
export function useIntro() {
  const [on, setOn] = useState(() => {
    if (introPlayed || welcomePending()) return false;
    introPlayed = true;
    return typeof matchMedia === "undefined" || !matchMedia("(prefers-reduced-motion: reduce)").matches;
  });
  useEffect(() => {
    if (!on) return;
    const t = window.setTimeout(() => setOn(false), 1300);
    return () => window.clearTimeout(t);
  }, [on]);
  return on;
}

function takeWelcome(): "new" | "back" | null {
  try {
    const v = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
    return v === "new" || v === "back" ? v : null;
  } catch {
    return null;
  }
}

const TOTAL_MS = 2100;

/** A short glass welcome after signing in: logo, light ring, "Bonjour, Prénom", then it melts into the app. */
export function WelcomeOverlay() {
  const [kind] = useState(takeWelcome);
  const [name, setName] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [gone, setGone] = useState(!kind);

  useEffect(() => {
    if (!kind) return;
    getUser()
      .then((u) => setName(u.name.split(" ")[0]))
      .catch(() => setName(""));
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const leaveAt = reduce ? 1100 : TOTAL_MS - 450;
    const t1 = window.setTimeout(() => setLeaving(true), leaveAt);
    const t2 = window.setTimeout(() => setGone(true), leaveAt + 450);
    const skip = (e: KeyboardEvent) => e.key === "Escape" && setLeaving(true);
    window.addEventListener("keydown", skip);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.removeEventListener("keydown", skip);
    };
  }, [kind]);

  useEffect(() => {
    if (!leaving) return;
    const t = window.setTimeout(() => setGone(true), 450);
    return () => window.clearTimeout(t);
  }, [leaving]);

  if (gone || !kind) return null;
  const hour = new Date().getHours();
  const hello = kind === "new" ? "Bienvenue" : hour < 5 || hour >= 18 ? "Bonsoir" : "Bonjour";
  const sub = kind === "new" ? "Ton espace Litrium est prêt." : new Date().toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" });

  return (
    <div className={`welcome ${leaving ? "is-leaving" : ""}`} role="status" aria-live="polite" onClick={() => setLeaving(true)}>
      <div className="welcome__stage">
        <span className="welcome__ring" aria-hidden="true" />
        <span className="welcome__ring welcome__ring--2" aria-hidden="true" />
        <span className="welcome__halo" aria-hidden="true" />
        <img className="welcome__logo" src="/logo-512.png?v=3" alt="" width={112} height={112} />
        <p className="welcome__title">
          {hello}
          {name ? `, ${name}` : ""}
          {kind === "new" ? " !" : ""}
        </p>
        <p className="welcome__sub">{sub}</p>
      </div>
    </div>
  );
}
