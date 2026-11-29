import { useState, type FormEvent } from "react";
import { getAccessToken, importGrades, importHomework, importTimetable } from "../data/api";
import type { GradeImport, HomeworkImport, Lesson, TimetableImport } from "../data/types";
import { Icon } from "../ui/Icon";
import { Modal } from "../ui/Overlay";
import { Button, TextInput } from "../ui/primitives";
import { notify } from "../lib/notifications";

/* ---------- École Directe: one import brings grades and homework ---------- */

export interface ImportSummary {
  grades: { added: number; updated: number };
  homework: { added: number; updated: number };
  timetable: { count: number; newlyCancelled: Omit<Lesson, "id">[] };
}

interface EdStudent {
  id: number;
  name: string;
  grades: GradeImport["grades"];
  subjects: GradeImport["subjects"];
  homework?: HomeworkImport;
  timetable?: TimetableImport | null;
}
type EdReply = { status: "ok"; students: EdStudent[] } | { status: "question"; question: string; choices: { label: string; value: string }[]; session: string };

async function edCall(body: Record<string, unknown>): Promise<EdReply> {
  const token = await getAccessToken();
  let r: Response;
  try {
    r = await fetch("/api/ecoledirecte", {
      method: "POST",
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error("Pas de connexion. Vérifiez votre accès à Internet.");
  }
  const data = await r.json().catch(() => null);
  if (!r.ok || !data) throw new Error(data?.message ?? "Le service d'import ne répond pas. Réessayez plus tard.");
  return data as EdReply;
}

export function EcoleDirecteImport({ onClose, onDone }: { onClose: () => void; onDone: (summary: ImportSummary) => void }) {
  const [id, setId] = useState("");
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [question, setQuestion] = useState<Extract<EdReply, { status: "question" }> | null>(null);
  const [choice, setChoice] = useState("");
  const [students, setStudents] = useState<EdStudent[] | null>(null);

  const save = async (st: EdStudent) => {
    setBusy(true);
    try {
      const grades = await importGrades({ grades: st.grades, subjects: st.subjects });
      const homework = st.homework?.length ? await importHomework(st.homework) : { added: 0, updated: 0 };
      const timetable = st.timetable ? await importTimetable(st.timetable) : { count: 0, newlyCancelled: [] };
      setPw(""); // forget the password as soon as it's no longer needed
      onDone({ grades, homework, timetable });
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  const handle = async (reply: EdReply) => {
    if (reply.status === "question") {
      setQuestion(reply);
      setChoice("");
      setBusy(false);
      return;
    }
    setQuestion(null);
    setPw("");
    if (reply.students.length === 1) return save(reply.students[0]);
    setStudents(reply.students);
    setBusy(false);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    if (question) {
      if (!choice) return setError("Choisissez une réponse.");
      setBusy(true);
      try {
        await handle(await edCall({ step: "answer", identifiant: id, motdepasse: pw, session: question.session, choice }));
      } catch (err) {
        setQuestion(null);
        setError((err as Error).message);
        setBusy(false);
      }
      return;
    }
    if (!id.trim() || !pw) return setError("Entrez votre identifiant et votre mot de passe.");
    setBusy(true);
    try {
      await handle(await edCall({ step: "login", identifiant: id.trim(), motdepasse: pw }));
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Importer depuis École Directe"
      onClose={onClose}
      footer={
        !students && (
          <>
            <Button variant="ghost" onClick={onClose}>
              Annuler
            </Button>
            <Button variant="ink" type="submit" form="ed-form" loading={busy}>
              {question ? "Valider" : "Importer"}
            </Button>
          </>
        )
      }
    >
      {students ? (
        <div className="ed-students">
          <p>Ce compte a plusieurs élèves. Lesquelles importer ?</p>
          {students.map((s) => (
            <Button key={s.id} variant="soft" onClick={() => save(s)} disabled={busy}>
              {s.name} · {s.grades.length} notes · {s.homework?.length ?? 0} devoirs · {s.timetable?.lessons.length ?? 0} cours
            </Button>
          ))}
        </div>
      ) : (
        <form id="ed-form" className="stack" onSubmit={submit} noValidate>
          {question ? (
            <fieldset className="ed-question">
              <legend>{question.question}</legend>
              <p className="muted">École Directe pose cette question pour vérifier que c'est bien vous.</p>
              <div className="ed-choices">
                {question.choices.map((c) => (
                  <label key={c.value} className={`ed-choice ${choice === c.value ? "is-on" : ""}`}>
                    <input type="radio" name="ed-choice" value={c.value} checked={choice === c.value} onChange={() => setChoice(c.value)} />
                    {c.label}
                  </label>
                ))}
              </div>
            </fieldset>
          ) : (
            <>
              <p className="muted">
                Vos identifiants servent uniquement à récupérer vos notes, vos devoirs et votre emploi du temps, puis sont oubliés : Litrium ne les enregistre jamais. Ce que vous avez ajouté à la main (notes, notes virtuelles, devoirs) est conservé.
              </p>
              <TextInput label="Identifiant École Directe" autoComplete="username" value={id} onChange={(e) => setId(e.target.value)} autoFocus />
              <TextInput label="Mot de passe" type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} />
            </>
          )}
          {error && (
            <p className="form-error" role="alert">
              <Icon name="alert" /> {error}
            </p>
          )}
        </form>
      )}
    </Modal>
  );
}



/** One short sentence for the toast after an import. */
export function importMessage(r: ImportSummary) {
  const parts: string[] = [];
  const n = (k: number, one: string, many: string) => `${k} ${k > 1 ? many : one}`;
  if (r.grades.added) parts.push(n(r.grades.added, "nouvelle note", "nouvelles notes"));
  if (r.homework.added) parts.push(n(r.homework.added, "nouveau devoir", "nouveaux devoirs"));
  const tt = r.timetable.count ? ` Emploi du temps à jour (${r.timetable.count} cours).` : "";
  if (parts.length) return `${parts.join(" et ")} importé${r.grades.added + r.homework.added > 1 ? "s" : ""}.${tt}`;
  return r.grades.updated || r.homework.updated || r.timetable.count ? `Tout est à jour.${tt}` : "Rien de nouveau sur École Directe.";
}

/** Notifications for what an import brought. */
export function announceImport(r: ImportSummary) {
  const g = r.grades.added;
  const h = r.homework.added;
  if (g) notify({ kind: "grades", title: `${g} nouvelle${g > 1 ? "s" : ""} note${g > 1 ? "s" : ""}`, body: "Importées depuis École Directe", link: "/moyennes" }, undefined, { browser: false });
  for (const l of r.timetable.newlyCancelled.slice(0, 5)) {
    const when = new Date(l.day + "T12:00").toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" });
    notify({ kind: "lesson", title: `Cours annulé : ${l.subject}`, body: `${when} à ${l.start.replace(":", "h")}`, link: `/emploi-du-temps?jour=${l.day}` }, `cancel:${l.externalId ?? l.day + l.start}`, { browser: false });
  }
  if (h) notify({ kind: "homework", title: `${h} nouveau${h > 1 ? "x" : ""} devoir${h > 1 ? "s" : ""}`, body: "Importés depuis École Directe", link: "/devoirs" }, undefined, { browser: false });
}
