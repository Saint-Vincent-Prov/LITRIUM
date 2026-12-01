import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { getUser, listClocks, listGrades, listHomework, listLessons, listSubjects, updateHomework, updateUser } from "../data/api";
import type { DashboardLayout, WidgetId, WidgetSize } from "../data/types";
import { computeAverages, fmtGrade, gradeTone, periodsOf } from "../lib/grades";
import { dateIn, LOCAL_TZ, timeIn, tzCity, useNow } from "../lib/time";
import { useAsync } from "../lib/useAsync";
import { AnalogClock } from "../ui/AnalogClock";
import { Icon, type IconName } from "../ui/Icon";
import { Modal } from "../ui/Overlay";
import { Button, EmptyState, IconButton, SectionHead, Skeleton, Tile } from "../ui/primitives";
import { useToast } from "../ui/Toast";
import { dayKey, dueLabel, SubjectChip } from "./Homework";
import { LessonList } from "./Timetable";
import { useDataVersion } from "../lib/useAsync";
import { AlarmTile, AskTile, MessagesTile, NotesTile, RemindersTile, TodayTile, WeatherTile } from "./Home";

interface WidgetDef {
  title: string;
  description: string;
  icon: IconName;
  sizes: WidgetSize[];
  render: (size: WidgetSize) => ReactNode;
  /** the tab a click on the widget opens */
  to: string;
}

const INTERACTIVE = "a, button, input, textarea, select, label, form, [role='switch'], [role='radio'], [role='checkbox'], [contenteditable='true']";

export const WIDGETS: Record<WidgetId, WidgetDef> = {
  assistant: { title: "Assistant", to: "/assistant", description: "Poser une question à l'IA", icon: "sparkle", sizes: ["s", "m", "l"], render: (size) => <AskTile size={size} /> },
  weather: { title: "Météo", to: "/meteo", description: "Le temps qu'il fait là où vous êtes", icon: "sun", sizes: ["s", "m", "l"], render: (size) => <WeatherTile size={size} /> },
  today: { title: "Aujourd'hui", to: "/agenda", description: "Les événements du jour", icon: "calendar", sizes: ["s", "m", "l"], render: (size) => <TodayTile size={size} /> },
  alarm: { title: "Prochaine alarme", to: "/horloge#alarmes", description: "La prochaine alarme qui sonnera", icon: "alarm", sizes: ["s", "m"], render: (size) => <AlarmTile size={size} /> },
  reminders: { title: "Rappels", to: "/notes?vue=rappels", description: "Vos rappels à faire", icon: "check", sizes: ["s", "m", "l"], render: (size) => <RemindersTile size={size} /> },
  messages: { title: "Messages", to: "/messages", description: "Vos dernières conversations", icon: "chat", sizes: ["s", "m", "l"], render: (size) => <MessagesTile size={size} /> },
  notes: { title: "Notes", to: "/notes", description: "Vos notes récentes", icon: "note", sizes: ["s", "m", "l"], render: (size) => <NotesTile size={size} /> },
  clock: { title: "Horloges", to: "/horloge", description: "L'heure ici et dans vos villes", icon: "clock", sizes: ["s", "m", "l"], render: (size) => <ClockTile size={size} /> },
  homework: { title: "Devoirs", to: "/devoirs", description: "Ce qu'il y a à faire pour les prochains jours", icon: "book", sizes: ["s", "m", "l"], render: (size) => <HomeworkTile size={size} /> },
  lessons: { title: "Cours du jour", to: "/emploi-du-temps", description: "Votre emploi du temps d'aujourd'hui", icon: "calendar", sizes: ["s", "m", "l"], render: (size) => <LessonsTile size={size} /> },
  grades: { title: "Moyennes", to: "/moyennes", description: "Votre moyenne générale et par matière", icon: "grad", sizes: ["s", "m", "l"], render: (size) => <GradesTile size={size} /> },
};

