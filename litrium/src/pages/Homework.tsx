import { useMemo, useState, type FormEvent } from "react";
import { addHomework, listGrades, listHomework, listSubjects, removeHomework, updateHomework } from "../data/api";
import type { Homework } from "../data/types";
import { announceImport, EcoleDirecteImport, importMessage } from "../app/EcoleDirecteImport";
import { useAsync, useDataVersion } from "../lib/useAsync";
import { Icon } from "../ui/Icon";
import { Modal } from "../ui/Overlay";
import { Badge, Button, EmptyState, ErrorState, Field, Segmented, Skeleton, TextInput, Tile, Toggle } from "../ui/primitives";
import { useToast } from "../ui/Toast";

type Filter = "todo" | "done" | "all";

export const dayKey = (d = new Date()) => d.toLocaleDateString("sv-SE");
const addDays = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return dayKey(d);
};

/** "Aujourd'hui", "Demain", "Lundi 1 décembre"… */
export function dueLabel(due: string) {
  if (due === dayKey()) return "Aujourd'hui";
  if (due === addDays(1)) return "Demain";
  if (due === addDays(-1)) return "Hier";
  const s = new Date(due + "T12:00").toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" });
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** A stable colour per subject, from a small palette. */
export function subjectHue(subject: string) {
  let h = 0;
  for (const c of subject.toLowerCase()) h = (h * 31 + c.charCodeAt(0)) % 360;
  return h;
}

export function SubjectChip({ subject }: { subject: string }) {
  return (
    <span className="subject-chip" style={{ "--hue": subjectHue(subject) } as React.CSSProperties}>
      {subject}
    </span>
  );
}

export default function HomeworkPage() {
  const hw = useAsync(listHomework);
  const [filter, setFilter] = useState<Filter>("todo");
  const [editing, setEditing] = useState<Partial<Homework> | null>(null);
  const [importing, setImporting] = useState(false);
  const { bump } = useDataVersion();
  const toast = useToast();
  const today = dayKey();

  const list = hw.data ?? [];
  const todo = list.filter((h) => !h.done);
  const lateCount = todo.filter((h) => h.due < today).length;
  const weekEnd = addDays(7);
  const weekCount = todo.filter((h) => h.due >= today && h.due <= weekEnd).length;
  const testsSoon = todo.filter((h) => h.test && h.due >= today && h.due <= weekEnd).length;

  const groups = useMemo(() => {
    const shown = list.filter((h) => (filter === "todo" ? !h.done : filter === "done" ? h.done : true));
    const late = filter !== "done" ? shown.filter((h) => !h.done && h.due < today) : [];
    const rest = shown.filter((h) => !late.includes(h)).sort((a, b) => (filter === "done" ? b.due.localeCompare(a.due) : a.due.localeCompare(b.due)));
    const out: { key: string; label: string; items: Homework[]; late?: boolean }[] = [];
    if (late.length) out.push({ key: "late", label: "En retard", items: late, late: true });
    for (const h of rest) {
      const g = out.find((x) => x.key === h.due);
      if (g) g.items.push(h);
      else out.push({ key: h.due, label: dueLabel(h.due), items: [h] });
    }
    return out;
  }, [list, filter, today]);

  const toggle = async (h: Homework) => {
    try {
      await updateHomework(h.id, { done: !h.done });
      bump();
      if (!h.done) toast(`« ${h.subject} » fait ✓`);
    } catch (e) {
      toast((e as Error).message, "negative");
    }
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Devoirs</h1>
          <p>Ce que vous avez à faire, jour par jour.</p>
        </div>
        <div className="page-head__actions">
          <Button variant="soft" icon="link" onClick={() => setImporting(true)}>
            École Directe
          </Button>
          <Button variant="ink" icon="plus" onClick={() => setEditing({ due: addDays(1), test: false })}>
            Ajouter un devoir
          </Button>
        </div>
      </div>

      {hw.status === "error" ? (
        <Tile as="div">
          <ErrorState error={hw.error} onRetry={hw.reload} />
        </Tile>
      ) : hw.status === "loading" ? (
        <Tile as="div">
          <Skeleton h="14rem" />
        </Tile>
      ) : list.length === 0 ? (
        <Tile as="div">
          <EmptyState
            icon="book"
            title="Aucun devoir pour l'instant"
            action={
              <div className="row-gap">
                <Button variant="ink" icon="link" onClick={() => setImporting(true)}>
                  Importer depuis École Directe
                </Button>
                <Button variant="soft" icon="plus" onClick={() => setEditing({ due: addDays(1), test: false })}>
                  Ajouter à la main
                </Button>
              </div>
            }
          >
            Récupérez votre cahier de texte d'École Directe, ou notez vos devoirs vous-même.
          </EmptyState>
        </Tile>
      ) : (
        <div className="hw-layout">
          <Tile labelledBy="hw-sum" className="hw-summary">
            <h2 id="hw-sum" className="sr-only">
              Résumé
            </h2>
            <div className="hw-stats">
              <div>
                <p className="hw-stats__n num">{weekCount}</p>
                <p className="muted">à faire cette semaine</p>
              </div>
              <div>
                <p className={`hw-stats__n num ${testsSoon ? "is-mid" : ""}`}>{testsSoon}</p>
                <p className="muted">contrôle{testsSoon > 1 ? "s" : ""} à venir</p>
              </div>
              <div>
                <p className={`hw-stats__n num ${lateCount ? "is-low" : ""}`}>{lateCount}</p>
                <p className="muted">en retard</p>
              </div>
            </div>
            <Segmented<Filter>
              label="Afficher"
              value={filter}
              onChange={setFilter}
              options={[
                { value: "todo", label: "À faire" },
                { value: "done", label: "Faits" },
                { value: "all", label: "Tout" },
              ]}
            />
          </Tile>

          <div className="hw-groups">
            {groups.length === 0 ? (
              <Tile as="div">
                <EmptyState icon="check" title={filter === "done" ? "Rien de coché pour l'instant" : "Tout est fait 🎉"} />
              </Tile>
            ) : (
              groups.map((g) => (
                <Tile key={g.key} labelledBy={`hw-g-${g.key}`} className={g.late ? "hw-group is-late" : "hw-group"}>
                  <h2 id={`hw-g-${g.key}`} className="hw-group__title">
                    {g.label}
                    <span className="muted"> · {g.items.length}</span>
                  </h2>
                  <ul className="hw-list">
                    {g.items.map((h) => (
                      <HomeworkItem key={h.id} h={h} showDue={!!g.late} onToggle={() => toggle(h)} onEdit={() => setEditing(h)} />
                    ))}
                  </ul>
                </Tile>
              ))
            )}
          </div>
        </div>
      )}

      {editing && (
        <HomeworkEditor
          initial={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            bump();
          }}
        />
      )}
      {importing && (
        <EcoleDirecteImport
          onClose={() => setImporting(false)}
          onDone={(r) => {
            setImporting(false);
            bump();
            toast(importMessage(r));
            announceImport(r);
          }}
        />
      )}
    </>
  );
}

