import type { Place } from "./place";

export type AppearanceMode = "light" | "dark" | "system";
export type AccentColor = "green" | "blue" | "plum" | "terracotta" | "gold";
export type Account = { id: string; email: string; name: string; encryption: "none" | "migrating" | "on" };
export type Settings = {
  appearanceMode: AppearanceMode;
  accentColor: AccentColor;
  birthDate: string | null;
};

export type RestoreCounts = {
  dailyEntries: number;
  thoughtTypes: number;
  thoughts: number;
  wishlistItems: number;
};

export type Thought = {
  id: number;
  typeId: number | null;
  typeName: string;
  title: string | null;
  content: string;
  place?: Place | null;
  createdAt: string;
  updatedAt: string;
  stamp?: string;
};

export type ThoughtType = { id: number; name: string };

export type WishlistItem = {
  id: number;
  title: string;
  notes: string;
  category: string;
  progress: number;
  startsOn: string;
  endsOn: string;
  completedAt: string | null;
  droppedAt: string | null;
  createdAt: string;
  updatedAt: string;
  state: string;
};

export type Dashboard = {
  month: { daysWritten: number; wordsWritten: number; elapsedDays: number; completionPercent: number };
  streak: { count: number; endsOn: string | null };
  recentThoughts: Thought[];
  wishlist: { active: number; completed: number; dropped: number };
  birthDate: string | null;
  activity: { date: string; words: number }[];
};

export type JournalEntry = {
  date: string;
  content: string;
  place?: Place | null;
  createdAt: string | null;
  updatedAt: string | null;
  otherDevice?: boolean;
};

export type JournalVersion = { content: string; savedAt: string };

export type JournalVersionPreview = { id: number; savedAt: string; words: number; excerpt: string };

export type JournalVersionText = { id: number; savedAt: string; content: string };

export type SearchResult = {
  journal: { date: string; content: string; createdAt: string | null; updatedAt: string | null }[];
  thoughts: Thought[];
  wishlist: WishlistItem[];
  more: { journal: boolean; thoughts: boolean; wishlist: boolean };
};

export type MemoryItem =
  | { kind: "journal"; date: string; occurredOn: string; excerpt: string; wordCount: number }
  | { kind: "thought"; id: number; occurredOn: string; createdAt: string; title: string | null; typeName: string; excerpt: string };

export type OnThisDay = { items: MemoryItem[] };

export type MemoryPage = { items: MemoryItem[]; nextCursor: string | null };

export type BackupDocument = { schemaVersion: number; dailyEntries: { date: string; content: string; place?: Place | null }[] };

export type YearReview = {
  year: number;
  daysWritten: number;
  totalWords: number;
  longestEntry: { date: string; words: number } | null;
  busiestWeekday: { weekday: number; days: number } | null;
  longestStreak: { count: number; startsOn: string; endsOn: string } | null;
  days: { date: string; words: number }[];
};

export type WrittenDays = { dates: string[] };

export type Reminder = { time: string | null; timeZone: string | null; devices: number; thisDevice: boolean; publicKey: string | null };

export type ImportPolicy = "skip" | "merge" | "replace";

export type ImportEntry = { date: string; content: string };

export type ImportResult = { created: number; merged: number; replaced: number; skipped: number; identical: number; tooLong: string[] };

export type ImportPlan = ImportResult & { bytes: number };

export type ImportConflict = { date: string; existingWords: number; importedWords: number };

export type ImportPreview = { skip: ImportPlan; merge: ImportPlan; replace: ImportPlan; conflicts: ImportConflict[]; used: number; cap: number };
