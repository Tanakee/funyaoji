import type { Mode } from "../../shared/messages.ts";

/**
 * ロビーの「本日の種目」の札（docs/screens.md の「ロビー」）。モード（Mode）を、種目と「おじさん」の難しさの2つの段に分けて見せる。
 * 持つ値はモードのままで、種目と難しさはモードから決まる。10m走×ノーマルは normal、10m走×もっとふにゃふにゃは hard、
 * 障害物競走は obstacle。障害物競走のもっとふにゃふにゃは物理が無いので選べない
 */
export type Course = "dash" | "obstacle";
export type Difficulty = "normal" | "floppy";

export const COURSES: readonly Course[] = ["dash", "obstacle"];
export const DIFFICULTIES: readonly Difficulty[] = ["normal", "floppy"];

export const COURSE_LABELS: Record<Course, { order: string; name: string }> = {
  dash: { order: "第一種目", name: "10m走" },
  obstacle: { order: "第二種目", name: "障害物競走" },
};

/** 「おじさん」の段の呼び名と、その下に添える一言 */
export const DIFFICULTY_LABELS: Record<Difficulty, { name: string; note: string }> = {
  normal: { name: "ノーマル", note: "踏ん張る" },
  floppy: { name: "もっとふにゃふにゃ", note: "踏ん張らない・上級者向け" },
};

/** モードの呼び名。結果のランキングの見出しに、操作方法と並べて出す（docs/game.md の「モード」） */
export const MODE_LABELS: Record<Mode, string> = {
  normal: "10m走・ノーマル",
  hard: "10m走・もっとふにゃふにゃ",
  obstacle: "障害物競走",
};

export const courseOf = (mode: Mode): Course => (mode === "obstacle" ? "obstacle" : "dash");

export const difficultyOf = (mode: Mode): Difficulty => (mode === "hard" ? "floppy" : "normal");

/** その組を選べるか。障害物競走はノーマルだけ */
export const canChoose = (course: Course, difficulty: Difficulty): boolean =>
  course === "dash" || difficulty === "normal";

/**
 * 種目を変えたあとのモード。難しさは、その種目で選べればそのまま残し、選べなければノーマルにする。
 * 障害物競走はノーマルだけなので、障害物競走から 10m走に戻るとノーマルになる（札に出ていた難しさのまま）
 */
export function withCourse(mode: Mode, course: Course): Mode {
  const difficulty = difficultyOf(mode);
  return modeOf(course, canChoose(course, difficulty) ? difficulty : "normal");
}

/** 難しさを変えたあとのモード。今の種目で選べない難しさなら、モードを変えない */
export function withDifficulty(mode: Mode, difficulty: Difficulty): Mode {
  const course = courseOf(mode);
  return canChoose(course, difficulty) ? modeOf(course, difficulty) : mode;
}

function modeOf(course: Course, difficulty: Difficulty): Mode {
  if (course === "obstacle") return "obstacle";
  return difficulty === "floppy" ? "hard" : "normal";
}

/** 並びの隣に移る。端では止まる（↑ ↓ ← → の向きのとおりに動くように、反対の端には回らない） */
export function step<T>(items: readonly T[], current: T, delta: 1 | -1): T {
  const index = items.indexOf(current) + delta;
  return items[Math.min(Math.max(index, 0), items.length - 1)];
}
