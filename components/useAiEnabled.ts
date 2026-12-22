"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { failureMessage, loadAiEnabled, saveAiEnabled } from "@/lib/auth";

/** 设置里的 AI 开关。跟着账号走，手机上关了，电脑切回来也是关的。initial 是这台设备上次记着的。 */
export function useAiEnabled(initial: boolean) {
  const [enabled, setEnabled] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  // 每拨一次加一，拨之前发出去的查询回来晚了就不算数。
  const version = useRef(0);

  useEffect(() => {
    async function refresh() {
      if (document.visibilityState !== "visible") return;
      const asked = version.current;
      const latest = await loadAiEnabled();
      if (latest !== null && asked === version.current) setEnabled(latest);
    }
    void refresh();
    document.addEventListener("visibilitychange", refresh);
    return () => document.removeEventListener("visibilitychange", refresh);
  }, []);

  /** 先变再存，没存上就拨回去。 */
  const change = useCallback(async (next: boolean) => {
    version.current += 1;
    setEnabled(next);
    setSaving(true);
    setError("");
    try {
      await saveAiEnabled(next);
    } catch (failure) {
      setEnabled(!next);
      setError(failureMessage(failure));
    } finally {
      version.current += 1;
      setSaving(false);
    }
  }, []);

  return { enabled, saving, error, change };
}
