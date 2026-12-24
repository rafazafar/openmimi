export const Brand = () => (
  <span className="logo">
    <svg
      viewBox="0 0 24 24"
      width="22"
      height="22"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.400"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M3.500 10v4M7.800 6.500v11M12 9.500v5M16.200 4v16M20.500 9v6" />
    </svg>
    openmimi
  </span>
);
export const Switch = ({
  on,
  label,
  onChange,
}: {
  on: boolean;
  label: string;
  onChange: (on: boolean) => void;
}) => (
  <button
    type="button"
    role="switch"
    aria-checked={on}
    aria-label={label}
    className="toggle live-switch"
    onClick={() => onChange(!on)}
  />
);
