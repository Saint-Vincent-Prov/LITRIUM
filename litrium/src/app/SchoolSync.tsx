import { useEffect } from "react";
import { syncSchool } from "../lib/schoolSync";
import { useDataVersion } from "../lib/useAsync";

/** Refreshes École Directe data in the background when Litrium opens or comes back to the front. */
export function SchoolSyncRunner() {
  const { bump } = useDataVersion();
  useEffect(() => {
    let alive = true;
    const run = () => {
      if (document.hidden) return;
      syncSchool().then((r) => {
        if (alive && r.status === "ok") bump();
      });
    };
    const first = window.setTimeout(run, 1500); // let the page draw first
    const onVisible = () => !document.hidden && run();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      window.clearTimeout(first);
      document.removeEventListener("visibilitychange", onVisible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
}
