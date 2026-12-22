"use client";

import { useEffect, useState, type FormEvent } from "react";
import { KeyError, PROVIDERS, providerName, saveKey, unlockWithPassword, type KeyStatus, type Provider } from "@/lib/aiKey";
import { failureMessage, verifyPassword } from "@/lib/auth";
import form from "./AuthForm.module.css";
import page from "./Page.module.css";
import styles from "./Settings.module.css";
import type { useAiEnabled } from "./useAiEnabled";

function messageOf(failure: unknown): string {
  return failure instanceof KeyError ? failure.message : failureMessage(failure);
}

function StatusLine({ status }: { status: KeyStatus }) {
  switch (status.kind) {
    case "none":
      return <p className={page.note}>还没填 key。填一次，登录这个账号的设备都能用 AI。</p>;
    case "ready":
      return (
        <p>
          已经填好 {providerName(status.provider)} 的 key（…{status.key.slice(-4)}）。
        </p>
      );
    case "locked":
      return <p>这个账号存了 {providerName(status.provider)} 的 key，这台设备还没解开。输入随心的登录密码就能解开。</p>;
    case "stale":
      return (
        <p className={page.error} role="alert">
          密码重设过，之前存的 {providerName(status.provider)} key 解不开了，重新填一次。
        </p>
      );
  }
}

/** 登录密码。带上邮箱，密码管理器才认得出是哪个账号的。 */
function PasswordField({ email, value, onChange }: { email: string; value: string; onChange: (value: string) => void }) {
  return (
    <>
      <input type="email" name="username" autoComplete="username" value={email} readOnly hidden />
      <label className={form.field}>
        <span>随心的登录密码</span>
        <input
          className={form.input}
          type="password"
          name="password"
          autoComplete="current-password"
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      </label>
    </>
  );
}

/** 表单共用的：忙着的时候不重复提交，出错显示一句话。 */
function useSubmit() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (failure) {
      setError(messageOf(failure));
    } finally {
      setBusy(false);
    }
  }

  return { busy, error, setError, run };
}

function KeyForm({
  userId,
  email,
  current,
  onSaved,
}: {
  userId: string;
  email: string;
  /** 已经存过的那家，默认选上。 */
  current: Provider | null;
  onSaved: (status: KeyStatus) => void;
}) {
  const [provider, setProvider] = useState<Provider | null>(current);
  const [key, setKey] = useState("");
  const [password, setPassword] = useState("");
  const [saved, setSaved] = useState(false);
  const { busy, error, setError, run } = useSubmit();

  function submit(event: FormEvent) {
    event.preventDefault();
    const typed = key.trim();
    if (!provider) return setError("先选用哪家。");
    if (!typed) return setError("还没粘贴 key。");
    if (!password) return setError("还没填登录密码。");
    setSaved(false);
    void run(async () => {
      // 密码打错了的话，别的设备就永远解不开这份密文，所以先核对。
      await verifyPassword(email, password);
      const next = await saveKey(userId, provider, typed, password);
      setKey("");
      setPassword("");
      setSaved(true);
      onSaved(next);
    });
  }

  return (
    <form className={form.form} onSubmit={submit} noValidate>
      {current && <h3 className={styles.subheading}>换一个 key</h3>}
      <fieldset className={styles.providers}>
        <legend className={form.field}>用哪家</legend>
        {PROVIDERS.map(([id, name]) => (
          <label key={id} className={styles.provider}>
            <input type="radio" name="provider" value={id} checked={provider === id} onChange={() => setProvider(id)} />
            {name}
          </label>
        ))}
      </fieldset>
      <label className={form.field}>
        <span>key</span>
        <input
          className={form.input}
          name="ai-key"
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          placeholder={provider ? `粘贴 ${providerName(provider)} 的 key` : "粘贴 key"}
          value={key}
          onChange={(event) => setKey(event.target.value)}
        />
      </label>
      <PasswordField email={email} value={password} onChange={setPassword} />
      <p className={page.note}>就是你登录随心用的那个密码。key 用它加密后才存到云端，在别的设备上登录时自动解开。</p>
      {saved && (
        <p className={form.notice} role="status">
          存好了。
        </p>
      )}
      {error && (
        <p className={page.error} role="alert">
          {error}
        </p>
      )}
      <button className={form.submit} type="submit" aria-busy={busy}>
        {busy ? "加密保存中…" : "保存"}
      </button>
    </form>
  );
}

/** 已经登录、但云端的 key 还没在这台设备上解开过。 */
function UnlockForm({ userId, email, onUnlocked }: { userId: string; email: string; onUnlocked: (status: KeyStatus) => void }) {
  const [password, setPassword] = useState("");
  const { busy, error, setError, run } = useSubmit();

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!password) return setError("还没填登录密码。");
    void run(async () => {
      // 先核对，免得打错一个字就把好好的密文记成解不开。
      await verifyPassword(email, password);
      onUnlocked(await unlockWithPassword(userId, password));
    });
  }

  return (
    <form className={form.form} onSubmit={submit} noValidate>
      <PasswordField email={email} value={password} onChange={setPassword} />
      {error && (
        <p className={page.error} role="alert">
          {error}
        </p>
      )}
      <button className={form.submit} type="submit" aria-busy={busy}>
        {busy ? "解开中…" : "解开"}
      </button>
    </form>
  );
}

export function Settings({
  userId,
  email,
  ai,
  status,
  error,
  onStatus,
  onReload,
}: {
  userId: string;
  email: string;
  ai: ReturnType<typeof useAiEnabled>;
  status: KeyStatus | null;
  error: string;
  onStatus: (status: KeyStatus) => void;
  onReload: () => Promise<void>;
}) {
  // 打开设置时重新查一次，别的设备可能刚存过。
  useEffect(() => {
    void onReload();
  }, [onReload]);

  return (
    <section className={styles.section}>
      <label className={styles.toggle}>
        <span className={styles.heading}>AI</span>
        <input
          className={styles.switch}
          type="checkbox"
          role="switch"
          checked={ai.enabled}
          disabled={ai.saving}
          onChange={(event) => void ai.change(event.target.checked)}
        />
      </label>
      {ai.error && (
        <p className={page.error} role="alert">
          {ai.error}
        </p>
      )}
      {/* 关掉只是藏起来，存过的 key 还在，再打开直接能用。 */}
      {ai.enabled && (
        <>
          {error && (
            <p className={page.error} role="alert">
              {error}
            </p>
          )}
          {status && <StatusLine status={status} />}
          {status?.kind === "locked" ? (
            <UnlockForm userId={userId} email={email} onUnlocked={onStatus} />
          ) : (
            status && <KeyForm userId={userId} email={email} current={status.kind === "none" ? null : status.provider} onSaved={onStatus} />
          )}
        </>
      )}
    </section>
  );
}
