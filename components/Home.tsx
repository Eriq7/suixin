"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type KeyboardEvent } from "react";
import { failureMessage, signOut } from "@/lib/auth";
import { listView, localDate, type Age, type ListRow } from "@/lib/todoCore";
import page from "./Page.module.css";
import styles from "./List.module.css";
import { useTodos } from "./useTodos";

/** 回车提交。中文输入法选字时按的回车不算。 */
function isSubmitKey(event: KeyboardEvent): boolean {
  return event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229;
}

/** 跟着内容长高的输入框，长条目在手机上能完整显示。 */
function GrowingText(props: ComponentProps<"textarea">) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${element.scrollHeight}px`;
  }, [props.value]);
  return <textarea ref={ref} rows={1} {...props} />;
}

function AgeLabel({ age }: { age: Age }) {
  if (age.kind === "pending") return <span className={styles.age}>待定</span>;
  if (!age.stale) return <span className={styles.age}>{age.days} 天</span>;
  return (
    <span className={`${styles.age} ${styles.stale}`} title="放了 30 天以上，目标要调整或缩小">
      {age.days} 天
    </span>
  );
}

function TodoItem({ row, onEdit }: { row: ListRow; onEdit: (id: string, text: string) => void }) {
  // null 表示没在改；在改的时候不让别的设备推来的内容打断输入。
  const [draft, setDraft] = useState<string | null>(null);
  const cancelled = useRef(false);

  function commit() {
    const next = draft?.trim();
    setDraft(null);
    if (cancelled.current) {
      cancelled.current = false;
      return;
    }
    if (next && next !== row.todo.text) onEdit(row.todo.id, next);
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (isSubmitKey(event)) {
      event.preventDefault();
      event.currentTarget.blur();
    } else if (event.key === "Escape") {
      cancelled.current = true;
      event.currentTarget.blur();
    }
  }

  return (
    <li className={styles.item}>
      <GrowingText
        className={styles.text}
        aria-label="条目内容"
        enterKeyHint="done"
        value={draft ?? row.todo.text}
        onFocus={() => setDraft(row.todo.text)}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={onKeyDown}
      />
      <AgeLabel age={row.age} />
    </li>
  );
}

function NewTodo({ onAdd }: { onAdd: (text: string) => Promise<boolean> }) {
  const [text, setText] = useState("");

  async function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (!isSubmitKey(event)) return;
    event.preventDefault();
    if (!text.trim()) return;
    const typed = text;
    setText("");
    // 没存上就把字放回去，除非已经接着打了下一条。
    if (!(await onAdd(typed))) setText((now) => now || typed);
  }

  return (
    <li className={styles.item}>
      <GrowingText
        className={`${styles.text} ${styles.new}`}
        aria-label="新增一条"
        placeholder="写一条，按回车新增"
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={onKeyDown}
      />
    </li>
  );
}

/** 本地日期；页面一直开着过了午夜，天数也跟着变。 */
function useToday(): string {
  const [today, setToday] = useState(() => localDate(new Date()));
  useEffect(() => {
    const timer = setInterval(() => setToday(localDate(new Date())), 60_000);
    return () => clearInterval(timer);
  }, []);
  return today;
}

export function Home({ email }: { email: string }) {
  const { todos, disconnected, error, run } = useTodos();
  const [signOutError, setSignOutError] = useState("");
  const today = useToday();
  const rows = todos && listView(todos, today);

  async function leave() {
    try {
      await signOut();
    } catch (failure) {
      setSignOutError(failureMessage(failure));
    }
  }

  return (
    <>
      {/* 浮在顶部，不把清单往下挤，免得正要点的那一行跑掉；同时只显示一条，免得叠高了挡住第一行。 */}
      <div className={styles.notices}>
        {error ? (
          <p className={`${styles.banner} ${styles.error}`} role="alert">
            {error}
          </p>
        ) : (
          disconnected && (
            <p className={styles.banner} role="status">
              没连上，现在改不了。
            </p>
          )
        )}
      </div>
      <main className={styles.page}>
        <h1 className={styles.title}>清单</h1>
        {rows && (
          <ul className={styles.list}>
            {rows.map((row) => (
              <TodoItem key={row.todo.id} row={row} onEdit={(id, text) => void run({ type: "editText", id, text })} />
            ))}
            <NewTodo onAdd={(text) => run({ type: "add", id: crypto.randomUUID(), text })} />
          </ul>
        )}
        <footer className={styles.footer}>
          <span>{email}</span>
          <button className={page.link} onClick={leave}>
            退出这台设备
          </button>
          {signOutError && (
            <p className={page.error} role="alert">
              {signOutError}
            </p>
          )}
        </footer>
      </main>
    </>
  );
}
