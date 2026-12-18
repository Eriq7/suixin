"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { apply, applyChange, diff, localDate, revert, TodoError, type Operation, type Todo } from "@/lib/todoCore";
import { fetchTodos, saveChanges, StoreError, watchTodos } from "@/lib/todoStore";

function messageOf(error: unknown): string {
  return error instanceof TodoError || error instanceof StoreError ? error.message : "出错了，再试一次。";
}

/** 清单的数据：先拉一遍，再跟着实时推送更新；操作先改本地，再写进数据库。 */
export function useTodos() {
  const [todos, setTodos] = useState<Todo[] | null>(null);
  const [connected, setConnected] = useState(true);
  const [online, setOnline] = useState(true);
  const [error, setError] = useState("");
  // 最新的列表。回调里读 state 会读到旧值，所以另存一份。
  const latest = useRef<Todo[]>([]);
  // 每有一次改动就加一。拉取期间有改动，拉回来的可能已经过时，要再拉一次。
  const generation = useRef(0);

  const replace = useCallback((next: Todo[]) => {
    latest.current = next;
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
      setError(messageOf(failure));
    }
  }, [replace]);

  useEffect(() => {
    void reload();
    const stop = watchTodos({
      onChange: (change) => {
        generation.current += 1;
        replace(applyChange(latest.current, change));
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

  /** 先改本地再写进数据库；没存上就撤回，返回 false。 */
  const run = useCallback(
    async (operation: Operation): Promise<boolean> => {
      const before = latest.current;
      let after: Todo[];
      try {
        after = apply(before, operation, localDate(new Date()));
      } catch (failure) {
        setError(messageOf(failure));
        return false;
      }
      const changes = diff(before, after);
      generation.current += 1;
      replace(after);
      try {
        await saveChanges(changes);
        setError("");
        return true;
      } catch (failure) {
        replace(revert(latest.current, changes));
        setError(messageOf(failure));
        return false;
      }
    },
    [replace],
  );

  return { todos, disconnected: !online || !connected, error, run };
}
