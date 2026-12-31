export function subscribeSecondClock(listener: () => void): () => void {
  if (typeof window === 'undefined') {
    return () => {};
  }
  const id = window.setInterval(listener, 1000);
  return () => {
    window.clearInterval(id);
  };
}
