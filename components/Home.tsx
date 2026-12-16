"use client";

import { useState } from "react";
import { AuthFailure, signOut } from "@/lib/auth";
import { Mark } from "./Mark";
import styles from "./Page.module.css";

/** 占位页，清单做好后换掉。 */
export function Home({ email }: { email: string }) {
  const [error, setError] = useState("");

  async function leave() {
    try {
      await signOut();
    } catch (failure) {
      setError(failure instanceof AuthFailure ? failure.message : "出错了，再试一次。");
    }
  }

  return (
    <main className={styles.page}>
      <Mark size={46} />
      <h1 className={styles.title}>随心</h1>
      <p className={styles.note}>已经登录：{email}</p>
      <p className={styles.note}>清单还没做好，做好后会出现在这里。</p>
      <button className={styles.link} onClick={leave}>
        退出这台设备
      </button>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
    </main>
  );
}
