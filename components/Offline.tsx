"use client";

import { useEffect } from "react";
import styles from "./Page.module.css";

export function Offline({ onRetry }: { onRetry: () => void }) {
  useEffect(() => {
    window.addEventListener("online", onRetry);
    return () => window.removeEventListener("online", onRetry);
  }, [onRetry]);

  return (
    <main className={styles.page}>
      <h1 className={styles.title}>没连上</h1>
      <p className={styles.note}>连上网络后会自动打开，你不用重新登录。</p>
      <button className={styles.link} onClick={onRetry}>
        再试一次
      </button>
    </main>
  );
}
