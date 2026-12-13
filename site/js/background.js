// Runs the drifting dots behind every page. It draws at most 30 times a second, rests while the
// tab is hidden (the browser stops animation frames then), and holds one still picture in the
// Play view and for anyone who asks for less motion. Without WebGL the plain glow from the stylesheet stays.
import { dots } from "./dots.js";

const BRIGHTNESS = 0.88;
const FRAME = 1000 / 30;
const STILL_AT = 2728;  // a moment in the loop with light across the middle
const PLAY_BRIGHTNESS = 0.6;  // dimmer mid-game, so it stays in the background

const canvas = document.createElement("canvas");
canvas.id = "backdrop";
canvas.setAttribute("aria-hidden", "true");

let draw = null;
try {
  draw = dots(canvas, BRIGHTNESS);
} catch (error) {
  console.warn("Background animation unavailable:", error);
}

if (draw) {
  document.body.prepend(canvas);
  document.body.classList.add("dotted");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const playing = () => document.body.classList.contains("playing");
  const holding = () => reduced.matches || playing();
  const picture = () => draw(STILL_AT, playing() ? PLAY_BRIGHTNESS : BRIGHTNESS);
  // Signing in sends a short flare of brightness through the dots (js/signin.js).
  let surged = -Infinity;
  addEventListener("tempo:surge", () => { surged = performance.now(); });
  const level = (now) => BRIGHTNESS + 0.7 * Math.max(0, 1 - (now - surged) / 1400) ** 2;
  let last = -FRAME;
  const tick = (now) => {
    // Half a screen frame of slack, so a 60 Hz screen gets an even 30 and not 20.
    if (!holding() && now - last >= FRAME - 8) {
      draw(now, level(now));
      last = now;
    }
    requestAnimationFrame(tick);
  };
  picture();
  requestAnimationFrame(tick);
  // The still picture is drawn once, so draw it again when the window or the view changes.
  const redraw = () => holding() && picture();
  addEventListener("resize", redraw);
  let was = playing();
  new MutationObserver(() => {
    if (playing() !== was) {
      was = playing();
      redraw();
    }
  }).observe(document.body, { attributes: true, attributeFilter: ["class"] });
  // The graphics driver can drop the canvas (sleep, driver update): go back to the plain glow.
  canvas.addEventListener("webglcontextlost", () => {
    canvas.remove();
    document.body.classList.remove("dotted");
  });
}
