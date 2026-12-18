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

export interface Row {
  todo: Todo;
  age: Age;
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
export function listView(todos: Todo[], today: string): Row[] {
  return todos
    .filter((t) => t.place === "list")
    .sort((a, b) => a.position - b.position || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((todo) => ({ todo, age: ageOf(todo, today) }));
}

/** 这台设备本地时区的今天。 */
export function localDate(now: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
