/**
 * 待办核心：纯逻辑，不连网。手动操作和 AI 最后都走 apply()。
 * 日期一律是用户本地时区的 "YYYY-MM-DD"。
 */

export type Place = "list" | "priority" | "done";

export interface Todo {
  id: string;
  text: string;
  /** null 表示「待定」（只有一次性导入会写入）。 */
  addedOn: string | null;
  /** 在清单里的先后，越大越靠下。 */
  position: number;
  place: Place;
  /** 优先页里的 1～3。 */
  priorityRank: number | null;
  doneAt: string | null;
}

export type Operation =
  | { type: "add"; id: string; text: string }
  | { type: "editText"; id: string; text: string };

export type Age = { kind: "days"; days: number; stale: boolean } | { kind: "pending" };

/** 清单页上的一行：条目加上它放了多久。 */
export interface ListRow {
  todo: Todo;
  age: Age;
}

/** 别的设备（或自己）写进数据库后，实时推过来的一条改动。 */
export type TodoChange = { type: "upsert"; todo: Todo } | { type: "remove"; id: string };

/** 一次操作前后的差别：新加的、改过的（带改之前的样子）、没了的。 */
export interface Diff {
  added: Todo[];
  updated: { before: Todo; after: Todo }[];
  removed: Todo[];
}

/** 满这么多天算「放太久」，固定不能调。 */
export const STALE_DAYS = 30;

/** message 是可以直接给用户看的中文。 */
export class TodoError extends Error {}

function cleanText(text: string): string {
  const cleaned = text.trim();
  if (!cleaned) throw new TodoError("内容不能为空。");
  return cleaned;
}

/** 对条目列表做一个操作，返回新的列表；不合规则时抛 TodoError。 */
export function apply(todos: Todo[], operation: Operation, today: string): Todo[] {
  switch (operation.type) {
    case "add": {
      const position = todos.reduce((max, t) => Math.max(max, t.position), 0) + 1;
      const added: Todo = {
        id: operation.id,
        text: cleanText(operation.text),
        addedOn: today,
        position,
        place: "list",
        priorityRank: null,
        doneAt: null,
      };
      return [...todos, added];
    }
    case "editText": {
      if (!todos.some((t) => t.id === operation.id)) throw new TodoError("这一条已经不在了。");
      const text = cleanText(operation.text);
      return todos.map((t) => (t.id === operation.id ? { ...t, text } : t));
    }
  }
}

/** 把一条实时推来的改动合进列表。同一条重复推来也没关系。 */
export function applyChange(todos: Todo[], change: TodoChange): Todo[] {
  const id = change.type === "upsert" ? change.todo.id : change.id;
  const others = todos.filter((todo) => todo.id !== id);
  return change.type === "upsert" ? [...others, change.todo] : others;
}

const FIELDS = ["text", "addedOn", "position", "place", "priorityRank", "doneAt"] as const;

/** 这条从 before 到 after 改了哪些字段。 */
export function changedFields(before: Todo, after: Todo): (typeof FIELDS)[number][] {
  return FIELDS.filter((field) => before[field] !== after[field]);
}

export function diff(before: Todo[], after: Todo[]): Diff {
  const old = new Map(before.map((todo) => [todo.id, todo]));
  const kept = new Set(after.map((todo) => todo.id));
  const result: Diff = { added: [], updated: [], removed: before.filter((todo) => !kept.has(todo.id)) };
  for (const todo of after) {
    const original = old.get(todo.id);
    if (!original) result.added.push(todo);
    else if (changedFields(original, todo).length) result.updated.push({ before: original, after: todo });
  }
  return result;
}

/** 没存上时，把这次的改动撤掉；别的设备同时推来的改动不动。 */
export function revert(todos: Todo[], changes: Diff): Todo[] {
  const undone = new Set([...changes.added, ...changes.updated.map((u) => u.after), ...changes.removed].map((t) => t.id));
  return [
    ...todos.filter((todo) => !undone.has(todo.id)),
    ...changes.updated.map((u) => u.before),
    ...changes.removed,
  ];
}

function dayNumber(date: string): number {
  const [y, m, d] = date.split("-").map(Number);
  return Date.UTC(y, m - 1, d) / 86_400_000;
}

export function ageOf(todo: Todo, today: string): Age {
  if (todo.addedOn === null) return { kind: "pending" };
  const days = Math.max(0, dayNumber(today) - dayNumber(todo.addedOn));
  return { kind: "days", days, stale: days >= STALE_DAYS };
}

/** 清单页：只列在清单里的，按先后排，新的在下面。 */
export function listView(todos: Todo[], today: string): ListRow[] {
  return todos
    .filter((t) => t.place === "list")
    // 两台设备同时新增会算出同一个 position，按 id 排，保证两边顺序一样。
    .sort((a, b) => a.position - b.position || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((todo) => ({ todo, age: ageOf(todo, today) }));
}

/** 这台设备本地时区的今天。 */
export function localDate(now: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
