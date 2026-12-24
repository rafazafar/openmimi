import { useSyncExternalStore } from "react";

/** Chrome and Edge announce that the site can be installed, once, right after loading. Other browsers have it only in their own menu. */
type Offer = Event & { prompt(): Promise<unknown> };
let offer: Offer | null = null;
const heard = new Set<() => void>(),
  set = (x: Offer | null) => {
    offer = x;
    heard.forEach((f) => f());
  };
addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  set(e as Offer);
});
addEventListener("appinstalled", () => set(null));
/** Installs the site as an app. null while the browser does not offer it. */
export const useInstall = () => {
  const o = useSyncExternalStore(
    (f) => {
      heard.add(f);
      return () => heard.delete(f);
    },
    () => offer,
  );
  return (
    o &&
    (() => {
      set(null);
      void o.prompt();
    })
  );
};