function HomeworkItem({ h, showDue, onToggle, onEdit }: { h: Homework; showDue: boolean; onToggle: () => void; onEdit: () => void }) {
  const [open, setOpen] = useState(false);
  const long = h.text.length > 160 || h.text.split("\n").length > 3;
  return (
    <li className={`hw ${h.done ? "is-done" : ""}`}>
      <input type="checkbox" className="hw__check" checked={h.done} onChange={onToggle} aria-label={`${h.subject} : ${h.done ? "marquer comme à faire" : "marquer comme fait"}`} />
      <div className="hw__main">
        <div className="hw__top">
          <SubjectChip subject={h.subject} />
          {h.test && <Badge tone="warning">Contrôle</Badge>}
          {showDue && <span className="hw__due">pour {dueLabel(h.due).toLowerCase()}</span>}
        </div>
        <p className={`hw__text ${long && !open ? "is-clamped" : ""}`}>{h.text}</p>
        <div className="hw__meta">
          {long && (
            <button className="linkish" onClick={() => setOpen(!open)}>
              {open ? "Voir moins" : "Voir plus"}
            </button>
          )}
          {h.givenOn && <span className="muted">Donné le {new Date(h.givenOn + "T12:00").toLocaleDateString("fr-FR", { day: "numeric", month: "short" })}</span>}
          {h.source === "ecoledirecte" && <span className="muted">· École Directe</span>}
        </div>
      </div>
      <button className="icon-btn icon-btn--sm" aria-label={`Modifier : ${h.subject}`} title="Modifier" onClick={onEdit}>
        <Icon name="edit" />
      </button>
    </li>
  );
}

