export type TempUnit = "C" | "F";

export type WidgetId = "assistant" | "weather" | "today" | "alarm" | "reminders" | "messages" | "notes" | "clock" | "grades" | "homework" | "lessons";
export type WidgetSize = "s" | "m" | "l";
export type DashboardLayout = { id: WidgetId; size: WidgetSize }[];

export interface User {
  id: string;
  name: string;
  email: string;
  unit: TempUnit;
  aiKey?: string;
  notifications: boolean;
  dashboard?: DashboardLayout;
}

export type FriendStatus = "friend" | "pending_out" | "pending_in";

export interface Friend {
  id: string;
  name: string;
  email: string;
  status: FriendStatus;
  since: string;
}

export interface Message {
  id: string;
  friendId: string;
  from: "me" | "them";
  text: string;
  at: string;
  read: boolean;
}

export type EventColor = "mint" | "violet" | "peach" | "sky";

export interface CalEvent {
  id: string;
  title: string;
  start: string; // ISO
  end: string; // ISO
  allDay: boolean;
  color: EventColor;
  location?: string;
  note?: string;
}

export interface Alarm {
  id: string;
  time: string; // HH:MM
  days: number[]; // 0 = dimanche … 6 = samedi ; empty = une seule fois
  label: string;
  enabled: boolean;
  snoozedUntil?: string;
  lastRang?: string; // ISO minute key, avoids ringing twice
}

export interface Note {
  id: string;
  title: string;
  body: string;
  pinned: boolean;
  updatedAt: string;
}

export interface Reminder {
  id: string;
  text: string;
  due?: string; // ISO
  done: boolean;
  notified: boolean;
}

export interface City {
  id: string;
  name: string;
  admin?: string;
  country: string;
  lat: number;
  lon: number;
}

export interface Grade {
  id: string;
  subject: string;
  period: string;
  title: string;
  value: number;
  outOf: number;
  coef: number;
  date: string; // YYYY-MM-DD
  /** A "what if" grade: counted only when virtual grades are shown. */
  virtual: boolean;
  /** Not counted in averages (École Directe "non significatif"). */
  excluded?: boolean;
  source: "manual" | "ecoledirecte";
  externalId?: string;
  classAverage?: number;
}

export interface Subject {
  id: string;
  name: string;
  coef: number;
}

/** What an import brings: grades keyed by externalId, plus subject coefficients. */
export interface GradeImport {
  grades: Omit<Grade, "id" | "virtual" | "source">[];
  subjects: { name: string; coef: number }[];
}

export interface Homework {
  id: string;
  subject: string;
  /** Due date, YYYY-MM-DD. */
  due: string;
  text: string;
  done: boolean;
  /** A test ("contrôle") rather than homework. */
  test: boolean;
  givenOn?: string;
  source: "manual" | "ecoledirecte";
  externalId?: string;
}

/** What an École Directe import brings for homework (matched by externalId). */
export type HomeworkImport = Omit<Homework, "id" | "source">[];

export interface Lesson {
  id: string;
  /** YYYY-MM-DD */
  day: string;
  /** HH:MM */
  start: string;
  end: string;
  subject: string;
  room?: string;
  teacher?: string;
  /** #rrggbb from École Directe */
  color?: string;
  cancelled: boolean;
  modified: boolean;
  /** e.g. "PERMANENCE" when it isn't a regular class */
  kind?: string;
  externalId?: string;
}

/** A timetable import: every imported lesson between `from` and `to` (inclusive) is replaced. */
export interface TimetableImport {
  from: string;
  to: string;
  lessons: Omit<Lesson, "id">[];
}

/** A saved École Directe connection: an encrypted session the server can refresh, never the password. */
export interface SchoolLink {
  sealed: string;
  /** École Directe student id chosen on a family account. */
  studentId?: number;
  label?: string;
  lastSync?: string;
  status: "ok" | "reconnect";
  message?: string;
}

export interface WorldClock {
  id: string;
  name: string;
  admin?: string;
  country: string;
  timezone: string; // IANA, e.g. "Asia/Tokyo"
}

export interface DB {
  user: User;
  session: boolean;
  friends: Friend[];
  messages: Message[];
  events: CalEvent[];
  alarms: Alarm[];
  notes: Note[];
  reminders: Reminder[];
  cities: City[];
  clocks?: WorldClock[];
  grades?: Grade[];
  subjects?: Subject[];
  homework?: Homework[];
  lessons?: Lesson[];
  schoolLink?: SchoolLink | null;
}

export type AuthProvider = "email" | "google" | "apple";

export interface Account {
  id: string;
  name: string;
  email: string;
  provider: AuthProvider;
  providerSub?: string;
  passHash?: string;
  salt?: string;
  createdAt: string;
}
