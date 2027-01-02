import { useWindowKeydown } from '../runtime/useWindowKeydown';

export type UseTimetableExecShortcutOptions = {
  enabled: boolean;
  blocked: boolean;
  canTrigger: boolean;
  onTrigger: () => void;
};

export function useTimetableExecShortcut({
  enabled,
  blocked,
  canTrigger,
  onTrigger,
}: UseTimetableExecShortcutOptions): void {
  useWindowKeydown(enabled, (event) => {
    if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key.toLowerCase() !== 's') return;
    if (event.isComposing || event.keyCode === 229) return;
    if (blocked || !canTrigger) return;
    if (document.querySelector('[role="dialog"][aria-modal="true"]') !== null) return;
    const target = event.target;
    if (target instanceof HTMLElement) {
      const tag = target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable) {
        return;
      }
    }
    event.preventDefault();
    onTrigger();
  });
}
