/// <reference types="web-bluetooth" />
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { useEffect, useState } from "react";
import type { Session } from "../../shared/accounts";

// A BluetoothDevice belongs to this document. Keep the handle across app
// navigation, without keeping a connection, an adapter or any recordings alive.
const recent = new WeakMap<Session, BluetoothDevice>();

// Only match an exact device that the browser still permits for this origin.
// Names can be identical. Never save the name, raw ID or recorder serial number.
function marker(key: string, device: BluetoothDevice) {
  return bytesToHex(sha256(utf8ToBytes(key + "/" + device.id)));
}

type Choice = { device?: BluetoothDevice; lookup?: string };

function initial(session: Session, key: string): Choice {
  const device = recent.get(session);
  if (device || typeof navigator.bluetooth?.getDevices !== "function") return { device };
  try {
    const lookup = localStorage.getItem(key);
    if (lookup) return { lookup };
  } catch {
    // Storage can be disabled even when Bluetooth works.
  }
  return {};
}

export function useDowayDevice(session: Session) {
  const key = "openmimi.doway.last." + (session.me?.id ?? "everyone");
  const [{ device, lookup }, setChoice] = useState(() => initial(session, key));

  useEffect(() => {
    if (!lookup) return;
    // Resolve before the click. The picker needs the original user gesture if
    // this browser can no longer return the previously selected device.
    let active = true;
    function finish(match?: BluetoothDevice) {
      if (!active) return;
      active = false;
      clearTimeout(timer);
      if (match) recent.set(session, match);
      setChoice({ device: match });
    }
    const timer = setTimeout(finish, 1500);
    async function restore() {
      const devices = await navigator.bluetooth.getDevices();
      finish(devices.find((d) => d.id && marker(key, d) === lookup));
    }
    void restore().catch(() => finish());
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [session, key, lookup]);

  function remember(next?: BluetoothDevice) {
    if (next) recent.set(session, next);
    else recent.delete(session);
    setChoice({ device: next });
    try {
      if (next?.id && typeof navigator.bluetooth?.getDevices === "function") {
        localStorage.setItem(key, marker(key, next));
      } else localStorage.removeItem(key);
    } catch {
      // The handle is still usable in this tab.
    }
  }

  return { previous: device, checking: !!lookup, remember };
}

/** Use a known product name only. Do not display Bluetooth IDs or names set by users. */
export function useRecorderShortcut(session: Session) {
  const { previous } = useDowayDevice(session);
  if (!previous) return null;
  return {
    label: /^X Note\b/i.test(previous.name ?? "") ? "X Note" : "Doway",
    to: "/recorders?device=doway",
  };
}
