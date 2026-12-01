/**
 * Automatic École Directe updates: when a connection was saved ("Rester
 * connecté"), grades, homework and timetable are refreshed in the background
 * each time Litrium opens (at most every 30 minutes). Only an encrypted
 * session is kept — never the password.
 */
import { getAccessToken, getSchoolLink, importGrades, importHomework, importTimetable, saveSchoolLink } from "../data/api";
import type { GradeImport, HomeworkImport, SchoolLink, TimetableImport } from "../data/types";
import { notify } from "./notifications";

export const SYNC_EVERY_MS = 30 * 60_000;

export interface EdStudentData {
  id: number;
  name: string;
  grades: GradeImport["grades"];
  subjects: GradeImport["subjects"];
  homework?: HomeworkImport;
  timetable?: TimetableImport | null;
}

export interface SyncSummary {
  grades: { added: number; updated: number };
  homework: { added: number; updated: number };
  timetable: { count: number; newlyCancelled: Awaited<ReturnType<typeof importTimetable>>["newlyCancelled"] };
}

/** Saves one student's data from École Directe into Litrium. */
export async function saveStudentData(st: EdStudentData): Promise<SyncSummary> {
  const grades = await importGrades({ grades: st.grades, subjects: st.subjects });
  const homework = st.homework?.length ? await importHomework(st.homework) : { added: 0, updated: 0 };
  const timetable = st.timetable ? await importTimetable(st.timetable) : { count: 0, newlyCancelled: [] };
  return { grades, homework, timetable };
}

/** Notifications for what an update brought. */
export function announceSync(r: SyncSummary) {
  const g = r.grades.added;
  const h = r.homework.added;
  if (g) notify({ kind: "grades", title: `${g} nouvelle${g > 1 ? "s" : ""} note${g > 1 ? "s" : ""}`, body: "Depuis École Directe", link: "/moyennes" }, undefined, { browser: false });
  for (const l of r.timetable.newlyCancelled.slice(0, 5)) {
    const when = new Date(l.day + "T12:00").toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" });
    notify({ kind: "lesson", title: `Cours annulé : ${l.subject}`, body: `${when} à ${l.start.replace(":", "h")}`, link: `/emploi-du-temps?jour=${l.day}` }, `cancel:${l.externalId ?? l.day + l.start}`, {
      browser: false,
    });
  }
  if (h) notify({ kind: "homework", title: `${h} nouveau${h > 1 ? "x" : ""} devoir${h > 1 ? "s" : ""}`, body: "Depuis École Directe", link: "/devoirs" }, undefined, { browser: false });
}

let running: Promise<SyncOutcome> | null = null;

export type SyncOutcome =
  | { status: "none" }
  | { status: "skipped" }
  | { status: "ok"; summary: SyncSummary }
  | { status: "reconnect"; message: string }
  | { status: "error"; message: string };

/**
 * Refreshes from École Directe with the saved connection.
 * `force` ignores the 30-minute spacing (the "Mettre à jour" button).
 */
export function syncSchool(force = false): Promise<SyncOutcome> {
  if (running) return running;
  running = (async (): Promise<SyncOutcome> => {
    const link = await getSchoolLink().catch(() => null);
    if (!link) return { status: "none" };
    if (link.status !== "ok" && !force) return { status: "skipped" };
    if (!force && link.lastSync && Date.now() - new Date(link.lastSync).getTime() < SYNC_EVERY_MS) return { status: "skipped" };
    // one update at a time across open tabs
    const lockKey = "litrium-school-sync";
    try {
      const other = Number(localStorage.getItem(lockKey) || 0);
      if (!force && Date.now() - other < 60_000) return { status: "skipped" };
      localStorage.setItem(lockKey, String(Date.now()));
    } catch {
      /* storage unavailable */
    }

    let r: Response;
    try {
      const token = await getAccessToken();
      r = await fetch("/api/ecoledirecte", {
        method: "POST",
        headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ step: "sync", link: link.sealed }),
      });
    } catch {
      return { status: "error", message: "Pas de connexion à Internet." };
    }
    const data = (await r.json().catch(() => null)) as { status?: string; message?: string; link?: string; students?: EdStudentData[] } | null;
    if (!r.ok || !data) return { status: "error", message: data?.message ?? "École Directe ne répond pas pour le moment." };

    if (data.status === "reconnect") {
      const message = data.message ?? "École Directe demande de vous reconnecter.";
      await saveSchoolLink({ ...link, status: "reconnect", message }).catch(() => undefined);
      notify({ kind: "system", title: "Reconnectez École Directe", body: message, link: "/parametres#ecoledirecte" }, `reconnect:${link.sealed.slice(0, 16)}`);
      return { status: "reconnect", message };
    }
    const students = data.students ?? [];
    const st = students.find((s) => s.id === link.studentId) ?? students[0];
    if (!st) return { status: "error", message: "Aucun élève trouvé sur ce compte École Directe." };
    const summary = await saveStudentData(st);
    const next: SchoolLink = { ...link, sealed: data.link ?? link.sealed, status: "ok", message: undefined, lastSync: new Date().toISOString(), label: link.label ?? st.name };
    await saveSchoolLink(next);
    announceSync(summary);
    return { status: "ok", summary };
  })().finally(() => {
    running = null;
  });
  return running;
}
