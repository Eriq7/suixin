"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type KeyboardEvent, type ReactNode } from "react";
import { failureMessage, signOut } from "@/lib/auth";
import {
  backlogView,
  doneAtLabel,
  bumpedToList,
  listView,
  localDate,
  MAX_PRIORITY,
  priorityView,
  type Age,
  type BacklogRow,
  type Diff,
  type ListRow,
  type Operation,
  type PriorityRow,
} from "@/lib/todoCore";
import page from "./Page.module.css";
import styles from "./List.module.css";
import { Settings } from "./Settings";
import { useAiKey } from "./useAiKey";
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

interface MenuItem {
  label: string;
  onSelect: () => void;
  /** 灰掉时右边显示的原因。 */
  disabledHint?: string;
  danger?: boolean;
}

/** 每条右边的「⋯」菜单。 */
function ItemMenu({ items }: { items: MenuItem[] }) {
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
          {items.map((item, index) => (
            <button
              key={item.label}
              className={`${styles.menuItem} ${item.danger ? styles.danger : ""}`}
              role="menuitem"
              disabled={Boolean(item.disabledHint)}
              autoFocus={index === items.findIndex((first) => !first.disabledHint)}
              onClick={() => {
                setOpen(false);
                item.onSelect();
              }}
            >
              {item.label}
              {item.disabledHint && <span className={styles.hint}>{item.disabledHint}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function TodoItem({
  row,
  onEdit,
  onComplete,
  menu,
  moves,
}: {
  /** 优先页上的带编号。 */
  row: ListRow | PriorityRow;
  onEdit: (id: string, text: string) => void;
  onComplete: (id: string) => void;
  menu: MenuItem[];
  /** 优先页上的上下箭头。 */
  moves?: ReactNode;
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
      {"rank" in row && <span className={styles.rank}>{row.rank}</span>}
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
      {moves}
      <ItemMenu items={menu} />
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

type MoveType = Extract<Operation["type"], "moveUp" | "moveDown">;

/** 优先页上调顺序的上下箭头。 */
function Moves({ row, count, onMove }: { row: PriorityRow; count: number; onMove: (type: MoveType, id: string) => void }) {
  return (
    <span className={styles.moves}>
      <button
        className={styles.move}
        aria-label={`上移「${row.todo.text}」`}
        disabled={row.rank === 1}
        onClick={() => onMove("moveUp", row.todo.id)}
      >
        ↑
      </button>
      <button className={styles.move} aria-label={`下移「${row.todo.text}」`} disabled={row.rank === count} onClick={() => onMove("moveDown", row.todo.id)}>
        ↓
      </button>
    </span>
  );
}

function BacklogItem({ row, today, onRestore }: { row: BacklogRow; today: string; onRestore: (id: string) => void }) {
  const taken = row.daysTaken === null ? "" : row.daysTaken === 0 ? " · 当天做完" : ` · 用了 ${row.daysTaken} 天`;
  return (
    <li className={styles.item}>
      <div className={styles.done}>
        <p className={styles.doneText}>{row.todo.text}</p>
        <p className={styles.meta}>
          {row.todo.doneAt && doneAtLabel(row.todo.doneAt, today)}
          {taken}
        </p>
      </div>
      <button className={styles.action} onClick={() => onRestore(row.todo.id)}>
        撤回清单
      </button>
    </li>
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

/** 屏幕下方的提示弹几秒：勾掉或删除后的「撤销」，以及撤销没回到优先页时的说明。 */
const TOAST_MS = 5000;

interface Toast {
  message: string;
  /** 有就显示「撤销」，点了把这次改动撤掉。 */
  changes?: Diff;
}

function ToastBar({ toast, onUndo }: { toast: Toast; onUndo: () => void }) {
  return (
    <div className={styles.toast} role="status">
      <span className={styles.toastText}>{toast.message}</span>
      {toast.changes && (
        <button className={styles.undo} onClick={onUndo}>
          撤销
        </button>
      )}
    </div>
  );
}

const VIEWS = [
  ["priority", "优先"],
  ["list", "清单"],
  ["backlog", "Backlog"],
] as const;

/** 设置页不在三页里，从右上角进。 */
type View = (typeof VIEWS)[number][0] | "settings";

/** 本地日期；页面一直开着过了午夜，天数也跟着变。 */
function useToday(): string {
  const [today, setToday] = useState(() => localDate(new Date()));
  useEffect(() => {
    const timer = setInterval(() => setToday(localDate(new Date())), 60_000);
    return () => clearInterval(timer);
  }, []);
  return today;
}

export function Home({ userId, email }: { userId: string; email: string }) {
  const { todos, disconnected, error, run, undo } = useTodos();
  const aiKey = useAiKey(userId);
  const [signOutError, setSignOutError] = useState("");
  // 打开随心默认是优先页。
  const [view, setView] = useState<View>("priority");
  const [toast, setToast] = useState<Toast | null>(null);
  const today = useToday();

  // 每弹一次新的就重新计时；只跟着 toast 变，别的重绘不打断计时。
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), TOAST_MS);
    return () => clearTimeout(timer);
  }, [toast]);

  async function leave() {
    try {
      await signOut();
    } catch (failure) {
      setSignOutError(failureMessage(failure));
    }
  }

  /** 存上了才弹「撤销」，免得撤销比原来的操作先写进数据库。 */
  async function runUndoable(message: string, saving: Promise<Diff | null>) {
    const saved = await saving;
    if (saved) setToast({ message, changes: saved });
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

  async function undoLast() {
    const changes = toast?.changes;
    if (!changes) return;
    setToast(null);
    const saved = await undo(changes);
    if (!saved) return;
    // 撤销前优先页又放满了，撤回来的那条会去清单，不说一声会以为没撤成。
    const [bumped] = bumpedToList(changes, saved);
    if (bumped) setToast({ message: `优先已经放满了，「${bumped.text}」放回了清单。` });
  }

  const priorityRows = todos ? priorityView(todos, today) : [];
  const priorityFull = priorityRows.length >= MAX_PRIORITY;

  function edit(id: string, text: string) {
    void run({ type: "editText", id, text });
  }

  function deleteMenuItem(id: string): MenuItem {
    return { label: "删除", danger: true, onSelect: () => remove(id) };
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
          <nav className={styles.tabs} aria-label="切换页面">
            {VIEWS.map(([key, label]) => (
              <button key={key} className={styles.tab} aria-current={view === key ? "page" : undefined} onClick={() => setView(key)}>
                {label}
              </button>
            ))}
          </nav>
          <button className={styles.settings} aria-current={view === "settings" ? "page" : undefined} onClick={() => setView("settings")}>
            设置
          </button>
        </header>
        {aiKey.status?.kind === "stale" && view !== "settings" && (
          <p className={styles.keyNotice} role="alert">
            密码重设过，之前存的 AI key 解不开了。
            <button className={page.link} onClick={() => setView("settings")}>
              去设置里重新填
            </button>
          </p>
        )}
        {todos && view === "priority" && (
          priorityRows.length ? (
            <ul className={styles.list}>
              {priorityRows.map((row) => (
                <TodoItem
                  key={row.todo.id}
                  row={row}
                  onEdit={edit}
                  onComplete={complete}
                  moves={<Moves row={row} count={priorityRows.length} onMove={(type, id) => void run({ type, id })} />}
                  menu={[{ label: "放回清单", onSelect: () => void run({ type: "unprioritize", id: row.todo.id }) }, deleteMenuItem(row.todo.id)]}
                />
              ))}
            </ul>
          ) : (
            <p className={styles.empty}>在清单里点条目右边的「⋯」，选「设为优先」，最多 {MAX_PRIORITY} 条。</p>
          )
        )}
        {todos && view === "list" && (
          <ul className={styles.list}>
            {listView(todos, today).map((row) => (
              <TodoItem
                key={row.todo.id}
                row={row}
                onEdit={edit}
                onComplete={complete}
                menu={[
                  {
                    label: "设为优先",
                    disabledHint: priorityFull ? `已满 ${MAX_PRIORITY} 条` : undefined,
                    onSelect: () => void run({ type: "prioritize", id: row.todo.id }),
                  },
                  deleteMenuItem(row.todo.id),
                ]}
              />
            ))}
            <NewTodo onAdd={async (text) => Boolean(await run({ type: "add", id: crypto.randomUUID(), text }))} />
          </ul>
        )}
        {todos && view === "backlog" && (
          <BacklogList rows={backlogView(todos)} today={today} onRestore={(id) => void run({ type: "restore", id })} />
        )}
        {view === "settings" && (
          <Settings
            userId={userId}
            email={email}
            status={aiKey.status}
            error={aiKey.error}
            onStatus={aiKey.setStatus}
            onReload={aiKey.reload}
          />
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
      {toast && <ToastBar toast={toast} onUndo={() => void undoLast()} />}
    </>
  );
}
