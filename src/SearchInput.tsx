import type { ComponentProps } from "react";
import { Icon } from "./ui";

type Props = Omit<ComponentProps<"input">, "type" | "value" | "defaultValue" | "aria-label" | "onChange"> & {
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** Use the surrounding control's icon and layout. */
  plain?: boolean;
};

export function SearchInput({ label, value, onChange, plain, placeholder = label, ...props }: Props) {
  const input = (
    <input
      {...props}
      type="search"
      aria-label={label}
      placeholder={placeholder}
      value={value}
      onChange={(e) => onChange(e.currentTarget.value)}
    />
  );
  return plain ? (
    input
  ) : (
    <label className="search">
      <Icon n="search" />
      {input}
    </label>
  );
}
