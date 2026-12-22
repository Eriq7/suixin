"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type KeyboardEvent, type ReactNode } from "react";
import { providerName, type KeyStatus } from "@/lib/aiKey";
import type { Translation } from "@/lib/aiTranslate";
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
  type Todo,
} from "@/lib/todoCore";
import page from "./Page.module.css";
import styles from "./List.module.css";
import { Settings } from "./Settings";
import { useAiEnabled } from "./useAiEnabled";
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

function StarIcon({ filled }: { filled: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
      <path
        d="M12 3.5l2.6 5.3 5.9.9-4.25 4.1 1 5.8L12 16.9l-5.25 2.7 1-5.8L3.5 9.7l5.9-.9z"
        fill={filled ? "currentColor" : "none"}
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function TrashIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-12M9 7V4h6v3" />
    </svg>
  );
}

/**
 * 清单上是空心星，点了设为优先；优先页上是实心星，点了放回清单。
 * 优先满了，清单上的星变淡；照样能点，点了会提示最多几条。
 */
function PriorityStar({ text, prioritized, full = false, onClick }: { text: string; prioritized: boolean; full?: boolean; onClick: () => void }) {
  return (
    <button
      className={`${styles.icon} ${full ? styles.dim : ""}`}
      aria-label={prioritized ? `放回清单「${text}」` : `设为优先「${text}」`}
      title={prioritized ? "放回清单" : full ? `优先最多 ${MAX_PRIORITY} 条` : "设为优先"}
      onClick={onClick}
    >
      <StarIcon filled={prioritized} />
    </button>
  );
}

