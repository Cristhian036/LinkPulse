import { useCallback, useEffect, useRef, useState } from 'react';

interface ScrambleTextProps {
  text: string;
  className?: string;
  durationMs?: number;
  delayMs?: number;
  scrambleOnMount?: boolean;
  scrambleOnHover?: boolean;
  accentScrambling?: boolean;
}

const SCRAMBLE_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789#/$%&*';

function isStaticChar(ch: string): boolean {
  return ch === ' ' || ch === '.' || ch === ',';
}

function randomChar(): string {
  return SCRAMBLE_CHARS[Math.floor(Math.random() * SCRAMBLE_CHARS.length)];
}

function makeScrambledTail(source: string, fromIndex: number): string {
  let out = '';
  for (let i = fromIndex; i < source.length; i++) {
    const ch = source[i];
    out += isStaticChar(ch) ? ch : randomChar();
  }
  return out;
}

export function ScrambleText({
  text,
  className = '',
  durationMs = 1100,
  delayMs = 220,
  scrambleOnMount = true,
  scrambleOnHover = false,
  accentScrambling = true,
}: ScrambleTextProps) {
  const [revealedCount, setRevealedCount] = useState<number>(() =>
    scrambleOnMount ? 0 : text.length,
  );
  const [scrambledTail, setScrambledTail] = useState<string>(() =>
    scrambleOnMount ? makeScrambledTail(text, 0) : '',
  );

  const frameRef = useRef<number | null>(null);
  const delayTimerRef = useRef<number | null>(null);

  const stopAnimation = useCallback(() => {
    if (delayTimerRef.current !== null) {
      window.clearTimeout(delayTimerRef.current);
      delayTimerRef.current = null;
    }
    if (frameRef.current !== null) {
      window.cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
    }
  }, []);

  const runScramble = useCallback(
    (initialDelay: number) => {
      stopAnimation();
      const length = text.length;
      setRevealedCount(0);
      setScrambledTail(makeScrambledTail(text, 0));

      const startLoop = () => {
        const startTime = performance.now();
        let lastRevealed = 0;

        const tick = (now: number) => {
          const elapsed = now - startTime;
          const progress = Math.min(1, elapsed / durationMs);
          const nextRevealed = Math.floor(progress * length);

          if (progress >= 1) {
            setRevealedCount(length);
            setScrambledTail('');
            frameRef.current = null;
            return;
          }

          if (nextRevealed > lastRevealed) {
            const newlyRevealedSlice = text.slice(lastRevealed, nextRevealed);
            const revealedRealLetter = Array.from(newlyRevealedSlice).some(
              (ch) => !isStaticChar(ch),
            );
            lastRevealed = nextRevealed;
            setRevealedCount(nextRevealed);
            if (revealedRealLetter) {
              setScrambledTail(makeScrambledTail(text, nextRevealed));
            } else {
              setScrambledTail((prev) => prev.slice(newlyRevealedSlice.length));
            }
          }

          frameRef.current = window.requestAnimationFrame(tick);
        };

        frameRef.current = window.requestAnimationFrame(tick);
      };

      if (initialDelay > 0) {
        delayTimerRef.current = window.setTimeout(startLoop, initialDelay);
      } else {
        startLoop();
      }
    },
    [durationMs, stopAnimation, text],
  );

  useEffect(() => {
    if (scrambleOnMount) {
      runScramble(delayMs);
    } else {
      setRevealedCount(text.length);
      setScrambledTail('');
    }
    return stopAnimation;
  }, [delayMs, runScramble, scrambleOnMount, stopAnimation, text]);

  const revealedPart = text.slice(0, revealedCount);
  const isScrambling = revealedCount < text.length;

  return (
    <span
      className={className}
      aria-label={text}
      onMouseEnter={scrambleOnHover ? () => runScramble(0) : undefined}
      onFocus={scrambleOnHover ? () => runScramble(0) : undefined}
    >
      <span aria-hidden="true">
        <span>{revealedPart}</span>
        {isScrambling && (
          <span
            className={
              accentScrambling
                ? 'text-amber-600 dark:text-amber-400 opacity-90'
                : 'opacity-80'
            }
          >
            {scrambledTail}
          </span>
        )}
      </span>
    </span>
  );
}
