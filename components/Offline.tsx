"use client";

import { useEffect } from "react";
import page from "./Page.module.css";

/**
 * supabase-js 续登录失败后 60 秒内不会再试，所以靠刷新页面来重连。
 * 先确认网站连得上再刷新，不然会掉进浏览器的错误页。
 */
async function reconnect() {
  try {
    await fetch("/", { method: "HEAD", cache: "no-store" });
  } catch {
    return;
  }
  window.location.reload();
}

export function Offline() {
  useEffect(() => {
    window.addEventListener("online", reconnect);
    return () => window.removeEventListener("online", reconnect);
  }, []);

  return (
    <main className={page.page}>
      <h1 className={page.title}>没连上</h1>
      <p className={page.note}>连上网络后会自动打开，你不用重新登录。</p>
      <button className={page.link} onClick={reconnect}>
        再试一次
      </button>
    </main>
  );
}
