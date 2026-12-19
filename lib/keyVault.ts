// key 保险箱：用登录密码在浏览器里加密 AI key，云端只存这里产出的密文。
// 用浏览器自带的 Web Crypto：PBKDF2-SHA256 从密码派生密钥，AES-GCM 加密。

/** 存进云端的全部内容。都是 base64，没有一样能直接看出 key。 */
export interface SealedKey {
  salt: string;
  iv: string;
  ciphertext: string;
  /** 派生密钥的轮数。存下来，以后调高了旧密文照样解得开。 */
  iterations: number;
}

// OWASP 对 PBKDF2-SHA256 的建议是 60 万轮。
const ITERATIONS = 600_000;

function toBase64(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes));
}

function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
}

async function deriveKey(password: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

/** 用密码把 key 加密。每次都换新的盐和 iv，同一个 key 加密两次结果也不一样。 */
export async function sealKey(key: string, password: string): Promise<SealedKey> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cryptoKey = await deriveKey(password, salt, ITERATIONS);
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, cryptoKey, new TextEncoder().encode(key));
  return { salt: toBase64(salt), iv: toBase64(iv), ciphertext: toBase64(new Uint8Array(ciphertext)), iterations: ITERATIONS };
}

/** 用密码解开。密码不对（包括重设过密码）返回 null。 */
export async function openKey(sealed: SealedKey, password: string): Promise<string | null> {
  const cryptoKey = await deriveKey(password, fromBase64(sealed.salt), sealed.iterations);
  try {
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromBase64(sealed.iv) }, cryptoKey, fromBase64(sealed.ciphertext));
    return new TextDecoder().decode(plain);
  } catch (error) {
    // AES-GCM 自带校验：密钥不对时解密直接失败，不会解出一串乱码。
    if (error instanceof DOMException && error.name === "OperationError") return null;
    throw error;
  }
}
