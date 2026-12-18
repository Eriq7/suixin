"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type KeyboardEvent } from "react";
import { failureMessage, signOut } from "@/lib/auth";
import { backlogView, listView, localDate, type Age, type BacklogRow, type Diff, type ListRow } from "@/lib/todoCore";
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

/** 每条右边的「⋯」菜单。 */
function ItemMenu({ onRemove }: { onRemove: () => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const clickAway = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", clickAway);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", clickAway);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  return (
    <div className={styles.menuAnchor} ref={ref}>
      <button
        className={styles.more}
        aria-label="更多操作"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((now) => !now)}
      >
        ⋯
      </button>
      {open && (
        <div className={styles.menu} role="menu">
          <button
            className={`${styles.menuItem} ${styles.danger}`}
            role="menuitem"
            autoFocus
            onClick={() => {
              setOpen(false);
              onRemove();
            }}
          >
            删除
          </button>
        </div>
      )}
    </div>
  );
}

function TodoItem({
  row,
  onEdit,
  onComplete,
  onRemove,
}: {
  row: ListRow;
  onEdit: (id: string, text: string) => void;
  onComplete: (id: string) => void;
  onRemove: (id: string) => void;
}) {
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
      <label className={styles.check}>
        <input type="checkbox" checked={false} aria-label={`勾掉「${row.todo.text}」`} onChange={() => onComplete(row.todo.id)} />
      </label>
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
      <ItemMenu onRemove={() => onRemove(row.todo.id)} />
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

/** 完成时间：今年的不写年份。 */
function formatDoneAt(doneAt: string, today: string): string {
  const date = new Date(doneAt);
  const pad = (n: number) => String(n).padStart(2, "0");
  const year = String(date.getFullYear()) === today.slice(0, 4) ? "" : `${date.getFullYear()}年`;
  return `${year}${date.getMonth() + 1}月${date.getDate()}日 ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function BacklogItem({ row, today, onRestore }: { row: BacklogRow; today: string; onRestore: (id: string) => void }) {
  const taken = row.daysTaken === null ? "" : row.daysTaken === 0 ? " · 当天做完" : ` · 用了 ${row.daysTaken} 天`;
  return (
    <li className={styles.item}>
      <div className={styles.done}>
        <p className={styles.doneText}>{row.todo.text}</p>
        <p className={styles.meta}>
          {row.todo.doneAt && formatDoneAt(row.todo.doneAt, today)}
          {taken}
        </p>
      </div>
      <button className={styles.action} onClick={() => onRestore(row.todo.id)}>
        撤回清单
      </button>
    </li>
  );
}

/** 勾掉或删除后，屏幕下方弹几秒「撤销」。 */
const UNDO_MS = 5000;

interface Undoable {
  message: string;
  changes: Diff;
}

function UndoToast({ undoable, onUndo }: { undoable: Undoable; onUndo: () => void }) {
  return (
    <div className={styles.toast} role="status">
      <span className={styles.toastText}>{undoable.message}</span>
      <button className={styles.undo} onClick={onUndo}>
        撤销
      </button>
    </div>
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
  const { todos, disconnected, error, run, undo } = useTodos();
  const [signOutError, setSignOutError] = useState("");
  // 三页顶部切换在「优先页」那张做，这里先用一个简单入口。
  const [view, setView] = useState<"list" | "backlog">("list");
  const [undoable, setUndoable] = useState<Undoable | null>(null);
  const today = useToday();

  // 每弹一次新的就重新计时；只跟着 undoable 变，别的重绘不打断计时。
  useEffect(() => {
    if (!undoable) return;
    const timer = setTimeout(() => setUndoable(null), UNDO_MS);
    return () => clearTimeout(timer);
  }, [undoable]);

  async function leave() {
    try {
      await signOut();
    } catch (failure) {
      setSignOutError(failureMessage(failure));
    }
  }

  /** 存上了才弹「撤销」，免得撤销比原来的操作先写进数据库。 */
  async function runUndoable(message: string, changes: Promise<Diff | null>) {
    const saved = await changes;
    if (saved) setUndoable({ message, changes: saved });
  }

  function textOf(id: string): string {
    return todos?.find((todo) => todo.id === id)?.text ?? "";
  }

  function complete(id: string) {
    void runUndoable(`已勾掉「${textOf(id)}」`, run({ type: "complete", id, doneAt: new Date().toISOString() }));
  }

  function remove(id: string) {
    void runUndoable(`已删除「${textOf(id)}」`, run({ type: "remove", id }));
  }

  function undoLast() {
    if (!undoable) return;
    setUndoable(null);
    void undo(undoable.changes);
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
        <header className={styles.header}>
          <h1 className={styles.title}>{view === "list" ? "清单" : "Backlog"}</h1>
          <button className={page.link} onClick={() => setView(view === "list" ? "backlog" : "list")}>
            {view === "list" ? "Backlog" : "回到清单"}
          </button>
        </header>
        {todos &&
          (view === "list" ? (
            <ul className={styles.list}>
              {listView(todos, today).map((row) => (
                <TodoItem
                  key={row.todo.id}
                  row={row}
                  onEdit={(id, text) => void run({ type: "editText", id, text })}
                  onComplete={complete}
                  onRemove={remove}
                />
              ))}
              <NewTodo onAdd={async (text) => Boolean(await run({ type: "add", id: crypto.randomUUID(), text }))} />
            </ul>
          ) : (
            <BacklogList rows={backlogView(todos)} today={today} onRestore={(id) => void run({ type: "restore", id })} />
          ))}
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
      {undoable && <UndoToast undoable={undoable} onUndo={undoLast} />}
    </>
  );
}

function BacklogList({ rows, today, onRestore }: { rows: BacklogRow[]; today: string; onRestore: (id: string) => void }) {
  if (!rows.length) return <p className={styles.empty}>勾掉的条目会出现在这里。</p>;
  return (
    <ul className={styles.list}>
      {rows.map((row) => (
        <BacklogItem key={row.todo.id} row={row} today={today} onRestore={onRestore} />
      ))}
    </ul>
  );
}
