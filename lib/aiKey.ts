// AI key 存在哪、这台设备能不能用：云端（Supabase 的 ai_keys 表）只有密文，
// 解开的 key 只存在这台设备的浏览器里（localStorage），按账号分开。
import { openKey, sealKey, type SealedKey } from "./keyVault";
import { supabase } from "./supabase";

export const PROVIDERS = [
  ["openai", "OpenAI"],
  ["anthropic", "Claude"],
  ["google", "Google"],
] as const;

export type Provider = (typeof PROVIDERS)[number][0];

export function providerName(provider: Provider): string {
  return PROVIDERS.find(([id]) => id === provider)?.[1] ?? provider;
}

export type KeyStatus =
  /** 这个账号还没存过 key。 */
  | { kind: "none" }
  /** 这台设备上有解开的 key，可以直接用。 */
  | { kind: "ready"; provider: Provider; key: string }
  /** 云端存了 key，这台设备还没用登录密码解开过。 */
  | { kind: "locked"; provider: Provider }
  /** 云端那份用现在的登录密码解不开（重设过密码），要重新填。 */
  | { kind: "stale"; provider: Provider };

/** message 是可以直接给用户看的中文。 */
export class KeyError extends Error {}

function toKeyError(error: { message: string; code?: string }, action: "load" | "save"): KeyError {
  const offline = /Failed to fetch|Load failed|NetworkError/i.test(error.message);
  if (action === "load")
    return new KeyError(offline ? "没连上，看不到 key 的情况。" : `没拿到 key 的情况，过一会儿再试。（${error.code ?? "?"}）`);
  return new KeyError(offline ? "没连上，key 没存上。" : `key 没存上，再试一次。（${error.code ?? "?"}）`);
}

// ---- 这台设备上记着的 ----

type LocalRecord =
  | { userId: string; kind: "key"; provider: Provider; key: string }
  /** 记下哪一份密文被证实解不开（按盐认），别的设备重新存过就不算了。 */
  | { userId: string; kind: "stale"; salt: string };

const STORAGE_KEY = "suixin.aiKey";

function readLocal(userId: string): LocalRecord | null {
  try {
    const record = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as LocalRecord | null;
    return record?.userId === userId ? record : null;
  } catch {
    return null;
  }
}

function writeLocal(record: LocalRecord): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(record));
}

/** 退出登录时把这台设备上的 key 清掉。 */
export function forgetThisDevice(): void {
  localStorage.removeItem(STORAGE_KEY);
}

// ---- 云端的密文 ----

interface CloudKey extends SealedKey {
  provider: Provider;
}

async function fetchCloudKey(): Promise<CloudKey | null> {
  // RLS 只放行自己那一行，所以不用按 user_id 筛。
  const { data, error } = await supabase.from("ai_keys").select("provider,salt,iv,ciphertext,iterations").maybeSingle();
  if (error) throw toKeyError(error, "load");
  return data as CloudKey | null;
}

/** 这台设备上的 key 现在是什么情况。 */
export async function loadKeyStatus(userId: string): Promise<KeyStatus> {
  const local = readLocal(userId);
  if (local?.kind === "key") return { kind: "ready", provider: local.provider, key: local.key };
  const cloud = await fetchCloudKey();
  if (!cloud) return { kind: "none" };
  const stale = local?.kind === "stale" && local.salt === cloud.salt;
  return { kind: stale ? "stale" : "locked", provider: cloud.provider };
}

/**
 * 拿到登录密码时调用（登录、重设密码、设置页解锁）：云端有 key 就在这台设备上解开存下。
 * password 必须是核对过的登录密码，不然会把一份好好的密文错记成解不开。
 */
export async function unlockWithPassword(userId: string, password: string): Promise<KeyStatus> {
  const cloud = await fetchCloudKey();
  if (!cloud) return { kind: "none" };
  const key = await openKey(cloud, password);
  if (key === null) {
    writeLocal({ userId, kind: "stale", salt: cloud.salt });
    return { kind: "stale", provider: cloud.provider };
  }
  writeLocal({ userId, kind: "key", provider: cloud.provider, key });
  return { kind: "ready", provider: cloud.provider, key };
}

/** 用登录密码加密后存到云端，这台设备上也记下。password 必须是核对过的登录密码。 */
export async function saveKey(userId: string, provider: Provider, key: string, password: string): Promise<KeyStatus> {
  const sealed = await sealKey(key, password);
  const { error } = await supabase.from("ai_keys").upsert({ user_id: userId, provider, ...sealed });
  if (error) throw toKeyError(error, "save");
  writeLocal({ userId, kind: "key", provider, key });
  return { kind: "ready", provider, key };
}
