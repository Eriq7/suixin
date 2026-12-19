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
  | { type: "editText"; id: string; text: string }
  /** doneAt 是完成那一刻的时间戳（ISO），由调用方给。 */
  | { type: "complete"; id: string; doneAt: string }
  | { type: "restore"; id: string }
  /** 彻底删掉，不进 Backlog。 */
  | { type: "remove"; id: string }
  /** 从清单移到优先页，排在最后。 */
  | { type: "prioritize"; id: string }
  /** 从优先页放回清单原来的位置。 */
  | { type: "unprioritize"; id: string }
  /** 在优先页里跟上一条或下一条换位置。 */
  | { type: "moveUp"; id: string }
  | { type: "moveDown"; id: string };

export type Age = { kind: "days"; days: number; stale: boolean } | { kind: "pending" };

/** 清单页上的一行：条目加上它放了多久。 */
export interface ListRow {
  todo: Todo;
  age: Age;
}

/** 优先页上的一行：清单页那些，再加上排第几。 */
export interface PriorityRow extends ListRow {
  rank: number;
}

/** Backlog 里的一行：条目加上从加入到完成用了几天；加入日期「待定」时是 null。 */
export interface BacklogRow {
  todo: Todo;
  daysTaken: number | null;
}

/** 别的设备（或自己）写进数据库后，实时推过来的一条改动。 */
export type TodoChange = { type: "upsert"; todo: Todo } | { type: "remove"; id: string };

/** 一次操作前后的差别：新加的、改过的（带改之前的样子）、没了的。 */
export interface Diff {
  added: Todo[];
  updated: { before: Todo; after: Todo }[];
  removed: Todo[];
}

/** 优先页最多放几条。 */
export const MAX_PRIORITY = 3;

/** 满这么多天算「放太久」，固定不能调。 */
export const STALE_DAYS = 30;

/** message 是可以直接给用户看的中文。 */
export class TodoError extends Error {}

function cleanText(text: string): string {
  const cleaned = text.trim();
  if (!cleaned) throw new TodoError("内容不能为空。");
  return cleaned;
}

/** 找到要操作的那一条；找不到说明别的设备已经删了。 */
function findTodo(todos: Todo[], id: string): Todo {
  const found = todos.find((t) => t.id === id);
  if (!found) throw new TodoError("这一条已经不在了。");
  return found;
}

function compareIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** 优先页的先后：按序号；两台设备同时设了同一个序号时按 id，保证两边顺序一样。 */
function byRank(a: Todo, b: Todo): number {
  return (a.priorityRank ?? 0) - (b.priorityRank ?? 0) || compareIds(a.id, b.id);
}

/** 优先页的条目，按先后排好。 */
function priorityTodos(todos: Todo[]): Todo[] {
  return todos.filter((t) => t.place === "priority").sort(byRank);
}

function priorityIds(todos: Todo[]): string[] {
  return priorityTodos(todos).map((t) => t.id);
}

/**
 * 按 order 的先后把优先页重新编号，从 1 开始。
 * 不在 order 里的（撤销时优先页已满、没插回去的那条）、排在 MAX_PRIORITY 之后的
 * （两台设备同时设优先凑出了多的一条，下次调顺序时才会发现），放回清单。
 */
