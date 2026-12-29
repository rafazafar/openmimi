import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { SplitText } from "gsap/SplitText";

gsap.registerPlugin(SplitText, ScrollTrigger);

const enter = (trigger) => ({ trigger, start: "top 91%", once: true });
const ease = "power3.out";

function opening(signal) {
  const hero = document.querySelector(".hero");
  const wave = hero.querySelector(".wave");
  const bars = [...wave.children];
  gsap
    .timeline({ defaults: { ease, duration: 0.9 } })
    .from(".landscape", { scale: 1.09, duration: 2.1, ease: "power2.out" })
    .from(".intro h1 span", { opacity: 0.5, y: 24, rotationX: -25, transformPerspective: 700 }, 0)
    .fromTo(
      ".intro em",
      { maskPosition: "100% 0", y: 12 },
      { maskPosition: "0% 0", y: 0, duration: 1.3, ease: "power2.inOut" },
      0.04,
    )
    .from(".intro p,.actions", { y: 18, opacity: 0.6, stagger: 0.1 }, 0.22)
    .from(".player", { y: 38, scale: 0.95, opacity: 0.5 }, 0.27)
    .from(
      bars,
      { scaleY: 0.08, stagger: 0.009, duration: 0.65, ease: "back.out(2.3)", clearProps: "transform" },
      0.32,
    );

  // Move the horizon more slowly than the copy as the reader leaves the scene.
  gsap.to(".scene", {
    yPercent: 16,
    ease: "none",
    scrollTrigger: { trigger: hero, start: "top top", end: "bottom top", scrub: true },
  });

  // A single gust over the grass, with no perpetual ambient animation.
  const dust = document.createElement("div");
  dust.className = "sunlight";
  dust.setAttribute("aria-hidden", "true");
  hero.prepend(dust);
  for (let n = 0; n < 30; n++) dust.append(document.createElement("i"));
  gsap.set(dust.children, { left: "random(0,98)%", top: "random(67,98)%", scale: "random(0.35,1.1)" });
  gsap.to(dust.children, {
    x: "random(30,126)",
    y: "random(-150,-42)",
    duration: 3,
    stagger: 0.045,
    ease: "sine.out",
    keyframes: { opacity: [0, 0.82, 0.5, 0] },
    onComplete: () => dust.remove(),
  });

  const pan = gsap.quickTo(".scene", "x", { duration: 1.1, ease });
  function reset() {
    pan(0);
  }
  hero.addEventListener(
    "pointermove",
    (e) => {
      if (e.pointerType === "mouse") pan((e.clientX / innerWidth - 0.5) * -22);
    },
    { signal },
  );
  hero.addEventListener("pointerleave", reset, { signal });
  window.addEventListener("blur", reset, { signal });

  let last = -1;
  wave.addEventListener(
    "pointermove",
    (e) => {
      const rect = wave.getBoundingClientRect();
      const index = Math.floor(((e.clientX - rect.left) / rect.width) * bars.length);
      if (index === last || e.pointerType !== "mouse") return;
      last = index;
      for (const bar of bars.slice(Math.max(index - 2, 0), index + 3)) {
        if (!bar.getAnimations().length)
          bar.animate([{ scale: "1 1" }, { scale: "1 1.48" }, { scale: "1 1" }], {
            duration: 370,
            easing: "ease-out",
          });
      }
    },
    { signal },
  );
  return () => {
    dust.remove();
    for (const bar of bars) for (const animation of bar.getAnimations()) animation.cancel();
  };
}

