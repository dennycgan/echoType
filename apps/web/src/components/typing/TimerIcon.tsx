/** Hand-drawn line alarm clock: face, two hands, and two bells on top. */
export function TimerIcon({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <g transform="translate(0 -1.1)">
        <circle cx="12" cy="13.5" r="7.5" />
        <path d="M12 13.5V9.25" />
        <path d="M12 13.5l3.25 2" />
        <path d="M4.6 5.4a3.1 3.1 0 0 1 4.3-1.5" />
        <path d="M19.4 5.4a3.1 3.1 0 0 0-4.3-1.5" />
        <path d="M7.4 4.7L6.2 7.1" />
        <path d="M16.6 4.7l1.2 2.4" />
      </g>
    </svg>
  );
}
