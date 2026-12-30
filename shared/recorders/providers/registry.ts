import { manifest as storage } from "./storage/manifest";
import { manifest as plaud } from "./plaud/manifest";
import { manifest as comu } from "./comu/manifest";
import { manifest as omi } from "./omi/manifest";
import { manifest as pocket } from "./pocket/manifest";
import { manifest as clip } from "./clip/manifest";
import { manifest as essential } from "./essential/manifest";
import { manifest as onemira } from "./onemira/manifest";
import { manifest as hidock } from "./hidock/manifest";
import { manifest as doway } from "./doway/manifest";

export const manifests = {
  storage,
  plaud,
  comu,
  omi,
  pocket,
  clip,
  essential,
  onemira,
  hidock,
  doway,
} satisfies Record<string, import("./contract").Manifest>;

export type Provider = keyof typeof manifests;
export const PROVIDERS = Object.keys(manifests) as Provider[];