function citations(signal) {
  const panel = document.querySelector(".proof");
  const path = panel.querySelector("path");
  const dot = panel.querySelector("circle");
  const narrow = matchMedia("(max-width:760px)");
  let draw, flash;
  function connect(animate = false) {
    const note = panel.querySelector("[aria-current]");
    const line = panel.querySelector(".on");
    draw?.kill();
    if (!note || !line || narrow.matches) {
      path.removeAttribute("d");
      dot.style.opacity = 0;
      return;
    }
    const box = panel.getBoundingClientRect();
    const from = note.getBoundingClientRect(),
      to = line.getBoundingClientRect();
    const x = from.right - box.left,
      y = from.top + from.height / 2 - box.top;
    const end = to.left - box.left,
      bottom = to.top + to.height / 2 - box.top;
    const bend = (end - x) * 0.64;
    path.setAttribute("d", `M${x},${y} C${x + bend},${y} ${end - bend},${bottom} ${end},${bottom}`);
    dot.setAttribute("cx", end);
    dot.setAttribute("cy", bottom);
    if (!animate) {
      path.style.strokeDashoffset = 0;
      dot.style.opacity = 1;
      return;
    }
    draw = gsap
      .timeline()
      .fromTo(path, { strokeDashoffset: 1 }, { strokeDashoffset: 0, duration: 0.46, ease: "power2.inOut" })
      .fromTo(dot, { opacity: 0 }, { opacity: 1, duration: 0.14 }, 0.34);
  }
  panel.addEventListener(
    "citation",
    (e) => {
      connect(true);
      const line = e.target;
      flash?.cancel();
      flash = line.animate([{ backgroundColor: "#a6d6ff" }, { backgroundColor: "#e2efff" }], {
        duration: 650,
        delay: narrow.matches ? 0 : 330,
        easing: "ease-out",
      });
    },
    { signal },
  );
  const observer = new ResizeObserver(() => connect());
  observer.observe(panel);
  for (const row of panel.querySelectorAll(".line,.cite")) observer.observe(row);
  ScrollTrigger.create({ ...enter(panel), onEnter: () => connect(true) });
  return () => {
    observer.disconnect();
    flash?.cancel();
    draw?.kill();
    path.removeAttribute("d");
    dot.style.opacity = 0;
  };
}

function sections() {
  for (const heading of document.querySelectorAll("main h2")) {
    // Split only at word boundaries. Preserve the native line breaks for CJK.
    const words =
      document.documentElement.lang === "en"
        ? SplitText.create(heading, { type: "words", tag: "span", aria: "auto" }).words
        : heading;
    gsap.from(words, {
      y: 22,
      opacity: 0.35,
      duration: 0.75,
      stagger: 0.055,
      ease,
      scrollTrigger: enter(heading),
    });
  }
  gsap.from(".screen img", {
    transformPerspective: 1300,
    rotationX: 9,
    scale: 0.91,
    transformOrigin: "50% 0%",
    ease: "none",
    scrollTrigger: { trigger: ".screen", start: "top 95%", end: "top 30%", scrub: 0.45 },
  });
  gsap.from(".phone img", {
    yPercent: 20,
    rotation: 4,
    ease: "none",
    scrollTrigger: { trigger: ".phone", start: "top 95%", end: "top 25%", scrub: 0.45 },
  });
  gsap.from(".recorders img", {
    scale: 1.17,
    xPercent: -4,
    duration: 1.45,
    ease,
    scrollTrigger: enter(".recorders figure"),
  });
  for (const target of document.querySelectorAll(".night img,.share img,.rules img")) {
    gsap.from(target, { y: 40, scale: 0.96, opacity: 0.45, duration: 1, ease, scrollTrigger: enter(target) });
  }
  for (const group of document.querySelectorAll(".providers,.steps,.pair")) {
    gsap.from(group.children, {
      y: 18,
      opacity: 0.4,
      stagger: 0.085,
      duration: 0.7,
      ease,
      scrollTrigger: enter(group),
    });
  }
}

function storage(signal) {
  const field = document.querySelector(".archive fieldset");
  const active = () => (field.querySelector("#video").checked ? ".video" : ".audio");
  let last = active();
  let fill;
  function sweep(initial) {
    const next = active();
    const bar = field.querySelector(next + " .scale i");
    const previous = field.querySelector(last + " .scale");
    // Keep the current fill if the visitor changes format during the sweep.
    const start = initial
      ? "0%"
      : previous.firstElementChild.style.width || previous.style.getPropertyValue("--share");
    fill?.kill();
    fill = gsap.fromTo(
      bar,
      { width: start },
      {
        width: bar.parentElement.style.getPropertyValue("--share"),
        duration: 0.85,
        ease,
        clearProps: "width",
      },
    );
    last = next;
  }
  field.addEventListener("change", () => sweep(false), { signal });
  ScrollTrigger.create({ ...enter(field), onEnter: () => sweep(true) });
  return () => {
    fill?.kill();
    for (const bar of field.querySelectorAll(".scale i")) bar.style.removeProperty("width");
  };
}

export function animateHome() {
  const controller = new AbortController();
  const cleanup = [opening, citations, storage].map((setup) => setup(controller.signal));
  sections();
  return () => {
    controller.abort();
    for (const dispose of cleanup) dispose();
  };
}
