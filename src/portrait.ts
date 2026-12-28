// Keep a permanent portrait viewport for the iPhone home-screen app. Rotating
// only the React root would break hit testing, fixed dialogs and viewport units.
export function installPortraitViewport() {
  const installed = (navigator as Navigator & { standalone?: boolean }).standalone ||
    matchMedia("(display-mode: standalone)").matches;
  if (window !== window.top || !installed || !/iPhone|iPod/.test(navigator.userAgent)) return false;

  const frame = document.createElement("iframe");
  frame.title = "ドリームスコア";
  frame.src = "./index.html?portrait=1";
  document.documentElement.classList.add("portrait-host");

  function sync() {
    const landscape = window.innerWidth > window.innerHeight;
    const angle = window.orientation ?? screen.orientation?.angle ?? 90;
    const right = angle === -90 || angle === 270;
    frame.dataset.top = landscape ? (right ? "right" : "left") : "top";
    frame.style.transform = landscape ? (right ? "rotate(90deg)" : "rotate(-90deg)") : "none";
  }

  const orientation = screen.orientation as ScreenOrientation & { lock?: (mode: string) => Promise<void> };
  function lock() {
    orientation?.lock?.("portrait-primary").catch(() => {});
  }
  function update() {
    sync();
    requestAnimationFrame(sync);
  }
  window.addEventListener("resize", update);
  window.addEventListener("orientationchange", update);
  orientation?.addEventListener("change", update);
  window.addEventListener("pageshow", update);
  frame.addEventListener("load", () => {
    frame.contentDocument?.addEventListener("pointerdown", lock, { once: true });
    update();
  });
  sync();
  document.body.append(frame);
  lock();
  return true;
}
