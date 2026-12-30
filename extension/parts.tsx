export { Logo as Brand } from "../src/Logo";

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
