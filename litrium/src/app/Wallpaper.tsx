import { useTheme } from "../lib/theme";

/**
 * The wallpaper the glass floats on: a calm, plain vertical gradient
 * (near-white in light mode, near-black grey in dark mode). Static, so it costs
 * nothing while scrolling; a fine grain in glass.css keeps it from banding.
 */
export function Wallpaper() {
  const { theme } = useTheme();
  const [a, b] = theme === "dark" ? ["#1a1a1b", "#131314"] : ["#f6f7fb", "#e9edf6"];
  return (
    <div className="backdrop" aria-hidden="true">
      <svg viewBox="0 0 1600 1000" preserveAspectRatio="none" focusable="false">
        <defs>
          <linearGradient id="wp-u" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={a} />
            <stop offset="1" stopColor={b} />
          </linearGradient>
        </defs>
        <rect width="1600" height="1000" fill="url(#wp-u)" />
      </svg>
    </div>
  );
}
