// Sounds from Greg's kit (kit/audio). Browsers need a tap first, so everything starts from click handlers.
const NAMES = ["boot", "scan_loop", "scan_tick", "found", "lock", "error", "click"];
export function createSfx(base = "kit/audio/") {
  const ext = new Audio().canPlayType('audio/ogg; codecs="vorbis"') ? "ogg" : "mp3";
  const a = {};
  for (const n of NAMES) { a[n] = new Audio(base + n + "." + ext); a[n].preload = "auto"; }
  a.scan_loop.loop = true;
  let muted = false;
  try { muted = localStorage.getItem("ge-muted") === "1"; } catch { /* storage blocked */ }
  // Browsers (especially phones) block audio until the user taps. Nothing plays before the first tap/key/click.
  let unlocked = false;
  const unlock = () => { unlocked = true; };
  for (const ev of ["pointerdown", "touchend", "keydown", "click"]) window.addEventListener(ev, unlock, { capture: true, passive: true });
  const api = {
    get muted() { return muted; },
    setMuted(m) { muted = !!m; try { localStorage.setItem("ge-muted", m ? "1" : "0"); } catch { /* ignore */ } if (m) a.scan_loop.pause(); },
    play(n) { if (!unlocked || muted || !a[n]) return; try { a[n].currentTime = 0; const p = a[n].play(); if (p && p.catch) p.catch(() => {}); } catch { /* ignore */ } },
    loop(on) { if (!unlocked || muted) { if (!on) a.scan_loop.pause(); return; } try { if (on) { const p = a.scan_loop.play(); if (p && p.catch) p.catch(() => {}); } else a.scan_loop.pause(); } catch { /* ignore */ } },
  };
  return api;
}
