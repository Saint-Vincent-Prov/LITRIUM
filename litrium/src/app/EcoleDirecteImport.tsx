import { useState, type FormEvent } from "react";
import { getAccessToken, saveSchoolLink } from "../data/api";
import { announceSync, saveStudentData, type EdStudentData, type SyncSummary } from "../lib/schoolSync";
import { Icon } from "../ui/Icon";
import { Modal } from "../ui/Overlay";
import { Button, TextInput, Toggle } from "../ui/primitives";

/* ---------- École Directe: one import brings grades, homework and timetable ---------- */

export type ImportSummary = SyncSummary;

type EdStudent = EdStudentData;
type EdReply = { status: "ok"; students: EdStudent[]; link?: string; rememberUnavailable?: boolean } | { status: "question"; question: string; choices: { label: string; value: string }[]; session: string };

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
  const [remember, setRemember] = useState(true);
  const [sealed, setSealed] = useState<string | undefined>();

  const save = async (st: EdStudent, link = sealed) => {
    setBusy(true);
    try {
      const summary = await saveStudentData(st);
      setPw(""); // forget the password as soon as it's no longer needed
      if (link) await saveSchoolLink({ sealed: link, studentId: st.id, label: st.name, lastSync: new Date().toISOString(), status: "ok" });
      onDone(summary);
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
    setSealed(reply.link);
    if (remember && reply.rememberUnavailable) setError("La mise à jour automatique n'est pas disponible sur ce serveur : vos données sont importées, mais il faudra relancer l'import vous-même.");
    if (reply.students.length === 1) return save(reply.students[0], reply.link);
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
      await handle(await edCall({ step: "login", identifiant: id.trim(), motdepasse: pw, remember }));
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
                Votre mot de passe sert uniquement à vous connecter à École Directe : Litrium ne l'enregistre jamais. Ce que vous avez ajouté à la main (notes, notes virtuelles, devoirs) est conservé.
              </p>
              <TextInput label="Identifiant École Directe" autoComplete="username" value={id} onChange={(e) => setId(e.target.value)} autoFocus />
              <TextInput label="Mot de passe" type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} />
              <Toggle
                checked={remember}
                onChange={setRemember}
                label="Rester connecté"
                description="Notes, devoirs et emploi du temps se mettent à jour tout seuls à chaque ouverture de Litrium. Seul un jeton de connexion chiffré est gardé, jamais votre mot de passe."
              />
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
export const announceImport = announceSync;
