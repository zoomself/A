export function GearIcon({ size = 16 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4Z"
        stroke="currentColor"
        strokeWidth="1.7"
      />
      <path
        d="M19.4 13.1c.05-.36.08-.73.08-1.1s-.03-.74-.08-1.1l1.86-1.45a.45.45 0 0 0 .11-.57l-1.76-3.05a.45.45 0 0 0-.54-.2l-2.19.88a8.2 8.2 0 0 0-1.9-1.1l-.33-2.33A.44.44 0 0 0 14.2 2.7h-3.52a.44.44 0 0 0-.44.37l-.33 2.33c-.68.27-1.32.64-1.9 1.1l-2.19-.88a.45.45 0 0 0-.54.2L3.52 8.88a.45.45 0 0 0 .11.57L5.5 10.9c-.05.36-.08.73-.08 1.1s.03.74.08 1.1L3.63 14.55a.45.45 0 0 0-.11.57l1.76 3.05c.12.2.36.28.54.2l2.19-.88c.58.46 1.22.83 1.9 1.1l.33 2.33c.04.21.22.37.44.37h3.52c.22 0 .4-.16.44-.37l.33-2.33c.68-.27 1.32-.64 1.9-1.1l2.19.88c.2.08.42 0 .54-.2l1.76-3.05a.45.45 0 0 0-.11-.57L19.4 13.1Z"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function CloseIcon({ size = 16 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M7 7l10 10M17 7 7 17"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}
