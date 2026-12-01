import { useEffect, useMemo, useState } from "react";
import { NavLink, useSearchParams } from "react-router-dom";
import { listLessons } from "../data/api";
import type { Lesson } from "../data/types";
import { announceImport, EcoleDirecteImport, importMessage } from "../app/EcoleDirecteImport";
import { useAsync, useDataVersion } from "../lib/useAsync";
import { useNow } from "../lib/time";
import { Badge, Button, EmptyState, ErrorState, IconButton, Skeleton, Tile } from "../ui/primitives";
import { useToast } from "../ui/Toast";

/** Agenda ↔ Emploi du temps. */
export function AgendaTabs() {
  return (
    <nav className="segmented" aria-label="Agenda">
      <NavLink to="/agenda" className="segmented__opt">
        Agenda
      </NavLink>
      <NavLink to="/emploi-du-temps" className="segmented__opt">
        Emploi du temps
      </NavLink>
    </nav>
  );
}

const key = (d: Date) => d.toLocaleDateString("sv-SE");
const toMin = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
const fmt = (hhmm: string) => hhmm.replace(":", "h");

/** Monday of the week shown by default: this week, or next week from Saturday on. */
export function defaultMonday(from = new Date()) {
  const d = new Date(from);
  d.setHours(12, 0, 0, 0);
  const dow = (d.getDay() + 6) % 7; // 0 = Monday
  d.setDate(d.getDate() - dow + (dow >= 5 ? 7 : 0));
  return d;
}
const mondayOf = (day: string) => {
  const d = new Date(day + "T12:00");
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d;
};
const addDays = (d: Date, n: number) => {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
};

/** Background for a lesson block from its École Directe colour. */
export function lessonStyle(l: Pick<Lesson, "color" | "subject">): React.CSSProperties {
  if (l.color) return { "--lesson": l.color } as React.CSSProperties;
  let h = 0;
  for (const c of l.subject.toLowerCase()) h = (h * 31 + c.charCodeAt(0)) % 360;
  return { "--lesson": `hsl(${h} 60% 62%)` } as React.CSSProperties;
}

