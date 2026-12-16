/** 随心的标志：一笔写出方框的勾。 */
export function Mark({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="9 5 50 50" fill="none" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M36 14H19a7 7 0 0 0-7 7v24a7 7 0 0 0 7 7h24a7 7 0 0 0 7-7V33" stroke="var(--ink)" strokeWidth="4.5" />
      <path d="M23 31.5 31 40 54 9.5" stroke="var(--pine)" strokeWidth="5.5" />
    </svg>
  );
}
