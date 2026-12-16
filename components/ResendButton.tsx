"use client";

import { useEffect, useState } from "react";
import { RESEND_WAIT_SECONDS } from "@/lib/auth";
import page from "./Page.module.css";

function secondsLeft(sentAt: number): number {
  return Math.max(0, Math.ceil(RESEND_WAIT_SECONDS - (Date.now() - sentAt) / 1000));
}

export function ResendButton({ sentAt, onResend }: { sentAt: number; onResend: () => void }) {
  const [left, setLeft] = useState(() => secondsLeft(sentAt));

  useEffect(() => {
    const timer = setInterval(() => setLeft(secondsLeft(sentAt)), 1000);
    return () => clearInterval(timer);
  }, [sentAt]);

  return (
    <button className={page.link} disabled={left > 0} onClick={onResend}>
      {left > 0 ? `${left} 秒后可以重新发送` : "重新发送验证码"}
    </button>
  );
}
