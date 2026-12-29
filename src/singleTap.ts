type TouchType = "touchstart" | "touchmove" | "touchend" | "touchcancel";
interface TouchRoot {
  addEventListener(type: TouchType, handler: (e: TouchEvent) => void, options: AddEventListenerOptions | boolean): void;
  removeEventListener(type: TouchType, handler: (e: TouchEvent) => void, options: EventListenerOptions): void;
}

// WebKit can omit the synthesized click after a rotation. Activate only on a
// stationary, single-finger touch that starts and ends on the same button.
export function bindSingleTap(root: TouchRoot, buttonAt: (touch: Touch) => HTMLButtonElement | undefined) {
  let pending: { button: HTMLButtonElement; x: number; y: number; id: number } | null = null;
  const resetTap = () => { pending = null; };
  const start = (e: TouchEvent) => {
    resetTap();
    if (e.touches.length !== 1 || document.querySelector("dialog[open]")) return;
    const t = e.touches[0];
    const button = buttonAt(t);
    if (button) pending = { button, x: t.clientX, y: t.clientY, id: t.identifier };
  };
  const matches = (t: Touch) => pending && t && pending.id === t.identifier &&
    Math.hypot(t.clientX - pending.x, t.clientY - pending.y) <= 9;
  const move = (e: TouchEvent) => {
    if (e.touches.length !== 1 || !matches(e.touches[0])) resetTap();
  };
  const end = (e: TouchEvent) => {
    const t = e.changedTouches[0];
    const button = matches(t) && pending?.button;
    resetTap();
    if (!button || e.touches.length || !e.cancelable || !button.isConnected || buttonAt(t) !== button) return;
    e.preventDefault(); // Suppress a second activation from a native click.
    button.click();
  };
  root.addEventListener("touchstart", start, { capture: true, passive: true });
  root.addEventListener("touchmove", move, { capture: true, passive: true });
  root.addEventListener("touchend", end, { capture: true, passive: false });
  root.addEventListener("touchcancel", resetTap, { capture: true });
  return {
    resetTap,
    unbind() {
      resetTap();
      root.removeEventListener("touchstart", start, { capture: true });
      root.removeEventListener("touchmove", move, { capture: true });
      root.removeEventListener("touchend", end, { capture: true });
      root.removeEventListener("touchcancel", resetTap, { capture: true });
    }
  };
}