export const DEFAULT_LAYOUT: DashboardLayout = [
  { id: "assistant", size: "l" },
  { id: "weather", size: "m" },
  { id: "today", size: "m" },
  { id: "alarm", size: "s" },
  { id: "clock", size: "s" },
  { id: "reminders", size: "m" },
  { id: "messages", size: "m" },
  { id: "notes", size: "m" },
];

const SIZE_LABEL: Record<WidgetSize, string> = { s: "Petit", m: "Moyen", l: "Grand" };

/** Keeps only known widgets, once each, with a size they support. */
export function cleanLayout(raw: unknown): DashboardLayout {
  if (!Array.isArray(raw)) return DEFAULT_LAYOUT;
  const out: DashboardLayout = [];
  for (const w of raw) {
    const def = w && WIDGETS[(w as { id: WidgetId }).id];
    if (!def || out.some((o) => o.id === w.id)) continue;
    const size = def.sizes.includes(w.size) ? (w.size as WidgetSize) : def.sizes[Math.min(1, def.sizes.length - 1)];
    out.push({ id: w.id, size });
  }
  return out;
}

export function Dashboard() {
  const user = useAsync(getUser);
  const navigate = useNavigate();
  const toast = useToast();
  const [layout, setLayout] = useState<DashboardLayout | null>(null);
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [dragId, setDragId] = useState<WidgetId | null>(null);
  const saveTimer = useRef<number>(undefined);

  useEffect(() => {
    if (user.data && layout === null) setLayout(user.data.dashboard ? cleanLayout(user.data.dashboard) : DEFAULT_LAYOUT);
  }, [user.data, layout]);

  const change = (next: DashboardLayout) => {
    setLayout(next);
    window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      updateUser({ dashboard: next }).catch(() => toast("Impossible d'enregistrer la disposition. Réessayez."));
    }, 400);
  };

  if (!layout) {
    return (
      <div className="dash">
        {DEFAULT_LAYOUT.slice(0, 5).map((w) => (
          <div key={w.id} className={`widget widget--${w.size}`}>
            <Tile as="div">
              <Skeleton h="8rem" />
            </Tile>
          </div>
        ))}
      </div>
    );
  }

  const move = (id: WidgetId, by: number) => {
    const i = layout.findIndex((w) => w.id === id);
    const j = i + by;
    if (j < 0 || j >= layout.length) return;
    const next = [...layout];
    [next[i], next[j]] = [next[j], next[i]];
    change(next);
  };
  const moveTo = (id: WidgetId, target: WidgetId) => {
    if (id === target) return;
    const next = layout.filter((w) => w.id !== id);
    const at = next.findIndex((w) => w.id === target);
    const from = layout.findIndex((w) => w.id === id);
    const to = layout.findIndex((w) => w.id === target);
    next.splice(from < to ? at + 1 : at, 0, layout[from]);
    change(next);
  };
  const resize = (id: WidgetId, size: WidgetSize) => change(layout.map((w) => (w.id === id ? { ...w, size } : w)));
  const remove = (id: WidgetId) => change(layout.filter((w) => w.id !== id));
  const add = (id: WidgetId) => {
    const def = WIDGETS[id];
    change([...layout, { id, size: def.sizes.includes("m") ? "m" : def.sizes[0] }]);
    toast(`Widget « ${def.title} » ajouté.`);
  };
  const missing = (Object.keys(WIDGETS) as WidgetId[]).filter((id) => !layout.some((w) => w.id === id));

  return (
    <>
      <div className="dash-bar">
        {editing ? (
          <>
            <p className="muted dash-bar__hint">Glissez les widgets pour les déplacer, ou utilisez les flèches.</p>
            <Button variant="soft" icon="plus" onClick={() => setAdding(true)} disabled={!missing.length}>
              Ajouter un widget
            </Button>
            <Button variant="ghost" onClick={() => change(DEFAULT_LAYOUT)}>
              Réinitialiser
            </Button>
            <Button onClick={() => setEditing(false)}>Terminé</Button>
          </>
        ) : (
          <Button variant="ghost" icon="layout" onClick={() => setEditing(true)}>
            Modifier l'accueil
          </Button>
        )}
      </div>

      {layout.length === 0 ? (
        <Tile as="div">
          <EmptyState
            icon="layout"
            title="Votre accueil est vide"
            action={
              <Button icon="plus" onClick={() => setAdding(true)}>
                Ajouter un widget
              </Button>
            }
          >
            Ajoutez les widgets que vous voulez voir ici.
          </EmptyState>
        </Tile>
      ) : (
        <div className={`dash ${editing ? "is-editing" : ""}`}>
          {layout.map((w, i) => {
            const def = WIDGETS[w.id];
            return (
              <div
                key={w.id}
                className={`widget widget--${w.size} ${dragId === w.id ? "is-dragging" : ""}`}
                data-widget={w.id}
                draggable={editing}
                onDragStart={(e) => {
                  setDragId(w.id);
                  e.dataTransfer.effectAllowed = "move";
                  e.dataTransfer.setData("text/plain", w.id);
                }}
                onDragEnd={() => setDragId(null)}
                onDragOver={(e) => {
                  if (editing && dragId) e.preventDefault();
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  if (dragId) moveTo(dragId, w.id);
                  setDragId(null);
                }}
              >
                {editing && (
                  <div className="widget__edit" role="group" aria-label={`Widget ${def.title}`}>
                    <span className="widget__name">
                      <Icon name="grip" /> {def.title}
                    </span>
                    <span className="widget__tools">
                      {def.sizes.length > 1 && (
                        <span className="widget__sizes" role="radiogroup" aria-label="Taille">
                          {def.sizes.map((s) => (
                            <button key={s} role="radio" aria-checked={w.size === s} title={SIZE_LABEL[s]} aria-label={SIZE_LABEL[s]} onClick={() => resize(w.id, s)}>
                              {s.toUpperCase()}
                            </button>
                          ))}
                        </span>
                      )}
                      <IconButton icon="arrowUp" label={`Monter ${def.title}`} className="icon-btn--sm" onClick={() => move(w.id, -1)} disabled={i === 0} />
                      <IconButton icon="arrowDown" label={`Descendre ${def.title}`} className="icon-btn--sm" onClick={() => move(w.id, 1)} disabled={i === layout.length - 1} />
                      <IconButton icon="close" label={`Retirer ${def.title}`} className="icon-btn--sm" onClick={() => remove(w.id)} />
                    </span>
                  </div>
                )}
                <div
                  className="widget__body"
                  inert={editing || undefined}
                  tabIndex={editing ? undefined : 0}
                  title={editing ? undefined : `Ouvrir ${def.title}`}
                  onClick={(e) => {
                    if (editing) return;
                    // let buttons, fields and links inside the widget do their own job
                    if ((e.target as HTMLElement).closest(INTERACTIVE)) return;
                    if (window.getSelection()?.toString()) return;
                    navigate(def.to);
                  }}
                  onKeyDown={(e) => {
                    if (!editing && e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
                      e.preventDefault();
                      navigate(def.to);
                    }
                  }}
                >
                  {def.render(w.size)}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {adding && (
      <Modal onClose={() => setAdding(false)} title="Ajouter un widget">
        {missing.length === 0 ? (
          <p className="muted">Tous les widgets sont déjà sur votre accueil.</p>
        ) : (
          <ul className="widget-picker">
            {missing.map((id) => (
              <li key={id}>
                <button
                  onClick={() => {
                    add(id);
                    setAdding(false);
                  }}
                >
                  <span className="widget-picker__icon" aria-hidden="true">
                    <Icon name={WIDGETS[id].icon} />
                  </span>
                  <span>
                    <strong>{WIDGETS[id].title}</strong>
                    <span className="muted">{WIDGETS[id].description}</span>
                  </span>
                  <Icon name="plus" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </Modal>
      )}
    </>
  );
}

/* ---------- widgets that live only on the dashboard ---------- */

function ClockTile({ size = "m" }: { size?: WidgetSize }) {
  const now = useNow();
  const clocks = useAsync(listClocks);
  if (size === "l") {
    const zones = [{ id: "here", name: tzCity(LOCAL_TZ), timezone: LOCAL_TZ }, ...(clocks.data ?? []).slice(0, 4)];
    return (
      <Tile labelledBy="t-clk">
        <SectionHead id="t-clk" title="Horloges" />
        <ul className="clock-row">
          {zones.map((z) => (
            <li key={z.id}>
              <AnalogClock date={now} tz={z.timezone} size="md" label={`Heure à ${z.name}`} />
              <span className="clock-row__name">{z.name}</span>
              <span className="num muted">{timeIn(now, z.timezone)}</span>
            </li>
          ))}
        </ul>
      </Tile>
    );
  }
  return (
    <Tile labelledBy="t-clk">
      <SectionHead id="t-clk" title="Horloges" />
      <p className={`clock-mini__time num ${size === "s" ? "is-s" : ""}`}>{timeIn(now, LOCAL_TZ)}</p>
      <p className="muted clock-mini__place">{size === "s" ? tzCity(LOCAL_TZ) : `${tzCity(LOCAL_TZ)} · ${now.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" })}`}</p>
      {size !== "s" && (
      <ul className="clock-mini__list">
        {(clocks.data ?? []).slice(0, 3).map((c) => (
          <li key={c.id}>
            <span>{c.name}</span>
            <span className="num">
              {timeIn(now, c.timezone)}
              {dateIn(now, c.timezone) !== dateIn(now, LOCAL_TZ) && <small className="muted"> {dateIn(now, c.timezone)}</small>}
            </span>
          </li>
        ))}
      </ul>
      )}
    </Tile>
  );
}

function GradesTile({ size = "m" }: { size?: WidgetSize }) {
  const grades = useAsync(listGrades);
  const subjects = useAsync(listSubjects);
  const list = grades.data ?? [];
  const periods = periodsOf(list);
  const period = periods[periods.length - 1] ?? null;
  const avg = computeAverages(list, subjects.data ?? [], period, false);
  return (
    <Tile labelledBy="t-grd">
      <SectionHead id="t-grd" title="Moyennes" />
      {grades.status === "loading" ? (
        <Skeleton h="4rem" />
      ) : !list.length ? (
        <p className="muted">
          Aucune note pour l'instant. <Link to="/moyennes">Ajoutez-en ou importez-les depuis École Directe.</Link>
        </p>
      ) : (
        <>
          <p className={`grades-mini__avg num ${gradeTone(avg.general)} ${size === "s" ? "is-s" : ""}`}>
            {fmtGrade(avg.general)}
            <small>/20</small>
          </p>
          <p className="muted grades-mini__period">{period || "Moyenne générale"}</p>
          {size !== "s" && (
            <ul className={`grades-mini__list ${size === "l" ? "grades-mini__list--cols" : ""}`}>
              {avg.rows
                .filter((r) => r.average != null)
                .slice(0, size === "l" ? 20 : 4)
                .map((r) => (
                  <li key={r.name}>
                    <span className="truncate">{r.name}</span>
                    <span className={`num ${gradeTone(r.average)}`}>{fmtGrade(r.average)}</span>
                    {size === "l" && (
                      <span className="grades-mini__bar" aria-hidden="true">
                        <span className={gradeTone(r.average)} style={{ width: `${Math.min(100, ((r.average ?? 0) / 20) * 100)}%` }} />
                      </span>
                    )}
                  </li>
                ))}
            </ul>
          )}
        </>
      )}
    </Tile>
  );
}

function HomeworkTile({ size = "m" }: { size?: WidgetSize }) {
  const hw = useAsync(listHomework);
  const { bump } = useDataVersion();
  const today = dayKey();
  const todo = (hw.data ?? []).filter((h) => !h.done).sort((a, b) => a.due.localeCompare(b.due));
  const soon = todo.filter((h) => h.due >= today);
  const late = todo.length - soon.length;
  const shown = todo.slice(0, size === "l" ? 8 : 4);
  return (
    <Tile labelledBy="t-hw">
      <SectionHead id="t-hw" title="Devoirs" />
      {hw.status === "loading" ? (
        <Skeleton h="4rem" />
      ) : !todo.length ? (
        <p className="muted">
          Rien à faire 🎉 <Link to="/devoirs">Ajouter ou importer des devoirs</Link>
        </p>
      ) : size === "s" ? (
        <>
          <p className="hw-count num">{todo.length}</p>
          <p className="muted" style={{ margin: 0, fontSize: "var(--fs-sm)" }}>
            à faire{late ? ` · ${late} en retard` : ""}
            {soon[0] ? ` · prochain : ${dueLabel(soon[0].due).toLowerCase()}` : ""}
          </p>
        </>
      ) : (
        <ul className={`hw-mini ${size === "l" ? "hw-mini--cols" : ""}`}>
          {shown.map((h) => (
            <li key={h.id}>
              <input
                type="checkbox"
                className="hw__check"
                aria-label={`${h.subject} : marquer comme fait`}
                onChange={async () => {
                  await updateHomework(h.id, { done: true }).catch(() => undefined);
                  bump();
                }}
              />
              <span className="hw-mini__body">
                <SubjectChip subject={h.subject} />{" "}
                <span className={`muted ${h.due < today ? "is-low" : ""}`}>{dueLabel(h.due)}</span>
                <span className="hw-mini__text">{h.text.split("\n")[0]}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </Tile>
  );
}

function LessonsTile({ size = "m" }: { size?: WidgetSize }) {
  const now = useNow();
  const today = dayKey(now);
  const end = new Date(now);
  end.setDate(end.getDate() + 7);
  const lessons = useAsync(() => listLessons(today, dayKey(end)), [today]);
  const all = lessons.data ?? [];
  const hm = now.toTimeString().slice(0, 5);
  const todays = all.filter((l) => l.day === today);
  // after the last class of the day, show the next school day
  const showDay = todays.some((l) => l.end > hm) ? today : (all.find((l) => l.day > today)?.day ?? today);
  const dayLessons = all.filter((l) => l.day === showDay);
  const nextDay = all.find((l) => l.day > showDay)?.day;
  const label = (d: string) => (d === today ? "Aujourd'hui" : dueLabel(d));
  const next = all.find((l) => !l.cancelled && (l.day > today || (l.day === today && l.end > hm)));
  return (
    <Tile labelledBy="t-ls">
      <SectionHead id="t-ls" title={size === "s" ? "Prochain cours" : `Cours · ${label(showDay)}`} />
      {lessons.status === "loading" ? (
        <Skeleton h="4rem" />
      ) : !all.length ? (
        <p className="muted">
          Aucun cours à venir. <Link to="/emploi-du-temps">Importez votre emploi du temps</Link>
        </p>
      ) : size === "s" ? (
        next ? (
          <>
            <p className="hw-count">{next.subject}</p>
            <p className="muted" style={{ margin: 0, fontSize: "var(--fs-sm)" }}>
              {next.day === today ? "" : `${label(next.day)} · `}
              {next.start.replace(":", "h")}
              {next.room ? ` · salle ${next.room}` : ""}
            </p>
          </>
        ) : (
          <p className="muted">Plus de cours cette semaine.</p>
        )
      ) : size === "l" && nextDay ? (
        <div className="split-days">
          <div>
            <p className="split-days__title">{label(showDay)}</p>
            <LessonList lessons={dayLessons} compact />
          </div>
          <div>
            <p className="split-days__title">{label(nextDay)}</p>
            <LessonList lessons={all.filter((l) => l.day === nextDay)} compact />
          </div>
        </div>
      ) : (
        <LessonList lessons={dayLessons} compact />
      )}
    </Tile>
  );
}
