import openmimi from "./openmimi.svg";

export const Logo = ({ compact = false }: { compact?: boolean }) => (
  <img
    className="logo"
    src={compact ? "/p/assets/icon.svg" : openmimi}
    width={compact ? 32 : 166}
    height={32}
    alt="openmimi"
  />
);
