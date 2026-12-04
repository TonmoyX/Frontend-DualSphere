"use client";

import { useEffect, useState } from "react";

/**
 * Mobile app-style bars: hidden while the user scrolls DOWN the page, shown again as soon as they scroll UP
 * (or reach the top). Small jitters are ignored so the bars don't flicker.
 */
export function useHideOnScroll({ threshold = 8, topOffset = 64 } = {}) {
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    let last = window.scrollY;
    let ticking = false;
    const update = () => {
      ticking = false;
      const y = Math.max(window.scrollY, 0);
      const delta = y - last;
      if (y <= topOffset) setHidden(false);
      else if (delta > threshold) setHidden(true);
      else if (delta < -threshold) setHidden(false);
      if (Math.abs(delta) > threshold || y <= topOffset) last = y;
    };
    const onScroll = () => {
      if (!ticking) {
        ticking = true;
        requestAnimationFrame(update);
      }
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [threshold, topOffset]);

  return hidden;
}