/** 删除先弹一个小框问「确定删除吗？」，确认了才删。 */
function DeleteButton({ text, onDelete }: { text: string; onDelete: () => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  /** 按取消或 Esc 关掉时，焦点回到删除按钮，这一行的按钮不会突然藏起来。 */
  function cancel() {
    setOpen(false);
    button.current?.focus();
  }

  useEffect(() => {
    if (!open) return;
    const clickAway = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") cancel();
    };
    document.addEventListener("pointerdown", clickAway);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", clickAway);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  return (
    <div className={styles.popoverAnchor} ref={ref}>
      <button
        ref={button}
        className={styles.icon}
        aria-label={`删除「${text}」`}
        title="删除"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((now) => !now)}
      >
        <TrashIcon />
      </button>
      {open && (
        <div className={styles.popover} role="dialog" aria-label="确定删除吗？">
          <p className={styles.popoverTitle}>确定删除吗？</p>
          <button
            className={`${styles.popoverItem} ${styles.danger}`}
            onClick={() => {
              setOpen(false);
              onDelete();
            }}
          >
            删除
          </button>
          {/* 默认选中取消，连按两下回车不会直接删掉。 */}
          <button className={styles.popoverItem} autoFocus onClick={cancel}>
            取消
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
  moves,
  actions,
}: {
  /** 优先页上的带编号。 */
  row: ListRow | PriorityRow;
  onEdit: (id: string, text: string) => void;
  onComplete: (id: string) => void;
  /** 优先页上的上下箭头。 */
  moves?: ReactNode;
  /** 右边的星和删除。 */
  actions: ReactNode;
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
      <span className={styles.actions}>{actions}</span>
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
        className={styles.icon}
        aria-label={`上移「${row.todo.text}」`}
        disabled={row.rank === 1}
        onClick={() => onMove("moveUp", row.todo.id)}
      >
        ↑
      </button>
      <button className={styles.icon} aria-label={`下移「${row.todo.text}」`} disabled={row.rank === count} onClick={() => onMove("moveDown", row.todo.id)}>
        ↓
      </button>
    </span>
  );
}

function BacklogItem({ row, today, onRestore }: { row: BacklogRow; today: string; onRestore: (id: string) => void }) {
  const taken = row.daysTaken === null ? "" : row.daysTaken === 0 ? " · 当天做完" : ` · 用了 ${row.daysTaken} 天`;
  return (
    <li className={styles.item}>
      <span className={styles.bullet} aria-hidden="true">
        •
      </span>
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

/** AI 的代码压缩后有两百多 KB，第一次用到才下载，不拖慢打开随心。重复调用不会重复下载。 */
const loadAi = () => import("@/lib/aiTranslate");

/** 每页底部的 AI 输入框，设置里关掉 AI 就不显示：说一句话，AI 翻译成操作。一句话执行一次，不留聊天记录。 */
function AiBar({
  status,
  todos,
  onTranslated,
  onOpenSettings,
}: {
  /** null 表示还在查这台设备有没有 key。 */
  status: KeyStatus | null;
  /** null 表示清单还没拉下来。 */
  todos: Todo[] | null;
  /** 把 AI 翻译好的操作交出去执行；存上了返回 true。 */
  onTranslated: (translation: Translation) => Promise<boolean>;
  /** 已经在设置页就不传，不显示「去设置」。 */
  onOpenSettings?: () => void;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (status && status.kind !== "ready") {
    const why = status.kind === "locked" ? "这台设备还没解开 AI key。" : status.kind === "stale" ? "AI key 要重新填。" : "要用 AI，先填一个 key。";
    return (
      <div className={styles.aiBar}>
        <p className={styles.aiNotice}>
          {why}
          {onOpenSettings && (
            <button className={page.link} onClick={onOpenSettings}>
              去设置
            </button>
          )}
        </p>
      </div>
    );
  }

  // 走到这里，status 不是 null（还在查）就是 ready。
  const unlocked = status;
  const ready = unlocked !== null && todos !== null;

  async function send() {
    const sentence = text.trim();
    if (!sentence || busy || !unlocked || !todos) return;
    setBusy(true);
    setError("");
    try {
      const ai = await loadAi().catch(() => null);
      // 跟 AI 调用没连上时的说法一样。
      if (!ai) return setError("没连上 AI，检查一下网络再试。");
      try {
        const translation = await ai.translate({ model: ai.modelFor(unlocked.provider, unlocked.key), sentence, todos });
        // 没存上就留着这句话，方便再发一次。
        if (await onTranslated(translation)) setText("");
      } catch (failure) {
        setError(failure instanceof ai.AiError ? failure.message : "AI 出错了，再试一次。");
      }
    } finally {
      setBusy(false);
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (!isSubmitKey(event)) return;
    event.preventDefault();
    void send();
  }

  return (
    <div className={styles.aiBar}>
      {busy && (
        <p className={styles.aiStatus} role="status">
          {unlocked && providerName(unlocked.provider)} 正在处理…
        </p>
      )}
      {error && (
        <p className={`${styles.aiStatus} ${styles.error}`} role="alert">
          {error}
        </p>
      )}
      <div className={styles.aiField}>
        <GrowingText
          className={styles.aiInput}
          aria-label="跟 AI 说一句"
          placeholder="Ask AI to edit todos"
          enterKeyHint="send"
          value={text}
          disabled={!ready}
          readOnly={busy}
          // 一点进来就开始下载，打完字时多半已经下好了。
          onFocus={() => void loadAi().catch(() => {})}
          onChange={(event) => {
            setText(event.target.value);
            setError("");
          }}
          onKeyDown={onKeyDown}
        />
        <button className={styles.aiSend} aria-label="发送" disabled={!ready || busy || !text.trim()} onClick={() => void send()}>
          ↑
        </button>
      </div>
    </div>
  );
}

/** AI 要改、勾、删、设优先时先弹的卡片：列出要做的改动，点确认才执行，点取消什么都不改。 */
type Confirming = Pick<Translation, "reply" | "pending">;

function ConfirmCard({ confirming, onConfirm, onCancel }: { confirming: Confirming; onConfirm: () => void; onCancel: () => void }) {
  return (
    <div className={styles.confirm} role="group" aria-label="确认 AI 要做的改动">
      <p className={styles.confirmReply}>{confirming.reply}</p>
      <ul className={styles.confirmList}>
        {confirming.pending.map(({ summary }, index) => (
          <li key={index}>{summary}</li>
        ))}
      </ul>
      <div className={styles.confirmActions}>
        <button className={styles.confirmCancel} onClick={onCancel}>
          取消
        </button>
        <button className={styles.confirmOk} onClick={onConfirm}>
          确认
        </button>
      </div>
    </div>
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

export function Home({ userId, email, initialAiEnabled }: { userId: string; email: string; initialAiEnabled: boolean }) {
  const { todos, disconnected, error, run, runAll, undo } = useTodos();
  const aiKey = useAiKey(userId);
  const ai = useAiEnabled(initialAiEnabled);
  const [signOutError, setSignOutError] = useState("");
  // 打开随心默认是优先页。
  const [view, setView] = useState<View>("priority");
  const [toast, setToast] = useState<Toast | null>(null);
  const [confirming, setConfirming] = useState<Confirming | null>(null);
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

  /** 存上了才弹「撤销」，免得撤销比原来的操作先写进数据库。存上了返回 true。 */
  async function runUndoable(message: string, saving: Promise<Diff | null>): Promise<boolean> {
    const saved = await saving;
    if (saved) setToast({ message, changes: saved });
    return Boolean(saved);
  }

  /**
   * 整句只有新增：直接生效，能撤销。夹了别的操作：弹确认卡片。没有要做的操作时只显示 AI 的说明。
   * 新的一句话会换掉还没确认的卡片。
   */
  async function applyTranslation({ reply, adds, pending }: Translation): Promise<boolean> {
    setConfirming(pending.length ? { reply, pending } : null);
    if (pending.length) return true;
    if (!adds.length) {
      setToast({ message: reply });
      return true;
    }
    return runUndoable(reply, runAll(adds));
  }

  function confirmAi() {
    if (!confirming) return;
    setConfirming(null);
    // 完成时间记确认的这一刻，不是 AI 回话的时候。
    const doneAt = new Date().toISOString();
    const operations = confirming.pending.map(({ operation }) => (operation.type === "complete" ? { ...operation, doneAt } : operation));
    void runUndoable(`改好了：${confirming.pending.map(({ summary }) => summary).join("；")}`, runAll(operations));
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

  function actionsFor(todo: Todo) {
    const prioritized = todo.place === "priority";
    return (
      <>
        <PriorityStar
          text={todo.text}
          prioritized={prioritized}
          full={!prioritized && priorityFull}
          onClick={() => {
            // 满了只在底部提示一下，不走报错横条（那条要等下一次改动成功才消失）。
            if (!prioritized && priorityFull) setToast({ message: `优先最多放 ${MAX_PRIORITY} 条。` });
            else void run({ type: prioritized ? "unprioritize" : "prioritize", id: todo.id });
          }}
        />
        <DeleteButton text={todo.text} onDelete={() => remove(todo.id)} />
      </>
    );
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
        {ai.enabled && aiKey.status?.kind === "stale" && view !== "settings" && (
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
                  actions={actionsFor(row.todo)}
                />
              ))}
            </ul>
          ) : (
            <p className={styles.empty}>在清单里点条目右边的 ☆，最多 {MAX_PRIORITY} 条。</p>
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
                actions={actionsFor(row.todo)}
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
            ai={ai}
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
      {/* 底部固定的一栏：提示叠在 AI 输入框上面。 */}
      <div className={styles.dock}>
        {toast && <ToastBar toast={toast} onUndo={() => void undoLast()} />}
        {ai.enabled && confirming && <ConfirmCard confirming={confirming} onConfirm={confirmAi} onCancel={() => setConfirming(null)} />}
        {ai.enabled && (
          <AiBar
            status={aiKey.status}
            todos={todos}
            onTranslated={applyTranslation}
            onOpenSettings={view === "settings" ? undefined : () => setView("settings")}
          />
        )}
      </div>
    </>
  );
}
