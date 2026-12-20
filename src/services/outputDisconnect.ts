type Route = { id: string; kind: string };

const external = (kind: string) => ['bluetooth','wired','usb'].includes(kind);

// Keep the last known route separately from the picker (which also includes
// synthetic default entries). Never infer a disconnect from a failed read.
export function createOutputGuard(pause: () => void) {
  let previous: Route | undefined;
  return (devices: Route[], active?: Route) => {
    const before = previous;
    const available = before && devices.some(d => d.id === before.id && d.kind === before.kind);
    previous = active ?? (available ? before : undefined);
    if (!before || !external(before.kind) || available) return;
    if (active && (external(active.kind) || active.kind === 'tv')) return;
    pause();
  };
}
