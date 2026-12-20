// Session only. Never persist names, searches, identifiers or signed URLs.
const recent: Array<{engine:string, ms:number, retries:number}> = [];
let pending: {sequence:number, start:number, retries:number} | undefined;
const totals = {hits:0, requests:0, networkBytesDeclared:0, localBytesDeclared:0,
  failedRequests:0, failedTracks:0, retries:0, source:'', mime:'', estimatedKbps:null as number|null};

export const playbackMetrics = {
  begin(sequence:number) {
    pending = {sequence, start:performance.now(), retries:0};
  },
  retry(sequence:number) {
    totals.retries++;
    if (pending?.sequence === sequence) pending.retries++;
  },
  finish(sequence:number, engine:string) {
    if (pending?.sequence !== sequence) return;
    recent.unshift({engine, ms:Math.round(performance.now()-pending.start), retries:pending.retries});
    recent.length = Math.min(30,recent.length);
    pending = undefined;
  },
  failed(sequence:number) {
    totals.failedTracks++;
    this.finish(sequence,'failed');
  }
};
if (typeof window !== 'undefined') {
  (window as any).__spotifreeDiagnostics = () => ({...totals, recent:recent.map(item => ({...item}))});
  navigator.serviceWorker?.addEventListener('message', ({data}) => {
    if (data?.type !== 'REPLAY_STATS') return;
    totals.requests++;
    if (data.status >= 400) totals.failedRequests++;
    if (data.hit) {
      totals.hits++;
      totals.localBytesDeclared += data.bytes;
    } else totals.networkBytesDeclared += data.bytes;
    totals.estimatedKbps = data.estimatedKbps ?? null;
    totals.source = data.source || '';
    totals.mime = data.mime || '';
  });
}
