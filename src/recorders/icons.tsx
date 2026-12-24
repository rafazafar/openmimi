import { PROVIDERS, type Provider } from "../../shared/recorders/types";

import plaud from "./products/plaud.webp";
import omi from "./products/omi.webp";
import pocket from "./products/pocket.webp";
import clip from "./products/clip.webp";
import essential from "./products/essential.webp";
import onemira from "./products/onemira.webp";
import hidock from "./products/hidock.webp";

const devices = { plaud, omi, pocket, clip, essential, onemira, hidock };
export function Device({ provider }: { provider: Provider }) {
  return <img className="recorder-device" src={devices[provider]} alt="" />;
}
export function Devices() {
  return <span className="recorder-devices" aria-hidden="true">{PROVIDERS.map((p) => <Device key={p} provider={p} />)}</span>;
}
