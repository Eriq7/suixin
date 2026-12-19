import { describe, expect, test } from "vitest";
import { openKey, sealKey } from "./keyVault";

const KEY = "sk-ant-api03-example-key-1234";

describe("key 保险箱", () => {
  test("用同一个密码能解开", async () => {
    const sealed = await sealKey(KEY, "correct horse battery");
    expect(await openKey(sealed, "correct horse battery")).toBe(KEY);
  });

  test("密码错了解不开", async () => {
    const sealed = await sealKey(KEY, "correct horse battery");
    expect(await openKey(sealed, "correct horse batterY")).toBeNull();
  });

  test("存进云端的内容里看不到明文 key，同一个 key 加密两次结果也不一样", async () => {
    const first = await sealKey(KEY, "correct horse battery");
    const second = await sealKey(KEY, "correct horse battery");
    expect(JSON.stringify(first)).not.toContain(KEY);
    expect(first.ciphertext).not.toBe(second.ciphertext);
  });
});
