"use client";

import { useCallback, useEffect, useState } from "react";
import { forgetUnlockedKey } from "@/lib/aiKey";
import { aiEnabledOf, loadSession, watchSession, type StoredSession } from "@/lib/auth";
import { AuthForm } from "./AuthForm";
import { Home } from "./Home";
import { Offline } from "./Offline";

// 登录状态过期又没网时，supabase-js 会在后台重试二十多秒才放弃。不让人一直看白屏。
const PATIENCE_MS = 4000;

export function App() {
  const [state, setState] = useState<StoredSession | { status: "loading" }>({ status: "loading" });

  const refresh = useCallback(async () => {
    setState({ status: "loading" });
    const giveUp = setTimeout(() => setState({ status: "offline" }), navigator.onLine ? PATIENCE_MS : 0);
    const stored = await loadSession();
    clearTimeout(giveUp);
    setState(stored);
  }, []);

  useEffect(() => {
    void refresh();
    return watchSession((next) => {
      // 退出了就把这台设备上解开的 AI key 清掉，下一个用这个浏览器的人拿不到。
      if (next.status === "signedOut") forgetUnlockedKey();
      setState((current) => (next.status === "signedOut" || current.status === "offline" ? next : current));
    });
  }, [refresh]);

  switch (state.status) {
    case "loading":
      return null;
    case "offline":
      return <Offline />;
    case "signedOut":
      // 重设密码时，验证码一通过就算登录了，但新密码还没存好。
      // 所以不跟着登录事件切页面，等表单自己说完成。
      return <AuthForm onSignedIn={refresh} />;
    case "signedIn":
      return (
        <Home
          userId={state.session.user.id}
          email={state.session.user.email ?? ""}
          initialAiEnabled={aiEnabledOf(state.session.user)}
        />
      );
  }
}
