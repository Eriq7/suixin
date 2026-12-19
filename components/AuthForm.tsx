"use client";

import { useRef, useState, type FormEvent, type InputHTMLAttributes } from "react";
import { unlockWithPassword } from "@/lib/aiKey";
import * as auth from "@/lib/auth";
import { Mark } from "./Mark";
import { ResendButton } from "./ResendButton";
import styles from "./AuthForm.module.css";
import page from "./Page.module.css";

type Step = "signIn" | "signUp" | "confirmSignUp" | "forgot" | "reset";

const COPY: Record<Step, { title: string; submit: string; busy: string }> = {
  signIn: { title: "登录", submit: "登录", busy: "登录中…" },
  signUp: { title: "注册", submit: "注册", busy: "发送验证码中…" },
  confirmSignUp: { title: "填写验证码", submit: "完成注册", busy: "核对中…" },
  forgot: { title: "忘记密码", submit: "发送验证码", busy: "发送中…" },
  reset: { title: "重设密码", submit: "保存新密码", busy: "保存中…" },
};

export function AuthForm({ onSignedIn }: { onSignedIn: () => void }) {
  const [step, setStep] = useState<Step>("signIn");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [codeSentAt, setCodeSentAt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  // 验证码只能用一次。核对通过但存密码失败时，重试要跳过核对。
  const codeAccepted = useRef(false);

  const askEmail = step === "signIn" || step === "signUp" || step === "forgot";
  const askCode = step === "confirmSignUp" || step === "reset";
  const askPassword = step === "signIn" || step === "signUp" || step === "reset";
  const choosingPassword = step !== "signIn";

  function goTo(next: Step, message = "") {
    setStep(next);
    setNotice(message);
    setError("");
  }

  function goToCode(next: "confirmSignUp" | "reset") {
    codeAccepted.current = false;
    setCode("");
    setCodeSentAt(Date.now());
    goTo(next);
  }

  function findMistake(): string {
    if (askEmail && !/^\S+@\S+\.\S+$/.test(email)) return "邮箱格式不对，应该像 name@example.com。";
    if (askCode && code.length !== auth.CODE_LENGTH) return `验证码是 ${auth.CODE_LENGTH} 位数字。`;
    if (askPassword && !password) return "还没填密码。";
    if (askPassword && choosingPassword && password.length < auth.MIN_PASSWORD_LENGTH)
      return `密码至少要 ${auth.MIN_PASSWORD_LENGTH} 位。`;
    return "";
  }

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
    } catch (failure) {
      setError(auth.failureMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  /**
   * 手上有登录密码，顺手把云端存的 AI key 在这台设备上解开；重设过密码就记下要重填。
   * 出错不挡登录，之后在设置页也能解锁。
   */
  async function finishSignIn() {
    try {
      const userId = await auth.currentUserId();
      if (userId) await unlockWithPassword(userId, password);
    } catch {
      // 设置页会显示没解锁。
    }
    onSignedIn();
  }

  async function finishWithCode(confirm: (email: string, code: string) => Promise<void>) {
    if (!codeAccepted.current) {
      await confirm(email, code);
      codeAccepted.current = true;
    }
    // 注册也要存一次：这个邮箱以前注册到一半的话，Supabase 留着的是那一次的密码，不是刚填的这个。
    await auth.setPassword(password);
    await finishSignIn();
  }

  const submitStep: Record<Step, () => Promise<void>> = {
    async signIn() {
      if ((await auth.signIn(email, password)) === "signedIn") await finishSignIn();
      else goToCode("confirmSignUp");
    },
    async signUp() {
      if ((await auth.signUp(email, password)) === "codeSent") goToCode("confirmSignUp");
      else goTo("signIn", "这个邮箱已经注册过了，直接登录。");
    },
    async forgot() {
      await auth.sendResetCode(email);
      setPassword("");
      goToCode("reset");
    },
    confirmSignUp: () => finishWithCode(auth.confirmSignUp),
    reset: () => finishWithCode(auth.confirmResetCode),
  };

  function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const mistake = findMistake();
    if (mistake) setError(mistake);
    else void run(submitStep[step]);
  }

  function resend() {
    void run(async () => {
      await (step === "reset" ? auth.sendResetCode(email) : auth.resendSignUpCode(email));
      setCodeSentAt(Date.now());
      setNotice("新的验证码发出去了。");
    });
  }

  return (
    <main className={page.page}>
      <Mark size={46} />
      <h1 className={page.title}>{COPY[step].title}</h1>

      <form className={styles.form} onSubmit={submit} noValidate>
        {step === "confirmSignUp" && (
          <p className={page.note}>验证码发到了 {email}，1 小时内有效。没看到就翻一下垃圾邮件。</p>
        )}
        {step === "reset" && (
          <p className={page.note}>如果 {email} 注册过，验证码已经发过去了，1 小时内有效。没看到就翻一下垃圾邮件。</p>
        )}
        {notice && (
          <p className={styles.notice} role="status">
            {notice}
          </p>
        )}

        {askEmail && (
          <Field
            label="邮箱"
            type="email"
            name="email"
            autoComplete="username"
            autoCapitalize="none"
            value={email}
            onChange={(event) => setEmail(event.target.value.trim())}
          />
        )}
        {askCode && (
          <Field
            label="验证码"
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            autoFocus
            className={styles.code}
            value={code}
            onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, auth.CODE_LENGTH))}
          />
        )}
        {askPassword && (
          <Field
            key={choosingPassword ? "new" : "current"}
            label={choosingPassword ? `${step === "reset" ? "新密码" : "密码"}（至少 ${auth.MIN_PASSWORD_LENGTH} 位）` : "密码"}
            type="password"
            name="password"
            autoComplete={choosingPassword ? "new-password" : "current-password"}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        )}

        {error && (
          <p className={page.error} role="alert">
            {error}
          </p>
        )}
        <button className={styles.submit} type="submit" aria-busy={busy}>
          {busy ? COPY[step].busy : COPY[step].submit}
        </button>
      </form>

      <nav className={styles.links}>
        {step === "signIn" && (
          <>
            <button className={page.link} onClick={() => goTo("signUp")}>
              注册新账号
            </button>
            <button className={page.link} onClick={() => goTo("forgot")}>
              忘记密码
            </button>
          </>
        )}
        {askCode && <ResendButton key={codeSentAt} sentAt={codeSentAt} onResend={resend} />}
        {step !== "signIn" && (
          <button className={page.link} onClick={() => goTo("signIn")}>
            返回登录
          </button>
        )}
      </nav>
    </main>
  );
}

function Field({ label, className, ...input }: { label: string } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className={styles.field}>
      <span>{label}</span>
      <input className={`${styles.input} ${className ?? ""}`} {...input} />
    </label>
  );
}