function HomeworkEditor({ initial, onClose, onSaved }: { initial: Partial<Homework>; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const isNew = !initial.id;
  const imported = initial.source === "ecoledirecte";
  const [f, setF] = useState({ subject: initial.subject ?? "", due: initial.due ?? addDays(1), text: initial.text ?? "", test: initial.test ?? false, done: initial.done ?? false });
  const [err, setErr] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const grades = useAsync(listGrades);
  const subjects = useAsync(listSubjects);
  const hw = useAsync(listHomework);
  const known = [...new Set([...(subjects.data ?? []).map((s) => s.name), ...(grades.data ?? []).map((g) => g.subject), ...(hw.data ?? []).map((h) => h.subject)])].sort((a, b) =>
    a.localeCompare(b, "fr"),
  );

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const errors: Record<string, string> = {};
    if (!f.subject.trim()) errors.subject = "Indiquez la matière.";
    if (!f.text.trim()) errors.text = "Écrivez ce qu'il y a à faire.";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f.due)) errors.due = "Choisissez une date.";
    setErr(errors);
    if (Object.keys(errors).length) return;
    setBusy(true);
    try {
      if (isNew) await addHomework({ subject: f.subject.trim(), due: f.due, text: f.text.trim(), test: f.test, done: false });
      else await updateHomework(initial.id!, imported ? { done: f.done } : { subject: f.subject.trim(), due: f.due, text: f.text.trim(), test: f.test, done: f.done });
      onSaved();
    } catch (e) {
      toast((e as Error).message, "negative");
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    try {
      await removeHomework(initial.id!);
      onSaved();
    } catch (e) {
      toast((e as Error).message, "negative");
    }
  };

  return (
    <Modal
      title={isNew ? "Ajouter un devoir" : imported ? "Devoir École Directe" : "Modifier le devoir"}
      onClose={onClose}
      footer={
        <>
          {!isNew && !imported && (
            <Button variant="danger" icon="trash" onClick={remove} className="mr-auto">
              Supprimer
            </Button>
          )}
          <Button variant="ghost" onClick={onClose}>
            Annuler
          </Button>
          <Button variant="ink" type="submit" form="hw-form" loading={busy}>
            Enregistrer
          </Button>
        </>
      }
    >
      <form id="hw-form" className="stack" onSubmit={submit} noValidate>
        {imported && <p className="muted">Ce devoir vient d'École Directe : vous pouvez seulement le cocher comme fait.</p>}
        <div>
          <TextInput label="Matière" list="hw-subjects" value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} error={err.subject} disabled={imported} autoFocus={isNew} />
          <datalist id="hw-subjects">
            {known.map((s) => (
              <option key={s} value={s} />
            ))}
          </datalist>
        </div>
        <TextInput label="Pour le" type="date" value={f.due} onChange={(e) => setF({ ...f, due: e.target.value })} error={err.due} disabled={imported} />
        <Field label="À faire" id="hw-text" error={err.text}>
          <textarea id="hw-text" className="input" rows={4} value={f.text} onChange={(e) => setF({ ...f, text: e.target.value })} disabled={imported} placeholder="Exercices 3 et 4 page 52" />
        </Field>
        {!imported && <Toggle checked={f.test} onChange={(v) => setF({ ...f, test: v })} label="C'est un contrôle" description="Il sera mis en avant dans la liste." />}
        {!isNew && <Toggle checked={f.done} onChange={(v) => setF({ ...f, done: v })} label="Fait" />}
      </form>
    </Modal>
  );
}
