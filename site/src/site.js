import { scheduleWoolly } from "./season.mjs";
import { animateHome } from "./motion.mjs";
import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import Lenis from "lenis";

scheduleWoolly();

const menus = [...document.querySelectorAll("header details")];
document.addEventListener("click", (e) => {
  for (const menu of menus) if (!menu.querySelector("summary").contains(e.target)) menu.open = false;
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape")
    for (const menu of menus)
      if (menu.open) {
        menu.open = false;
        menu.querySelector("summary").focus();
      }
});
// Native named details handle clicks, taps, keyboard activation and exclusivity.
// Use pointer movement so a sliding row cannot trigger another hover on its own.
for (const group of document.querySelectorAll(".rows")) {
  let timer, hovered, preview;
  function cancelHover() {
    clearTimeout(timer);
    hovered = null;
  }
  group.addEventListener("pointermove", (event) => {
    if (event.pointerType !== "mouse" || event.buttons) return;
    const row = event.target.closest("details");
    if (row === hovered) return;
    cancelHover();
    hovered = row;
    if (!row || row.open) return;
    timer = setTimeout(() => {
      if (group.querySelector(".fold:focus-within")) return;
      row.open = true;
      preview = row;
    }, 120);
  });
  group.addEventListener("pointerleave", () => {
    cancelHover();
    if (preview && !preview.matches(":focus-within")) preview.open = false;
    preview = null;
  });
  group.addEventListener("click", (event) => {
    clearTimeout(timer);
    // Clicking a hover preview keeps it open when the pointer leaves.
    if (event.detail && event.target.closest("summary")?.parentElement === preview) event.preventDefault();
    preview = null;
  });
  group.addEventListener("keydown", cancelHover);
}
const intro = document.querySelector(".intro");
if (intro) {
  const lines = [...document.querySelectorAll(".line")];
  const cites = [...document.querySelectorAll(".cite")];
  const snippet = document.querySelector(".said");
  const speak = document.querySelector(".speak");
  const voice = window.speechSynthesis;
  let active;
  function stop() {
    if (active) {
      active = null;
      voice.cancel();
    }
    speak.setAttribute("aria-pressed", "false");
    speak.setAttribute("aria-label", speak.dataset.play);
  }
  function select(line) {
    stop();
    for (const item of lines) item.classList.toggle("on", item === line);
    for (const cite of cites) {
      if (cite.hash === "#" + line.id) cite.setAttribute("aria-current", "true");
      else cite.removeAttribute("aria-current");
    }
    snippet.textContent = line.lastElementChild.textContent;
    line.dispatchEvent(new Event("citation", { bubbles: true }));
  }
  if (voice && window.SpeechSynthesisUtterance) {
    speak.hidden = false;
    speak.onclick = () => {
      if (active) return stop();
      const clip = new SpeechSynthesisUtterance(snippet.textContent);
      clip.lang = document.documentElement.lang === "zh-Hans" ? "zh-CN" : document.documentElement.lang;
      active = clip;
      speak.setAttribute("aria-pressed", "true");
      speak.setAttribute("aria-label", speak.dataset.stop);
      clip.onend = () => {
        if (active === clip) stop();
      };
      clip.onerror = () => {
        if (active === clip) {
          stop();
          speak.hidden = true;
        }
      };
      voice.speak(clip);
    };
  }
  function sync() {
    select(lines.find((line) => "#" + line.id === location.hash) || lines[1]);
  }
  sync();
  for (const cite of cites)
    cite.onclick = (e) => {
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      // Keep Lenis from moving the selected note out of view.
      e.stopPropagation();
      history.replaceState(null, "", cite.hash);
      sync();
      if (matchMedia("(max-width:760px)").matches)
        document.querySelector(cite.hash).scrollIntoView({ block: "nearest" });
    };
  window.addEventListener("hashchange", sync);
  const sections = [...document.querySelectorAll("main section[id]")];
  document.querySelector(".language").addEventListener("toggle", () => {
    const section = sections.find(
      (s) =>
        s.getBoundingClientRect().top <= innerHeight / 2 &&
        s.getBoundingClientRect().bottom > innerHeight / 2,
    );
    for (const a of document.querySelectorAll(".language a")) a.hash = section?.id || "";
  });
  gsap.registerPlugin(ScrollTrigger);
  const media = gsap.matchMedia();
  function motion() {
    media.add("(prefers-reduced-motion: no-preference)", () => {
      const lenis = new Lenis({ lerp: 0.16, anchors: true });
      const tick = (time) => lenis.raf(time * 1000);
      lenis.on("scroll", ScrollTrigger.update);
      gsap.ticker.add(tick);
      const cleanup = animateHome();
      const refresh = () => ScrollTrigger.refresh();
      const afterFold = (event) => {
        if (event.propertyName === "grid-template-rows") refresh();
      };
      document.addEventListener("transitionend", afterFold);
      document.addEventListener("toggle", refresh, true);
      document.fonts.ready.then(refresh);
      window.addEventListener("load", refresh);
      return () => {
        cleanup();
        gsap.ticker.remove(tick);
        lenis.destroy();
        document.removeEventListener("transitionend", afterFold);
        document.removeEventListener("toggle", refresh, true);
        window.removeEventListener("load", refresh);
      };
    });
  }
  motion();
  window.addEventListener("pagehide", () => {
    stop();
    media.revert();
  });
  window.addEventListener("pageshow", (e) => {
    if (e.persisted) motion();
  });
}