export default function Timetable() {
  const [params, setParams] = useSearchParams();
  const asked = params.get("jour");
  const [monday, setMonday] = useState(() => (asked && /^\d{4}-\d{2}-\d{2}$/.test(asked) ? mondayOf(asked) : defaultMonday()));
  const from = key(monday);
  const to = key(addDays(monday, 6));
  const lessons = useAsync(() => listLessons(from, to), [from]);
  const [importing, setImporting] = useState(false);
  const { bump } = useDataVersion();
  const toast = useToast();
  const now = useNow();
  const today = key(now);

  const list = lessons.data ?? [];
  const hasSaturday = list.some((l) => new Date(l.day + "T12:00").getDay() === 6);
  const days = Array.from({ length: hasSaturday ? 6 : 5 }, (_, i) => key(addDays(monday, i)));
  const [day, setDay] = useState<string>(() => (asked && days.includes(asked) ? asked : days.includes(today) ? today : days[0]));
  useEffect(() => {
    if (!days.includes(day)) setDay(days.includes(today) ? today : days[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [from]);

  const { startMin, endMin } = useMemo(() => {
    const starts = list.map((l) => toMin(l.start));
    const ends = list.map((l) => toMin(l.end));
    const s = Math.min(8 * 60, ...starts);
    const e = Math.max(17 * 60, ...ends);
    return { startMin: Math.floor(s / 60) * 60, endMin: Math.ceil(e / 60) * 60 };
  }, [list]);
  const hours = Array.from({ length: (endMin - startMin) / 60 + 1 }, (_, i) => startMin / 60 + i);
  const PX = 1; // px per minute → 60 px an hour
  const nowMin = now.getHours() * 60 + now.getMinutes();

  const move = (weeks: number) => {
    setMonday((m) => addDays(m, weeks * 7));
    setParams({}, { replace: true });
  };
  const weekLabel = `Semaine du ${monday.toLocaleDateString("fr-FR", { day: "numeric", month: "long" })}`;
  const isThisWeek = key(defaultMonday()) === from;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Emploi du temps</h1>
          <p>{weekLabel}</p>
        </div>
        <div className="page-head__actions">
          <AgendaTabs />
          <IconButton icon="chevronLeft" label="Semaine précédente" onClick={() => move(-1)} />
          <Button
            variant="soft"
            disabled={isThisWeek}
            onClick={() => {
              setMonday(defaultMonday());
              setParams({}, { replace: true });
            }}
          >
            Cette semaine
          </Button>
          <IconButton icon="chevronRight" label="Semaine suivante" onClick={() => move(1)} />
          <Button variant="soft" icon="link" onClick={() => setImporting(true)}>
            École Directe
          </Button>
        </div>
      </div>

      {lessons.status === "error" && !lessons.data ? (
        <Tile as="div">
          <ErrorState error={lessons.error} onRetry={lessons.reload} />
        </Tile>
      ) : !lessons.data ? (
        <Tile as="div">
          <Skeleton h="24rem" />
        </Tile>
      ) : list.length === 0 ? (
        <Tile as="div">
          <EmptyState
            icon="calendar"
            title="Pas de cours cette semaine"
            action={
              <Button variant="ink" icon="link" onClick={() => setImporting(true)}>
                Importer depuis École Directe
              </Button>
            }
          >
            Importez votre emploi du temps d'École Directe (les 4 prochaines semaines). Pensez à le réimporter de temps en temps pour voir les cours annulés ou déplacés.
          </EmptyState>
        </Tile>
      ) : (
        <>
          {/* week grid (large screens) */}
          <Tile as="div" className="tt-week" aria-label={`Emploi du temps, ${weekLabel}`}>
            <div className="tt-grid" style={{ gridTemplateColumns: `3.25rem repeat(${days.length}, minmax(0, 1fr))` }}>
              <div />
              {days.map((d) => (
                <div key={d} className={`tt-dayhead ${d === today ? "is-today" : ""}`}>
                  <span>{new Date(d + "T12:00").toLocaleDateString("fr-FR", { weekday: "short" })}</span>
                  <strong className="num">{new Date(d + "T12:00").getDate()}</strong>
                </div>
              ))}
              <div className="tt-hours" style={{ height: (endMin - startMin) * PX }}>
                {hours.map((h) => (
                  <span key={h} style={{ top: (h * 60 - startMin) * PX }} className="num">
                    {h}h
                  </span>
                ))}
              </div>
              {days.map((d) => (
                <div key={d} className={`tt-col ${d === today ? "is-today" : ""}`} style={{ height: (endMin - startMin) * PX }}>
                  {hours.map((h) => (
                    <i key={h} className="tt-line" style={{ top: (h * 60 - startMin) * PX }} />
                  ))}
                  {d === today && nowMin > startMin && nowMin < endMin && <i className="tt-now" style={{ top: (nowMin - startMin) * PX }} aria-hidden="true" />}
                  {list
                    .filter((l) => l.day === d)
                    .map((l) => {
                      const top = (toMin(l.start) - startMin) * PX;
                      const height = Math.max(22, (toMin(l.end) - toMin(l.start)) * PX - 3);
                      return (
                        <div
                          key={l.id}
                          className={`tt-lesson ${l.cancelled ? "is-cancelled" : ""} ${height < 50 ? "is-short" : ""}`}
                          style={{ ...lessonStyle(l), top, height }}
                          title={`${l.subject} · ${fmt(l.start)}–${fmt(l.end)}${l.room ? ` · salle ${l.room}` : ""}${l.teacher ? ` · ${l.teacher}` : ""}${l.cancelled ? " · ANNULÉ" : ""}`}
                        >
                          <span className="tt-lesson__subject">{l.subject}</span>
                          <span className="tt-lesson__meta">
                            {fmt(l.start)}–{fmt(l.end)}
                            {l.room && ` · ${l.room}`}
                          </span>
                          {l.cancelled && <span className="tt-flag tt-flag--cancel">Annulé</span>}
                          {!l.cancelled && l.modified && <span className="tt-flag">Modifié</span>}
                        </div>
                      );
                    })}
                </div>
              ))}
            </div>
          </Tile>

          {/* day list (phones) */}
          <div className="tt-daylist">
            <div className="tt-daypick" role="tablist" aria-label="Jour">
              {days.map((d) => (
                <button key={d} role="tab" aria-selected={day === d} className={`tt-daypick__btn ${d === today ? "is-today" : ""}`} onClick={() => setDay(d)}>
                  <span>{new Date(d + "T12:00").toLocaleDateString("fr-FR", { weekday: "short" })}</span>
                  <strong className="num">{new Date(d + "T12:00").getDate()}</strong>
                </button>
              ))}
            </div>
            <Tile as="div">
              <LessonList lessons={list.filter((l) => l.day === day)} />
            </Tile>
          </div>
        </>
      )}

      {importing && (
        <EcoleDirecteImport
          onClose={() => setImporting(false)}
          onDone={(r) => {
            setImporting(false);
            bump();
            lessons.reload();
            toast(importMessage(r));
            announceImport(r);
          }}
        />
      )}
    </>
  );
}

/** Lessons of one day as a list (used on phones and in the widget). */
export function LessonList({ lessons, compact = false }: { lessons: Lesson[]; compact?: boolean }) {
  if (!lessons.length) return <p className="muted">Pas de cours ce jour-là.</p>;
  const out: React.ReactNode[] = [];
  lessons.forEach((l, i) => {
    const prev = lessons[i - 1];
    if (!compact && prev && toMin(l.start) - toMin(prev.end) >= 45) {
      out.push(
        <li key={`gap-${l.id}`} className="tt-gap">
          {toMin(l.start) - toMin(prev.end) >= 60 && toMin(prev.end) <= 13 * 60 && toMin(l.start) >= 12 * 60 ? "Pause déjeuner" : "Pas cours"} · {fmt(prev.end)}–{fmt(l.start)}
        </li>,
      );
    }
    out.push(
      <li key={l.id} className={`tt-item ${l.cancelled ? "is-cancelled" : ""}`} style={lessonStyle(l)}>
        <span className="tt-item__time num">
          {fmt(l.start)}
          {!compact && <small>{fmt(l.end)}</small>}
        </span>
        <span className="tt-item__main">
          <span className="tt-item__subject">
            {l.subject} {l.cancelled && <Badge tone="negative">Annulé</Badge>} {!l.cancelled && l.modified && <Badge tone="warning">Modifié</Badge>}
          </span>
          {(l.room || l.teacher) && (
            <span className="muted tt-item__meta">
              {[l.room && `Salle ${l.room}`, !compact && l.teacher].filter(Boolean).join(" · ")}
            </span>
          )}
        </span>
      </li>,
    );
  });
  return <ul className={`tt-list ${compact ? "tt-list--compact" : ""}`}>{out}</ul>;
}
