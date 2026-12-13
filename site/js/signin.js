// The moment of signing in: the six hexagons fold into the logo as it swells, and it bursts into
// gold hexagons with the site coming in behind them. It is one unbroken movement, so it doesn't
// start until the site has loaded. Skipped for anyone who asks for less motion.

const EASE_IN = "cubic-bezier(.6, 0, .8, .4)";
const SWELL = 700;  // the fold and swell, in milliseconds
const LASTS = 850;  // one ring, in milliseconds
const LONGEST_WAIT = 6000;  // burst anyway if the site is this slow to arrive

// Resolves when the animation is over, or right away where it couldn't run, such as a hidden tab.
const finished = (animations, limit) => Promise.race([
  Promise.all(animations.map((a) => a.finished)).catch(() => {}),
  new Promise((done) => setTimeout(done, limit)),
]);

const CORNERS = [0, 1, 2, 3, 4, 5].map((i) => {
  const angle = (Math.PI / 3) * i - Math.PI / 2;
  return [Math.cos(angle), Math.sin(angle)];
});
const hexagon = (pen, x, y, radius) => {
  pen.beginPath();
  for (const [cx, cy] of CORNERS) pen.lineTo(x + cx * radius, y + cy * radius);
  pen.closePath();
};

// The light that swells around the logo. It is blurred once, here, and afterwards only grows and
// brightens: blurring it afresh every frame is what made slower machines stutter.
function halo(logo) {
  const pad = 140;
  const canvas = document.createElement("canvas");
  canvas.className = "halo";
  canvas.setAttribute("aria-hidden", "true");
  canvas.width = logo.width + pad * 2;
  canvas.height = logo.height + pad * 2;
  canvas.style.cssText = `left:${logo.left - pad}px;top:${logo.top - pad}px`;
  const pen = canvas.getContext("2d");
  pen.shadowColor = pen.fillStyle = "rgb(243, 220, 166)";
  pen.shadowBlur = 70;
  hexagon(pen, canvas.width / 2, canvas.height / 2, logo.height / 2);
  pen.fill();
  document.body.append(canvas);
  return canvas;
}

// The welcome page is pinned where it is while the site loads, so nothing can move it. play()
// then gathers it into the logo, and release() puts it all back.
function pin(welcome) {
  const at = welcome.getBoundingClientRect();
  welcome.style.cssText = `position:fixed;left:${at.left}px;top:${at.top}px;width:${at.width}px;margin:0;z-index:50;pointer-events:none`;
  const label = welcome.querySelector("#welcome-sign-in").lastChild;
  const words = label.textContent;
  label.textContent = "Signing in\u2026";
  const center = welcome.querySelector(".hx.center");
  let animations = [], glow = null;

  const play = () => {
    glow = halo(center.getBoundingClientRect());
    const fade = { easing: EASE_IN, fill: "forwards" };
    animations = [...welcome.querySelectorAll(".hx:not(.center)")].map((hex, i) => hex.animate(
      [{}, { translate: "-50% -50%", scale: .5, opacity: 0 }], { ...fade, duration: 420, delay: i * 40 }));
    // One curve from start to finish, gathering speed all the way into the burst.
    const swell = { duration: SWELL, easing: "cubic-bezier(.4, .15, .75, .55)", fill: "forwards" };
    animations.push(center.animate([{ transform: "scale(1)" }, { transform: "scale(1.5)" }], swell));
    animations.push(glow.animate(
      [{ transform: "scale(1)", opacity: 0 }, { transform: "scale(1.5)", opacity: 1 }], swell));
    for (const part of welcome.querySelectorAll(":scope > :not(.comb)")) {
      animations.push(part.animate([{}, { opacity: 0, transform: "translateY(14px)" }], { ...fade, duration: 300 }));
    }
    return finished(animations, SWELL + 300);
  };
  const release = () => {
    animations.forEach((a) => a.cancel());
    glow?.remove();
    welcome.style.cssText = "";
    label.textContent = words;
  };
  return { center, play, release, glow: () => glow };
}

