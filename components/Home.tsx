"use client";

import { useState } from "react";
import { failureMessage, signOut } from "@/lib/auth";
import { Mark } from "./Mark";
import page from "./Page.module.css";

/** 占位页，清单做好后换掉。 */
export function Home({ email }: { email: string }) {
  const [error, setError] = useState("");

  async function leave() {
    try {
      await signOut();
    } catch (failure) {
      setError(failureMessage(failure));
    }
  }

  return (
    <main className={page.page}>
      <Mark size={46} />
      <h1 className={page.title}>随心</h1>
      <p className={page.note}>已经登录：{email}</p>
      <p className={page.note}>清单还没做好，做好后会出现在这里。</p>
      <button className={page.link} onClick={leave}>
        退出这台设备
      </button>
      {error && (
        <p className={page.error} role="alert">
          {error}
        </p>
      )}
    </main>
  );
}
