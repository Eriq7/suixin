"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { apply, localDate, TodoError, type Operation, type Todo } from "@/lib/todoCore";
import { fetchTodos, saveChanges, StoreError, watchTodos, type TodoChange } from "@/lib/todoStore";

function messageOf(error: unknown): string {
  return error instanceof TodoError || error instanceof StoreError ? error.message : "出错了，再试一次。";
}

function merge(todos: Todo[], change: TodoChange): Todo[] {
  const others = todos.filter((todo) => todo.id !== (change.type === "upsert" ? change.todo.id : change.id));
  return change.type === "upsert" ? [...others, change.todo] : others;
}

/** 没存上时，把这次操作动过的条目恢复成操作前的样子，别的设备同时推来的改动不动。 */
function revert(current: Todo[], before: Todo[], after: Todo[]): Todo[] {
  const old = new Map(before.map((todo) => [todo.id, todo]));
  const touched = new Set(after.filter((todo) => old.get(todo.id) !== todo).map((todo) => todo.id));
  for (const todo of before) if (!after.some((t) => t.id === todo.id)) touched.add(todo.id);
  const restored = current.filter((todo) => !touched.has(todo.id));
  for (const id of touched) {
    const original = old.get(id);
    if (original) restored.push(original);
  }
  return restored;
}

/** 清单的数据：先拉一遍，再跟着实时推送更新；操作先改本地，再写进数据库。 */
export function useTodos() {
  const [todos, setTodos] = useState<Todo[] | null>(null);
  const [connected, setConnected] = useState(true);
  const [online, setOnline] = useState(true);
  const [error, setError] = useState("");
  const current = useRef<Todo[]>([]);
  // 每有一次改动就加一。拉取期间有改动，拉回来的可能已经过时，要再拉一次。
  const generation = useRef(0);

  const replace = useCallback((next: Todo[]) => {
    current.current = next;
    setTodos(next);
  }, []);

  const reload = useCallback(async () => {
    const started = generation.current;
    try {
      const fetched = await fetchTodos();
      if (generation.current !== started) return void reload();
      replace(fetched);
      setError("");
    } catch (failure) {
      setError(failure instanceof StoreError ? "没连上，清单可能不是最新的。" : messageOf(failure));
    }
  }, [replace]);

  useEffect(() => {
    void reload();
    const stop = watchTodos({
      onChange: (change) => {
        generation.current += 1;
        replace(merge(current.current, change));
      },
      onConnected: () => {
        setConnected(true);
        void reload();
      },
      onDisconnected: () => setConnected(false),
    });

    const goOnline = () => {
      setOnline(true);
      void reload();
    };
    const goOffline = () => setOnline(false);
    // 手机切回随心时，连接可能在后台断过，补拉一遍。
    const comeBack = () => {
      if (document.visibilityState === "visible") void reload();
    };
    setOnline(navigator.onLine);
    window.addEventListener("online", goOnline);
    window.addEventListener("offline", goOffline);
    document.addEventListener("visibilitychange", comeBack);
    return () => {
      stop();
      window.removeEventListener("online", goOnline);
      window.removeEventListener("offline", goOffline);
      document.removeEventListener("visibilitychange", comeBack);
    };
  }, [reload, replace]);

  const run = useCallback(
    async (operation: Operation) => {
      const before = current.current;
      let after: Todo[];
      try {
        after = apply(before, operation, localDate(new Date()));
      } catch (failure) {
        setError(messageOf(failure));
        return;
      }
      generation.current += 1;
      replace(after);
      try {
        await saveChanges(before, after);
        setError("");
      } catch (failure) {
        replace(revert(current.current, before, after));
        setError(messageOf(failure));
      }
    },
    [replace],
  );

  return { todos, disconnected: !online || !connected, error, run };
}
