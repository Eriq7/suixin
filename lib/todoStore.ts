import type { RealtimePostgresChangesPayload } from "@supabase/supabase-js";
import { supabase } from "./supabase";
import type { Place, Todo } from "./todoCore";

/** 条目表在数据库里的样子。user_id 由数据库按登录账号自动填，前端不碰。 */
interface TodoRow {
  id: string;
  text: string;
  added_on: string | null;
  position: number;
  place: Place;
  priority_rank: number | null;
  done_at: string | null;
}

const COLUMNS = "id,text,added_on,position,place,priority_rank,done_at";

function fromRow(row: TodoRow): Todo {
  return {
    id: row.id,
    text: row.text,
    addedOn: row.added_on,
    position: row.position,
    place: row.place,
    priorityRank: row.priority_rank,
    doneAt: row.done_at,
  };
}

function toRow(todo: Todo): TodoRow {
  return {
    id: todo.id,
    text: todo.text,
    added_on: todo.addedOn,
    position: todo.position,
    place: todo.place,
    priority_rank: todo.priorityRank,
    done_at: todo.doneAt,
  };
}

/** message 是可以直接给用户看的中文。 */
export class StoreError extends Error {}

// supabase-js 出错不抛异常，而是放在返回值里。断网时 Chrome 报 Failed to fetch，Safari 报 Load failed。
function toStoreError(error: { message: string }): StoreError {
  return /Failed to fetch|Load failed|NetworkError/i.test(error.message)
    ? new StoreError("没连上，刚才的改动没存上。")
    : new StoreError("没存上，再试一次。");
}

export async function fetchTodos(): Promise<Todo[]> {
  const { data, error } = await supabase.from("todos").select(COLUMNS);
  if (error) throw toStoreError(error);
  return (data as TodoRow[]).map(fromRow);
}

/** 把一次操作前后的差别写进数据库：新的和改过的写入，没了的删掉。 */
export async function saveChanges(before: Todo[], after: Todo[]): Promise<void> {
  const old = new Map(before.map((todo) => [todo.id, JSON.stringify(toRow(todo))]));
  const changed = after.map(toRow).filter((row) => old.get(row.id) !== JSON.stringify(row));
  const kept = new Set(after.map((todo) => todo.id));
  const removed = before.filter((todo) => !kept.has(todo.id)).map((todo) => todo.id);

  if (changed.length) {
    const { error } = await supabase.from("todos").upsert(changed);
    if (error) throw toStoreError(error);
  }
  if (removed.length) {
    const { error } = await supabase.from("todos").delete().in("id", removed);
    if (error) throw toStoreError(error);
  }
}

export type TodoChange = { type: "upsert"; todo: Todo } | { type: "remove"; id: string };

/**
 * 订阅这个账号的条目变化（数据库的 RLS 保证只推自己的）。
 * onConnected 在每次连上（包括断线重连）后调用，这时要重新拉一遍全部条目，补上断线期间漏掉的。
 */
export function watchTodos(handlers: {
  onChange: (change: TodoChange) => void;
  onConnected: () => void;
  onDisconnected: () => void;
}): () => void {
  const channel = supabase
    .channel(`todos-${crypto.randomUUID()}`)
    .on("postgres_changes", { event: "*", schema: "public", table: "todos" }, (payload: RealtimePostgresChangesPayload<TodoRow>) => {
      if (payload.eventType === "DELETE") {
        if (payload.old.id) handlers.onChange({ type: "remove", id: payload.old.id });
      } else {
        handlers.onChange({ type: "upsert", todo: fromRow(payload.new) });
      }
    })
    .subscribe((status) => {
      if (status === "SUBSCRIBED") handlers.onConnected();
      else handlers.onDisconnected();
    });
  return () => void supabase.removeChannel(channel);
}
