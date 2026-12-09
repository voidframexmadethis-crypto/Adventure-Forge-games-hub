import {useEffect, useRef, useState} from 'react';

interface UseGamepadNavigationOptions {
  disabled?: boolean;
  onPrevSection?: () => void;
  onNextSection?: () => void;
  onBack?: () => void;
}

export interface GamepadNavigationState {
  connectedCount: number;
  controllerName: string | null;
  gamepadActive: boolean;
}

type Direction = 'up' | 'down' | 'left' | 'right';

function getFocusableScope(): HTMLElement[] {
  const dialogs = Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"]'));
  const root: ParentNode = dialogs.length > 0 ? dialogs[dialogs.length - 1] : document;
  const nodes = Array.from(
    root.querySelectorAll<HTMLElement>(
      'button:not([disabled]), a[href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex="0"]',
    ),
  );
  return nodes.filter((el) => {
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  });
}

function moveSpatialFocus(direction: Direction) {
  const focusables = getFocusableScope();
  if (focusables.length === 0) return;

  const current = document.activeElement as HTMLElement | null;
  if (!current || !focusables.includes(current)) {
    focusables[0].focus();
    focusables[0].scrollIntoView({block: 'nearest', inline: 'nearest', behavior: 'smooth'});
    return;
  }

  const curRect = current.getBoundingClientRect();
  const curCx = curRect.left + curRect.width / 2;
  const curCy = curRect.top + curRect.height / 2;

  let best: HTMLElement | null = null;
  let bestScore = Number.POSITIVE_INFINITY;

  for (const candidate of focusables) {
    if (candidate === current) continue;
    const rect = candidate.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const dx = cx - curCx;
    const dy = cy - curCy;

    let inDirection = false;
    let primary = 0;
    let secondary = 0;

    if (direction === 'right') {
      inDirection = dx > 6;
      primary = dx;
      secondary = Math.abs(dy);
    } else if (direction === 'left') {
      inDirection = dx < -6;
      primary = -dx;
      secondary = Math.abs(dy);
    } else if (direction === 'down') {
      inDirection = dy > 6;
      primary = dy;
      secondary = Math.abs(dx);
    } else {
      inDirection = dy < -6;
      primary = -dy;
      secondary = Math.abs(dx);
    }

    if (!inDirection) continue;
    const score = primary + secondary * 2.2;
    if (score < bestScore) {
      bestScore = score;
      best = candidate;
    }
  }

  if (!best) {
    const idx = focusables.indexOf(current);
    const delta = direction === 'down' || direction === 'right' ? 1 : -1;
    best = focusables[(idx + delta + focusables.length) % focusables.length];
  }

  best.focus();
  best.scrollIntoView({block: 'nearest', inline: 'nearest', behavior: 'smooth'});
}

export function useGamepadNavigation({
  disabled = false,
  onPrevSection,
  onNextSection,
  onBack,
}: UseGamepadNavigationOptions): GamepadNavigationState {
  const [connectedCount, setConnectedCount] = useState(0);
  const [controllerName, setControllerName] = useState<string | null>(null);
  const [gamepadActive, setGamepadActive] = useState(false);

  const callbacksRef = useRef({onPrevSection, onNextSection, onBack});
  callbacksRef.current = {onPrevSection, onNextSection, onBack};

  useEffect(() => {
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
      return;
    }

    let rafId = 0;
    let lastMoveAt = 0;
    let prevButtons: boolean[] = [];

    const readConnected = () => {
      const pads = Array.from(navigator.getGamepads() || []).filter(
        (p): p is Gamepad => Boolean(p && p.connected),
      );
      setConnectedCount(pads.length);
      setControllerName(pads[0]?.id ?? null);
      return pads;
    };

    const tick = (now: number) => {
      const pads = readConnected();
      if (pads.length === 0) {
        rafId = 0;
        return;
      }

      if (!disabled) {
        const pad = pads[0];
        const b = pad.buttons.map((btn) => Boolean(btn?.pressed));

        // D-pad or Left Stick directional navigation
        const axisX = pad.axes[0] ?? 0;
        const axisY = pad.axes[1] ?? 0;
        let dir: Direction | null = null;
        if (b[12] || axisY < -0.55) dir = 'up';
        else if (b[13] || axisY > 0.55) dir = 'down';
        else if (b[14] || axisX < -0.55) dir = 'left';
        else if (b[15] || axisX > 0.55) dir = 'right';

        if (dir && now - lastMoveAt > 190) {
          lastMoveAt = now;
          setGamepadActive(true);
          moveSpatialFocus(dir);
        }

        // Edge-triggered A (0) -> activate focused element
        if (b[0] && !prevButtons[0]) {
          setGamepadActive(true);
          const active = document.activeElement as HTMLElement | null;
          if (active && active !== document.body) {
            active.click();
          } else {
            const first = getFocusableScope()[0];
            first?.focus();
          }
        }

        // Edge-triggered B (1) -> close modal or navigate back
        if (b[1] && !prevButtons[1]) {
          setGamepadActive(true);
          const dialogs = document.querySelectorAll('[role="dialog"]');
          if (dialogs.length > 0) {
            window.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true}));
          } else {
            callbacksRef.current.onBack?.();
          }
        }

        // Edge-triggered LB (4) / RB (5) -> cycle primary storefront tabs
        if (b[4] && !prevButtons[4]) {
          setGamepadActive(true);
          callbacksRef.current.onPrevSection?.();
        }
        if (b[5] && !prevButtons[5]) {
          setGamepadActive(true);
          callbacksRef.current.onNextSection?.();
        }

        prevButtons = b;
      }

      rafId = window.requestAnimationFrame(tick);
    };

    const startLoopIfConnected = () => {
      const pads = readConnected();
      if (pads.length > 0 && !rafId) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    const onConnected = () => {
      startLoopIfConnected();
    };

    const onDisconnected = () => {
      const pads = readConnected();
      if (pads.length === 0) {
        setGamepadActive(false);
        if (rafId) {
          window.cancelAnimationFrame(rafId);
          rafId = 0;
        }
      }
    };

    const onPointerDown = () => setGamepadActive(false);

    window.addEventListener('gamepadconnected', onConnected);
    window.addEventListener('gamepaddisconnected', onDisconnected);
    window.addEventListener('pointerdown', onPointerDown, {passive: true});
    startLoopIfConnected();

    return () => {
      window.removeEventListener('gamepadconnected', onConnected);
      window.removeEventListener('gamepaddisconnected', onDisconnected);
      window.removeEventListener('pointerdown', onPointerDown);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [disabled]);

  return {connectedCount, controllerName, gamepadActive};
}
