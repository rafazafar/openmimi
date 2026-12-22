const lines = document.querySelector(".lines"), cites = [...document.querySelectorAll(".cite")];
function pick(b) {
  cites.forEach((c) => c.setAttribute("aria-pressed", c === b));
  lines.querySelector(".on")?.classList.remove("on");
  const to = document.getElementById("line-" + b.dataset.to); to.classList.add("on");
  lines.scrollTo({ top: to.offsetTop - (lines.clientHeight - to.offsetHeight) / 2, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
}
cites.forEach((b) => b.addEventListener("click", () => pick(b))); pick(cites[0]);
