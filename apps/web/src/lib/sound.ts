const STORAGE_KEY = 'ra-dashboard.muted';

let audioContext: AudioContext | null = null;

export function isMuted(): boolean {
  return globalThis.localStorage?.getItem(STORAGE_KEY) === 'true';
}

export function setMuted(muted: boolean): void {
  globalThis.localStorage?.setItem(STORAGE_KEY, String(muted));
}

/**
 * Two-note unlock chime, synthesised with the Web Audio API.
 *
 * Ported from the original Tampermonkey script: generating the tone costs no
 * asset, no network request and no bundle weight, which suits a page we want to
 * stay light.
 *
 * The context is created lazily because browsers refuse to start one before a
 * user gesture.
 */
export function playUnlockChime(): void {
  if (isMuted()) return;

  try {
    audioContext ??= new AudioContext();
    if (audioContext.state === 'suspended') void audioContext.resume();

    const context = audioContext;
    const now = context.currentTime;

    for (const [index, frequency] of [880, 1320].entries()) {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      const start = now + index * 0.15;

      oscillator.type = 'sine';
      oscillator.frequency.value = frequency;

      // Exponential ramps avoid the click a hard gate would produce.
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.2, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.25);

      oscillator.connect(gain).connect(context.destination);
      oscillator.start(start);
      oscillator.stop(start + 0.3);
    }
  } catch {
    // Audio is a nicety; never let it break the dashboard.
  }
}
