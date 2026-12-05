export default function BrandLogo({ size = 28 }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <rect x="1" y="1" width="30" height="30" rx="8" fill="var(--accent)" />
      <line x1="16" y1="6.5" x2="16" y2="9.5" stroke="var(--accent-fg)" strokeWidth="2" strokeLinecap="round" />
      <circle cx="16" cy="5.3" r="1.7" fill="var(--accent-fg)" />
      <rect x="4.5" y="14" width="2" height="6" rx="1" fill="var(--accent-fg)" opacity="0.85" />
      <rect x="25.5" y="14" width="2" height="6" rx="1" fill="var(--accent-fg)" opacity="0.85" />
      <rect x="7.5" y="10" width="17" height="14" rx="4.5" stroke="var(--accent-fg)" strokeWidth="2.1" />
      <path
        d="M12.2 17.2l2.6 2.6 5.2-5.4"
        stroke="var(--accent-fg)"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
