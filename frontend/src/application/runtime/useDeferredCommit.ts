import { useEffect } from 'react';

export function useDeferredCommit<T>(
  pending: T | null,
  commit: (value: T) => void,
): void {
  useEffect(() => {
    if (pending === null) return;
    commit(pending);
  }, [pending, commit]);
}
