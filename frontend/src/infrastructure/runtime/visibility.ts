export function subscribeVisibilityReturn(listener: () => void): () => void {
  if (typeof document === 'undefined') {
    return () => {};
  }
  const handleVisibilityChange = () => {
    if (document.visibilityState === 'visible') {
      listener();
    }
  };
  document.addEventListener('visibilitychange', handleVisibilityChange);
  return () => {
    document.removeEventListener('visibilitychange', handleVisibilityChange);
  };
}
