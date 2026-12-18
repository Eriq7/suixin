import type { RealtimePostgresChangesPayload } from "@supabase/supabase-js";
import { supabase } from "./supabase";
import { changedFields, type Diff, type Place, type Todo, type TodoChange } from "./todoCore";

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

const COLUMN_OF = {
  text: "text",
  addedOn: "added_on",
  position: "position",
  place: "place",
  priorityRank: "priority_rank",
  doneAt: "done_at",
} as const;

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
function toStoreError(error: { message: string; code?: string }, action: "load" | "save"): StoreError {
  const offline = /Failed to fetch|Load failed|NetworkError/i.test(error.message);
  if (action === "load")
    return new StoreError(offline ? "没连上，清单可能不是最新的。" : `清单没拉下来，过一会儿再试。（${error.code ?? "?"}）`);
  return new StoreError(offline ? "没连上，刚才的改动没存上。" : `没存上，再试一次。（${error.code ?? "?"}）`);
}

export async function fetchTodos(): Promise<Todo[]> {
  const { data, error } = await supabase.from("todos").select(COLUMNS);
  if (error) throw toStoreError(error, "load");
  return (data as TodoRow[]).map(fromRow);
}

/**
 * 把一次操作的差别写进数据库。改过的条目只写改动的那几列，
 * 免得这台设备上过时的其他列，盖掉别的设备刚做的改动。
 */
export async function saveChanges(changes: Diff): Promise<void> {
  if (changes.added.length) {
    const { error } = await supabase.from("todos").insert(changes.added.map(toRow));
    if (error) throw toStoreError(error, "save");
  }
  for (const { before, after } of changes.updated) {
    const row = toRow(after);
    const columns = Object.fromEntries(changedFields(before, after).map((field) => [COLUMN_OF[field], row[COLUMN_OF[field]]]));
    const { error } = await supabase.from("todos").update(columns).eq("id", after.id);
    if (error) throw toStoreError(error, "save");
  }
  if (changes.removed.length) {
    const { error } = await supabase
      .from("todos")
      .delete()
      .in("id", changes.removed.map((todo) => todo.id));
    if (error) throw toStoreError(error, "save");
  }
}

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
