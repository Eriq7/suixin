import { isAuthError, isAuthRetryableFetchError, type Session } from "@supabase/supabase-js";
import { supabase } from "./supabase";

export const MIN_PASSWORD_LENGTH = 8;
export const CODE_LENGTH = 6;
export const RESEND_WAIT_SECONDS = 60;

/** message 是可以直接给用户看的中文。 */
export class AuthFailure extends Error {}

const MESSAGES: Record<string, string> = {
  invalid_credentials: "邮箱或密码不对。",
  otp_expired: "验证码不对，或者已经过期。",
  weak_password: `密码至少要 ${MIN_PASSWORD_LENGTH} 位。`,
  validation_failed: "邮箱格式不对。",
  email_address_invalid: "这个邮箱收不了邮件，换一个试试。",
  over_email_send_rate_limit: "验证码发得太频繁，过一会儿再试。",
  over_request_rate_limit: "试的次数太多，过几分钟再试。",
};

function toFailure(error: unknown): AuthFailure {
  if (isAuthRetryableFetchError(error)) return new AuthFailure("没连上，检查网络后再试。");
  if (isAuthError(error)) return new AuthFailure(MESSAGES[error.code ?? ""] ?? `出错了：${error.message}`);
  return new AuthFailure("出错了，再试一次。");
}

/** 同一个邮箱 60 秒内只发一封。被这条拦下时，上一封的验证码仍然有效。 */
function codeWasJustSent(error: unknown): boolean {
  return (
    isAuthError(error) &&
    error.code === "over_email_send_rate_limit" &&
    /after \d+ second/.test(error.message)
  );
}

export type StoredSession =
  | { status: "signedIn"; session: Session }
  | { status: "signedOut" }
  | { status: "offline" };

/** 读这台设备上保存的登录状态。没网不等于没登录，所以单独算一种。 */
export async function loadSession(): Promise<StoredSession> {
  const { data, error } = await supabase.auth.getSession();
  if (data.session) return { status: "signedIn", session: data.session };
  return { status: isAuthRetryableFetchError(error) ? "offline" : "signedOut" };
}

export function onSignedOut(callback: () => void): () => void {
  const { data } = supabase.auth.onAuthStateChange((event) => {
    if (event === "SIGNED_OUT") callback();
  });
  return () => data.subscription.unsubscribe();
}

export async function signUp(email: string, password: string): Promise<"codeSent" | "alreadyRegistered"> {
  const { data, error } = await supabase.auth.signUp({ email, password });
  if (error) {
    if (codeWasJustSent(error)) return "codeSent";
    throw toFailure(error);
  }
  // 已经注册过的邮箱不会报错，只会拿到一个 identities 为空的用户，也不会发邮件。
  return data.user?.identities?.length === 0 ? "alreadyRegistered" : "codeSent";
}

export async function confirmSignUp(email: string, code: string): Promise<void> {
  const { error } = await supabase.auth.verifyOtp({ email, token: code, type: "email" });
  if (error) throw toFailure(error);
}

export async function resendSignUpCode(email: string): Promise<void> {
  const { error } = await supabase.auth.resend({ type: "signup", email });
  if (error) throw toFailure(error);
}

export async function signIn(email: string, password: string): Promise<"signedIn" | "needsCode"> {
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (!error) return "signedIn";
  if (error.code !== "email_not_confirmed") throw toFailure(error);

  const { error: resendError } = await supabase.auth.resend({ type: "signup", email });
  if (resendError && !codeWasJustSent(resendError)) throw toFailure(resendError);
  return "needsCode";
}

export async function sendResetCode(email: string): Promise<void> {
  const { error } = await supabase.auth.resetPasswordForEmail(email);
  if (error && !codeWasJustSent(error)) throw toFailure(error);
}

export async function confirmResetCode(email: string, code: string): Promise<void> {
  const { error } = await supabase.auth.verifyOtp({ email, token: code, type: "recovery" });
  if (error) throw toFailure(error);
}

/** 把当前账号的密码设成 password；跟原来一样也算成功。 */
export async function setPassword(password: string): Promise<void> {
  const { error } = await supabase.auth.updateUser({ password });
  if (error && error.code !== "same_password") throw toFailure(error);
}

/** 只退出这台设备。默认的 global 会把手机和电脑一起退掉。 */
export async function signOut(): Promise<void> {
  const { error } = await supabase.auth.signOut({ scope: "local" });
  if (error) throw toFailure(error);
}