// The rings start fast and ease off: cubic-bezier(.15, .7, .2, 1), solved for the time t.
function easeOut(t) {
  const along = (p, a, b) => 3 * a * p * (1 - p) ** 2 + 3 * b * p * p * (1 - p) + p ** 3;
  let low = 0, high = 1;
  for (let i = 0; i < 20; i++) {
    const mid = (low + high) / 2;
    if (along(mid, .15, .2) < t) low = mid;
    else high = mid;
  }
  return along(low, .7, 1);
}

// Two glowing hexagon outlines racing outwards from where the logo was. Drawn on a canvas: a few
// lines a frame costs next to nothing on any device, however large they get.
function burst(x, y, first) {  // `first` is the size of the logo they spring from
  const canvas = document.createElement("canvas");
  canvas.className = "burst";
  canvas.setAttribute("aria-hidden", "true");
  const sharp = Math.min(devicePixelRatio || 1, 1.5);
  canvas.width = window.innerWidth * sharp;
  canvas.height = window.innerHeight * sharp;
  const pen = canvas.getContext("2d");
  pen.scale(sharp, sharp);
  document.body.append(canvas);
  const last = 1.4 * Math.hypot(window.innerWidth, window.innerHeight);
  let start = null;
  const frame = (now) => {
    start ??= now;
    pen.clearRect(0, 0, window.innerWidth, window.innerHeight);
    let running = false;
    for (const delay of [0, 130]) {
      const at = Math.max(0, (now - start - delay) / LASTS);
      if (at >= 1) continue;
      running = true;
      const gone = easeOut(at);
      hexagon(pen, x, y, first + (last - first) * gone);
      // Wider, fainter lines under the bright one make the glow without the cost of a blur.
      for (const [width, strength] of [[21, .07], [13, .13], [8, .24], [3, 1]]) {
        pen.lineWidth = width;
        pen.strokeStyle = `rgba(243, 220, 166, ${strength * (1 - gone)})`;
        pen.stroke();
      }
    }
    if (running) requestAnimationFrame(frame);
    else canvas.remove();
  };
  requestAnimationFrame(frame);
  setTimeout(() => canvas.remove(), 1800);  // a hidden tab gets no frames
}

// Holds the welcome page still and hands back reveal(), to be called once the site has been built:
// that plays the whole movement. `leave` hides the welcome page. reveal(false) just puts
// everything back.
export function gatherSignIn(welcome, leave) {
  if (welcome.hidden || matchMedia("(prefers-reduced-motion: reduce)").matches) {
    leave();
    return () => {};
  }
  document.body.classList.add("entering");  // holds the site out of sight while it is built
  const { center, play, release, glow } = pin(welcome);
  const pause = (ms) => new Promise((done) => setTimeout(done, ms));

  let done = false;
  const reveal = async (arrived = true) => {
    if (done) return;
    done = true;
    clearTimeout(limit);
    if (!arrived) {
      release();
      document.body.classList.remove("entering");
      return;
    }
    // Everything slow happens now, before anything moves: fetching the first pictures, fitting
    // the page to the screen and drawing it.
    const pictures = [...document.querySelectorAll("#site img")].slice(0, 60);
    await Promise.race([Promise.allSettled(pictures.map((img) => img.decode())), pause(500)]);
    dispatchEvent(new Event("resize"));  // the site was measured while still out of place
    await Promise.race([new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn))), pause(200)]);

    await play();
    const box = center.getBoundingClientRect();
    document.body.classList.remove("entering");
    dispatchEvent(new Event("tempo:surge"));  // the background dots flare with it
    burst(box.left + box.width / 2, box.top + box.height / 2, box.height / 2);
    // The logo carries on outwards as it fades, so it never just blinks out.
    const off = { duration: 160, easing: "ease-out", fill: "forwards" };
    const leaving = [center, glow()].map((part) =>
      part.animate([{ transform: "scale(1.5)" }, { transform: "scale(2.1)" }], off));
    leaving.push(welcome.animate([{ opacity: 1 }, { opacity: 0 }], off));
    leaving.push(glow().animate([{ opacity: 1 }, { opacity: 0 }], off));
    await finished(leaving, 300);
    leave();
    leaving.forEach((a) => a.cancel());
    release();  // so the welcome page is whole again after signing out
  };
  const limit = setTimeout(reveal, LONGEST_WAIT);
  return reveal;
}