function arrangePriority(todos: Todo[], order: string[]): Todo[] {
  const rankOf = new Map(order.slice(0, MAX_PRIORITY).map((id, index) => [id, index + 1]));
  return todos.map((t) => {
    const rank = rankOf.get(t.id);
    if (rank !== undefined) return rank === t.priorityRank && t.place === "priority" ? t : { ...t, place: "priority", priorityRank: rank };
    return t.place === "priority" ? { ...t, place: "list", priorityRank: null } : t;
  });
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
      findTodo(todos, operation.id);
      const text = cleanText(operation.text);
      return todos.map((t) => (t.id === operation.id ? { ...t, text } : t));
    }
    case "complete": {
      if (findTodo(todos, operation.id).place === "done") throw new TodoError("这一条已经勾掉了。");
      return todos.map((t) =>
        t.id === operation.id ? { ...t, place: "done", priorityRank: null, doneAt: operation.doneAt } : t,
      );
    }
    case "restore": {
      // 回到清单原来的位置，加入日期不动，所以天数接着算。
      if (findTodo(todos, operation.id).place !== "done") throw new TodoError("这一条不在 Backlog 里了。");
      return todos.map((t) => (t.id === operation.id ? { ...t, place: "list", doneAt: null } : t));
    }
    case "remove": {
      findTodo(todos, operation.id);
      return todos.filter((t) => t.id !== operation.id);
    }
    case "prioritize": {
      if (findTodo(todos, operation.id).place !== "list") throw new TodoError("这一条不在清单里了。");
      const order = priorityIds(todos);
      if (order.length >= MAX_PRIORITY) throw new TodoError(`优先最多放 ${MAX_PRIORITY} 条。`);
      return arrangePriority(todos, [...order, operation.id]);
    }
    case "unprioritize": {
      if (findTodo(todos, operation.id).place !== "priority") throw new TodoError("这一条不在优先页了。");
      return todos.map((t) => (t.id === operation.id ? { ...t, place: "list", priorityRank: null } : t));
    }
    case "moveUp":
    case "moveDown": {
      if (findTodo(todos, operation.id).place !== "priority") throw new TodoError("这一条不在优先页了。");
      const order = priorityIds(todos);
      const from = order.indexOf(operation.id);
      const to = operation.type === "moveUp" ? from - 1 : from + 1;
      if (to < 0) throw new TodoError("已经在最上面了。");
      if (to >= order.length) throw new TodoError("已经在最下面了。");
      [order[from], order[to]] = [order[to], order[from]];
      return arrangePriority(todos, order);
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

/**
 * 把一次操作撤掉：新加的去掉，删掉的放回来，改过的只把这次改的字段改回去。
 * 别的设备同时推来的改动不动，这期间被别的设备删掉的条目也不复活。
 */
function revert(todos: Todo[], changes: Diff): Todo[] {
  const added = new Set(changes.added.map((todo) => todo.id));
  const updated = new Map(changes.updated.map((change) => [change.after.id, change]));
  const present = new Set(todos.map((todo) => todo.id));
  return [
    ...todos
      .filter((todo) => !added.has(todo.id))
      .map((todo) => {
        const change = updated.get(todo.id);
        if (!change) return todo;
        const fields = changedFields(change.before, change.after);
        return { ...todo, ...Object.fromEntries(fields.map((field) => [field, change.before[field]])) };
      }),
    ...changes.removed.filter((todo) => !present.has(todo.id)),
  ];
}

/** 这次操作让哪些条目离开了优先页（勾掉、删除、放回清单），带着离开前的样子，按原来的编号排。 */
function exitedPriority(changes: Diff): Todo[] {
  return [
    ...changes.updated.filter(({ before, after }) => before.place === "priority" && after.place !== "priority").map(({ before }) => before),
    ...changes.removed.filter((todo) => todo.place === "priority"),
  ].sort(byRank);
}

/**
 * 撤掉一次操作，同时守住优先页的规则。
 * 离开过优先页的条目插回原来序号的位置：排在序号不比它小的第一条前面，后面的往后挪；
 * 这期间优先页又放满了，就放回清单。
 * 用在两处：没存上时撤回本地的改动，和用户点「撤销」。
 */
export function undoChanges(todos: Todo[], changes: Diff): Todo[] {
  const reverted = revert(todos, changes);
  const returning = exitedPriority(changes).filter((before) => reverted.some((t) => t.id === before.id && t.place === "priority"));
  const returningIds = new Set(returning.map((t) => t.id));
  const staying = priorityTodos(reverted).filter((t) => !returningIds.has(t.id));
  const order = staying.map((t) => t.id);
  // 勾掉、删除、放回清单不给剩下的重新编号，序号中间可能空着，所以按大小比，不按下标插。
  for (const before of returning.slice(0, Math.max(0, MAX_PRIORITY - order.length))) {
    const next = staying.findIndex((t) => (t.priorityRank ?? 0) >= (before.priorityRank ?? 0));
    const at = next === -1 ? order.length : order.indexOf(staying[next].id);
    order.splice(at, 0, before.id);
  }
  return arrangePriority(reverted, order);
}

/**
 * 撤销时因为优先页已经满了、没回到优先页而去了清单的条目。
 * changes 是被撤掉的那次操作，undone 是撤销本身存上后的改动。
 */
export function bumpedToList(changes: Diff, undone: Diff): Todo[] {
  const returning = new Set(exitedPriority(changes).map((t) => t.id));
  return [...undone.added, ...undone.updated.map(({ after }) => after)].filter((t) => returning.has(t.id) && t.place === "list");
}

function dayNumber(date: string): number {
  const [y, m, d] = date.split("-").map(Number);
  return Date.UTC(y, m - 1, d) / 86_400_000;
}

/** 两个本地日期差几天。别的设备时钟快了会算出负数，按 0 算。 */
function daysBetween(from: string, to: string): number {
  return Math.max(0, dayNumber(to) - dayNumber(from));
}

export function ageOf(todo: Todo, today: string): Age {
  if (todo.addedOn === null) return { kind: "pending" };
  const days = daysBetween(todo.addedOn, today);
  return { kind: "days", days, stale: days >= STALE_DAYS };
}

/** 清单页：只列在清单里的，按先后排，新的在下面。 */
export function listView(todos: Todo[], today: string): ListRow[] {
  return todos
    .filter((t) => t.place === "list")
    // 两台设备同时新增会算出同一个 position，按 id 排，保证两边顺序一样。
    .sort((a, b) => a.position - b.position || compareIds(a.id, b.id))
    .map((todo) => ({ todo, age: ageOf(todo, today) }));
}

/** 优先页：按先后编号 1、2、3。 */
export function priorityView(todos: Todo[], today: string): PriorityRow[] {
  return priorityTodos(todos).map((todo, index) => ({ todo, age: ageOf(todo, today), rank: index + 1 }));
}

function daysTaken(todo: Todo): number | null {
  if (todo.addedOn === null || todo.doneAt === null) return null;
  return daysBetween(todo.addedOn, localDate(new Date(todo.doneAt)));
}

/** Backlog：只列做完的，按完成时间倒序，新的在上面。 */
export function backlogView(todos: Todo[]): BacklogRow[] {
  return todos
    .filter((t) => t.place === "done")
    .sort((a, b) => Date.parse(b.doneAt ?? "") - Date.parse(a.doneAt ?? ""))
    .map((todo) => ({ todo, daysTaken: daysTaken(todo) }));
}

const pad = (n: number) => String(n).padStart(2, "0");

/** 这台设备本地时区的今天。 */
export function localDate(now: Date): string {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** Backlog 上显示的完成时间，按本地时区；今年的不写年份。 */
export function doneAtLabel(doneAt: string, today: string): string {
  const date = new Date(doneAt);
  const year = localDate(date).slice(0, 4) === today.slice(0, 4) ? "" : `${date.getFullYear()}年`;
  return `${year}${date.getMonth() + 1}月${date.getDate()}日 ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
