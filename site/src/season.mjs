const opens = Date.parse("2027-01-01T00:00:00+09:00");
const closes = Date.parse("2027-02-01T00:00:00+09:00");

export function inSeason(now) {
  return opens <= now && now < closes;
}

export function scheduleWoolly() {
  let timer, unmount, loading;
  const events = new AbortController();
  const options = { signal: events.signal };
  function sync() {
    clearTimeout(timer);
    const now = Date.now();
    if (!inSeason(now)) {
      unmount?.();
      unmount = undefined;
      if (now >= closes) return events.abort();
    } else if (!unmount && !loading) {
      loading = import("/woolly.js")
        .then(({ mount }) => {
          if (inSeason(Date.now()) && !events.signal.aborted) unmount = mount();
        })
        .catch(() => {
          // A tab can resume offline. Retry when connectivity returns.
          loading = undefined;
        });
    }
    // A month exceeds the maximum delay for a browser timer.
    timer = setTimeout(sync, Math.min(86400000, (now < opens ? opens : closes) - now));
  }
  for (const event of ["focus", "pageshow", "online"]) window.addEventListener(event, sync, options);
  document.addEventListener("visibilitychange", sync, options);
  sync();
}
