import styles from "./woolly.css";

const copy = {
  en: {
    catch: "Catch the wool pompom",
    again: "Catch the pompom again",
    pull: "Tap or pull the pompom to catch the sheep",
    charge: "Press repeatedly or hold to make fireworks",
    hint: "Tap or hold",
    replay: "Play with the sheep again",
    greeting: "Happy New Year!",
    announcement: "Happy New Year 2027!",
  },
  ja: {
    catch: "毛糸のポンポンをつかまえる",
    again: "もう一度ポンポンをつかまえる",
    pull: "ポンポンをタップするか引っぱると、ひつじが出てくるよ",
    charge: "何度か押すか、押し続けて花火を上げよう",
    hint: "タップか長押し",
    replay: "ひつじともう一度遊ぶ",
    greeting: "あけましておめでとう！",
    announcement: "2027年、あけましておめでとう！",
  },
  "zh-Hans": {
    catch: "抓住毛线球",
    again: "再抓一次毛线球",
    pull: "轻点或拉动毛线球，抓住小羊",
    charge: "连续轻点或长按，放烟花",
    hint: "轻点或长按",
    replay: "再和小羊玩一次",
    greeting: "新年快乐！",
    announcement: "2027 年新年快乐！",
  },
};

export function mount() {
  const lang = document.documentElement.lang;
  const labels = lang === "ja" || lang === "zh-Hans" ? copy[lang] : copy.en;
  const key = "openmimi:woolly:2027";
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const header = document.querySelector("header")!;
  const replayButton = document.createElement("button");
  replayButton.id = "woolly-replay";
  replayButton.type = "button";
  replayButton.hidden = true;
  replayButton.ariaLabel = labels.replay;
  header.querySelector(".language")!.before(replayButton);
  const { greeting } = labels;
  const host = document.createElement("div");
  host.lang = lang;
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = `<style>${styles}</style><div id="skyline" aria-hidden="true"></div>
<div id="scene" aria-hidden="true"></div><button type="button" id="toy" hidden></button><div role="status" id="status"></div>`;
  document.body.appendChild(host);
  const placeTail = () => {
    const menu = header.querySelector<HTMLElement>(".mobile");
    const edge = menu?.offsetWidth ? menu : header.querySelector<HTMLElement>(".git");
    const anchor = edge?.offsetWidth
      ? edge.getBoundingClientRect().left - 8
      : header.getBoundingClientRect().right - 30;
    host.style.setProperty("--anchor", anchor + "px");
    host.style.setProperty("--rest", header.offsetHeight + "px");
  };
  placeTail();
  const observer = new ResizeObserver(placeTail);
  observer.observe(header);
  window.addEventListener("resize", placeTail, { signal });
  const toy = root.querySelector<HTMLButtonElement>("#toy")!;
  const scene = root.querySelector<HTMLElement>("#scene")!;
  const live = root.querySelector<HTMLElement>("#status")!;
  toy.lang = live.lang = lang;
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  const ink = "#171933",
    cream = "#fff6da",
    dark = "#454158",
    coral = "#ff533c",
    gold = "#ffbb12";
  const svg = (box: string, body: string, attrs = "") =>
    `<svg viewBox="${box}" fill="${cream}" stroke="${ink}" stroke-linejoin="round" stroke-linecap="round" stroke-width="5" aria-hidden="true" ${attrs}>${body}</svg>`;
  const path = (d: string, fill = cream, attrs = "") => `<path d="${d}" fill="${fill}" ${attrs}/>`;
  const pair = (body: string, x = 240) => body + `<g transform="translate(${x} 0) scale(-1 1)">${body}</g>`;
  const wool =
    "M120 22 Q146 4 160 29 Q189 22 192 49 Q219 49 215 80 Q240 92 224 114 Q239 139 214 150 Q218 176 192 177 Q187 202 161 195 Q142 218 121 201 Q99 218 81 197 Q51 204 48 179 Q20 179 25 154 Q1 145 15 120 Q-1 100 24 81 Q16 57 46 51 Q48 26 76 31 Q94 5 120 22Z";
  const fringe =
    "M43 61 Q34 39 56 34 Q58 13 81 19 Q92 -1 111 11 Q129 -3 142 13 Q162 4 170 25 Q193 22 194 43 Q211 57 193 68 Q179 75 164 60 Q149 73 135 60 Q114 80 96 60 Q78 73 69 59 Q54 72 43 61Z";
  function sheep(face: string) {
    const happy = face === "joy",
      tight = face === "squeeze";
    const eyes = happy
      ? path("M80 83 Q88 65 97 83", "none")
      : tight
        ? path("M79 75 L98 84 L79 89", "none", 'stroke="white"')
        : '<circle cx="88" cy="82" r="15" fill="white"/><circle cx="88" cy="82" r="9" stroke="none" fill="#171933"/>';
    const mouth = happy
      ? path("M110 91 Q120 94 131 91 Q130 119 120 115 Q111 113 110 91", "#ff7660", 'stroke-width="3"')
      : tight
        ? path("M108 94 Q113 104 120 96 Q127 104 132 94", "none", 'stroke="white" stroke-width="4"')
        : '<ellipse cx="120" cy="103" rx="9" ry="13" stroke-width="3" fill="#ff9e89"/>';
    return `<g class="sticker">
    ${pair(path("M65 176 C34 222 83 230 88 186Z", dark))}
    ${path(wool)}
    ${path("M28 142 Q40 153 51 147 Q46 177 79 169 Q89 193 113 185 Q141 203 157 180 Q190 188 190 162 Q207 162 210 147 Q213 174 187 173 Q180 197 160 189 Q144 211 121 195 Q99 212 82 190 Q54 197 53 173 Q27 174 28 142", "#ffe2a7", 'stroke="none"')}
    ${pair(path("M68 105 Q69 137 120 143 L120 149 Q63 139 68 105", "#e73015", 'stroke="#9f1b0e" stroke-width="2"'))}
    ${pair(path("M64 51 C-7 19 -12 100 42 81 L70 59Z", dark) + path("M14 65 Q33 76 57 53 Q26 95 14 65", "#302c45", 'stroke="none"'))}
    ${path("M65 46 Q33 89 53 108 C76 133 168 133 188 105 Q202 86 172 45Z", happy ? "#fff8ea" : dark)}
    ${pair(eyes + '<ellipse cx="67" cy="103" rx="14" ry="9" fill="#ff9e91" stroke="none"/>')}
    ${mouth}${path(fringe)}
    ${pair(path(happy ? "M50 121 C24 93 14 133 44 140 Q62 140 50 121Z" : "M62 135 C45 121 26 150 48 155 Q69 155 62 135Z", dark))}
    <g stroke="#981a0d" stroke-width="2.4" fill="#ef3616">
    ${pair('<path d="M119 145 C79 129 84 179 112 155 L103 171 Q93 174 96 184 L109 186 Q114 180 108 172 L121 150Z"/><path fill="#fff4cf" d="M113 148 Q94 141 98 155 Q103 158 113 148"/>')}
    <circle cx="120" cy="148" r="7"/></g></g>`;
  }
  const pom = svg(
    "0 0 60 60",
    `<g class="sticker" transform="translate(3 5) scale(.225)">${path(wool, cream, 'stroke-width="17"')}</g>`,
  );
  const peek = svg(
    "0 0 240 118",
    `<g transform="translate(0 119) scale(1 -1)" class="sticker">
  ${path("M45 105 Q42 7 120 20 Q200 7 195 105Z")}
  ${pair(path("M57 52 C-12 28 -2 109 57 68Z", dark) + path("M76 74 L95 84 L78 87", "none", 'stroke-width="8"') + '<ellipse cx="62" cy="93" rx="12" ry="7" fill="#ff927f" stroke="none"/><ellipse cx="65" cy="105" rx="18" ry="11" fill="#575267"/>')}
  ${path(fringe)}${path("M113 94 Q122 101 129 91", "none", 'stroke-width="4"')}</g>`,
    'id="peek"',
  );
  const star = path(
    "M0 -16 Q3 -3 12 0 Q3 3 0 16 Q-3 3 -12 0 Q-3 -3 0 -16",
    "#fff78c",
    'stroke="#ff9900" stroke-width="3"',
  );
  function sparks(n: number) {
    return Array.from(
      { length: n },
      (_, i) => `<g transform="rotate(${i * 137} 250 250) translate(250 ${90 - (i % 3) * 14})">${star}</g>`,
    ).join("");
  }
  function burst() {
    return Array.from({ length: 16 }, (_, i) => {
      const color = [gold, "#ff8b00", coral, gold][i % 4];
      const curl =
        i % 2
          ? "M0 -97 Q-26 -170 0 -187 C23 -209 50 -169 26 -154 Q32 -134 12 -137 Q4 -135 0 -153Z"
          : "M0 -92 C-62 -161 -49 -231 2 -230 C59 -230 51 -157 12 -171 Q-9 -182 6 -198 Q-16 -184 2 -162 Q-19 -163 0 -92Z";
      return `<g transform="rotate(${i * 22.5})">${path(curl, i % 4 === 2 ? "#ff9982" : cream, `stroke="${color}"`)}
    ${path("M-31 -122 Q-82 -191 -61 -198 Q-51 -203 -31 -122", color, 'stroke="none"')}
    <g transform="translate(48 -198) scale(.7)">${star}</g></g>`;
    }).join("");
  }
  function sunrise() {
    const rays = Array.from(
      { length: 17 },
      (_, i) =>
        `<path transform="rotate(${i * 11 - 88} 250 324)" d="M245 173 L241 121 Q250 113 259 121 L255 173Z" fill="${gold}" stroke="white" stroke-width="3"/>`,
    ).join("");
    const flowers = [0, 1, 2, 3, 4]
      .map(
        (i) =>
          `<ellipse transform="rotate(${72 * i})" cy="-10" rx="10" ry="12" fill="#ff7c6a" stroke="#ea3624" stroke-width="3"/>`,
      )
      .join("");
    return `<g><clipPath id="sky"><rect width="500" height="445"/></clipPath><g clip-path="url(#sky)"><g id="sun">${rays}<circle cx="250" cy="324" r="144" fill="${coral}" stroke="white"/></g></g>
  ${pair(path("M15 339 H101 C63 301 158 302 142 332 H185 Q204 345 184 350 H95 Q98 371 67 371 H27 Q3 367 27 357 H60 H15 Q0 347 15 339Z", cream, 'stroke="#ffb32a" stroke-width="4"'), 500)}
  ${path("M32 457 Q126 391 199 321 Q206 315 218 315 H282 Q294 315 301 321 Q374 391 468 457Z", "#5077d0", 'stroke="#3152a7"')}
  ${path("M116 393 L203 319 H297 L384 393 L323 367 L340 400 L275 363 L283 388 L251 365 L216 410 L221 365 L159 402 L180 370Z", "#fffdfa", 'stroke="none"')}
  ${pair(
    `<path d="M13 461 Q47 405 105 426 M58 430 L66 384" stroke="#512c32" stroke-width="10" fill="none"/>
  <g transform="translate(65 389)">${flowers}<circle r="6" fill="${gold}" stroke="white" stroke-width="2"/></g>
  <g transform="translate(110 428) scale(1.15)">${flowers}<circle r="6" fill="${gold}" stroke="white" stroke-width="2"/></g>
  <g transform="translate(42 237)">${star}</g><g transform="translate(86 210) scale(.68)">${star}</g>`,
    500,
  )}
  <g id="greeting" lang="${lang}" text-anchor="middle" stroke="none" font-family="Zen Maru Gothic, Hiragino Maru Gothic ProN, system-ui, sans-serif" font-weight="800">
    <defs>
      <linearGradient id="bullion" x2="0" y2="1">
        <stop stop-color="#fff4aa"/><stop offset=".29" stop-color="#ffb314"/>
        <stop offset=".44" stop-color="#fff99c"/><stop offset=".48" stop-color="#fffde4"/>
        <stop offset=".51" stop-color="#ffcf32"/><stop offset=".8" stop-color="#ff9400"/>
        <stop offset="1" stop-color="#ffe65a"/>
      </linearGradient>
      <path id="arc" d="M19 207 Q250 109 481 207"/>
      <text id="year" x="253" y="97" font-family="system-ui" font-size="114" font-weight="1000" letter-spacing="6">2027</text>
    </defs>
    <use href="#year" y="3" stroke="white" stroke-width="21"/>
    <use href="#year" y="4" stroke="${ink}" stroke-width="12" fill="${ink}"/>
    <use href="#year" stroke="${ink}" stroke-width="11"/>
    <use href="#year" stroke="#fff2a0" stroke-width="3" fill="url(#bullion)" paint-order="stroke"/>
    <g transform="translate(87 26)"><g id="glint">${star}</g></g>
    <g transform="translate(430 81) scale(.8)">${star}</g>
    <path d="M46 181 Q250 104 454 181" fill="none" stroke="white" stroke-width="76"/>
    <path d="M46 181 Q250 104 454 181" fill="none" stroke="#e53624" stroke-width="65"/>
    <text fill="white" font-size="${lang !== "en" ? 36 : 45}" letter-spacing="1"><textPath href="#arc" startOffset="${lang !== "en" ? "51.5%" : "50%"}">${greeting}</textPath></text>
  </g></g>`;
  }
  let phase = 0,
    charge = 0,
    idle: number | undefined,
    timer: number | undefined,
    hold: number | undefined;
  let pointer: { id: number; y: number; phase: number } | null = null;
  let animations: Animation[] = [];
  let dodgeAnimation: Animation | null = null;
  function animate(
    el: Element,
    frames: Keyframe[],
    duration: number,
    options: KeyframeAnimationOptions = {},
  ) {
    if (motion.matches) return;
    animations.push(el.animate(frames, { duration, easing: "ease-out", ...options }));
  }
  function stopHold() {
    clearInterval(hold);
    pointer = null;
  }
  function start(enter = false) {
    replayButton.hidden = true;
    wash.remove();
    sky.replaceChildren();
    dodgeAnimation?.cancel();
    dodgeAnimation = null;
    delete toy.dataset.dodging;
    clearTimeout(idle);
    clearTimeout(timer);
    stopHold();
    animations.forEach((a) => a.cancel());
    animations = [];
    phase = charge = 0;
    scene.replaceChildren();
    toy.className = "lure";
    toy.innerHTML = '<span class="rope"></span>' + pom;
    toy.ariaLabel = labels.catch;
    live.textContent = "";
    if (enter && !motion.matches) {
      // Install the first pose before revealing the button. The normal dodge
      // handler can interrupt this descent at the current visible height.
      toy.dataset.dodging = "down";
      const arrival = toy.animate(
        [
          { transform: "translateY(calc(-1 * var(--rest) - 76px))", easing: "cubic-bezier(.32,.04,.42,1)" },
          { transform: "translateY(7px)", offset: 0.68, easing: "ease-out" },
          { transform: "translateY(-2px)", offset: 0.86, easing: "ease-in-out" },
          { transform: "translateY(0)" },
        ],
        { delay: 60, duration: 820, fill: "backwards" },
      );
      dodgeAnimation = arrival;
      arrival.onfinish = () => {
        if (dodgeAnimation !== arrival) return;
        dodgeAnimation = null;
        delete toy.dataset.dodging;
      };
    }
    toy.hidden = false;
  }
  function canPlay() {
    if (!dodgeAnimation) return true;
    return toy.dataset.dodging === "down" && toy.getBoundingClientRect().bottom > 5;
  }
  async function dodge() {
    const reduced = motion.matches;
    const current = toy.getBoundingClientRect().top;
    dodgeAnimation?.cancel();
    toy.dataset.dodging = "up";
    phase++;
    clearTimeout(idle);
    idle = window.setTimeout(start, 15000);
    clearTimeout(timer);
    scene.innerHTML = phase === 3 ? "" : peek;
    if (phase < 3) {
      animate(
        scene.firstElementChild!,
        [
          { transform: "translateY(-110%)" },
          { transform: "none", offset: 0.22 },
          { transform: "none", offset: 0.8 },
          { transform: "translateY(-110%)" },
        ],
        1450,
      );
      timer = window.setTimeout(() => scene.replaceChildren(), 1450);
    }
    const move = (y: number): Keyframe => ({ transform: "translateY(" + y + "px)" });
    try {
      // Start from the visible position, even if the last descent was interrupted.
      const hidden = move(-toy.offsetTop - 80);
      dodgeAnimation = toy.animate(
        reduced
          ? [{ opacity: 0 }, { opacity: 0 }]
          : [
              { ...move(current - toy.offsetTop), easing: "cubic-bezier(.3,0,.55,1)" },
              { ...hidden, offset: 0.52 },
              hidden,
            ],
        { duration: reduced ? 90 : 265, fill: "forwards" },
      );
      await dodgeAnimation.finished;
      dodgeAnimation.cancel();
      if (phase === 3) {
        toy.className = "caught";
        toy.ariaLabel = labels.charge;
        toy.innerHTML = '<span class="rope"></span>' + svg("0 0 240 220", sheep("oh"));
      } else {
        toy.className = "lure " + (phase === 1 ? "one" : "two");
        toy.ariaLabel = phase === 1 ? labels.again : labels.pull;
      }
      toy.dataset.dodging = "down";
      const above = move(-toy.offsetTop - toy.offsetHeight - 15);
      // The opening pose counts as appearance one. Only the second return teases.
      const tease = phase === 2;
      const pauseEnd = 750;
      const duration = 1150 + (tease ? pauseEnd : 0);
      const falseStop = (ms: number, x: number) => ({
        transform: `translate(${x}px, ${12 - toy.offsetTop}px)`,
        offset: ms / duration,
        easing: "ease-in-out",
      });
      const descent: Keyframe[] = tease
        ? [
            { ...above, easing: "ease-out" },
            falseStop(150, 0),
            falseStop(263, -5),
            falseStop(394, 5),
            falseStop(517, -3),
            falseStop(630, 0),
            falseStop(pauseEnd, 0),
          ]
        : [above];
      descent.at(-1)!.easing = "cubic-bezier(.25,.48,.42,1)";
      dodgeAnimation = toy.animate(
        reduced
          ? [{ opacity: 0 }, { opacity: 1 }]
          : [
              ...descent,
              { ...move(9), offset: 1 - 253 / duration, easing: "ease-out" },
              { ...move(-3), offset: 1 - 104 / duration, easing: "ease-in-out" },
              move(0),
            ],
        { duration: reduced ? 70 : duration, fill: "backwards" },
      );
      await dodgeAnimation.finished;
      dodgeAnimation = null;
      delete toy.dataset.dodging;
      if (phase === 3 && !charge) {
        scene.innerHTML = `<span id="hint">${labels.hint}</span>`;
        timer = window.setTimeout(() => scene.replaceChildren(), 2500);
      }
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError")) throw error;
    }
  }
  function chargeUp() {
    if (phase !== 3) return;
    clearTimeout(timer);
    clearTimeout(idle);
    idle = window.setTimeout(start, 15000);
    if (++charge >= 8) return celebrate();
    toy.lastElementChild!.innerHTML = sheep("squeeze");
    scene.innerHTML = svg("0 0 500 500", sparks(charge * 2));
    const d = charge * 1.3;
    animate(
      toy.lastElementChild!,
      [-1, 1, -1, 1, 0].map((k) => ({
        transform: `translateX(${d * k}px) rotate(${k * d}deg) scale(${1 + d * 0.018},${1 + d * 0.01})`,
      })),
      350,
    );
    timer = window.setTimeout(() => {
      charge = 0;
      scene.replaceChildren();
      toy.lastElementChild!.innerHTML = sheep("oh");
    }, 950);
  }
  // Each shell travels behind the central sticker, then opens in the free margin.
  const sky = root.querySelector<HTMLElement>("#skyline")!;
  const wash = document.createElement("div");
  wash.id = "wash";
  wash.setAttribute("aria-hidden", "true");
  function sideBursts() {
    if (motion.matches) return 0;
    const size = scene.offsetWidth;
    const side = (innerWidth - size) / 2;
    const above = (innerHeight - size) / 2;
    const wide = side >= 125;
    const radius = wide
      ? Math.min(145, side * 0.36, innerHeight * 0.15)
      : Math.min(51, (above - 60) * 0.44, innerWidth * 0.14);
    if (radius < 15) return 0;
    const corner = 60 + radius - innerHeight / 2;
    // x and y are distances from the centre, in CSS pixels.
    type Shell = [number, number, number, number, string];
    const first: Shell[] = wide
      ? [
          [-size / 2 - side * 0.49, -innerHeight * 0.19, 120, 1, gold],
          [size / 2 + side * 0.51, -innerHeight * 0.13, 310, 0.95, coral],
          [-size / 2 - side * 0.63, innerHeight * 0.17, 620, 0.73, coral],
          [size / 2 + side * 0.38, innerHeight * 0.21, 830, 0.8, gold],
        ]
      : [
          [-innerWidth * 0.31, corner, 160, 1, gold],
          [innerWidth * 0.3, corner + 6, 425, 0.94, coral],
        ];
    const second: Shell[] = wide
      ? [
          [-size / 2 - side * 0.61, -innerHeight * 0.12, 1480, 0.85, coral],
          [size / 2 + side * 0.4, -innerHeight * 0.22, 1770, 1, gold],
          [size / 2 + side * 0.61, innerHeight * 0.12, 2100, 0.8, coral],
          [-size / 2 - side * 0.38, innerHeight * 0.22, 2460, 0.92, gold],
        ]
      : [
          [-innerWidth * 0.25, corner + 5, 1300, 0.9, coral],
          [innerWidth * 0.28, corner, 1890, 1, gold],
        ];
    let lastSpark = 0;
    for (const entry of [...first, ...second]) {
      const [x, y, originalDelay, scale, color] = entry;
      const encore = second.includes(entry);
      const count = wide ? 14 : 10;
      const petals = Array.from({ length: count }, (_, i) => {
        const short = i % 2;
        const fill = short ? (color === gold ? "#ff8c16" : "#ff9874") : color;
        return `<g transform="rotate(${(i * 360) / count})">
        ${path(short ? "M0 -21 Q-17 -66 0 -63 Q13 -60 0 -21Z" : "M0 -25 C-9 -54 -16 -91 0 -92 Q16 -90 0 -25Z", fill, 'stroke="white" stroke-width="3"')}
        ${short ? '<circle cy="-79" r="5" fill="' + fill + '" stroke="white" stroke-width="2"/>' : ""}
      </g>`;
      }).join("");
      sky.insertAdjacentHTML(
        "beforeend",
        svg(
          "-110 -110 220 220",
          `<g>${petals}</g><g>${star}</g>`,
          `style="--diameter:${2 * radius * scale}px"`,
        ),
      );
      const shell = sky.lastElementChild!;
      const bloom = shell.children[0]!,
        spark = shell.children[1]!;
      if (wide)
        bloom.insertAdjacentHTML(
          "beforeend",
          `<g transform="translate(-73 -66) scale(.72)">${star}</g><g transform="translate(82 44) scale(.58)">${star}</g>`,
        );
      // Launch earlier where possible. The first glint starts at the explosion.
      const flight = wide ? 667 : 567;
      const delay = Math.max(0, originalDelay + (wide ? 480 : 360) - flight);
      const life = encore ? 2860 : wide ? 1630 : 1440;
      const finish = delay + flight + life;
      lastSpark = Math.max(lastSpark, finish + (encore ? 800 : 0));
      // One smooth arc, with a gentle slowdown as the glint reaches the rim.
      const arc = Array.from({ length: 25 }, (_, i) => {
        const t = i / 24;
        const bend = 4 * t * (1 - t);
        const left = x * (wide ? t : t - 0.12 * bend);
        const top = y * t - (wide ? 36 : 8) * bend;
        return { transform: `translate(${left}px,${top}px)`, opacity: Math.min(1, t * 3) };
      });
      shell.animate(arc, { delay, duration: flight, fill: "both", easing: "cubic-bezier(.32,.31,.67,.97)" });
      // Keep growth independent of opacity so fading in doesn't restart the easing.
      const easeOut = "cubic-bezier(.2,.62,.45,1)";
      spark.animate(
        [
          { transform: "scale(.025)", opacity: 0, easing: easeOut },
          { opacity: 1, offset: 60 / (flight + 260) },
          { transform: "scale(1.65)", opacity: 1, offset: flight / (flight + 260), easing: "ease-out" },
          { transform: "scale(0)", opacity: 0 },
        ],
        { delay, duration: flight + 260, fill: "both" },
      );
      const spread = bloom.animate(
        [
          { transform: "scale(.015)", opacity: 0, easing: easeOut },
          { opacity: 1, offset: 0.08 },
          { transform: "scale(1)", opacity: 1, offset: 0.63 },
          { transform: "translateY(10px) scale(1.08)", opacity: 0 },
        ],
        { delay: delay + flight, duration: life, easing: "linear", fill: "both" },
      );
      if (!encore) {
        spread.onfinish = () => shell.remove();
        continue;
      }
      // Small sparks stay in the margins after the petals dissolve.
      const trails = Array.from(
        { length: wide ? 8 : 5 },
        (_, i) =>
          `<g transform="rotate(${i * 137}) translate(0 ${i % 2 ? 64 : 90}) scale(${i % 2 ? 0.57 : 0.78})">${star}</g>`,
      ).join("");
      shell.insertAdjacentHTML("beforeend", `<g>${trails}</g>`);
      const twinkle = shell.lastElementChild!.animate(
        [
          { opacity: 0, transform: "scale(.02)", easing: easeOut },
          { opacity: 1, offset: 0.075 },
          { opacity: 0.72, transform: "translateY(6px) scale(1)", offset: 0.55 },
          { opacity: 1, transform: "translateY(10px) scale(1.04)", offset: 0.7 },
          { opacity: 0, transform: "translateY(18px) scale(1.07)" },
        ],
        { delay: finish - 1580, duration: 2380, fill: "both" },
      );
      twinkle.onfinish = () => shell.remove();
    }
    return lastSpark;
  }
  function celebrate() {
    phase = 4;
    root.insertBefore(wash, sky);
    clearTimeout(idle);
    stopHold();
    toy.hidden = true;
    try {
      localStorage.setItem(key, "done");
    } catch {}
    scene.innerHTML = svg(
      "0 0 500 500",
      `<g id="dawn">${sunrise()}</g><g transform="translate(250 250)"><g id="pop">${burst()}</g></g>
  <g id="jump"><g transform="translate(-120 -110)">${sheep("joy")}</g></g>`,
    );
    const dawn = scene.querySelector<SVGElement>("#dawn")!,
      pop = scene.querySelector<SVGElement>("#pop")!,
      jump = scene.querySelector<SVGElement>("#jump")!;
    const landed = "translate(250px, 265px) scale(.48)";
    jump.style.transform = landed;
    animate(
      scene.querySelector<SVGElement>("#glint")!,
      [{ transform: "scale(1)" }, { transform: "scale(1.45)" }, { transform: "scale(1)" }],
      540,
      { delay: 1650 },
    );
    let fadeAt = 4650;
    if (motion.matches) {
      pop.remove();
    } else {
      fadeAt = Math.max(fadeAt, sideBursts() + 250);
      animate(
        pop,
        [
          { transform: "scale(.015)" },
          { transform: "scale(1)", offset: 0.46 },
          { transform: "scale(1.06)", opacity: 1, offset: 0.7 },
          { transform: "scale(1.14)", opacity: 0 },
        ],
        1150,
        { fill: "forwards" },
      );
      animate(scene.querySelector<SVGElement>("#greeting")!, [{ opacity: 0 }, { opacity: 1 }], 250, {
        delay: 1270,
        fill: "backwards",
      });
      animate(wash, [{ opacity: 0 }, { opacity: 1 }], 650, { fill: "backwards" });
      animate(dawn, [{ opacity: 0 }, { opacity: 1 }], 450, { delay: 800, fill: "backwards" });
      animate(
        scene.querySelector<SVGElement>("#sun")!,
        [{ transform: "translateY(84px)" }, { transform: "none" }],
        700,
        { delay: 800, fill: "backwards" },
      );
      animate(
        jump,
        [
          { transform: "translate(250px,250px)" },
          { transform: "translate(250px,205px) rotate(-12deg) scale(.88)", offset: 0.42 },
          { transform: "translate(250px,130px) rotate(9deg) scale(.6)", offset: 0.65 },
          { transform: "translate(250px,278px) scale(.55,.36)", offset: 0.84 },
          { transform: "translate(250px,250px) scale(.48)", offset: 0.92 },
          { transform: landed },
        ],
        1550,
        { easing: "ease-in-out" },
      );
      for (const layer of [wash, scene])
        animate(layer, [{ opacity: 1 }, { opacity: 0 }], 600, { delay: fadeAt, fill: "forwards" });
    }
    live.textContent = labels.announcement;
    timer = window.setTimeout(() => {
      wash.remove();
      scene.replaceChildren();
      replayButton.hidden = false;
    }, fadeAt + 600);
  }
  function activate() {
    if (!canPlay()) return;
    if (phase < 3) dodge();
    else if (phase === 3) chargeUp();
  }
  function beginHold() {
    chargeUp();
    if (phase === 3) hold = window.setInterval(chargeUp, 180);
  }
  toy.onpointerdown = (e) => {
    if (!canPlay() || !e.isPrimary || e.button !== 0) return;
    pointer = { id: e.pointerId, y: e.clientY, phase };
    toy.setPointerCapture(e.pointerId);
    if (phase === 3) beginHold();
  };
  toy.onpointermove = (e) => {
    if (pointer?.id === e.pointerId && pointer.phase === 2 && phase === 2 && e.clientY - pointer.y > 24)
      activate();
  };
  toy.onpointerup = (e) => {
    if (pointer?.id !== e.pointerId) return;
    if (pointer.phase === phase && phase < 3) activate();
    stopHold();
  };
  toy.onpointercancel = toy.onlostpointercapture = stopHold;
  window.addEventListener("blur", stopHold, { signal });
  toy.onkeydown = (e) => {
    if (!["Enter", " "].includes(e.key)) return;
    e.preventDefault();
    if (!e.repeat && canPlay()) phase === 3 ? beginHold() : activate();
  };
  toy.onkeyup = (e) => {
    if (["Enter", " "].includes(e.key)) {
      e.preventDefault();
      stopHold();
    }
  };
  toy.onblur = stopHold;
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.key === "Escape" && !toy.hidden) start();
    },
    { signal },
  );
  toy.onclick = (e) => {
    if (e.detail === 0) activate();
  };
  replayButton.innerHTML = svg("0 0 240 220", sheep("joy"));
  replayButton.onclick = () => {
    // Keep the completion record if the visitor leaves during a replay.
    start(true);
    toy.focus({ preventScroll: true });
  };
  let done = false;
  try {
    done = localStorage.getItem(key) === "done";
  } catch {}
  if (done) replayButton.hidden = false;
  else start(true);
  return () => {
    lifetime.abort();
    observer.disconnect();
    clearTimeout(idle);
    clearTimeout(timer);
    stopHold();
    dodgeAnimation?.cancel();
    for (const animation of root.getAnimations()) animation.cancel();
    host.remove();
    replayButton.remove();
  };
}
