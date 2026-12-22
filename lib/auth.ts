import { isAuthError, isAuthRetryableFetchError, type Session, type User } from "@supabase/supabase-js";
import { supabase } from "./supabase";

// 这三个数跟 supabase/config.toml 里的 minimum_password_length、otp_length、max_frequency 是同一套，要改一起改。
// 页面和邮件模板里写的「1 小时内有效」对应那边的 otp_expiry。
export const MIN_PASSWORD_LENGTH = 8;
export const CODE_LENGTH = 6;
export const RESEND_WAIT_SECONDS = 60;

/** message 是可以直接给用户看的中文。 */
class AuthFailure extends Error {}

/** 把这个文件里的函数抛出的错误变成给用户看的一句话。 */
export function failureMessage(error: unknown): string {
  return error instanceof AuthFailure ? error.message : "出错了，再试一次。";
}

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
  // supabase-js 把断网和服务器报错（比如发信失败的 500）都算成这一类，只有断网的 status 是 0。
  if (isAuthRetryableFetchError(error))
    return new AuthFailure(error.status === 0 ? "没连上，检查网络后再试。" : "服务器出错了，过几分钟再试。");
  if (isAuthError(error))
    return new AuthFailure(MESSAGES[error.code ?? ""] ?? `出错了，再试一次。（${error.code ?? error.status}）`);
  return new AuthFailure(failureMessage(error));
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

/** 退出登录，或者后台重新连上、续上了登录状态时通知。 */
export function watchSession(callback: (next: StoredSession) => void): () => void {
  const { data } = supabase.auth.onAuthStateChange((event, session) => {
    if (event === "SIGNED_OUT") callback({ status: "signedOut" });
    if (event === "TOKEN_REFRESHED" && session) callback({ status: "signedIn", session });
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

export async function currentUserId(): Promise<string | null> {
  const { data } = await supabase.auth.getSession();
  return data.session?.user.id ?? null;
}

/** AI 开关存在账号的 user_metadata 里，换设备也认；没设过算开着。 */
export function aiEnabledOf(user: User): boolean {
  return user.user_metadata.ai_enabled !== false;
}

/** 云端现在的开关，别的设备可能刚拨过。没查到返回 null。 */
export async function loadAiEnabled(): Promise<boolean | null> {
  const { data } = await supabase.auth.getUser();
  return data.user ? aiEnabledOf(data.user) : null;
}

export async function saveAiEnabled(enabled: boolean): Promise<void> {
  const { error } = await supabase.auth.updateUser({ data: { ai_enabled: enabled } });
  if (error) throw toFailure(error);
}

/** 核对已登录账号的密码：用这个密码重新登录一次，不对就抛出。 */
export async function verifyPassword(email: string, password: string): Promise<void> {
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error?.code === "invalid_credentials") throw new AuthFailure("登录密码不对。");
  if (error) throw toFailure(error);
}

/** 只退出这台设备。默认的 global 会把手机和电脑一起退掉。 */
export async function signOut(): Promise<void> {
  const { error } = await supabase.auth.signOut({ scope: "local" });
  if (error) throw toFailure(error);
}
