"use client";

import { useCallback, useEffect, useState } from "react";
import { KeyError, loadKeyStatus, type KeyStatus } from "@/lib/aiKey";

/** 这台设备上 AI key 的情况。status 为 null 表示还在查。 */
export function useAiKey(userId: string) {
  const [status, setStatus] = useState<KeyStatus | null>(null);
  const [error, setError] = useState("");

  const reload = useCallback(async () => {
    try {
      setStatus(await loadKeyStatus(userId));
      setError("");
    } catch (failure) {
      setError(failure instanceof KeyError ? failure.message : "出错了，再试一次。");
    }
  }, [userId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { status, error, setStatus, reload };
}
