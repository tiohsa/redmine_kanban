export function subscribeSecondClock(listener: () => void): () => void {
  if (typeof window === 'undefined') {
    return () => {};
  }
  const id = window.setInterval(listener, 1000);
  return () => {
    window.clearInterval(id);
  };
}

export function subscribeMinuteClock(listener: () => void): () => void {
  if (typeof window === 'undefined') {
    return () => {};
  }
  let active = true;
  let timerId: number | null = null;

  const scheduleNext = () => {
    if (!active) return;
    const delayMs = 60_000 - (Date.now() % 60_000);
    timerId = window.setTimeout(() => {
      if (!active) return;
      listener();
      scheduleNext();
    }, delayMs);
  };

  scheduleNext();
  return () => {
    active = false;
    if (timerId !== null) {
      window.clearTimeout(timerId);
    }
  };
}
