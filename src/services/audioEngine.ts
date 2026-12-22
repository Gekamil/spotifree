import { showGlobalToast } from '../utils/globalToast';
import { audioIssue } from '../utils/audioIssues';
import { playbackMetrics } from './playbackMetrics';
import { choosePlayback, rememberPlayable, savedPlayback } from './playbackLookup';
import { mashupsEnabled, subscribeMashups } from '../utils/mashupSettings';
/**
 * Spotifree High-Performance Audio Engine
 * Pure full-track audio playback with zero 30-second clips and automatic ad skipping.
 * Fully compatible with Mobile browsers, PWA, and Desktop.
 */

import { usePlayerStore } from '../store/usePlayerStore';
import type { Track } from '../types/spotify';
import { API_BASE } from '../config';
import { getDownloadedTrackBlobUrl, purgeCorruptedPreviewAudio, isPlaylistDownloaded } from '../utils/offlineStorage';
import { ownsLocalTrackUrl, getLocalTrackUrl, isLocalTrackId, LOCAL_FILES_PLAYLIST_ID } from '../utils/localFiles';
import { DEVICE_PREFIX, findDeviceMatch, getDeviceTrackUrl } from '../utils/nativeLocalMusic';
import { FOLDER_DOWNLOADS_ID, FOLDER_DEVICE_ID } from '../utils/downloadFolders';
import { djTransitionService, type DJTransitionConfig } from './djTransitionService';
import { getTrackAnalysis, snapToBarGrid, matchesPlaylistRecording, playlistSourceVideo } from '../utils/audioFeatures';
import { EQ_CHANGED_EVENT, effectiveEqGains } from '../utils/eqSettings';
import { analyzeTrackAudio, readDJStream, inspectBufferedBacking, cachedDJRecording, mashupClip } from './trackAnalysisService';
import { cancelNativeTransitionFx, nativeTransitionFx } from './nativeAudioFx';
import { sleepTimerHoldsTransition } from './sleepTimer';
import { selectedMashup, getMixTrackInfo, getDJSessionSeed, hashString, playlistPreloadDepth, isDJPlaylist, transitionSwapPoint, computeTransitionGains, djFxLevelGain, recordTransitionUsed, transitionFXLayers } from './djMixPlanner';
import {
  createDJChannelStrip,
  disposeDJChannelStrip,
  scheduleBassSwap,
  scheduleResonantHPFSweep,
  scheduleResonantLPFSweep,
  scheduleBeatDelay,
  scheduleLoopStutter,
  cancelScheduledAutomations,
  playTransitionLayers,
  stopAuxiliaryTransitionFX,
  type DJChannelStrip,
  type ActiveAuxFX,
} from './djAudioNodes';

const VIDEO_ID_CACHE = new Map<string, string>();

function getVerifiedVideoId(q: string, title: string = '', artist: string = ''): string | null {
  if (!q && !title) return null;
  const full = `${q} ${title} ${artist}`
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();

  // ONLY match Quevedo - La Graciosa if BOTH Quevedo AND Graciosa are in the query
  if (full.includes('graciosa') && full.includes('quevedo')) {
    return 'LZPLBSRnxSY';
  }
  // ONLY match Quevedo - Planteamiento Erróneo if BOTH Quevedo AND Planteamiento are in the query
  if (full.includes('planteamiento') && full.includes('quevedo')) {
    return 'aWewyeC49e8';
  }
  return null;
}

// Initialize persistent cache from localStorage (v2 clean cache to discard obsolete/ad mappings)
if (typeof window !== 'undefined') {
  try {
    purgeCorruptedPreviewAudio().catch(() => {});
    // Purge legacy cache v1 which may contain bad/ad video IDs
    window.localStorage.removeItem('spotifree_yt_cache');
    // v3: the resolver now prefers audio-only uploads; v2 mappings were often video clips
    window.localStorage.removeItem('spotifree_yt_cache_v2');
    window.localStorage.removeItem('spotifree_yt_cache_v3');
    const saved = window.localStorage.getItem('spotifree_yt_cache_v4');
    if (saved) {
      const parsed = JSON.parse(saved);
      Object.entries(parsed).forEach(([k, v]) => {
        if (typeof v === 'string') {
          // Purge corrupted cached mappings for known tracks
          if (k.toLowerCase().includes('planteamiento') && v !== 'aWewyeC49e8') {
            return;
          }
          VIDEO_ID_CACHE.set(k, v);
        }
      });
    }
  } catch {}
}

function persistVideoId(query: string, videoId: string) {
  VIDEO_ID_CACHE.delete(query);
  VIDEO_ID_CACHE.set(query, videoId);
  while (VIDEO_ID_CACHE.size > 500) VIDEO_ID_CACHE.delete(VIDEO_ID_CACHE.keys().next().value!);
  if (typeof window !== 'undefined') {
    try {
      const obj: Record<string, string> = {};
      let count = 0;
      for (const [k, v] of VIDEO_ID_CACHE.entries()) {
        obj[k] = v;
        if (++count > 500) break;
      }
      window.localStorage.setItem('spotifree_yt_cache_v4', JSON.stringify(obj));
    } catch {}
  }
}

export function getVideoIdFromCache(query: string): string | null {
  if (!query) return null;
  const clean = query.trim();
  if (VIDEO_ID_CACHE.has(clean)) return VIDEO_ID_CACHE.get(clean) || null;
  if (VIDEO_ID_CACHE.has(clean.toLowerCase())) return VIDEO_ID_CACHE.get(clean.toLowerCase()) || null;
  return null;
}

/** One upload of a song, as ranked by /api/audio/candidates */
export interface SourceCandidate {
  videoId: string;
  title: string;
  artist: string;
  durationSec: number;
  /** 'audio' = the song's audio-only upload (YouTube Music "song"), 'video' = video clip / other */
  kind: 'audio' | 'video';
  score: number;
  /** Same song (title/artist/length agree) */
  match: boolean;
}

export interface InstrumentalSourceInfo {
  sourceId: string;
  title: string;
  artist: string;
  durationSec: number;
  provider: string;
  label: string;
}

export interface KaraokeState {
  trackId: string | null;
  active: boolean;
  switching: boolean;
  originalSourceId: string | null;
  instrumental: InstrumentalSourceInfo | null;
  vocalLevel?: number; // 0 to 100
}

// Source the user picked by hand for a song (trackId -> videoId), always used for that song
const SOURCE_OVERRIDE_KEY = 'spotifree_source_overrides';
function readOverrides(): Record<string, string> {
  try {
    return JSON.parse(window.localStorage.getItem(SOURCE_OVERRIDE_KEY) || '{}') || {};
  } catch {
    return {};
  }
}
export function getSourceOverride(trackId?: string | null): string | null {
  if (!trackId || typeof window === 'undefined') return null;
  const id = trackId.replace(/^spotify:track:/i, '');
  return readOverrides()[id] || null;
}
export async function saveCommunitySource(
  trackId: string,
  videoId: string | null,
  query?: string,
  meta?: { manual?: boolean; title?: string; artist?: string }
): Promise<boolean> {
  if (!videoId || typeof window === 'undefined') return false;
  try {
    const cleanId = trackId.replace(/^spotify:track:/i, '').trim();
    const params = new URLSearchParams({
      action: 'set-override',
      trackId: cleanId,
      videoId,
      source: meta?.manual ? 'manual' : 'auto',
    });
    if (query) params.set('q', query);
    if (meta?.title) params.set('title', meta.title);
    if (meta?.artist) params.set('artist', meta.artist);

    fetch(`${API_BASE}/api/audio?${params.toString()}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        trackId: cleanId,
        videoId,
        query,
        title: meta?.title || '',
        artist: meta?.artist || '',
        source: meta?.manual ? 'manual' : 'auto',
      }),
    }).catch(() => {});
    return true;
  } catch {
    return false;
  }
}

export function setSourceOverride(trackId: string, videoId: string | null, query?: string) {
  if (typeof window === 'undefined') return;
  const id = trackId.replace(/^spotify:track:/i, '');
  const all = readOverrides();
  if (videoId) all[id] = videoId;
  else delete all[id];
  const keys = Object.keys(all);
  if (keys.length > 800) for (const k of keys.slice(0, keys.length - 800)) delete all[k];
  try {
    window.localStorage.setItem(SOURCE_OVERRIDE_KEY, JSON.stringify(all));
  } catch {}
  if (videoId) {
    void saveCommunitySource(id, videoId, query, { manual: true });
  }
}

// Source the app switched to by itself for a song (the first one didn't match it): used again
// next time, but not shown as "chosen by hand" (the "Fuente de audio" sheet stays on Automática)
const AUTO_SOURCE_KEY = 'spotifree_source_auto_v2';
function readAutoSources(): Record<string, string> {
  try {
    return JSON.parse(window.localStorage.getItem(AUTO_SOURCE_KEY) || '{}') || {};
  } catch {
    return {};
  }
}
export function getAutoSource(trackId?: string | null): string | null {
  if (!trackId || typeof window === 'undefined') return null;
  return readAutoSources()[trackId.replace(/^spotify:track:/i, '')] || null;
}
export function setAutoSource(trackId: string, videoId: string | null, query?: string) {
  if (typeof window === 'undefined') return;
  const id = trackId.replace(/^spotify:track:/i, '');
  const all = readAutoSources();
  if (videoId) all[id] = videoId;
  else delete all[id];
  const keys = Object.keys(all);
  if (keys.length > 1500) for (const k of keys.slice(0, keys.length - 1500)) delete all[k];
  try {
    window.localStorage.setItem(AUTO_SOURCE_KEY, JSON.stringify(all));
  } catch {}
  if (videoId) {
    void saveCommunitySource(id, videoId, query, { manual: false });
  }
}

function normWords(s: string): string[] {
  return (s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\(.*?\)|\[.*?\]/g, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !['feat', 'ft', 'the', 'con', 'and', 'los', 'las', 'del', 'remastered', 'version', 'remaster', 'audio', 'video', 'oficial', 'official'].includes(w));
}

function compactAlnum(s: string): string {
  return (s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\(.*?\)|\[.*?\]/g, ' ')
    .replace(/[^\p{L}\p{N}]/gu, '');
}

/**
 * Is a YouTube video (title, channel, length) really this song?
 */
export function judgeSource(track: Track, ytTitle: string, ytAuthor: string, ytDurSec: number): { ok: boolean; reason: string } {
  const combinedYt = `${ytTitle} ${ytAuthor}`;
  const words = new Set(normWords(ytTitle));
  const title = normWords(track.name || '');
  const titleHit = title.length
    ? title.every(w => words.has(w)) || (compactAlnum(track.name).length >= 4 &&
        compactAlnum(ytTitle).includes(compactAlnum(track.name)))
    : compactAlnum(ytTitle).includes(compactAlnum(track.name || ''));
  const isTopicChannel = (ytAuthor || '').toLowerCase().includes('topic');
  const isVevo = (ytAuthor || '').toLowerCase().includes('vevo');
  const isOfficial = isTopicChannel || isVevo || combinedYt.toLowerCase().includes('official') || combinedYt.toLowerCase().includes('oficial');
  const artists = (track.artists || []).map(a => compactAlnum(a.name || '')).filter(Boolean);
  const credits = combinedYt.replace(/[()[\]]/g, ' ');
  const artistHit = !artists.length || artists.some(artist =>
    artist.length >= 4 ? compactAlnum(credits).includes(artist)
      : credits.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').split(/[^\p{L}\p{N}]+/u).includes(artist) ||
        compactAlnum(ytAuthor).replace(/(vevo|topic)$/, '') === artist);
  if (!titleHit) return { ok: false, reason: 'otro titulo' };
  if (!artistHit) return { ok: false, reason: 'otro artista' };

  // Only reject duration when genuinely certain it's a wrong cut (e.g. 30s snippet or 10-min video/loop)
  const spDur = (track.duration_ms || 0) / 1000;
  if (spDur > 45 && ytDurSec > 20) {
    const diff = ytDurSec - spDur;
    const bothMatched = titleHit && artistHit;
    const maxExcess = bothMatched || isOfficial ? Math.max(95, spDur * 0.85) : Math.max(60, spDur * 0.55);
    const maxDeficit = -(bothMatched || isOfficial ? Math.max(60, spDur * 0.45) : Math.max(45, spDur * 0.35));

    if (ytDurSec < spDur * 0.45 && spDur > 90) {
      return { ok: false, reason: `vídeo ${Math.round(-diff)} s más corto` };
    }
    if (diff > maxExcess) {
      return { ok: false, reason: `vídeo ${Math.round(diff)} s más largo (intro o videoclip)` };
    }
    if (diff < maxDeficit) {
      return { ok: false, reason: `vídeo ${Math.round(-diff)} s más corto` };
    }
  }

  return { ok: true, reason: '' };
}

type MixRow = { first:string; second:string; duration:number; context?:string | null; active:boolean };

class AudioEngine {
  private mixRows: MixRow[] = [];
  private readyAudio = new Map<string,{url:string;track:Track}>();
  private preparingAudio = false;

  public readyTrack(a:string,b:string) {
    return this.readyAudio.get('local-dj-'+a+'~'+b)?.track;
  }

  public djRows(list:Track[]) {
    if (!mashupsEnabled()) return [];
    const positions=new Map(list.map((t,i)=>[t.id,i]));
    const used=new Set<number>();
    const rows:{position:number;other:number;duration:number;audio:Track}[]=[];
    for(const {track} of this.readyAudio.values()){
      const [a,b]=(track as Track & {djSources:Track[]}).djSources;
      const i=positions.get(a.id), j=positions.get(b.id);
      if(i==null||j==null||used.has(i)||used.has(j)) continue;
      used.add(i);used.add(j);
      rows.push({position:Math.min(i,j),other:Math.max(i,j),duration:track.duration_ms,audio:track});
    }
    return rows;
  }

  public djQueue(list:Track[],enabled:boolean) {
    if(!enabled || !mashupsEnabled())return list;
    const rows=this.djRows(list);
    return list.flatMap((t,i)=>rows.some(r=>r.other===i)?[]:[rows.find(r=>r.position===i)?.audio??t]);
  }

  public async fillDJRows(list:Track[],context:string,valid:()=>boolean,attempted:Set<string>,notify:(s:string)=>void){
    if (!mashupsEnabled() || !valid()) return;
    if(typeof navigator!=='undefined' && (navigator as any).connection?.saveData) {notify('Ahorro de datos');return;}
    const target=Math.min(3,Math.max(1,Math.round(list.length/12)));
    const taken=new Set<number>();
    const mark=()=>{const rows=this.djRows(list);for(const r of rows){taken.add(r.position);taken.add(r.other);}return rows.length;};
    if(mark()>=target)return;
    const player=usePlayerStore.getState();
    const groups=new Map<string,number[]>();
    const info=list.map(t=>getMixTrackInfo(t));
    for(let i=0;i<list.length;i++){
      const tone=info[i].camelot;
      if(!tone||!/^([1-9]|1[0-2])[AB]$/i.test(tone)||taken.has(i)||
        (player.currentContextId===context&&player.currentTrack?.id===list[i].id)||
        (i>0&&djTransitionService.getSavedTransitionConfig(list[i-1].id,list[i].id))||
        (i+1<list.length&&djTransitionService.getSavedTransitionConfig(list[i].id,list[i+1].id)))continue;
      if(!groups.has(tone))groups.set(tone,[]);
      groups.get(tone)!.push(i);
    }
    const pairs:{i:number;j:number;cost:number}[]=[];
    for(const indices of groups.values()) indices.forEach((i,k)=>{
      for(const j of indices.slice(k+1,k+10)){
        if(list[i].id===list[j].id)continue;
        pairs.push({i,j,cost:Math.abs(info[i].tempo-info[j].tempo)+0.1*i+0.02*(j-i)});
      }
    });
    for(const {i,j} of pairs.sort((a,b)=>a.cost-b.cost)){
      if(!mashupsEnabled()||!valid()||mark()>=target||attempted.size>=target+6)break;
      const a=list[i],b=list[j],key=a.id+'~'+b.id;
      if(taken.has(i)||taken.has(j)||attempted.has(key))continue;
      const free=()=>{const state=usePlayerStore.getState();return mashupsEnabled() && valid() && !(state.currentContextId===context && state.currentTrack && [a.id,b.id].includes(state.currentTrack.id));};
      if(!free())continue;
      attempted.add(key);
      notify('Separando voces…');
      await this.preparePlaylistAudio(a,b,free,new Set(list.map(t=>t.id)));
      const live=usePlayerStore.getState();
      if(!free() || live.currentContextId!==context || live.isShuffle || this.isCrossfading) continue;
      const mix=this.readyTrack(a.id,b.id);
      if(!mix) continue;
      const pos=live.queue.findIndex(t=>t.id===live.currentTrack?.id);
      const left=live.queue.findIndex(t=>t.id===a.id), right=live.queue.findIndex(t=>t.id===b.id);
      if(pos<0 || left<=pos || right<=pos || live.queue.some(t=>t.id===mix.id)) continue;
      if(Math.min(left,right)===pos+1 && live.durationMs-live.progressMs<18000) continue;
      const queue=live.queue.slice();
      queue.splice(Math.max(left,right),1);
      queue[Math.min(left,right)]=mix;
      usePlayerStore.setState({queue,preselectedNextTrackId:null});
      if(Math.min(left,right)===pos+1) void this.preloadUpcomingTracks(undefined,true);
    }
    if(mashupsEnabled()&&valid())notify(mark()?'':attempted.size?'Audio no disponible':'Buscando tonos…');
  }

  public async preparePlaylistAudio(a:Track,b:Track,stillActive:()=>boolean,keep:Set<string>) {
    const valid=()=>mashupsEnabled() && stillActive() && !this.isAuditioning;
    if (!valid()) return;
    while(this.preparingAudio && valid()) await new Promise(resolve=>setTimeout(resolve,300));
    if(this.preparingAudio || this.renderingPair || this.isAuditioning || !valid() ||
       this.readyTrack(a.id,b.id)) return;
    if(this.readyAudio.size>=6){
      const state=usePlayerStore.getState();
      for(const [id,entry] of this.readyAudio){
        if(state.currentTrack?.id===id||state.queue.some(t=>t.id===id)||
          (entry.track as Track & {djSources:Track[]}).djSources.every(t=>keep.has(t.id))) continue;
        URL.revokeObjectURL(entry.url);
        this.readyAudio.delete(id);
        break;
      }
      if(this.readyAudio.size>=12)return;
    }
    this.preparingAudio=true;
    try {
      const samples=await this.renderMashup(a,b,()=>valid() && !this.isAuditioning);
      if(!samples || !valid() || samples.length<44100) return;
      const id='local-dj-'+a.id+'~'+b.id;
      const duration=Math.round(samples.length*1000/44100);
      const track={...a,id,uri:'spotify:track:'+id,name:a.name+' × '+b.name,
        artists:[...a.artists,...b.artists],duration_ms:duration,djSources:[a,b]};
      const blob=samples.blob;
      const test=new OfflineAudioContext(1,1,44100);
      const decoded=await test.decodeAudioData(await blob.arrayBuffer());
      if(!valid() || decoded.duration<1) return;
      this.readyAudio.set(id,{url:URL.createObjectURL(blob),track});
      console.info('[DJ] Mezcla preparada',Math.round(decoded.duration),'s');
      this.updateRows([...this.mixRows,{first:a.id,second:b.id,duration,active:false}]);
    } catch(error) { console.warn('[DJ] No se pudo preparar la pareja',error); }
    finally { this.preparingAudio=false; }
  }
  private mixListeners = new Set<() => void>();
  public subscribeMixRows = (fn: () => void) => {
    this.mixListeners.add(fn);
    return () => { this.mixListeners.delete(fn); };
  };
  public getMixRows = () => this.mixRows;
  private updateRows(rows: MixRow[]) {
    if (!rows.length && !this.mixRows.length) return;
    this.mixRows = rows;
    this.mixListeners.forEach(fn => fn());
  }

  public playMixRow(first:string, second:string) {
    const state = usePlayerStore.getState();
    if (this.isCrossfading || this.isAuditioning) return;
    if (this.activeMixSequence === this.playSequenceId && state.currentTrack?.id === second) {
      state.togglePlay();
      return;
    }
    const pair = this.mixPair();
    if (!pair || pair.a.id !== first || pair.b.id !== second || this.preparedMix?.key !== pair.key) {
      this.updateRows(this.mixRows.filter(r => r.active));
      return;
    }
    if (!state.isPlaying) state.togglePlay();
    void this.executeCrossfade(1.5, null, this.preparedMix);
  }
  private audios: [HTMLAudioElement, HTMLAudioElement];
  private activeAudioIndex: 0 | 1 = 0;
  private carrierAudio: HTMLAudioElement | null = null;
  private isExplicitlyPaused = false;
  /** Tracks whether audio was active right before an incoming phone call or car audio focus loss */
  public wasPlayingBeforeInterruption = false;
  public isSystemInterrupted = false;
  public interruptionTimestamp = 0;
  private wakeLockSentinel: any = null;

  private audioContext: AudioContext | null = null;
  private deckStrips: [DJChannelStrip | null, DJChannelStrip | null] = [null, null];
  private sourceNodes: [MediaElementAudioSourceNode | null, MediaElementAudioSourceNode | null] = [null, null];
  private masterGain: GainNode | null = null;
  private eqTargets: number[] = [];
  private eqProbe?: BiquadFilterNode;
  private karaokeCuts = [0,0,0,0,0,0];
  private filterNodes: BiquadFilterNode[] = [];
  private compressorNode: DynamicsCompressorNode | null = null;
  private spatialPannerNode: StereoPannerNode | null = null;
  private spatialRearFilter: BiquadFilterNode | null = null;
  private monoNode: GainNode | null = null;
  private stereoPassGain: GainNode | null = null;
  private monoPassGain: GainNode | null = null;
  private monoSumNode: GainNode | null = null;
  private monoSplitter: ChannelSplitterNode | null = null;
  private monoMerger: ChannelMergerNode | null = null;
  private currentSpeedRate = 1.0;
  private currentPreservesPitch = true;
  private activeAuxFX: ActiveAuxFX | null = null;
  private currentTrackId: string | null = null;
  private currentTrackQuery: string | null = null;
  private currentVideoId: string | null = null;
  private isSeeking = false;
  private isTransitioning = false;
  private activeEngine: 'youtube' | 'html5' = 'youtube';
  private failedVideoIds: Set<string> = new Set();

  private ytPlayers: [any, any] = [null, null];
  private activeYtIndex: 0 | 1 = 0;
  private playSequenceId: number = 0;
  private isYtReady = false;
  private ytReadyPromise: Promise<void> | null = null;
  private progressInterval: number | null = null;

  private eqFrequencies = [60, 150, 400, 1000, 2400, 15000];
  private isCrossfading = false;
  private activeBlobUrls: [string | null, string | null] = [null, null];
  private djStandby: { forId: string; id: string; audio: Promise<Blob | null> } | null = null;
  private djMeasuredSequence = -1;
  private djMeasuredSource = '';
  private lastStandbyCheck = 0;
  private preloadedNext: { track: Track; videoId?: string; query: string; offlineUrl?: string; combined?: Track } | null = null;
  private isPreloadingNext = false;
  private crossfadeInterval: number | null = null;
  private auditionInterval: number | null = null;
  private isAuditioning = false;
  private previewObjectUrls: string[] = [];
  private previewDecks: HTMLAudioElement[] = [];
  private previewStrips: DJChannelStrip[] = [];
  private auditionId = 0;
  private auditionRestore: { videoId: string; sec: number; playerIndex: 0 | 1 } | null = null;
  private lastEndedTimestamp = 0;
  private consecutiveEndedCount = 0;
  public lastCrossfadeFinishTime = 0;
  public lastTrackStartTime = 0;
  private lastObservedSec = -1;
  private lastPreloadAttempt = 0;
  private lastObservedAdvanceTime = 0;
  private stuckRecoveryAttempts = 0;
  private seekResetTimer: ReturnType<typeof setTimeout> | null = null;
  private lastSeekTime = 0;
  private djSeekTarget: { sequence: number; seconds: number } | null = null;
  private pendingHtml5Seek: { deckIndex: 0 | 1; sec: number } | null = null;
  private html5LastSec = -1;
  private html5LastAdvanceTime = 0;
  private html5StuckAttempts = 0;
  private consecutiveFailedTracks = 0;
  private instrumentalCache = new Map<string, InstrumentalSourceInfo | null>();
  private instrumentalPending = new Map<string, Promise<InstrumentalSourceInfo | null>>();
  private karaokeState: KaraokeState = {
    trackId: null,
    active: false,
    switching: false,
    originalSourceId: null,
    instrumental: null,
  };
  private karaokeListeners = new Set<() => void>();
  private karaokeSwapDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  private secondaryKaraokeLoadedSource: string | null = null;
  public isSecondaryKaraokePreparing = false;
  private lastSecondarySyncTime = 0;
  private notInSpotifreeCache = new Map<string, number>();
  private preparedScIds = new Map<string, number>();
  private scWarmUntil = 0;
  private scWarmTimer: ReturnType<typeof setInterval> | null = null;
  private lastScNetworkTouch = 0;

  // Dedicated Web Audio Real-Time Karaoke Center-Channel DSP with Bass Crossover
  private karaokeBassFilter: BiquadFilterNode | null = null;
  private karaokeHighFilter: BiquadFilterNode | null = null;
  private karaokeSplitter: ChannelSplitterNode | null = null;
  private karaokeCenterSum: GainNode | null = null;
  private karaokeCenterGain: GainNode | null = null;
  private karaokeSideDiff: GainNode | null = null;
  private karaokeSideInvertR: GainNode | null = null;
  private karaokeSideNeg: GainNode | null = null;
  private karaokeMerger: ChannelMergerNode | null = null;
  private karaokeDspOutput: GainNode | null = null;
  private karaokeDryGain: GainNode | null = null;
  private karaokeWetGain: GainNode | null = null;

  public get isTransitionActive(): boolean {
    return this.isCrossfading || this.isTransitioning || (Date.now() - this.lastCrossfadeFinishTime < 3000);
  }

  private isKaraokeVocalBlendActive(): boolean {
    return Boolean(
      this.karaokeState.active &&
      (this.karaokeState.vocalLevel ?? 100) < 100 &&
      this.secondaryKaraokeLoadedSource &&
      this.currentVideoId !== this.secondaryKaraokeLoadedSource
    );
  }

  private silenceYtDeck(p: any, hardStop = false) {
    if (!p) return;
    try { p.setVolume?.(0); } catch {}
    try { p.mute?.(); } catch {}
    try {
      if (hardStop) this.cueReceipts.delete(p);
      if (hardStop && typeof p.stopVideo === 'function') p.stopVideo();
      else if (typeof p.pauseVideo === 'function') p.pauseVideo();
    } catch {}
  }

  private silenceHtml5Deck(a: HTMLAudioElement | null | undefined, clearSrc = false) {
    if (!a) return;
    try { a.volume = 0; } catch {}
    try { a.pause(); } catch {}
    if (clearSrc) {
      try {
        a.currentTime = 0;
        a.removeAttribute('data-precued-src');
        a.removeAttribute('src');
        a.load();
      } catch {}
    }
  }

  public get ytPlayer(): any {
    return this.ytPlayers[this.activeYtIndex];
  }

  public get secondaryYtPlayer(): any {
    return this.ytPlayers[this.activeYtIndex === 0 ? 1 : 0];
  }

  public get audio(): HTMLAudioElement {
    return this.audios[this.activeAudioIndex];
  }

  public get secondaryAudio(): HTMLAudioElement {
    return this.audios[this.activeAudioIndex === 0 ? 1 : 0];
  }

  public get deckStrip0(): DJChannelStrip | null {
    return this.deckStrips[0];
  }

  public get deckStrip1(): DJChannelStrip | null {
    return this.deckStrips[1];
  }

  public get activeDeckStrip(): DJChannelStrip | null {
    return this.deckStrips[this.activeAudioIndex];
  }

  public get secondaryDeckStrip(): DJChannelStrip | null {
    return this.deckStrips[this.activeAudioIndex === 0 ? 1 : 0];
  }

  /**
   * User-configured crossfade length (1-12s). Matches the default (5s) shown in the settings UI,
   * and treats legacy "0" values (written when gapless was toggled off) as the default instead of 1s.
   */
  private getConfiguredCrossfadeSec(): number {
    const DEFAULT_SEC = 5;
    try {
      if (typeof window === 'undefined') return DEFAULT_SEC;
      const saved = window.localStorage.getItem('spotifree_crossfade_sec') || window.localStorage.getItem('spotifree_crossfade');
      const parsed = saved !== null ? parseInt(saved, 10) : NaN;
      if (!isFinite(parsed) || parsed <= 0) return DEFAULT_SEC;
      return Math.max(1, Math.min(12, parsed));
    } catch {
      return DEFAULT_SEC;
    }
  }

  private isDJModeEnabled(): boolean {
    if (typeof window === 'undefined') return false;
    try {
      return (
        window.localStorage.getItem('spotifree_dj_mode') === 'true' ||
        window.localStorage.getItem('spotifree_dj_mode_desktop') === 'true' ||
        Boolean((window as any).__useAIDJStore?.getState?.()?.isDJModeActive)
      );
    } catch {
      return false;
    }
  }

  private playlistMixActive(): boolean {
    return this.isDJModeEnabled() && isDJPlaylist(usePlayerStore.getState().currentContextId) &&
      !((window as any).__useAIDJStore?.getState?.()?.isDJModeActive);
  }

  private usePlaylistDeck(id: string): boolean {
    return this.playlistMixActive() && !getSourceOverride(id) &&
      /^[a-zA-Z0-9]{22}$/.test(AudioEngine.cleanId(id));
  }

  private static cleanId(id?: string | null): string {
    return (id || '').replace(/^spotify:track:/i, '').split('?')[0].trim();
  }

  private static isSameTrack(a?: Track | null, b?: Track | null): boolean {
    if (!a || !b) return false;
    return AudioEngine.cleanId(a.id) === AudioEngine.cleanId(b.id);
  }

  private isDownloadedContextActive(requestedContext?:string|null): boolean {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
    try {
      const state = usePlayerStore.getState();
      const ctx = requestedContext || state.currentContextId || (state.currentTrack as any)?.playlistId;
      if (!ctx) return false;
      if (
        ctx === LOCAL_FILES_PLAYLIST_ID ||
        ctx === FOLDER_DOWNLOADS_ID ||
        ctx === FOLDER_DEVICE_ID ||
        ctx === 'spotifree-downloaded' ||
        ctx === 'offline-downloads' ||
        ctx === 'downloaded-songs'
      ) {
        return true;
      }
      return isPlaylistDownloaded(ctx);
    } catch {
      return false;
    }
  }

  private async resolveOfflinePlaybackUrl(track?: Track | null, allowDownloaded = false): Promise<string | null> {
    if (!track?.id) return null;
    const ready=this.readyAudio.get(track.id);
    if(ready) return ready.url;
    try {
      const deviceCopy = !isLocalTrackId(track.id) ? findDeviceMatch(track) : null;
      if (track.id.startsWith(DEVICE_PREFIX)) return getDeviceTrackUrl(track.id);
      if (deviceCopy) return getDeviceTrackUrl(deviceCopy);
      if (isLocalTrackId(track.id)) return await getLocalTrackUrl(track.id);
      if (allowDownloaded || this.isDownloadedContextActive()) {
        return await getDownloadedTrackBlobUrl(track.id);
      }
      return null;
    } catch {
      return null;
    }
  }

  private isExclusiveSoundCloudTrack(track?: Track | null, query = ''): boolean {
    if (track?.scVariant === 'leak' || track?.scVariant === 'slowed') return true;
    const raw = `${track?.name || ''} ${track?.album?.name || ''} ${query || ''}`;
    return /\b(leak|leaked|unreleased|in[eé]dit[ao]s?|demo|snippet|outtake|filtrad[ao]s?|slowed|sped\s*up|speed\s*up|nightcore|8d|chopped|screwed|mashup|bootleg|hardstyle|flip|rework)\b/i.test(raw);
  }

  private parseLookupMeta(query: string, trackTitle?: string, trackArtist?: string): { title: string; artist: string; query: string } {
    let title = String(trackTitle || '').trim();
    let artist = String(trackArtist || '').trim();
    if (/^(soundcloud|artista|desconocido)$/i.test(artist)) artist = '';
    const splitMatch = title.match(/^([^-–—]{2,55}?)\s*[-–—]\s*(.{2,})$/);
    if (splitMatch && !/\b(remix|rmx|live|en\s*vivo|acoustic|ac[uú]stic[ao]|slowed|sped\s*up|nightcore|instrumental)\b/i.test(splitMatch[2])) {
      const leftNorm = splitMatch[1].toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      const artNorm = artist.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      const titleNorm = title.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      if (!artNorm || !titleNorm.includes(artNorm) || artNorm.includes(leftNorm) || leftNorm.includes(artNorm)) {
        artist = splitMatch[1].trim();
        title = splitMatch[2].trim();
      }
    }
    const cleanQ = (`${title} ${artist}`.trim() || query || '').trim();
    return { title, artist, query: cleanQ };
  }

  private stopSoundCloudWarmTimer() {
    if (this.scWarmTimer !== null) {
      clearInterval(this.scWarmTimer);
      this.scWarmTimer = null;
    }
  }

  private activateSoundCloudWarmSession(ttlMs = 8 * 60 * 1000) {
    const now = Date.now();
    this.scWarmUntil = Math.max(this.scWarmUntil, now + ttlMs);
    this.lastScNetworkTouch = now;
    if (this.scWarmTimer !== null || typeof window === 'undefined') return;
    this.scWarmTimer = setInterval(() => {
      const tNow = Date.now();
      const { isPlaying } = usePlayerStore.getState();
      if (!isPlaying || this.isExplicitlyPaused || tNow >= this.scWarmUntil) {
        this.stopSoundCloudWarmTimer();
        return;
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      if (tNow - this.lastScNetworkTouch < 85_000) return;
      this.lastScNetworkTouch = tNow;
      fetch(`${API_BASE}/api/audio/warm`, { method: 'GET' }).catch(() => {});
    }, 30_000);
  }

  private async prepareSoundCloudTrack(track?: Track | null): Promise<string | null> {
    if (!track?.id) return null;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return null;
    const cleanTId = AudioEngine.cleanId(track.id);
    const scMatch = cleanTId.match(/^sc-(\d+)(?:-dup-\d+)?$/);
    const explicitId = scMatch ? `sc:${scMatch[1]}` : (track.scAltId || '');
    if (!explicitId) return null;

    const now = Date.now();
    const lastPrep = this.preparedScIds.get(explicitId) || 0;
    if (now - lastPrep < 240_000) return null;
    this.preparedScIds.set(explicitId, now);
    if (this.preparedScIds.size > 120) {
      const firstKey = this.preparedScIds.keys().next().value;
      if (firstKey) this.preparedScIds.delete(firstKey);
    }

    const parsed = this.parseLookupMeta(`${track.name} ${track.artists?.[0]?.name || ''}`.trim(), track.name, track.artists?.[0]?.name);
    const params = new URLSearchParams();
    params.set('videoId', explicitId);
    if (parsed.query) params.set('q', parsed.query);
    if (parsed.title) params.set('title', parsed.title);
    if (parsed.artist) params.set('artist', parsed.artist);
    if (track.duration_ms && track.duration_ms > 35000) {
      params.set('duration', String(Math.round(track.duration_ms / 1000)));
    }
    if (this.isExclusiveSoundCloudTrack(track, parsed.query) || this.notInSpotifreeCache.has(cleanTId)) {
      params.set('strict', '0');
    } else {
      params.set('strict', '1');
    }

    this.lastScNetworkTouch = now;
    try {
      const res = await fetch(`${API_BASE}/api/audio/prepare-sc?${params.toString()}`, {
        signal: AbortSignal.timeout ? AbortSignal.timeout(4500) : undefined,
      });
      if (!res.ok) return null;
      const data = await res.json();
      if (data?.engine === 'youtube' && data?.videoId) {
        const verdict = judgeSource(
          {
            ...track,
            name: parsed.title || track.name,
            artists: parsed.artist ? [{ id: '', name: parsed.artist }] : track.artists,
          },
          String(data.title || ''),
          String(data.artist || ''),
          Number(data.duration || 0)
        );
        if (verdict.ok) {
          persistVideoId(`${track.name} ${track.artists?.[0]?.name || ''}`.trim(), data.videoId);
          persistVideoId(parsed.query, data.videoId);
          setAutoSource(track.id, data.videoId);
          return data.videoId as string;
        }
      }
      this.notInSpotifreeCache.set(cleanTId, Date.now());
      this.activateSoundCloudWarmSession();
    } catch {}
    return null;
  }

  private buildStreamUrl(track: Track | null | undefined, query: string, explicitVideoId?: string | null): string {
    const cleanQ = (query || '').trim();
    const tId = track?.id || this.currentTrackId || '';
    const cleanTId = AudioEngine.cleanId(tId);
    const scMatch = cleanTId.match(/^sc-(\d+)(?:-dup-\d+)?$/);
    const params = new URLSearchParams();
    if (explicitVideoId) {
      params.set('videoId', explicitVideoId);
      if (/^[\w-]{11}$/.test(explicitVideoId)) params.set('exact','1');
    } else if (scMatch) {
      params.set('videoId', `sc:${scMatch[1]}`);
    }
    if (cleanQ) params.set('q', cleanQ);
    if (tId) params.set('trackId', tId);
    if (track?.name) params.set('title', track.name);
    const artist = track?.artists?.[0]?.name;
    if (artist) params.set('artist', artist);
    if (track?.duration_ms && track.duration_ms > 35000) {
      params.set('duration', String(Math.round(track.duration_ms / 1000)));
    }
    // Only opt into WebM on devices reporting Opus support. Keep downloads and data saver unchanged.
    if (!scMatch && !(navigator as any).connection?.saveData &&
        this.audio?.canPlayType?.('audio/webm; codecs="opus"') === 'probably') params.set('opus','1');
    return `${API_BASE}/api/audio/stream?${params.toString()}`;
  }

  private setHtml5DeckSource(deckIndex: 0 | 1, srcUrl: string, startSeconds = 0): void {
    const el = this.audios[deckIndex];
    if (!el) return;
    el.removeAttribute('data-precued-src');
    const oldBlob = this.activeBlobUrls[deckIndex];
    if (oldBlob && oldBlob !== srcUrl && oldBlob.startsWith('blob:') && !ownsLocalTrackUrl(oldBlob) && ![...this.readyAudio.values()].some(entry=>entry.url===oldBlob)) {
      try { URL.revokeObjectURL(oldBlob); } catch {}
    }
    this.activeBlobUrls[deckIndex] = srcUrl.startsWith('blob:') ? srcUrl : null;
    el.src = srcUrl;
    if (this.currentSpeedRate !== 1 || !this.currentPreservesPitch) {
      try {
        el.playbackRate = this.currentSpeedRate;
        el.preservesPitch = this.currentPreservesPitch;
        (el as any).mozPreservesPitch = this.currentPreservesPitch;
        (el as any).webkitPreservesPitch = this.currentPreservesPitch;
      } catch {}
    }
    if (startSeconds > 0) {
      const applySeek = () => {
        try {
          if (el.duration === Infinity && srcUrl.startsWith('blob:')) {
            el.currentTime = 1e101;
            const onTimeUpdate = () => {
              el.removeEventListener('timeupdate', onTimeUpdate);
              try { el.currentTime = startSeconds; } catch {}
            };
            el.addEventListener('timeupdate', onTimeUpdate, { once: true });
          } else {
            el.currentTime = startSeconds;
          }
        } catch {}
      };
      if (el.readyState >= 1) {
        applySeek();
      } else {
        this.pendingHtml5Seek = { deckIndex, sec: startSeconds };
        el.addEventListener('loadedmetadata', applySeek, { once: true });
      }
    } else {
      if (this.pendingHtml5Seek?.deckIndex === deckIndex) {
        this.pendingHtml5Seek = null;
      }
      try { el.currentTime = 0; } catch {}
    }
  }

  public djNetworkBusy(): boolean {
    const { isPlaying, progressMs, durationMs } = usePlayerStore.getState();
    return this.isAuditioning || this.isCrossfading || this.isPreloadingNext ||
      (isPlaying && (this.isTransitioning || progressMs < 12000 || durationMs - progressMs < 22000));
  }

  private readonly djSources = new Map<string, Promise<string | undefined>>();

  private playlistRecording(track: Track): Promise<string | undefined> {
    const cached = this.djSources.get(track.id);
    if (cached) return cached;
    const lookup = this.fetchSourceCandidates(track).then(candidates => {
      const expected = track.duration_ms / 1000;
      const match = candidates.find(c => c.match && c.kind === 'audio' &&
        c.durationSec > 0 && (expected <= 35 || Math.abs(c.durationSec - expected) <= 3));
      if (!match) this.djSources.delete(track.id);
      return match?.videoId;
    });
    if (this.djSources.size >= 24) this.djSources.delete(this.djSources.keys().next().value!);
    this.djSources.set(track.id, lookup);
    return lookup;
  }

  private async readPlaylistRecording(track: Track) {
    return readDJStream(track, await this.playlistRecording(track));
  }

  private lastPlaylistDecision = '';
  private lastBackingCheck = '';

  private checkPlaylistBacking(track: Track, url: string, plan: DJTransitionConfig) {
    const candidate = this.instrumentalCache.get(AudioEngine.cleanId(track.id));
    if (!candidate || !plan.syncRate || plan.isCustom || plan.compases < 4 ||
        !url.startsWith('blob:') || navigator.onLine === false || this.isDownloadedContextActive() ||
        getSourceOverride(track.id) || isLocalTrackId(track.id)) return;
    const duration = djTransitionService.calculateDurationSeconds(plan.tempoA ?? 120, plan.compases) * plan.syncRate;
    const start = plan.mixInSec ?? 0;
    const key = JSON.stringify([url, candidate.sourceId, start, duration]);
    if (this.lastBackingCheck === key) return;
    this.lastBackingCheck = key;
    const sequence = this.playSequenceId;
    void inspectBufferedBacking(track, url, candidate.sourceId, start, duration).catch(() => null).then(shift => {
      if (sequence !== this.playSequenceId || this.preloadedNext?.offlineUrl !== url ||
          !this.playlistMixActive() || this.karaokeState.active || this.lastBackingCheck !== key) return;
      console.debug('[DJ playlist]', sequence, shift === null ? 'backing-unverified' : 'backing-aligned', shift);
    });
  }

  private preparePlaylistQueue(current: Track, next: Track, seconds: number, duration: number, fusion: boolean) {
    if (!this.playlistMixActive() || this.karaokeState.active || !usePlayerStore.getState().isPlaying || this.currentTrackId !== current.id) return;
    const src = this.audio?.src || '';
    if (this.activeMixSequence !== this.playSequenceId && src && (this.djMeasuredSequence !== this.playSequenceId || this.djMeasuredSource !== src) &&
        seconds >= Math.min(12, duration / 4)) {
      this.djMeasuredSequence = this.playSequenceId;
      this.djMeasuredSource = src;
      const videoId = playlistSourceVideo(src);
      if (this.usePlaylistDeck(current.id) && (videoId || src.startsWith('blob:'))) {
        void analyzeTrackAudio(current, { measureEnd: true, videoId, audioUrl: src });
      }
    }
    // Start independently of standby deck availability. Leave time for the
    // first analysis batch and for two complete recordings to arrive.
    if (seconds >= Math.min(20, duration / 4) && duration - seconds > 25 && this.canMashup()) this.prepareMix(next);
    const depth = playlistPreloadDepth(seconds, duration, fusion);
    if (!depth || this.isPreloadingNext) return;
    if (!AudioEngine.isSameTrack(this.preloadedNext?.track, next)) {
      if (Date.now() - this.lastPreloadAttempt > 3000) {
        this.lastPreloadAttempt = Date.now();
        void this.preloadUpcomingTracks(undefined, true);
      }
      return;
    }
    if (duration - seconds > 30 && this.canMashup()) {
      if (this.preparedMix && this.preparedMix.key === this.mixPair()?.key) return;
    }
    if (navigator.onLine === false || (navigator as Navigator & {connection?:{saveData?:boolean}}).connection?.saveData) return;
    if (Date.now() - this.lastStandbyCheck < 1500) return;
    this.lastStandbyCheck = Date.now();
    const [first, second] = usePlayerStore.getState().getUpcomingTracks(2);
    if (!AudioEngine.isSameTrack(first, next) || !second || second.id === current.id || second.id === next.id ||
        !this.usePlaylistDeck(second.id) || findDeviceMatch(second) || this.isDownloadedContextActive()) return;
    if (this.djStandby?.forId === next.id && this.djStandby.id === second.id) return;
    if (depth !== 2 && !djTransitionService.getPlannedTransition(next, second, true, true).syncRate) return;
    // Do not touch the live decks for C. Promote this buffer when B becomes active.
    this.djStandby = { forId: next.id, id: second.id, audio: this.readPlaylistRecording(second).catch(() => null) };
    console.info('[DJ] Segunda pista preparada en cola para la fusión:', second.name);
  }

  private checkCrossfade(curSec: number, durSec: number) {
    if (this.isAuditioning || this.isSeeking || this.isCrossfading || !durSec || durSec < 15) return;
    // Sleep timer about to stop the music: no mix into the next song
    if (sleepTimerHoldsTransition()) return;

    const state = usePlayerStore.getState();
    this.countListening(curSec, state.isPlaying);
    // CRITICAL FIX: If single track repeat (repeatMode === 'one') is active, DO NOT trigger crossfade or transitions!
    // Crossfading into the exact same track fades out the volume and triggers silence.
    if (state.repeatMode === 'one') return;
    if (state.queue && state.queue.length <= 1 && state.repeatMode !== 'off') return;

    // NOTE: Gapless and crossfade are independent settings (as in Spotify). Crossfade is controlled
    // only by 'spotifree_crossfade_enabled', so turning gapless off no longer silently disables it.

    const isDjMode = this.isDJModeEnabled();

    const crossfadeEnabledSaved = typeof window !== 'undefined'
      ? window.localStorage.getItem('spotifree_crossfade_enabled') !== 'false'
      : true;

    // Precedence Check: If neither DJ Mode nor Crossfade is enabled, exit immediately
    if (!isDjMode && !crossfadeEnabledSaved) return;

    const crossfadeSec = this.getConfiguredCrossfadeSec();

    const curTrack = state.currentTrack;
    const nextTrack = state.getNextTrack?.();
    if (!this.playlistMixActive() && (isLocalTrackId(curTrack?.id) || isLocalTrackId(nextTrack?.id) || findDeviceMatch(curTrack) || findDeviceMatch(nextTrack))) return;
    if (!nextTrack) return;

    let djConfig: DJTransitionConfig | null = null;
    let effectiveCrossfade = crossfadeSec;

    // CRITICAL USER REQUIREMENT:
    // If BOTH DJ Mode and Crossfade are activated in settings:
    // DJ MODE PREVAILS (prevalece) while Crossfade does NOT act!
    if (isDjMode) {
      if (curTrack && nextTrack) {
        // Real measured BPM / key / energy + per-session variety (or the user's saved transition)
        const playlist = this.playlistMixActive();
        if (playlist) {
          const candidate = djTransitionService.getPlannedTransition(curTrack, nextTrack, true, true);
          this.preparePlaylistQueue(curTrack, nextTrack, curSec, durSec, !!candidate.syncRate);
          const outgoing = getTrackAnalysis(curTrack.id);
          const incoming = getTrackAnalysis(nextTrack.id);
          const source = this.audio?.src;
          const queued = this.preloadedNext;
          const sameOutgoing = matchesPlaylistRecording(outgoing?.recording, source,
            isLocalTrackId(curTrack.id) ? AudioEngine.cleanId(curTrack.id) : undefined);
          const ready = this.activeEngine === 'html5' && this.currentSpeedRate === 1 &&
            this.currentTrackId === curTrack.id && !!sameOutgoing && !!outgoing?.tail?.voiced &&
            Math.abs((outgoing.durationSec ?? 0) - durSec) < 1 &&
            !!queued?.offlineUrl && AudioEngine.isSameTrack(queued.track, nextTrack) &&
            !!incoming?.head?.voiced && matchesPlaylistRecording(incoming.recording, queued.offlineUrl,
              isLocalTrackId(nextTrack.id) ? AudioEngine.cleanId(nextTrack.id) : undefined);
          djTransitionService.setPlaylistDecks(curTrack, nextTrack, ready);
          if (ready && candidate.syncRate && queued?.offlineUrl && durSec - curSec > 45 && !this.isPreloadingNext) {
            this.checkPlaylistBacking(nextTrack, queued.offlineUrl, candidate);
          }
          const rejection = 'fusionRejected' in candidate ? candidate.fusionRejected : undefined;
          const decision = !candidate.syncRate ? rejection || 'manual-or-handoff'
            : ready ? 'prepared'
            : this.activeEngine !== 'html5' || this.currentSpeedRate !== 1 ? 'playback-mode'
            : this.currentTrackId !== curTrack.id || !sameOutgoing ? 'recording-a'
            : !outgoing?.tail?.voiced ? 'outro-analysis'
            : Math.abs((outgoing.durationSec ?? 0) - durSec) >= 1 ? 'duration-a'
            : !queued?.offlineUrl || !AudioEngine.isSameTrack(queued.track, nextTrack) ? 'preload-b'
            : !incoming?.head?.voiced ? 'intro-analysis' : 'recording-b';
          const signature = JSON.stringify([this.playSequenceId, curTrack.id, nextTrack.id, decision]);
          if (signature !== this.lastPlaylistDecision) {
            this.lastPlaylistDecision = signature;
            console.debug('[DJ playlist]', this.playSequenceId, hashString(JSON.stringify([curTrack.id, nextTrack.id])), candidate.syncRate ? 'candidate' : 'transition', decision);
          }
        }
        djConfig = djTransitionService.getPlannedTransition(curTrack, nextTrack, playlist);
        effectiveCrossfade = djTransitionService.calculateDurationSeconds(djConfig.tempoA ?? 120, djConfig.compases);
      } else {
        effectiveCrossfade = 3.8;
      }
    } else {
      // Standard crossfade with user-configured duration (1s - 12s)
      effectiveCrossfade = crossfadeSec;
      djConfig = null;
    }


    const mixing = this.activeMixSequence === this.playSequenceId;
    if (this.preparedMix && this.preparedMix.key !== this.mixPair()?.key) {
      this.preparedMix = undefined;
      this.mixAttempt = '';
      this.updateRows(this.mixRows.filter(r => r.active));
    }
    const prepared = this.preparedMix && this.preparedMix.key === this.mixPair()?.key ? this.preparedMix : undefined;
    if (prepared || (mixing && isDjMode)) {
      djConfig = null;
      effectiveCrossfade = 3;
    }
    if (effectiveCrossfade <= 0) return;
    // Opening seconds of a track, or recent crossfade completion, must NEVER trigger crossfade
    if (Date.now() - this.lastTrackStartTime < 5000) return;
    if (Date.now() - this.lastCrossfadeFinishTime < 15000) return;
    if (curSec < 10 || durSec < 20) return;

    // Silence Truncation & Outro Dead Air Elimination:
    // Spotify duration represents true studio audio length. YouTube videos often include
    // 5-25 seconds of outro cards, silent credits, or sponsors after the music ends.
    // Guard against 30s preview metadata (e.g. from iTunes / Apple Music): previews are NOT full studio duration.
    const isApplePreviewMs = Boolean(curTrack && curTrack.duration_ms > 0 && curTrack.duration_ms <= 35000);
    const spotifyDurationSec = curTrack && curTrack.duration_ms > 0 && !isApplePreviewMs ? curTrack.duration_ms / 1000 : durSec;
    // Never mistake a short pre-roll/mid-roll YouTube ad (20-45s) for the end of a full song
    if (spotifyDurationSec > 45 && durSec < Math.min(45, spotifyDurationSec * 0.6)) return;

    let effectiveTrackEndSec =
      spotifyDurationSec > 45 && spotifyDurationSec < durSec - 2.0 && (durSec - spotifyDurationSec) < 90
        ? Math.max(spotifyDurationSec, durSec - 35)
        : durSec;

    // DJ mode with real analysis: mix out where the music actually ends (not over silent tails),
    // and start the transition exactly on a bar line of song A.
    const curAnalysis = !mixing && isDjMode && curTrack ? getTrackAnalysis(curTrack.id) : null;
    if (curAnalysis?.tempoSource === 'analysis' && typeof curAnalysis.musicEndSec === 'number') {
      if (
        curAnalysis.musicEndSec > 10 &&
        curAnalysis.musicEndSec < effectiveTrackEndSec &&
        effectiveTrackEndSec - curAnalysis.musicEndSec <= 25
      ) {
        effectiveTrackEndSec = curAnalysis.musicEndSec;
      }
    }

    const remaining = Math.max(0, effectiveTrackEndSec - curSec);
    // Embedded players lack fine pitch-preserving rate control. Limit a drifting
    // pair before scheduling it, otherwise A would be cut many seconds early.
    if (djConfig?.syncRate && !djConfig.isCustom && Math.abs(djConfig.syncRate - 1) > 0.006 &&
        (this.activeEngine !== 'html5' || this.currentSpeedRate !== 1 || (this.preloadedNext?.videoId && !this.preloadedNext.offlineUrl))) {
      effectiveCrossfade = Math.min(4, effectiveCrossfade);
      djConfig = { ...djConfig, mixStartSec: undefined, syncRate: undefined, preset: 'fundido',
        volumeEnvelope: 'curva_s', eqMode: 'sin_filtro', title: 'Fundido breve', reason: 'Fuente sin ajuste fino de tempo.' };
    }
    const plannedStart = djConfig?.mixStartSec;
    if (plannedStart !== undefined && Math.abs(plannedStart + effectiveCrossfade - effectiveTrackEndSec) < 4) {
      if (curSec >= plannedStart && !this.isCrossfading && remaining > 0) {
        this.executeCrossfade(effectiveCrossfade, djConfig);
      }
      if (remaining <= effectiveCrossfade + 4 || curSec >= plannedStart) return;
    }

    // Have the next song resolved and cued well before the mix (a mix waiting for the search
    // used to be skipped and the song simply ended). At most one attempt every 5 s, so a
    // failing search is not repeated on every tick.
    if (
      !this.preloadedNext &&
      !this.isPreloadingNext &&
      !this.playlistMixActive() && remaining <= Math.max(45, effectiveCrossfade + 30) &&
      Date.now() - this.lastPreloadAttempt > 5000
    ) {
      this.lastPreloadAttempt = Date.now();
      this.preloadUpcomingTracks();
    }

    // Bar line where the mix should start, only when the measured grid is reliable that late
    // in the song (a wrong "bar line" sounds worse than a plain start).
    const barAlignedStart =
      djConfig && !this.isCrossfading && curAnalysis
        ? snapToBarGrid(curAnalysis, effectiveTrackEndSec - effectiveCrossfade, 'floor')
        : null;
    if (djConfig && !this.isCrossfading && curAnalysis && barAlignedStart !== null) {
      const bar = 240 / curAnalysis.tempo;
      const onBar = barAlignedStart;
      if (onBar > 10 && curSec >= onBar && remaining > 0) {
        this.executeCrossfade(Math.min(effectiveCrossfade, Math.max(2.8, remaining)), djConfig);
        return;
      }
      if (remaining > effectiveCrossfade + bar) return; // wait for the bar line
    }

    // Start simultaneous dual-engine crossfade when remaining reaches effectiveCrossfade
    // If remaining time is shorter than calculated phrase, clamp duration without altering preset
    if (!this.isCrossfading && remaining > 0 && remaining <= effectiveCrossfade) {
      const clampedDuration = Math.min(effectiveCrossfade, Math.max(2.8, remaining));
      this.executeCrossfade(clampedDuration, djConfig, prepared);
    }
  }

  /**
   * Universal Background Preloader for upcoming tracks N+1 and N+2.
   * Ensures zero-lag skipping and flawless instantaneous transitions on both Mobile & Desktop.
   */
  private async prepareQueueSource(track:Track, query:string) {
    const manual=getSourceOverride(track.id);
    const native=/^(?:yt-|rec-ytm?-|sc-|local-)/i.test(AudioEngine.cleanId(track.id));
    if (manual?.startsWith('sc:')) return undefined;
    if (!native && !manual && !this.playlistMixActive()) {
      const known=savedPlayback(track);
      if (known) return known;
      const rows=await this.fetchSourceCandidates(track,true);
      const ranked=rows.find(row=>row.match)?.videoId;
      if (ranked) return ranked;
    }
    const candidate=manual || getAutoSource(track.id) || VIDEO_ID_CACHE.get(query);
    if (candidate && !candidate.startsWith('sc:')) return candidate;
    return (await this.resolveVideoId(query,track.id,track.name,track.artists?.[0]?.name || '',
      track.duration_ms ? track.duration_ms/1000 : undefined)) || undefined;
  }

  public async preloadUpcomingTracks(tracksToPreload?: (Track | null | undefined)[], due = false) {
    // Give the first source priority over speculative queue work.
    if (!due && this.isTransitioning && this.playSequenceId === 1 && Date.now()-this.lastTrackStartTime < 1450) return;
    // Older store/queue hooks also request a preload at play time.
    if (this.playlistMixActive() && !due) return;
    if (this.isPreloadingNext) return;
    // Never re-cue the secondary deck while it is audibly fading in (would restart the incoming song)
    if (this.isCrossfading) return;
    // A transition preview owns both decks: cueing the next song here replaced one of the
    // preview's songs with another song of the playlist
    if (this.isAuditioning) return;
    this.isPreloadingNext = true;
    // Snapshot of the playing track: if it changes while we await the resolver, the result is stale
    const ownerTrackId = this.currentTrackId;
    const ownerSeq = this.playSequenceId;
    try {
      const state = usePlayerStore.getState();
      if (state.repeatMode === 'one') {
        return;
      }

      let upcoming: Track[] = [];
      if (tracksToPreload && tracksToPreload.length > 0) {
        upcoming = tracksToPreload.filter((t): t is Track => Boolean(t && t.id !== this.currentTrackId));
      } else if (typeof state.getUpcomingTracks === 'function') {
        upcoming = state.getUpcomingTracks(2);
      } else {
        const t1 = state.getNextTrack?.();
        if (t1) upcoming.push(t1);
      }

      if (!this.playlistMixActive()) upcoming = upcoming.filter((t) => !isLocalTrackId(t.id) && !findDeviceMatch(t));
      if (upcoming.length === 0) return;

      // 1. Process track N+1 (check offline storage first, else resolve & pre-cue)
      const next1 = upcoming[0];
      if (next1 && next1.id !== this.currentTrackId) {
        const artist1 = next1.artists?.[0]?.name || '';
        const query1 = `${next1.name} ${artist1}`.trim();
        let offlineUrl1 = await this.resolveOfflinePlaybackUrl(next1);
        let buffered: Blob | null = null;
        if (due && !offlineUrl1 && this.usePlaylistDeck(next1.id) && navigator.onLine !== false) {
          const standby = this.djStandby;
          this.djStandby = null;
          const left = this.getDuration() - this.getCurrentTime();
          const prepared = standby?.forId === ownerTrackId && standby.id === next1.id;
          // A jump into the outro should not start a second full download.
          if (prepared || left > 20) {
            const ready = prepared ? standby.audio : this.readPlaylistRecording(next1).catch(() => null);
            const timeout = Math.min(30000, Math.max(50, (left - 15) * 1000));
            buffered = await Promise.race([ready, new Promise<null>(r => setTimeout(() => r(null), timeout))]);
          }
        }

        const videoId1 = !this.usePlaylistDeck(next1.id) && !offlineUrl1 && navigator.onLine !== false
          ? await this.prepareQueueSource(next1,query1) : undefined;

        const expectedNext = tracksToPreload && tracksToPreload.length > 0 ? next1 : usePlayerStore.getState().getNextTrack?.();
        if (
          this.isAuditioning ||
          this.currentTrackId !== ownerTrackId ||
          this.playSequenceId !== ownerSeq ||
          this.isCrossfading ||
          !AudioEngine.isSameTrack(expectedNext, next1)
        ) {
          return;
        }

        if (due && (!this.playlistMixActive() || this.karaokeState.active || (buffered && getSourceOverride(next1.id)))) return;
        if (buffered) offlineUrl1 = URL.createObjectURL(buffered);
        if (due) console.info('[DJ] Precarga de la siguiente pista:', next1.name, buffered ? 'audio completo' : 'fuente directa');
        const next1IsSc = /^sc-(\d+)(?:-dup-\d+)?$/.test(AudioEngine.cleanId(next1.id));
        if (!offlineUrl1 && !videoId1 && next1IsSc && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
          // Warm next SoundCloud track in serverless cache after current track settles
          setTimeout(() => {
            if (this.currentTrackId !== ownerTrackId || this.playSequenceId !== ownerSeq) return;
            void this.prepareSoundCloudTrack(next1).then((promotedVid) => {
              if (promotedVid && this.preloadedNext && AudioEngine.isSameTrack(this.preloadedNext.track, next1)) {
                this.preloadedNext.videoId = promotedVid;
              }
            });
          }, 1400);
        }

        this.preloadedNext = {
          track: next1,
          videoId: videoId1 || undefined,
          query: query1,
          offlineUrl: offlineUrl1 || undefined,
        };

        if (this.isDJModeEnabled()) {
          const cur = usePlayerStore.getState().currentTrack;
          const online = typeof navigator === 'undefined' || navigator.onLine !== false;
          const audioUrl = this.activeEngine === 'html5' ? this.audio?.src : null;
          if (cur && !due && (online || audioUrl?.startsWith('blob:'))) {
            const playlist = this.usePlaylistDeck(cur.id);
            const videoId = playlist ? playlistSourceVideo(audioUrl ?? undefined) : this.currentVideoId;
            void analyzeTrackAudio(cur, { measureEnd: playlist && !!(videoId || audioUrl?.startsWith('blob:')), videoId, audioUrl });
          }
          if (online || offlineUrl1) {
            void analyzeTrackAudio(next1, {
              videoId: videoId1, audioUrl: offlineUrl1,
              measureEnd: this.playlistMixActive() && !!offlineUrl1?.startsWith('blob:'),
            });
          }
        }

        // Cue video on inactive secondary player ready for instant playback (without disturbing active karaoke deck)
        const secPlayer = this.secondaryYtPlayer;
        if (
          !offlineUrl1 &&
          videoId1 &&
          secPlayer &&
          !this.secondaryKaraokeLoadedSource &&
          !this.karaokeState.active &&
          typeof secPlayer.cueVideoById === 'function'
        ) {
          try {
            secPlayer.setVolume?.(0);
            secPlayer.mute?.();
            if (!this.matchesCue(secPlayer,videoId1,0)) this.cueSong(secPlayer,videoId1,0);
          } catch {}
        }

        // Pre-cue inactive HTML5 audio deck for offline blobs or upcoming SoundCloud/HTML5 tracks
        const cueSecHtml5 = () => {
          const secIdx: 0 | 1 = this.activeAudioIndex === 0 ? 1 : 0;
          const secAudio = this.audios[secIdx];
          if (
            !secAudio ||
            this.isCrossfading ||
            this.isAuditioning ||
            Boolean(this.secondaryKaraokeLoadedSource) ||
            this.karaokeState.active ||
            this.currentTrackId !== ownerTrackId ||
            this.playSequenceId !== ownerSeq
          ) {
            return;
          }
          if (this.preloadedNext?.videoId && !offlineUrl1) return;
          const preUrl = offlineUrl1 || this.buildStreamUrl(next1, query1);
          if (secAudio.getAttribute('data-precued-src') !== preUrl) {
            try {
              secAudio.pause();
              secAudio.muted = true;
              secAudio.volume = 0;
              secAudio.preload = 'auto';
              this.setHtml5DeckSource(secIdx, preUrl, 0);
              secAudio.setAttribute('data-precued-src', preUrl);
            } catch {}
          }
        };

        if (offlineUrl1) {
          cueSecHtml5();
        } else if ((next1IsSc || this.activeEngine === 'html5') && !videoId1) {
          const waitMs = Math.max(0, 3200 - (Date.now() - this.lastTrackStartTime));
          if (waitMs === 0) cueSecHtml5();
          else setTimeout(cueSecHtml5, waitMs);
        }
      }

      // 2. Process track N+2 in background (only when online)
      if (!this.playlistMixActive() && upcoming.length > 1 && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
        const next2 = upcoming[1];
        if (next2 && !isLocalTrackId(next2.id) && next2.id !== this.currentTrackId) {
          const artist2 = next2.artists?.[0]?.name || '';
          const query2 = `${next2.name} ${artist2}`.trim();
          if (!VIDEO_ID_CACHE.has(query2) && !(navigator as any).connection?.saveData && !this.isDownloadedContextActive()) {
            void this.prepareQueueSource(next2,query2).catch(()=>{});
          }
        }
      }
    } catch (e) {
      console.warn('[AudioEngine] Preload upcoming tracks error:', e);
    } finally {
      this.isPreloadingNext = false;
    }
  }

  public async preloadUpcomingTrack() {
    return this.preloadUpcomingTracks();
  }

  /**
   * Called when the queue order changes (shuffle on/off, smart shuffle, queue edits).
   * Drops a preloaded "next" song that is no longer next and cues the correct one.
   */
  public refreshPreloadForQueueChange() {
    if (this.isCrossfading) return;
    const expected = usePlayerStore.getState().getNextTrack?.();
    if (this.djStandby && this.djStandby.forId !== this.currentTrackId && this.djStandby.forId !== expected?.id) this.djStandby = null;
    if (this.preloadedNext && AudioEngine.isSameTrack(this.preloadedNext.track, expected)) return;
    this.preloadedNext = null;
    this.lastPreloadAttempt = 0;
    if (expected) this.preloadUpcomingTracks();
  }

  private async executeCrossfade(crossfadeSec: number, djConfig: DJTransitionConfig | null = null, mix?: AudioEngine['preparedMix']) {
    const state = usePlayerStore.getState();
    if (state.repeatMode === 'one') {
      this.isCrossfading = false;
      return;
    }

    this.isCrossfading = true;
    this.secondaryKaraokeLoadedSource = null;
    this.karaokeState = { ...this.karaokeState, active: false };
    const ownerTrackId = this.currentTrackId;
    const ownerSeq = this.playSequenceId;
    // If the preloaded song is no longer the real "next" (shuffle toggled, queue edited, smart shuffle
    // inserted a track...), drop it so the audio always matches the cover/lyrics shown afterwards.
    const expectedNext = state.getNextTrack?.();
    if (this.preloadedNext?.combined) this.preloadedNext = null;
    if (mix && expectedNext && mix.key === this.mixPair()?.key && this.mixPair()?.a.id === expectedNext.id) {
      const url = URL.createObjectURL(mix.blob);
      this.preloadedNext = {track:expectedNext, query:'', offlineUrl:url,
        combined:{...mix.end, name:expectedNext.name + ' × ' + mix.end.name, duration_ms:mix.duration}};
      this.preparedMix = undefined;
    }
    if (this.preloadedNext && !AudioEngine.isSameTrack(this.preloadedNext.track, expectedNext)) {
      this.preloadedNext = null;
    }

    if (!this.preloadedNext) {
      const nextTrack = expectedNext;
      if (!nextTrack || AudioEngine.cleanId(nextTrack.id) === AudioEngine.cleanId(this.currentTrackId)) {
        this.isCrossfading = false;
        return;
      }
      const artistName = nextTrack.artists?.[0]?.name || '';
      const query = `${nextTrack.name} ${artistName}`.trim();
      const offlineUrl = await this.resolveOfflinePlaybackUrl(nextTrack);
      let videoId: string | null | undefined = VIDEO_ID_CACHE.get(query);

      if (this.usePlaylistDeck(nextTrack.id)) videoId = undefined;
      if (!this.usePlaylistDeck(nextTrack.id) && !offlineUrl && !videoId && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
        const nextDur = nextTrack.duration_ms ? nextTrack.duration_ms / 1000 : undefined;
        videoId = (await this.resolveVideoId(query, nextTrack.id, nextTrack.name, artistName, nextDur)) || undefined;
      }
      this.preloadedNext = {
        track: nextTrack,
        videoId: videoId || undefined,
        query,
        offlineUrl: offlineUrl || undefined,
      };
    }

    let nextTrack = this.preloadedNext?.track;
    let nextVideoId = this.preloadedNext?.videoId;
    let nextOfflineUrl = this.preloadedNext?.offlineUrl;
    if (!nextTrack) {
      this.isCrossfading = false;
      return;
    }

    if (!nextOfflineUrl) {
      nextOfflineUrl = (await this.resolveOfflinePlaybackUrl(nextTrack)) || undefined;
      if (nextOfflineUrl && this.preloadedNext) this.preloadedNext.offlineUrl = nextOfflineUrl;
    }

    // If offline and next song isn't downloaded, don't crossfade into silence
    if (!nextOfflineUrl && typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.isCrossfading = false;
      return;
    }

    const nextIsScDirect = /^sc-(\d+)(?:-dup-\d+)?$/.test(AudioEngine.cleanId(nextTrack.id));
    const outIsHtml5 = this.activeEngine === 'html5';
    const inIsHtml5 = Boolean(nextOfflineUrl) || (nextIsScDirect ? !nextVideoId : outIsHtml5);

    if (!inIsHtml5 && !nextVideoId) {
      const artistName = nextTrack.artists?.[0]?.name || '';
      const query = `${nextTrack.name} ${artistName}`.trim();
      nextVideoId = (await this.resolveVideoId(query, nextTrack.id, nextTrack.name, artistName)) || undefined;
      if (nextVideoId && this.preloadedNext) {
        this.preloadedNext.videoId = nextVideoId;
      }
    }

    // A manual skip / new song started while we were resolving: abandon this crossfade
    if (this.isAuditioning || this.currentTrackId !== ownerTrackId || this.playSequenceId !== ownerSeq || !this.isCrossfading) {
      return;
    }

    if (!inIsHtml5 && !nextVideoId) {
      this.isCrossfading = false;
      return;
    }

    // Only two controllable media elements can hold a tight tempo lock.
    const canSync = outIsHtml5 && inIsHtml5 && this.currentSpeedRate === 1;
    if (djConfig?.syncRate && !canSync && !djConfig.isCustom && Math.abs(djConfig.syncRate - 1) > 0.006) {
      djConfig = { ...djConfig, preset: 'fundido', volumeEnvelope: 'curva_s', eqMode: 'sin_filtro', swapPoint: 0.65 };
    }
    const syncRate = canSync && djConfig?.syncRate && Math.abs(djConfig.syncRate - 1) <= 0.035 ? djConfig.syncRate : 1;
    const secYt = this.secondaryYtPlayer;
    // DJ mode: song B enters where it makes sense (after a silent intro, or at its drop)
    const mixInSec = djConfig && typeof djConfig.mixInSec === 'number' && djConfig.mixInSec > 0 ? djConfig.mixInSec : 0;
    if (djConfig) {
      recordTransitionUsed(djConfig.preset, djConfig.intensity || 'smooth');
      console.info(`[DJ] ${djConfig.title || djConfig.preset} (${djConfig.compases} compases, B entra en ${mixInSec.toFixed(1)}s) — ${djConfig.reason || ''}`);
    }

    // Start secondary player muted and at volume 0 (Universal dual-deck simultaneous crossfade)
    if (!inIsHtml5 && secYt && nextVideoId) {
      try {
        if (typeof secYt.mute === 'function') secYt.mute();
        if (typeof secYt.setVolume === 'function') secYt.setVolume(0);
        if (typeof secYt.setPlaybackRate === 'function') secYt.setPlaybackRate(1);
        const currentData = typeof secYt.getVideoData === 'function' ? secYt.getVideoData() : null;
        if (currentData && currentData.video_id === nextVideoId) {
          secYt.seekTo(mixInSec, true);
        } else {
          secYt.loadVideoById({ videoId: nextVideoId, startSeconds: mixInSec });
        }
        secYt.playVideo();
      } catch {}
    } else if (inIsHtml5) {
      try {
        const secIdx: 0 | 1 = this.activeAudioIndex === 0 ? 1 : 0;
        const secAudio = this.secondaryAudio;
        secAudio.volume = 0;
        secAudio.muted = false;
        secAudio.playbackRate = canSync ? syncRate : this.currentSpeedRate;
        if (syncRate !== 1) secAudio.preservesPitch = true;
        const nextUrl = nextOfflineUrl || this.buildStreamUrl(nextTrack, this.preloadedNext.query);
        const alreadyPreCued = secAudio.getAttribute('data-precued-src') === nextUrl && secAudio.readyState >= 1;
        secAudio.removeAttribute('data-precued-src');
        if (alreadyPreCued) {
          if (Math.abs(secAudio.currentTime - mixInSec) > 0.01) {
            try { secAudio.currentTime = mixInSec; } catch {}
          }
        } else {
          this.setHtml5DeckSource(secIdx, nextUrl, mixInSec);
        }
        secAudio.play().catch(() => {});
      } catch {}
    }

    // Schedule Web Audio DSP Strip automations
    this.initAudioContext();
    const outIdx = this.activeAudioIndex;
    const inIdx: 0 | 1 = outIdx === 0 ? 1 : 0;
    const outStrip = this.deckStrips[outIdx];
    const inStrip = this.deckStrips[inIdx];
    const safeTempo = djConfig?.tempoA && djConfig.tempoA > 40 && djConfig.tempoA < 240 ? djConfig.tempoA : 128;

    const startFilters = () => {
      if (!this.audioContext || !outStrip || !inStrip || !outIsHtml5 || !inIsHtml5) return;
      if (this.audioContext.state === 'suspended') {
        this.audioContext.resume().catch(() => {});
      }
      const now = this.audioContext.currentTime;
      cancelScheduledAutomations(outStrip, now);
      cancelScheduledAutomations(inStrip, now);

      if (djConfig) {
        const crossoverTime = now + crossfadeSec * transitionSwapPoint(djConfig);
        const preset = djConfig.preset || 'automatica';
        const eqMode = djConfig.eqMode || 'intercambio_graves_central';
        const fxMode = djConfig.fxMode || 'ninguno';

        // 1. Low-End Clash Prevention & Bass Swap (-40dB cut on outgoing, incoming pre-cut to -40dB then snapping to 0dB)
        if (eqMode === 'intercambio_graves_central' || preset === 'automatica' || preset === 'corte') {
          scheduleBassSwap(outStrip, inStrip, crossoverTime, now);
        }

        // 1b. Vocal Blend (Mezcla de voces): Lows ducked (-36dB) on both decks while mid frequencies (+2.5dB) are lifted
        if (preset === 'mezcla_voces') {
          outStrip.eqLow.gain.setValueAtTime(0, now);
          outStrip.eqLow.gain.setTargetAtTime(-36, now, 0.05);
          outStrip.eqMid.gain.setValueAtTime(0, now);
          outStrip.eqMid.gain.setTargetAtTime(2.5, now, 0.05);

          inStrip.eqLow.gain.setValueAtTime(-36, now);
          inStrip.eqMid.gain.setValueAtTime(0, now);
          inStrip.eqMid.gain.setTargetAtTime(2.0, now, 0.05);

          inStrip.eqLow.gain.setTargetAtTime(0, crossoverTime, 0.02);
          outStrip.eqMid.gain.setTargetAtTime(0, crossoverTime, 0.1);
        }

        // 2. Resonant Filter Sweeps
        if (preset === 'filtro') {
          scheduleResonantHPFSweep(outStrip, now, crossfadeSec, 20, 18000, 3.0);
          inStrip.eqLow.gain.setValueAtTime(-40, now);
          inStrip.eqLow.gain.setTargetAtTime(0, crossoverTime, 0.02);
        } else if (eqMode === 'filtro_paso_bajo') {
          scheduleResonantLPFSweep(outStrip, now, crossfadeSec, 20000, 80, 2.5);
        }

        // 3. Beat-Synchronized Echo Delay
        if (preset === 'eco_out' || fxMode === 'eco') {
          scheduleBeatDelay(outStrip, crossoverTime, crossfadeSec * 0.5, safeTempo, 0.75, 0.65);
          inStrip.eqLow.gain.setValueAtTime(0, now);
        }

        // 4. Accelerating Loop Stutter Roll / Rhythm Repetition
        if (preset === 'beat_roll' || preset === 'repeticion_ritmo' || fxMode === 'repeticion_loop' || fxMode === 'distorsion_wash') {
          scheduleLoopStutter(outStrip, now + crossfadeSec * 0.25, crossfadeSec * 0.73, safeTempo);
          scheduleResonantHPFSweep(outStrip, now + crossfadeSec * 0.3, crossfadeSec * 0.65, 40, 8000, 2.5);
          inStrip.eqLow.gain.setValueAtTime(-40, now);
          inStrip.eqLow.gain.setTargetAtTime(0, now + crossfadeSec * 0.98, 0.02);
        }

        // The media elements own gain. A second ramp on each strip would square the fade.
      } else {
        // Pure standard crossfade (DJ mode OFF): keep both strips at unity.
        outStrip.outputNode.gain.setValueAtTime(1.0, now);
        inStrip.outputNode.gain.setValueAtTime(1.0, now);
      }
    };

    const tracePlaylist = this.playlistMixActive() && !!djConfig;
    if (tracePlaylist) console.debug('[DJ playlist]', ownerSeq, 'scheduled', djConfig?.preset, canSync && !!djConfig?.syncRate);
    const plannedOverlapSec = crossfadeSec;
    const plannedSwapSec = djConfig?.syncRate ? plannedOverlapSec * transitionSwapPoint(djConfig) : 0;
    let durationMs = crossfadeSec * 1000;
    let accumulatedCrossfadeMs = 0;
    let lastTick = Date.now();
    let waitingSince = Date.now();
    let isDeckBReady = false;
    let aligned = false;
    let lastRateOut = 1;

    if (this.crossfadeInterval !== null) {
      clearInterval(this.crossfadeInterval);
    }

    this.crossfadeInterval = window.setInterval(() => {
      const now = Date.now();

      if (this.currentTrackId !== ownerTrackId || this.playSequenceId !== ownerSeq) {
        this.resetTransitionState();
        return;
      }

      if (!usePlayerStore.getState().isPlaying) {
        lastTick = now;
        return;
      }

      const curMasterVol = usePlayerStore.getState().isMuted ? 0 : this.getEffectiveVolume();

      // Ready-State Gate: Verify secondary player is actively outputting audio before advancing crossfade
      {
        let ready = false;
        if (!inIsHtml5) {
          const curSecYt = this.secondaryYtPlayer;
          if (curSecYt && typeof curSecYt.getPlayerState === 'function') {
            const pState = curSecYt.getPlayerState();
            const ct = typeof curSecYt.getCurrentTime === 'function' ? curSecYt.getCurrentTime() : 0;
            ready = pState === 1 && ct >= Math.max(0, mixInSec - 0.5);
          }
        } else {
          const curSecAudio = this.secondaryAudio;
          ready = !!(curSecAudio && curSecAudio.readyState >= 3 && !curSecAudio.seeking && !curSecAudio.paused);
        }

        if (!ready) {
          if (now - waitingSince > 4500) {
            if (tracePlaylist) console.debug('[DJ playlist]', ownerSeq, 'incoming-timeout');
            this.resetTransitionState();
            return;
          }
          if (isDeckBReady) {
            isDeckBReady = false;
            if (this.audioContext && outStrip && inStrip) {
              cancelScheduledAutomations(outStrip, this.audioContext.currentTime);
              cancelScheduledAutomations(inStrip, this.audioContext.currentTime);
            }
          }
          // Keep outgoing deck at master volume and incoming deck strictly muted/zero until ready
          if (!outIsHtml5) {
            try {
              if (this.ytPlayer?.setVolume) this.ytPlayer.setVolume(Math.round(curMasterVol * 100));
            } catch {}
          } else if (this.audio) {
            this.audio.volume = curMasterVol;
          }
          if (!inIsHtml5) {
            try {
              this.secondaryYtPlayer?.mute?.();
              this.secondaryYtPlayer?.setVolume?.(0);
            } catch {}
          } else if (this.secondaryAudio) {
            this.secondaryAudio.volume = 0;
          }
          lastTick = now;
          return;
        } else if (!isDeckBReady) {
          isDeckBReady = true;
          const left = outIsHtml5 ? this.audio.duration - this.audio.currentTime
            : this.ytPlayer?.getDuration?.() - this.ytPlayer?.getCurrentTime?.();
          if (Number.isFinite(left) && left > 0) {
            crossfadeSec = Math.min(crossfadeSec, left);
            durationMs = Math.min(durationMs, accumulatedCrossfadeMs + crossfadeSec * 1000);
          }
          if (!aligned && djConfig?.syncRate && djConfig.mixStartSec != null && canSync) {
            aligned = true;
            const late = this.audio.currentTime - djConfig.mixStartSec;
            const target = mixInSec + late * syncRate;
            // A seek or a slow decoder can land inside the mix. Keep the original
            // beat relationship and endpoint, but always begin with B silent.
            if (late >= 0 && late < plannedOverlapSec - 0.5 && target < this.secondaryAudio.duration) {
              // The remaining media time already accounts for the late start.
              crossfadeSec = Math.min(crossfadeSec, plannedOverlapSec - late);
              durationMs = crossfadeSec * 1000;
              if (Math.abs(target - this.secondaryAudio.currentTime) > 0.035) {
                this.secondaryAudio.currentTime = target;
                isDeckBReady = false;
                lastTick = now;
                return;
              }
            }
          }
          if (tracePlaylist && aligned && djConfig?.syncRate && djConfig.mixStartSec != null && !djConfig.isCustom) {
            const late = Math.max(0, this.audio.currentTime - djConfig.mixStartSec);
            const remainingToSwap = plannedSwapSec - late;
            djConfig = { ...djConfig, swapPoint: Math.max(0.2, Math.min(0.8, remainingToSwap / crossfadeSec)) };
          }
          if (tracePlaylist) console.debug('[DJ playlist]', ownerSeq, 'started');
          startFilters();
          lastTick = now;
          if (!inIsHtml5 && this.secondaryYtPlayer && !usePlayerStore.getState().isMuted) {
            try {
              this.secondaryYtPlayer.unMute?.();
              this.secondaryYtPlayer.setVolume?.(0);
            } catch {}
          }
          if (djConfig && this.audioContext) {
            this.stopAuxiliaryTransitionFX();
            const layers = transitionFXLayers(djConfig, crossfadeSec);
            this.activeAuxFX = playTransitionLayers(this.audioContext, layers, safeTempo, curMasterVol * djFxLevelGain());
          }
          if (djConfig) nativeTransitionFx(djConfig, crossfadeSec);
        }
      }

      waitingSince = now;
      const delta = now - lastTick;
      lastTick = now;
      accumulatedCrossfadeMs += delta;
      const progress = Math.min(1, Math.max(0, accumulatedCrossfadeMs / durationMs));

      let outVol: number;
      let inVol: number;

      if (djConfig) {
        const g = computeTransitionGains(djConfig, progress, crossfadeSec);
        outVol = g.outVol * curMasterVol;
        inVol = g.inVol * curMasterVol;
        if (g.rateOut !== lastRateOut) {
          lastRateOut = g.rateOut;
          try { if (!outIsHtml5 && this.ytPlayer?.setPlaybackRate) this.ytPlayer.setPlaybackRate(g.rateOut); } catch {}
          try { if (outIsHtml5 && this.audio) this.audio.playbackRate = g.rateOut; } catch {}
        }
      } else {
        outVol = Math.cos(progress * 0.5 * Math.PI) * curMasterVol;
        inVol = Math.sin(progress * 0.5 * Math.PI) * curMasterVol;
      }

      if (!outIsHtml5) {
        const curActiveYt = this.ytPlayer;
        if (curActiveYt && typeof curActiveYt.setVolume === 'function') {
          try { curActiveYt.setVolume(Math.round(outVol * 100)); } catch {}
        }
      } else if (this.audio) {
        this.audio.volume = Math.max(0, Math.min(1, outVol));
      }

      if (!inIsHtml5) {
        const curSecYt = this.secondaryYtPlayer;
        if (curSecYt) {
          try {
            if (inVol > 0 && !usePlayerStore.getState().isMuted && typeof curSecYt.unMute === 'function') {
              curSecYt.unMute();
            }
            if (typeof curSecYt.setVolume === 'function') {
              curSecYt.setVolume(Math.round(inVol * 100));
            }
          } catch {}
        }
      } else if (this.secondaryAudio) {
        this.secondaryAudio.volume = Math.max(0, Math.min(1, inVol));
      }

      // Ease B back to its natural tempo after A has faded into the background.
      if (syncRate !== 1 && progress >= 0.8 && this.secondaryAudio) {
        this.secondaryAudio.playbackRate = 1 + (syncRate - 1) * (1 - progress) / 0.2;
      }
      // When crossfade finishes:
      if (progress >= 1) {
        this.finishCrossfade(crossfadeSec);
        if (tracePlaylist && isDeckBReady) console.debug('[DJ playlist]', ownerSeq, 'envelope-completed');
      }
    }, 25);
  }

  /**
   * Resets active crossfade and automix transitions cleanly.
   * Clears Web Audio automations, stops secondary players, and restores active deck volume.
   */
  public resetTransitionState() {
    if (this.crossfadeInterval !== null) {
      clearInterval(this.crossfadeInterval);
      this.crossfadeInterval = null;
    }
    this.isCrossfading = false;
    this.isTransitioning = false;
    this.djStandby = null;
    if (this.preloadedNext?.combined && this.preloadedNext.offlineUrl) URL.revokeObjectURL(this.preloadedNext.offlineUrl);
    this.preloadedNext = null;
    this.stopAuxiliaryTransitionFX();
    if (this.audioContext) {
      const now = this.audioContext.currentTime;
      if (this.deckStrips[0]) cancelScheduledAutomations(this.deckStrips[0], now);
      if (this.deckStrips[1]) cancelScheduledAutomations(this.deckStrips[1], now);
    }
    // Stop secondary player safely
    try {
      const secYt = this.secondaryYtPlayer;
      if (secYt) {
        if (typeof secYt.setVolume === 'function') secYt.setVolume(0);
        if (typeof secYt.stopVideo === 'function') secYt.stopVideo();
        else if (typeof secYt.pauseVideo === 'function') secYt.pauseVideo();
      }
      const secAudio = this.secondaryAudio;
      if (secAudio) {
        secAudio.volume = 0;
        secAudio.pause();
        secAudio.currentTime = 0;
      }
    } catch {}
    // Restore primary player volume
    const masterVolume = usePlayerStore.getState().isMuted ? 0 : this.getEffectiveVolume();
    try {
      if (this.activeEngine === 'youtube' && this.ytPlayer) {
        if (typeof this.ytPlayer.unMute === 'function') this.ytPlayer.unMute();
        if (typeof this.ytPlayer.setVolume === 'function') this.ytPlayer.setVolume(Math.round(masterVolume * 100));
      } else if (this.audio) {
        this.audio.volume = Math.max(0, Math.min(1, masterVolume));
      }
    } catch {}
  }

  /**
   * Atomic finalizer for crossfade and Automix transitions.
   * Ensures the incoming song continues playing seamlessly from its elapsed time
   * without skipping, avoids false-positive ad detection, and smoothly pauses the outgoing player.
   */
  private finishCrossfade(crossfadeSec = 0) {
    if (!this.isCrossfading) return;
    this.isCrossfading = false;
    this.lastCrossfadeFinishTime = Date.now();

    if (this.crossfadeInterval !== null) {
      clearInterval(this.crossfadeInterval);
      this.crossfadeInterval = null;
    }

    this.stopAuxiliaryTransitionFX();
    if (this.audioContext) {
      const now = this.audioContext.currentTime;
      if (this.deckStrips[0]) cancelScheduledAutomations(this.deckStrips[0], now);
      if (this.deckStrips[1]) cancelScheduledAutomations(this.deckStrips[1], now);
    }

    const state = usePlayerStore.getState();
    const combined = this.preloadedNext?.combined;
    const nextTrack = combined || this.preloadedNext?.track || state.getNextTrack?.();
    const nextVideoId = this.preloadedNext?.videoId;
    const nextQuery = this.preloadedNext?.query;
    const nextOfflineUrl = this.preloadedNext?.offlineUrl;
    this.preloadedNext = null;

    if (!nextTrack) {
      this.startProgressTicker();
      return;
    }

    const masterVolume = state.isMuted ? 0 : this.getEffectiveVolume();
    const oldYtIndex = this.activeYtIndex;
    const oldAudioIndex = this.activeAudioIndex;
    const isMobile = this.isMobileOrPWA();
    const nextIsScDirect = /^sc-(\d+)(?:-dup-\d+)?$/.test(AudioEngine.cleanId(nextTrack.id));
    const nextIsHtml5 = Boolean(nextOfflineUrl) || (nextIsScDirect ? !nextVideoId : this.activeEngine === 'html5');

    // Is the secondary deck really outputting the incoming song? On mobile it may have been blocked.
    let secondaryIsPlayingIncoming = false;
    try {
      if (!nextIsHtml5) {
        const sec = this.secondaryYtPlayer;
        const st = sec && typeof sec.getPlayerState === 'function' ? sec.getPlayerState() : -1;
        const ct = sec && typeof sec.getCurrentTime === 'function' ? sec.getCurrentTime() : 0;
        const vid = sec && typeof sec.getVideoData === 'function' ? sec.getVideoData()?.video_id : null;
        secondaryIsPlayingIncoming = (st === 1 || st === 3 || ct > 0) && (!nextVideoId || !vid || vid === nextVideoId);
      } else {
        const secA = this.secondaryAudio;
        secondaryIsPlayingIncoming = Boolean(secA && !secA.paused && secA.currentTime > 0);
      }
    } catch {}

    // Alternate active deck when the incoming deck is playing (always on desktop; on mobile only if it
    // actually started). If we stay on the same deck, the incoming song is force-loaded on it below,
    // so the audio can never keep playing the OLD song while the UI shows the new cover/lyrics.
    if (!isMobile || secondaryIsPlayingIncoming) {
      this.activeYtIndex = oldYtIndex === 0 ? 1 : 0;
      this.activeAudioIndex = oldAudioIndex === 0 ? 1 : 0;
    } else {
      this.activeYtIndex = 0;
      this.activeAudioIndex = 0;
    }

    djTransitionService.clearPlaylistDecks();
    this.currentTrackId = nextTrack.id;
    this.currentTrackQuery = nextQuery || `${nextTrack.name} ${nextTrack.artists?.[0]?.name || ''}`.trim();
    const finishSeq = ++this.playSequenceId;
    if (this.mixUrl) URL.revokeObjectURL(this.mixUrl);
    this.mixUrl = combined ? nextOfflineUrl : undefined;
    if (this.activeMixSequence === finishSeq - 1) {
      this.mixCooldown = 600;
      this.mixClock = undefined;
    }
    this.activeMixSequence = combined ? finishSeq : -1;
    this.updateRows(combined ? this.mixRows.filter(r => !r.active && r.second === combined.id)
      .map(row => ({...row,active:true})) : []);
    // Shield incoming track from spurious pauses, unstarted state drops, or premature ad-skips
    this.isTransitioning = true;
    setTimeout(() => {
      if (this.playSequenceId === finishSeq) this.isTransitioning = false;
    }, 3500);

    const swappedDecks = !nextIsHtml5 ? oldYtIndex !== this.activeYtIndex : oldAudioIndex !== this.activeAudioIndex;

    // 2. Silence and stop ALL outgoing / unused decks across BOTH engines so two tracks never overlap
    const keepYt = !nextIsHtml5 ? this.ytPlayers[this.activeYtIndex] : null;
    const keepAudio = nextIsHtml5 ? this.audios[this.activeAudioIndex] : null;
    for (const p of this.ytPlayers) {
      if (p && p !== keepYt) {
        this.silenceYtDeck(p, true);
        try { p.setPlaybackRate?.(1); } catch {}
      }
    }
    for (const a of this.audios) {
      if (a && a !== keepAudio) {
        this.silenceHtml5Deck(a, true);
      }
    }

    // 3. Bring incoming player to full volume and ensure it continues playing
    let detectedVideoId = nextVideoId || null;
    let elapsedSeconds = crossfadeSec > 0 ? crossfadeSec : 0;

    if (!nextIsHtml5) {
      this.activeEngine = 'youtube';
      const newPlayer = this.ytPlayers[this.activeYtIndex];
      if (newPlayer) {
        try {
          if (!state.isMuted && typeof newPlayer.unMute === 'function') newPlayer.unMute();
          if (typeof newPlayer.setVolume === 'function') newPlayer.setVolume(Math.round(masterVolume * 100));
          if (typeof newPlayer.setPlaybackRate === 'function') newPlayer.setPlaybackRate(1);

          // Force load when the deck is not playing song B (same deck reused on mobile, unbuffered
          // secondary, or a different video cued) so audio always matches the track shown in the UI.
          if (nextVideoId && typeof newPlayer.loadVideoById === 'function') {
            const pState = typeof newPlayer.getPlayerState === 'function' ? newPlayer.getPlayerState() : -1;
            const loadedVid = typeof newPlayer.getVideoData === 'function' ? newPlayer.getVideoData()?.video_id : null;
            const wrongVideo = Boolean(loadedVid && loadedVid !== nextVideoId);
            if (!swappedDecks || wrongVideo || (pState !== 1 && pState !== 3)) {
              newPlayer.loadVideoById({ videoId: nextVideoId, startSeconds: swappedDecks ? 0 : Math.max(0, crossfadeSec) });
            }
          }
          if (typeof newPlayer.playVideo === 'function') newPlayer.playVideo();

          const data = typeof newPlayer.getVideoData === 'function' ? newPlayer.getVideoData() : null;
          if (swappedDecks && data && data.video_id) {
            detectedVideoId = data.video_id;
          }
          if (!swappedDecks) {
            this.lastTrackStartTime = Date.now();
          }

          if (swappedDecks && typeof newPlayer.getCurrentTime === 'function') {
            const ct = newPlayer.getCurrentTime();
            if (isFinite(ct) && ct > 0) {
              elapsedSeconds = ct;
            }
          }
        } catch {}
      }
    } else {
      this.activeEngine = 'html5';
      const newAudio = this.audios[this.activeAudioIndex];
      if (newAudio) {
        try {
          const targetUrl = nextOfflineUrl || (nextQuery || nextIsScDirect ? this.buildStreamUrl(nextTrack, nextQuery || '') : '');
          if (targetUrl && (!swappedDecks || !secondaryIsPlayingIncoming)) {
            this.setHtml5DeckSource(this.activeAudioIndex, targetUrl, 0);
            elapsedSeconds = 0;
          }
          newAudio.muted = false;
          newAudio.playbackRate = this.currentSpeedRate;
          newAudio.preservesPitch = this.currentPreservesPitch;
          newAudio.volume = Math.max(0, Math.min(1, masterVolume));
          newAudio.play().catch(() => {});
          if (isFinite(newAudio.currentTime) && newAudio.currentTime > 0) {
            elapsedSeconds = newAudio.currentTime;
          }
        } catch {}
      }
    }

    this.currentVideoId = detectedVideoId;

    // 4. Update player store with Song B and the exact elapsed time
    const original = combined && state.queue.find(t => t.id === combined.id);
    state.completeCrossfadeTrack(original || nextTrack, Math.round(elapsedSeconds * 1000));
    if (combined) usePlayerStore.setState({currentTrack:combined, durationMs:combined.duration_ms});
    usePlayerStore.setState({ isPlaying: true });

    // 5. Resume progress ticker on new active player
    this.startProgressTicker();

    // 6. Automatically preload upcoming tracks N+1 and N+2 in the background
    setTimeout(() => {
      this.preloadUpcomingTracks();
    }, 400);
  }

  /**
   * Smooth manual skip transition for continuous audio continuity.
   * Performs an accelerated downbeat transition rather than an instant cold cut.
   */
  public async transitionToNextTrack(nextTrack: Track): Promise<void> {
    if (!nextTrack) return;
    const pair = this.mixPair();
    if (!this.isCrossfading && pair && pair.a.id === nextTrack.id && this.preparedMix?.key === pair.key) {
      await this.executeCrossfade(1.5, null, this.preparedMix);
      return;
    }

    if (this.isCrossfading) {
      this.finishCrossfade();
    }

    const state = usePlayerStore.getState();
    const curTrack = state.currentTrack;
    const artistName = nextTrack.artists?.[0]?.name || '';
    const query = `${nextTrack.name} ${artistName}`.trim();

    this.isTransitioning = true;
    this.isCrossfading = true;

    // Resolve or retrieve videoId for next track
    let videoId: string | null = null;
    if (nextTrack.id && nextTrack.id.startsWith('yt-')) {
      videoId = nextTrack.id.replace('yt-', '');
    } else {
      videoId = await this.resolveVideoId(query);
    }

    if (!videoId) {
      this.isCrossfading = false;
      state.playTrack(nextTrack);
      return;
    }

    this.initAudioContext();
    this.preloadedNext = { track: nextTrack, videoId, query };

    const isDjMode =
      typeof window !== 'undefined' &&
      (window.localStorage.getItem('spotifree_dj_mode') === 'true' ||
        window.localStorage.getItem('spotifree_dj_mode_desktop') === 'true' ||
        Boolean((window as any).__useAIDJStore?.getState?.()?.isDJModeActive));

    // Manual skip: same planned style, but at most 2 bars so the skip feels immediate
    const planned = isDjMode && curTrack ? djTransitionService.getPlannedTransition(curTrack, nextTrack, this.playlistMixActive()) : null;
    const djConfig = planned ? { ...planned, mixStartSec: undefined, syncRate: undefined, compases: Math.min(2, planned.compases || 2) } : null;

    const crossfadeDuration = djConfig
      ? Math.min(6, djTransitionService.calculateDurationSeconds(djConfig.tempoA ?? 120, djConfig.compases))
      : this.getConfiguredCrossfadeSec();

    await this.executeCrossfade(crossfadeDuration, djConfig);
  }

  /**
   * Acoustic DJ Audition Engine.
   * Synthesizes studio preview audio via Web Audio API oscillators, filters & noise envelopes
   * with exact beat-matching, harmonic chords, and DJ transition FX presets.
   */
  public startAcousticAudition(
    config: DJTransitionConfig,
    onProgress: (progress: number) => void,
    onEnded: () => void
  ): boolean {
    this.stopTransitionAudition();
    this.isAuditioning = true;
    this.initAudioContext();
    if (!this.audioContext) return false;

    if (this.audioContext.state === 'suspended') {
      this.audioContext.resume().catch(() => {});
    }

    const safeTempo = config.tempoA && config.tempoA > 40 && config.tempoA < 240 ? config.tempoA : 128;
    const barSec = (4 * 60) / safeTempo;
    const transitionDur = Math.max(2.0, Math.min(16.0, barSec * (config.compases || 2)));
    const leadInSec = 1.5;
    const leadOutSec = 2.0;
    const totalSec = leadInSec + transitionDur + leadOutSec;
    const totalDurationMs = totalSec * 1000;
    const startTime = Date.now();
    const ctx = this.audioContext;
    const now = ctx.currentTime;

    // Master bus
    const masterGain = ctx.createGain();
    masterGain.gain.setValueAtTime(0.18, now);
    masterGain.connect(ctx.destination);

    // Rhythm groove generator (kick + snare)
    const beatSec = 60 / safeTempo;
    const totalBeats = Math.ceil(totalSec / beatSec);

    for (let b = 0; b < totalBeats; b++) {
      const beatTime = now + b * beatSec;
      const isDownbeat = b % 4 === 0;
      const isSnare = b % 2 === 1;

      // Kick on beats 1 and 3
      if (isDownbeat || b % 4 === 2) {
        const osc = ctx.createOscillator();
        const kickGain = ctx.createGain();
        osc.frequency.setValueAtTime(130, beatTime);
        osc.frequency.exponentialRampToValueAtTime(45, beatTime + 0.08);
        kickGain.gain.setValueAtTime(0.35, beatTime);
        kickGain.gain.exponentialRampToValueAtTime(0.001, beatTime + 0.18);
        osc.connect(kickGain);
        kickGain.connect(masterGain);
        osc.start(beatTime);
        osc.stop(beatTime + 0.2);
      }

      // Snare on beats 2 and 4
      if (isSnare) {
        const osc = ctx.createOscillator();
        const snareGain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(220, beatTime);
        snareGain.gain.setValueAtTime(0.2, beatTime);
        snareGain.gain.exponentialRampToValueAtTime(0.001, beatTime + 0.12);
        osc.connect(snareGain);
        snareGain.connect(masterGain);
        osc.start(beatTime);
        osc.stop(beatTime + 0.14);
      }
    }

    // Trigger auxiliary DJ preset effect during the mix window
    this.stopAuxiliaryTransitionFX();
    this.activeAuxFX = playTransitionLayers(ctx, transitionFXLayers(config, transitionDur), safeTempo, djFxLevelGain(), now + leadInSec);

    this.auditionInterval = window.setInterval(() => {
      if (!this.isAuditioning) {
        this.stopTransitionAudition();
        try { masterGain.disconnect(); } catch {}
        return;
      }
      const elapsedMs = Date.now() - startTime;
      const progress = Math.min(1.0, Math.max(0.0, elapsedMs / totalDurationMs));
      onProgress(progress);

      if (elapsedMs >= totalDurationMs) {
        this.stopTransitionAudition();
        try { masterGain.disconnect(); } catch {}
        onEnded();
      }
    }, 40);

    return true;
  }

  /**
   * High-Fidelity DJ Transition Audition with Real Songs.
   * Plays the real ending/outro of Track A into the real beginning of Track B
   * with the exact volume envelope, filter/EQ, and compás duration selected by the user.
   */
  private async previewMediaPair(
    trackA: Track, trackB: Track, config: DJTransitionConfig,
    onProgress: (progress: number) => void, onEnded: () => void
  ): Promise<boolean> {
    const run = this.auditionId;
    // Share one preparation budget across both decks. The downloads may
    // finish in the cache while the editor starts the direct streams.
    const deadline = new Promise<null>(resolve => window.setTimeout(() => resolve(null), 9000));
    const source = async (track: Track) => {
      const file = await this.resolveOfflinePlaybackUrl(track);
      if (file || isLocalTrackId(track.id)) return file;
      // Seek locally for the outgoing deck. Streaming a late range can stall on
      // providers serving small chunks or ignoring a seek during initial load.
      if (!getSourceOverride(track.id) && /^[a-zA-Z0-9]{22}$/.test(AudioEngine.cleanId(track.id))) {
        const videoId = await Promise.race([this.playlistRecording(track), deadline]);
        if (run !== this.auditionId) return null;
        const entry = await Promise.race([readDJStream(track, videoId).catch(() => null), deadline]);
        if (run !== this.auditionId) return null;
        if (entry) {
          const url = URL.createObjectURL(entry);
          this.previewObjectUrls.push(url);
          return url;
        }
        // Keep the selected recording when only the buffered download timed out.
        if (videoId) return this.buildStreamUrl(track, track.name, videoId);
      }
      return this.buildStreamUrl(track, [track.name, track.artists?.[0]?.name].filter(Boolean).join(' '));
    };
    const [urlA, urlB] = await Promise.all([source(trackA), source(trackB)]);
    if (run !== this.auditionId) return false;
    if (!urlA || !urlB) {
      return false;
    }
    const a = new Audio();
    const b = new Audio();
    a.src = urlA;
    b.src = urlB;
    this.previewDecks = [a, b];
    const duration = djTransitionService.calculateDurationSeconds(config.tempoA ?? 120, config.compases);
    const end = getTrackAnalysis(trackA.id)?.musicEndSec ?? trackA.duration_ms / 1000;
    const mixStart = config.mixStartSec ?? Math.max(0, end - duration);
    const start = Math.max(0, mixStart - 6);
    this.initAudioContext();
    const context = this.audioContext;
    const strips = context && config.eqMode === 'intercambio_graves_central' ? [a, b].map(deck => {
      const strip = createDJChannelStrip(context);
      context.createMediaElementSource(deck).connect(strip.inputNode);
      strip.outputNode.connect(context.destination);
      return strip;
    }) : null;
    if (strips) this.previewStrips = strips;
    const entry = config.mixInSec ?? 0;
    const rate = config.syncRate ?? 1;
    const total = mixStart - start + duration + 6;
    a.currentTime = start;
    b.currentTime = entry;
    b.preload = 'auto';
    b.playbackRate = rate;
    b.volume = 0;
    a.volume = usePlayerStore.getState().isMuted ? 0 : this.getEffectiveVolume();
    try {
      await Promise.race([
        a.play(),
        new Promise<never>((_, reject) => window.setTimeout(() => reject(new Error('Preview stalled')), 10000)),
      ]);
    } catch {
      return false;
    }
    if (run !== this.auditionId) return false;
    let started = false;
    const finish = () => {
      if (run !== this.auditionId) return;
      this.stopTransitionAudition();
      onEnded();
    };
    let lastAdvance = performance.now();
    let lastPlayed = -1;
    this.auditionInterval = window.setInterval(() => {
      if (run !== this.auditionId) return;
      if (!started && (a.currentTime >= mixStart || a.ended)) {
        started = true;
        b.play().then(() => {
          if (run !== this.auditionId || !strips || !context) return;
          const now = context.currentTime;
          scheduleBassSwap(strips[0], strips[1], now + duration * transitionSwapPoint(config), now);
        }).catch(finish);
      }
      const elapsed = started ? Math.max(0, (b.currentTime - entry) / rate) : 0;
      const p = Math.min(1, elapsed / duration);
      const volume = usePlayerStore.getState().isMuted ? 0 : this.getEffectiveVolume();
      const gains = computeTransitionGains(config, p, duration);
      a.volume = volume * gains.outVol;
      b.volume = volume * gains.inVol;
      if (p >= 0.8) b.playbackRate = 1 + (rate - 1) * (1 - p) / 0.2;
      const played = started ? mixStart - start + elapsed : a.currentTime - start;
      if (played > lastPlayed + 0.02) {
        lastPlayed = played;
        lastAdvance = performance.now();
      } else if (performance.now() - lastAdvance > 6000) {
        finish();
        return;
      }
      onProgress(Math.min(1, Math.max(0, played / total)));
      if (played >= total || b.ended || b.error || a.error) finish();
    }, 25);
    return true;
  }

  public studioLevels?: import('../utils/stemMix').MixLevels;
  public studioWav?: Blob;
  private mashupWorker?: Worker;
  private cancelMashup?: () => void;
  private mashupSource?: AudioBufferSourceNode;

  public canPreviewMashup() {
    return mashupsEnabled() && this.isDJModeEnabled() &&
      !(window as any).__useAIDJStore?.getState?.()?.isDJModeActive;
  }

  public canMashup() {
    return mashupsEnabled() && this.playlistMixActive();
  }

  private activeMixSequence = -1;
  private mixCooldown = 0;
  private mixClock?: {sequence:number; position:number; at:number};

  private countListening(position:number, playing:boolean) {
    if (this.mixCooldown <= 0) return;
    const previous = this.mixClock;
    const at = performance.now();
    this.mixClock = playing ? {sequence:this.playSequenceId, position, at} : undefined;
    if (!playing || !previous || previous.sequence !== this.playSequenceId) return;
    const elapsed = (at - previous.at) / 1000;
    const progress = position - previous.position;
    if (progress > 0 && progress <= elapsed * 2 + 0.5)
      this.mixCooldown = Math.max(0, this.mixCooldown - Math.min(progress, elapsed + 0.05));
  }
  private renderingPair = false;
  private alternateSequence = -1;
  private retryPair = '';
  private retryAfter = 0;
  public djPairLocked() {
    return this.alternateSequence === this.playSequenceId || this.renderingPair || !!this.preparedMix || this.isCrossfading || this.isAuditioning;
  }
  private mixAttempt = '';
  private preparedMix?: { key: string; blob: Blob; end: Track; duration: number };
  private mixUrl?: string;

  private mixPair() {
    if (isDJPlaylist(usePlayerStore.getState().currentContextId) || this.isAuditioning || this.preparingAudio || this.readyAudio.size || this.mixCooldown > 0 || this.activeMixSequence === this.playSequenceId || !this.canMashup() || this.karaokeState.active || this.currentSpeedRate !== 1) return;
    const state = usePlayerStore.getState();
    if (state.repeatMode === 'one' || state.isShuffle || !state.currentTrack) return;
    const [a,b] = state.getUpcomingTracks(2);
    if (!a || !b || new Set([state.currentTrack.id,a.id,b.id]).size !== 3 ||
        getSourceOverride(a.id) || getSourceOverride(b.id) ||
        djTransitionService.getSavedTransitionConfig(state.currentTrack.id,a.id) ||
        djTransitionService.getSavedTransitionConfig(a.id,b.id)) return;
    if (!selectedMashup(getMixTrackInfo(a),getMixTrackInfo(b),getDJSessionSeed())) return;
    return { a,b,key: JSON.stringify([this.playSequenceId,state.currentContextId,a.id,b.id]) };
  }

  private prepareMix(next: Track) {
    const pair = this.mixPair();
    if (pair && pair.key === this.retryPair && Date.now() < this.retryAfter) return;
    if (this.renderingPair || !pair || pair.a.id !== next.id || pair.key === this.mixAttempt || this.isAuditioning || this.isCrossfading) return;
    const {a,b,key} = pair;
    this.updateRows(this.mixRows.filter(r => r.active));
    this.mixAttempt = key;
    this.preparedMix = undefined;
    const valid = () => !this.isAuditioning && !this.isCrossfading && this.mixPair()?.key === key;
    this.renderingPair = true;
    let reachedWorker = false;
    void this.renderMashup(a,b,valid,()=>{ reachedWorker = true; }).catch(() => undefined).then(output => {
      if (!valid()) return;
      if (!output) {
        const state = usePlayerStore.getState();
        if (this.alternateSequence !== this.playSequenceId && state.durationMs-state.progressMs>55000 &&
            (reachedWorker || this.retryPair===key)) {
          this.alternateSequence = this.playSequenceId;
          window.dispatchEvent(new CustomEvent('spotifree-dj-alternate',{detail:{a:a.id,b:b.id}}));
        }
        return;
      }
      const duration = Math.round(output.length*1000/44100);
      this.preparedMix = {key, blob:output.blob, end:b, duration};
      this.updateRows([...this.mixRows.filter(r => r.active), {first:a.id,second:b.id,duration,
        context:usePlayerStore.getState().currentContextId,active:false}]);
    }).catch(() => { /* Keep the preloaded original on failure. */ })
      .finally(() => {
        this.renderingPair = false;
        if (!reachedWorker && this.retryPair !== key && this.mixAttempt === key) {
          this.retryPair = key;
          this.retryAfter = Date.now()+12000;
          this.mixAttempt = '';
        }
      });
  }

  private async renderMashup(a: Track, b: Track, active: () => boolean, onReady?: () => void) {
    const valid=()=>mashupsEnabled() && active();
    if (!valid()) return;
    const decoder = new OfflineAudioContext(1, 1, 44100);
    const read = async (track: Track) => {
      if (!valid() || track.duration_ms > 600000) return null;
      const queued = this.preloadedNext;
      const local = queued?.track.id === track.id && !queued.combined && queued.offlineUrl?.startsWith('blob:')
        ? queued.offlineUrl : await this.resolveOfflinePlaybackUrl(track,true);
      if (!valid()) return null;
      const decode = async (file: Blob | null) => {
        if (!file || file.size > 24 * 1024 * 1024 || !valid()) return null;
        const audio = await decoder.decodeAudioData(await file.arrayBuffer());
        if (!valid() || audio.duration > 600 ||
            (track.duration_ms > 0 && Math.abs(audio.duration - track.duration_ms / 1000) > 1.5)) return null;
        return audio;
      };
      const pinned = isLocalTrackId(track.id) || !!getSourceOverride(track.id);
      if (pinned && !local) return null;
      // The analysis endpoint can supply a playable excerpt if the full stream is unavailable.
      if (!local && !pinned) {
        const buffered = cachedDJRecording(track.id);
        if (buffered) {
          const ready = await decode(buffered).catch(()=>null);
          if (ready) return ready;
        }
        try {
          const excerpt = await mashupClip(track);
          if (excerpt && valid()) {
            const clip = await decoder.decodeAudioData(await excerpt.arrayBuffer());
            if (valid() && clip.duration >= 15) return clip;
          }
        } catch { /* Try the full stream below. */ }
        if (!valid()) return null;
      }
      const selected = local ? undefined : await this.playlistRecording(track);
      if (!valid()) return null;
      const file = local ? fetch(local).then(r => r.blob()) : readDJStream(track, selected);
      let decoded = await file.then(decode).catch(() => null);
      // A stale recording may decode successfully but be a different cut.
      if (!decoded && valid() && !local && navigator.onLine !== false) {
        const candidates = await this.fetchSourceCandidates(track);
        const alternatives = candidates.filter(c => c.videoId !== selected && c.match && c.kind === 'audio' &&
          !this.failedVideoIds.has(c.videoId) && c.durationSec > 0 &&
          Math.abs(c.durationSec - track.duration_ms / 1000) <= 1.5);
        for (const other of alternatives.slice(0,3)) {
          if (!valid() || decoded) break;
          try { decoded = await decode(await readDJStream(track,other.videoId)); }
          catch { /* Try the next matching recording. */ }
        }
      }
      if (!decoded || !valid()) return null;
      return decoded;
    };
    const karaoke=this.isAuditioning && this.studioLevels?.karaoke;
    const [audioA,audioB]=await Promise.all([read(a),karaoke?null:read(b)]);
    if (!audioA || (!audioB && !karaoke) || !valid()) return undefined;
    const first = audioA.getChannelData(0).slice(), second = audioB?.getChannelData(0).slice() ?? new Float32Array(0);
    const rightA = audioA.numberOfChannels > 1 ? audioA.getChannelData(1).slice() : undefined;
    const rightB = audioB && audioB.numberOfChannels > 1 ? audioB.getChannelData(1).slice() : undefined;
    const transfer = [first.buffer,second.buffer];
    if (rightA) transfer.push(rightA.buffer);
    if (rightB) transfer.push(rightB.buffer);
    type RenderedMix = { length: number; blob: Blob };
    const worker = new Worker(new URL('../workers/audioAnalysis.worker.ts', import.meta.url), { type: 'module' });
    onReady?.();
    this.mashupWorker = worker;
    const output = await new Promise<RenderedMix | undefined>((resolve) => {
      const finish = (samples?: RenderedMix) => {
        clearTimeout(timeout);
        clearInterval(guard);
        worker.terminate();
        if (this.mashupWorker === worker) {
          this.mashupWorker = undefined;
          this.cancelMashup = undefined;
        }
        resolve(samples);
      };
      const timeout = window.setTimeout(() => {audioIssue('El dispositivo tardó demasiado en separar las pistas');finish();}, 300000);
      const guard=window.setInterval(()=>{if(!valid()) finish();},1500);
      this.cancelMashup = () => finish();
      worker.onmessage = event => finish(event.data ?? undefined);
      worker.onerror = () => {audioIssue('No se pudo iniciar el separador de pistas');finish();};
      worker.postMessage({ type: 'mashup', levels: this.isAuditioning ? this.studioLevels : undefined, first, second, rightA, rightB, tempoA:getMixTrackInfo(a).tempo, tempoB:getMixTrackInfo(b).tempo, auto:this.preparingAudio, tags:[a.name,b.name].join(' ') }, transfer);
    });
    if (!output || !valid()) return undefined;
    return output;
  }

  private async composeAudition(a: Track, b: Track, run: number, progress: (p: number) => void, ended: () => void) {
    if ((!this.studioLevels?.karaoke && AudioEngine.isSameTrack(a, b)) || typeof Worker === 'undefined') return false;
    this.initAudioContext();
    const context = this.audioContext;
    if (!context) return false;
    await context.resume();
    const output = await this.renderMashup(a, b, () => run === this.auditionId && this.canPreviewMashup());
    if (!output || run !== this.auditionId || !this.canPreviewMashup()) return false;
    this.studioWav = output.blob;
    const buffer = await context.decodeAudioData(await output.blob.arrayBuffer());
    if (run !== this.auditionId || !this.canPreviewMashup()) return false;
    const source = context.createBufferSource();
    this.mashupSource = source;
    source.buffer = buffer;
    const volume = context.createGain();
    const updateVolume = () => {
      volume.gain.value = usePlayerStore.getState().isMuted ? 0 : this.getEffectiveVolume();
    };
    updateVolume();
    source.connect(volume).connect(context.destination);
    source.onended = () => {
      if (this.auditionId !== run) return;
      this.stopTransitionAudition();
      ended();
    };
    const start = context.currentTime;
    source.start();
    this.auditionInterval = window.setInterval(() => {
      updateVolume();
      progress(Math.min(1, (context.currentTime - start) / buffer.duration));
    }, 100);
    progress(0);
    return true;
  }

  public async startTransitionAudition(
    trackA: Track,
    trackB: Track,
    config: DJTransitionConfig,
    onProgress: (progress: number) => void,
    onEnded: () => void,
    mashup = false
  ): Promise<boolean> {
    if (mashup && !this.canPreviewMashup()) return false;
    if(mashup) this.cancelMashup?.();
    this.stopTransitionAudition();

    // Remember where the main song was, so it can be put back after the preview
    try {
      const mainSec =
        this.activeEngine === 'youtube' && this.ytPlayer && typeof this.ytPlayer.getCurrentTime === 'function'
          ? Number(this.ytPlayer.getCurrentTime()) || 0
          : (usePlayerStore.getState().progressMs || 0) / 1000;
      this.auditionRestore =
        this.activeEngine === 'youtube' && this.currentVideoId
          ? { videoId: this.currentVideoId, sec: mainSec, playerIndex: this.activeYtIndex }
          : null;
    } catch {
      this.auditionRestore = null;
    }
    // A real pause (store + explicit flag) so no watchdog / keep-alive resumes the main song
    // on top of the preview
    if (usePlayerStore.getState().isPlaying) this.pause();

    // Pause regular playback so audio doesn't clash
    if (this.crossfadeInterval !== null) {
      clearInterval(this.crossfadeInterval);
      this.crossfadeInterval = null;
    }
    if (this.progressInterval !== null) {
      clearInterval(this.progressInterval);
      this.progressInterval = null;
    }
    for (const p of this.ytPlayers) {
      if (p && typeof p.pauseVideo === 'function') {
        try { p.pauseVideo(); } catch {}
      }
    }
    for (const a of this.audios) {
      if (a) {
        try { a.pause(); } catch {}
      }
    }
    this.isAuditioning = true;

    const run = this.auditionId;
    if (mashup) {
      const played = await this.composeAudition(trackA, trackB, run, onProgress, onEnded).catch(() => false);
      if (!played && run === this.auditionId) this.stopTransitionAudition();
      return played;
    }
    if ((!getSourceOverride(trackA.id) && !getSourceOverride(trackB.id) && [trackA, trackB].every(t => /^[a-zA-Z0-9]{22}$/.test(AudioEngine.cleanId(t.id)))) || isLocalTrackId(trackA.id) || isLocalTrackId(trackB.id)) {
      const played = await this.previewMediaPair(trackA, trackB, config, onProgress, onEnded).catch(() => false);
      if (run !== this.auditionId || played) return played && run === this.auditionId;
      if (isLocalTrackId(trackA.id) || isLocalTrackId(trackB.id) || (config.syncRate && config.syncRate !== 1)) {
        this.stopTransitionAudition();
        return false;
      }
      this.releasePreviewDecks();
    }
    const resolvePreviewId = async (track: Track) => {
      const manual = getSourceOverride(track.id);
      if (manual && /^[\w-]{11}$/.test(manual)) return manual;
      if (!manual && /^[a-zA-Z0-9]{22}$/.test(AudioEngine.cleanId(track.id))) {
        const recording = await this.playlistRecording(track);
        if (recording) return recording;
      }
      if (track.id === this.currentTrackId && this.currentVideoId) return this.currentVideoId;
      const artist = track.artists?.[0]?.name || '';
      return this.resolveVideoId([track.name, artist].filter(Boolean).join(' '), track.id,
        track.name, artist, track.duration_ms ? track.duration_ms / 1000 : undefined);
    };
    const [videoIdA, videoIdB] = await Promise.all([resolvePreviewId(trackA), resolvePreviewId(trackB)]);
    // Closed (or another preview started) while resolving
    if (!this.isAuditioning || run !== this.auditionId) return false;

    if (!videoIdA || !videoIdB) {
      // Never a synthetic demo instead of the real songs: report it
      this.stopTransitionAudition();
      return false;
    }

    // Same timing as the live mix: duration from the measured BPM and bars, A heard from just
    // before where the live mix would start (end of its music), B from its planned entry point.
    const tempoA = config.tempoA || 128;
    const safeTempo = tempoA > 40 && tempoA < 240 ? tempoA : 128;
    const transitionDur = djTransitionService.calculateDurationSeconds(safeTempo, config.compases || 2);
    const leadInSec = 6;
    const leadOutSec = 6;
    const totalSec = leadInSec + transitionDur + leadOutSec;

    const durA = (trackA.duration_ms || 210000) / 1000;
    const anA = getTrackAnalysis(trackA.id);
    const endA = anA?.tempoSource === 'analysis' && typeof anA.musicEndSec === 'number' && anA.musicEndSec > 30 ? Math.min(anA.musicEndSec, durA) : durA;
    let mixStartA = endA - transitionDur;
    const snappedA = snapToBarGrid(anA, mixStartA, 'floor');
    if (snappedA !== null) mixStartA = snappedA;
    const startSecA = Math.max(0, (config.mixStartSec ?? mixStartA) - leadInSec);
    const startSecB = typeof config.mixInSec === 'number' && config.mixInSec > 0 ? config.mixInSec : 0;

    await this.ensureYouTubeReady();
    if (run !== this.auditionId) return false;
    const p0 = this.ytPlayers[0];
    const p1 = this.ytPlayers[1];

    if (!p0 || !p1) {
      // Never a synthetic demo instead of the real songs: report it
      this.stopTransitionAudition();
      return false;
    }

    // Reset playback rates
    try {
      if (typeof p0.setPlaybackRate === 'function') p0.setPlaybackRate(1);
      if (typeof p1.setPlaybackRate === 'function') p1.setPlaybackRate(1);
    } catch {}

    // Deck A (Track A): 100% volume, start at energetic phrase
    try {
      if (typeof p0.unMute === 'function') p0.unMute();
      if (typeof p0.setVolume === 'function') p0.setVolume(usePlayerStore.getState().isMuted ? 0 : Math.round(100 * this.getEffectiveVolume()));
      p0.loadVideoById({ videoId: videoIdA, startSeconds: startSecA });
      p0.playVideo();
    } catch {}

    // Deck B (Track B): cue at its entry point, paused, until the transition starts
    try {
      if (typeof p1.unMute === 'function') p1.unMute();
      if (typeof p1.setVolume === 'function') p1.setVolume(0);
      if (typeof p1.cueVideoById === 'function') p1.cueVideoById({ videoId: videoIdB, startSeconds: startSecB });
      else {
        p1.loadVideoById({ videoId: videoIdB, startSeconds: startSecB });
        p1.pauseVideo?.();
      }
    } catch {}

    // Wait until Deck A actually begins playing audio before starting the transition timeline
    let isP0Playing = false;
    const waitStart = Date.now();
    // Up to 10 s: on mobile data the first song can take a while; giving up early played the
    // synthetic demo instead of the real songs
    while (!isP0Playing && Date.now() - waitStart < 10000) {
      if (!this.isAuditioning || run !== this.auditionId) return false;
      try {
        const state0 = typeof p0.getPlayerState === 'function' ? p0.getPlayerState() : -1;
        const ct0 = typeof p0.getCurrentTime === 'function' ? p0.getCurrentTime() : 0;
        if (state0 === 1 && ct0 >= startSecA && p0.getVideoData?.().video_id === videoIdA) {
          isP0Playing = true;
          break;
        }
      } catch {}
      await new Promise((r) => setTimeout(r, 50));
    }

    if (!isP0Playing) {
      // Never a synthetic demo instead of the real songs: report it
      this.stopTransitionAudition();
      return false;
    }

    let startedB = false;
    let lastRate = 1;
    this.initAudioContext();
    if (this.audioContext?.state === 'suspended') this.audioContext.resume().catch(() => {});
    let filtersStarted = false;
    let lastPosition = 0;
    let lastAdvance = Date.now();
    const master = () => usePlayerStore.getState().isMuted ? 0 : this.getEffectiveVolume();
    this.auditionInterval = window.setInterval(() => {
      if (!this.isAuditioning || run !== this.auditionId) return;
      let elapsedSec = lastPosition;
      try {
        if (!startedB) {
          elapsedSec = Math.min(leadInSec, Math.max(0, p0.getCurrentTime() - startSecA));
          if (elapsedSec >= leadInSec || p0.getPlayerState() === 0) {
            startedB = true;
            elapsedSec = leadInSec;
            p1.playVideo();
          }
        } else if (p1.getPlayerState() === 1 && p1.getVideoData?.().video_id === videoIdB) {
          elapsedSec = leadInSec + Math.max(0, p1.getCurrentTime() - startSecB);
        }
      } catch {}
      if (elapsedSec > lastPosition + 0.01) {
        lastPosition = elapsedSec;
        lastAdvance = Date.now();
      } else if (Date.now() - lastAdvance > 6000) {
        this.stopTransitionAudition();
        onEnded();
        return;
      }
      onProgress(Math.min(1, elapsedSec / totalSec));
      const level = Math.round(master() * 100);
      if (elapsedSec <= leadInSec) {
        p0.setVolume?.(level);
        p1.setVolume?.(0);
      } else if (elapsedSec < leadInSec + transitionDur) {
        if (!filtersStarted) {
          filtersStarted = true;
          nativeTransitionFx(config, transitionDur);
          if (this.audioContext) {
            this.stopAuxiliaryTransitionFX();
            this.activeAuxFX = playTransitionLayers(this.audioContext, transitionFXLayers(config, transitionDur),
              safeTempo, djFxLevelGain(), this.audioContext.currentTime);
          }
        }
        const pMix = (elapsedSec - leadInSec) / transitionDur;
        const g = computeTransitionGains(config, pMix, transitionDur);
        if (g.rateOut !== lastRate) {
          lastRate = g.rateOut;
          try { if (typeof p0.setPlaybackRate === 'function') p0.setPlaybackRate(g.rateOut); } catch {}
        }
        if (typeof p0.setVolume === 'function') p0.setVolume(Math.round(g.outVol * level));
        if (typeof p1.setVolume === 'function') p1.setVolume(Math.round(g.inVol * level));
      }
      // Phase 3: Lead-out (Song B playing solo at full volume)
      else if (elapsedSec < totalSec) {
        if (typeof p0.setVolume === 'function') p0.setVolume(0);
        try { p0.pauseVideo(); } catch {}
        try { if (typeof p0.setPlaybackRate === 'function') p0.setPlaybackRate(1); } catch {}
        if (typeof p1.setVolume === 'function') p1.setVolume(level);
      }
      // Phase 4: Completed
      else {
        this.stopTransitionAudition();
        onEnded();
      }
    }, 35);

    return true;
  }

  private stopAuxiliaryTransitionFX(): void {
    if (this.activeAuxFX) {
      stopAuxiliaryTransitionFX(this.activeAuxFX);
      this.activeAuxFX = null;
    }
    cancelNativeTransitionFx();
  }

  private releasePreviewDecks(): void {
    for (const deck of this.previewDecks) {
      deck.pause();
      deck.removeAttribute('src');
      deck.load();
    }
    this.previewDecks = [];
    for (const url of this.previewObjectUrls) URL.revokeObjectURL(url);
    this.previewObjectUrls = [];
    this.previewStrips.forEach(strip => disposeDJChannelStrip(strip));
    this.previewStrips = [];
  }

  public stopTransitionAudition(): void {
    this.auditionId++;
    if(this.isAuditioning) this.cancelMashup?.();
    if (this.mashupSource) {
      this.mashupSource.onended = null;
      try { this.mashupSource.stop(); } catch {}
      this.mashupSource.disconnect();
      this.mashupSource = undefined;
    }
    this.releasePreviewDecks();
    const wasAuditioning = this.isAuditioning;
    this.isAuditioning = false;
    if (this.auditionInterval !== null) {
      clearInterval(this.auditionInterval);
      this.auditionInterval = null;
    }
    if (!wasAuditioning) return;
    this.stopAuxiliaryTransitionFX();
    if (this.audioContext) {
      const now = this.audioContext.currentTime;
      if (this.deckStrips[0]) cancelScheduledAutomations(this.deckStrips[0], now);
      if (this.deckStrips[1]) cancelScheduledAutomations(this.deckStrips[1], now);
    }
    for (const p of this.ytPlayers) {
      if (p) {
        try {
          if (typeof p.setPlaybackRate === 'function') p.setPlaybackRate(1);
          if (typeof p.setVolume === 'function') p.setVolume(0);
          if (typeof p.pauseVideo === 'function') p.pauseVideo();
        } catch {}
      }
    }
    for (const a of this.audios) {
      if (a) {
        try {
          a.pause();
          a.volume = this.getEffectiveVolume();
        } catch {}
      }
    }
    // Put the main song back where it was (paused), so "play" continues it
    const restore = this.auditionRestore;
    this.auditionRestore = null;
    if (restore) {
      const p = this.ytPlayers[restore.playerIndex];
      this.activeYtIndex = restore.playerIndex;
      try {
        if (p && typeof p.cueVideoById === 'function') {
          p.cueVideoById({ videoId: restore.videoId, startSeconds: Math.max(0, restore.sec) });
        }
        const { isMuted } = usePlayerStore.getState();
        if (p && typeof p.setVolume === 'function') p.setVolume(isMuted ? 0 : Math.round(this.getEffectiveVolume() * 100));
      } catch {}
      usePlayerStore.getState().setProgress(Math.max(0, restore.sec) * 1000);
    }
  }

  constructor() {
    this.audios = [new Audio(), new Audio()];
    this.audios[0].preload = 'auto';
    this.audios[1].preload = 'auto';
    try {
      const savedSink = typeof window !== 'undefined' ? window.localStorage.getItem('spotifree_audio_output') : null;
      if (savedSink && savedSink !== 'default') {
        for (const a of this.audios as any[]) {
          if (typeof a?.setSinkId === 'function') void a.setSinkId(savedSink).catch(() => {});
        }
      }
    } catch {}

    this.setupHtml5Listeners();

    if (typeof window !== 'undefined') {
      try {
        this.carrierAudio = new Audio('/silence.wav');
        this.carrierAudio.loop = true;
        this.carrierAudio.volume = 0.01;
        this.carrierAudio.preload = 'auto';
      } catch {}
    }

    if (typeof window !== 'undefined') {
      subscribeMashups(()=>{
        if (!mashupsEnabled()) {
          this.cancelMashup?.();
          this.preparedMix=undefined;
          const state=usePlayerStore.getState();
          if(state.queue.some(t=>t.id.startsWith('local-dj-') && t.id!==state.currentTrack?.id)){
            const queue=state.queue.flatMap(t=>t.id.startsWith('local-dj-') && t.id!==state.currentTrack?.id ?
              (t as Track & {djSources?:Track[]}).djSources??[t] : [t]);
            usePlayerStore.setState({queue,preselectedNextTrackId:null});
          }
          this.mixAttempt='';
          this.updateRows(this.mixRows.filter(row=>row.active));
        }
      });
      // Unlock audio context on user gesture for mobile / PWA
      const unlockUserMedia = () => {
        this.unlockAudio();
      };
      window.addEventListener('click', unlockUserMedia, { passive: true });
      window.addEventListener('touchstart', unlockUserMedia, { passive: true });

      // Handle visibility changes: when the user comes back to the app,
      // ensure audio is still playing and not muted (mobile browsers sometimes
      // mute or pause the YT iframe when returning from background).
      // Equalizer changed here or synced from another device
      // (only once the audio graph exists: it reads the saved EQ when it is created)
      window.addEventListener(EQ_CHANGED_EVENT, () => {
        try {
          if (this.audioContext) this.applyEqualizerGains(effectiveEqGains());
        } catch {}
      });

      document.addEventListener('visibilitychange', () => {
        if (!document.hidden) {
          // Tab/app became visible again — restore playback if it was supposed to be playing
          const { isPlaying } = usePlayerStore.getState();
          if (isPlaying && !this.isExplicitlyPaused && !this.isSystemInterrupted) {
            this.startCarrier();
            this.startProgressTicker();
            if (this.activeEngine === 'html5' && this.audio.paused) {
              // HTML5 audio was paused while in background — resume it
              this.audio.play().catch(() => {});
            } else if (this.activeEngine === 'youtube' && this.ytPlayer) {
              try {
                // Unmute and restore volume first
                if (typeof this.ytPlayer.unMute === 'function') {
                  this.ytPlayer.unMute();
                  const { isMuted } = usePlayerStore.getState();
                  if (!isMuted) this.ytPlayer.setVolume(Math.round(this.getEffectiveVolume() * 100));
                }
                if (this.ensureActiveVideoMatches()) return;
                // Check if player is paused/stopped and resume if needed
                const ytState = typeof this.ytPlayer.getPlayerState === 'function'
                  ? this.ytPlayer.getPlayerState() : -1;
                // States: -1=unstarted, 0=ended, 1=playing, 2=paused, 3=buffering, 5=cued
                if (ytState === 2 || ytState === -1 || ytState === 5) {
                  // Was paused by the browser — resume it
                  this.ytPlayer.playVideo();
                }
              } catch {}
            }
            // Always re-signal mediaSession that we're playing
            if ('mediaSession' in navigator) {
              try { navigator.mediaSession.playbackState = 'playing'; } catch {}
            }
          }
        } else {
          // App going to background — ensure carrier stays active and mediaSession is set to 'playing'
          // so Android and iOS know NOT to suspend or kill background audio
          const { isPlaying } = usePlayerStore.getState();
          if (isPlaying && !this.isExplicitlyPaused) {
            this.startCarrier();
            if ('mediaSession' in navigator) {
              try { navigator.mediaSession.playbackState = 'playing'; } catch {}
            }
          }
        }
      });

      // Start both decks alongside app initialization.
      void this.ensureYouTubeReady().catch(() => {});
    }
  }

  /** Detect mobile devices or mobile viewports */
  public isMobileOrPWA(win?: any): boolean {
    if (win && typeof win === 'object') {
      const nav = win.navigator || {};
      const ua = nav.userAgent || '';
      const platform = nav.platform || '';
      const maxTouchPoints = nav.maxTouchPoints || 0;
      const innerWidth = typeof win.innerWidth === 'number' ? win.innerWidth : 1024;
      return (
        /Android|iPhone|iPad|iPod/i.test(ua) ||
        (platform === 'MacIntel' && maxTouchPoints > 1) ||
        innerWidth < 768
      );
    }
    return (
      typeof window !== 'undefined' &&
      (/Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
        (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) ||
        window.innerWidth < 768)
    );
  }



  private ensureYouTubeReady(): Promise<void> {
    if (typeof window === 'undefined') return Promise.resolve();
    if (this.isYtReady && this.ytPlayers[0] && this.ytPlayers[1]) return Promise.resolve();
    if (this.ytReadyPromise) return this.ytReadyPromise;

    this.ytReadyPromise = new Promise<void>((resolve) => {
      let isDone = false;
      const finish = () => {
        if (!isDone) {
          isDone = true;
          this.isYtReady = true;
          resolve();
        }
      };

      // Safety timeout: Never hang for more than 2000ms
      const safetyTimeout = setTimeout(finish, 2000);

      const initPlayer = () => {
        try {
          let host = document.getElementById('spotifree-yt-player-host');
          if (!host) {
            host = document.createElement('div');
            host.id = 'spotifree-yt-player-host';
            host.style.cssText =
              'position:fixed;bottom:0px;right:0px;width:64px;height:64px;opacity:0.02;pointer-events:none;z-index:-1;overflow:hidden;';
            document.body.appendChild(host);
          }

          let playerDiv0 = document.getElementById('spotifree-yt-player-0');
          if (!playerDiv0) {
            playerDiv0 = document.createElement('div');
            playerDiv0.id = 'spotifree-yt-player-0';
            host.appendChild(playerDiv0);
          }

          let playerDiv1 = document.getElementById('spotifree-yt-player-1');
          if (!playerDiv1) {
            playerDiv1 = document.createElement('div');
            playerDiv1.id = 'spotifree-yt-player-1';
            host.appendChild(playerDiv1);
          }

          if (!(window as any).YT || !(window as any).YT.Player) {
            setTimeout(initPlayer, 200);
            return;
          }

          const createPlayerInstance = (divId: string, index: 0 | 1) => {
            return new (window as any).YT.Player(divId, {
              height: '64',
              width: '64',
              host: 'https://www.youtube.com',
              playerVars: {
                autoplay: 0,
                controls: 0,
                disablekb: 1,
                fs: 0,
                modestbranding: 1,
                rel: 0,
                playsinline: 1,
                enablejsapi: 1,
                iv_load_policy: 3,
                origin: typeof window !== 'undefined' ? window.location.origin : undefined,
                widget_referrer: typeof window !== 'undefined' ? window.location.origin : undefined,
              },
              events: {
                onReady: () => {
                  try {
                    const iframe = document.getElementById(divId);
                    if (iframe) {
                      iframe.setAttribute('allow', 'autoplay *; encrypted-media *; fullscreen *');
                    }
                  } catch {}
                  if (index === 0) {
                    clearTimeout(safetyTimeout);
                    const { isMuted } = usePlayerStore.getState();
                    if (this.ytPlayers[0] && typeof this.ytPlayers[0].setVolume === 'function') {
                      this.ytPlayers[0].setVolume(isMuted ? 0 : Math.round(this.getEffectiveVolume() * 100));
                    }
                    finish();
                  }
                },
                onStateChange: (event: any) => {
                  this.handleYtStateChange(event, index);
                },
                onError: (event: any) => {
                  if (index !== this.activeYtIndex || this.activeEngine !== 'youtube' || !this.currentVideoId) return;
                  const loaded = event.target?.getVideoData?.()?.video_id;
                  if (loaded && loaded !== this.currentVideoId) return;
                  console.warn('[AudioEngine] YouTube error', event.data, this.currentVideoId);
                  this.retrySameVideo(this.currentVideoId);
                },
              },
            });
          };

          this.ytPlayers[0] = createPlayerInstance('spotifree-yt-player-0', 0);
          this.ytPlayers[1] = createPlayerInstance('spotifree-yt-player-1', 1);
        } catch (err) {
          console.warn('[AudioEngine] Failed to initialize YouTube players:', err);
          clearTimeout(safetyTimeout);
          finish();
        }
      };

      if ((window as any).YT && (window as any).YT.Player) {
        initPlayer();
      } else {
        const prevCallback = (window as any).onYouTubeIframeAPIReady;
        (window as any).onYouTubeIframeAPIReady = () => {
          if (typeof prevCallback === 'function') prevCallback();
          initPlayer();
        };

        if (!document.querySelector('script[src*="youtube.com/iframe_api"]')) {
          const script = document.createElement('script');
          script.src = 'https://www.youtube.com/iframe_api';
          document.head.appendChild(script);
        }
      }
    });

    return this.ytReadyPromise;
  }

  /** Detect and automatically skip pre-roll advertisements in YouTube Player */
  private checkAndSkipAd() {
    if (!this.ytPlayer || this.isCrossfading || this.isTransitioning || this.isSeeking) return;
    try {
      const curSec = typeof this.ytPlayer.getCurrentTime === 'function' ? this.ytPlayer.getCurrentTime() : 0;
      // Do not attempt ad skipping within the first 3 seconds of a track, or while video is initializing
      if (curSec < 3) return;

      const duration = typeof this.ytPlayer.getDuration === 'function' ? this.ytPlayer.getDuration() : 0;
      const expectedTrackMs = usePlayerStore.getState().currentTrack?.duration_ms || 0;

      // Real music tracks are never fast-forwarded! If duration > 45s, this is the song.
      if (duration > 45 || (expectedTrackMs > 0 && Math.abs(duration - expectedTrackMs / 1000) < 30)) {
        // Do not adopt a stale iframe ID after seeking or switching tracks.

        const { isMuted } = usePlayerStore.getState();
        const inKaraokeVocalSilence = this.isKaraokeVocalBlendActive() && (this.karaokeState.vocalLevel ?? 100) === 0;
        if (
          !inKaraokeVocalSilence &&
          typeof this.ytPlayer.unMute === 'function' &&
          !isMuted &&
          typeof this.ytPlayer.isMuted === 'function' &&
          this.ytPlayer.isMuted()
        ) {
          this.ytPlayer.unMute();
          const vocalScale = this.isKaraokeVocalBlendActive() ? ((this.karaokeState.vocalLevel ?? 100) / 100) : 1;
          this.ytPlayer.setVolume(Math.round(this.getEffectiveVolume() * vocalScale * 100));
        }
        return;
      }

      // Pre-roll advertisement (< 45s while real song is > 60s) — mute and fast-forward past it
      // ONLY if duration is established (>= 3s) and expected track is genuinely long
      const data = typeof this.ytPlayer.getVideoData === 'function' ? this.ytPlayer.getVideoData() : null;
      if (data && data.video_id && this.currentVideoId && data.video_id !== this.currentVideoId && duration >= 3 && duration <= 45 && expectedTrackMs > 60000) {
        if (typeof this.ytPlayer.mute === 'function') this.ytPlayer.mute();
        this.ytPlayer.seekTo(duration, true);
      }
    } catch {}
  }

  public handleYtStateChange(event: any, playerIndex: 0 | 1 = 0) {
    if (this.isAuditioning) {
      // Standard player listeners (progress ticker, crossfade trigger, next track) MUST NOT run during audition
      return;
    }
    const code = typeof event === 'number' ? event : (event?.data ?? event);
    const deck = this.ytPlayers[playerIndex];
    const pending = deck && this.cueReceipts.get(deck);
    if (pending) {
      if (code === 5) pending.ready = true;
      else if (pending.ready || code === 1 || code === 3) this.cueReceipts.delete(deck);
    }
    // 1: PLAYING, 2: PAUSED, 0: ENDED, 3: BUFFERING, -1: UNSTARTED
    if (playerIndex !== this.activeYtIndex) {
      // Secondary player state change during crossfade or karaoke dual-deck
      if (code === 1 && this.secondaryKaraokeLoadedSource && this.activeEngine === 'youtube' && this.karaokeState.active && (this.karaokeState.vocalLevel ?? 100) < 100) {
          this.isSecondaryKaraokePreparing = false;
          const curLevel = this.karaokeState.vocalLevel ?? 100;
          const masterVol = this.getEffectiveVolume();
          const instRatio = (100 - curLevel) / 100;
          const vocalRatio = curLevel / 100;
          const vocalVol = Math.round(masterVol * vocalRatio * 100);
          const instVol = Math.round(masterVol * (curLevel === 0 ? 1 : instRatio) * 100);
          if (this.secondaryYtPlayer && typeof this.secondaryYtPlayer.setVolume === 'function') {
            this.secondaryYtPlayer.unMute?.();
            this.secondaryYtPlayer.setVolume(instVol);
          }
          if (this.ytPlayer && typeof this.ytPlayer.setVolume === 'function') {
            this.ytPlayer.setVolume(vocalVol);
            if (curLevel === 0 && typeof this.ytPlayer.mute === 'function') {
              try { this.ytPlayer.mute(); } catch {}
            }
          }
          // Snap secondary player to primary player's exact second immediately upon playing
          if (
            this.ytPlayer && typeof this.ytPlayer.getCurrentTime === 'function' &&
            this.secondaryYtPlayer && typeof this.secondaryYtPlayer.getCurrentTime === 'function' &&
            typeof this.secondaryYtPlayer.seekTo === 'function'
          ) {
            const primTime = this.ytPlayer.getCurrentTime();
            const secTime = this.secondaryYtPlayer.getCurrentTime();
            if (isFinite(primTime) && isFinite(secTime) && Math.abs(primTime - secTime) > 0.15) {
              try { this.secondaryYtPlayer.seekTo(primTime, true); } catch {}
            }
          }
      } else if (code === 1 && !this.isCrossfading) {
        // Non-active YouTube player started outside crossfade or active karaoke blend -> silence immediately
        this.silenceYtDeck(this.ytPlayers[playerIndex], true);
      }
      return;
    }

    if (this.activeEngine !== 'youtube') {
      if (code === 1) {
        this.silenceYtDeck(this.ytPlayers[playerIndex], true);
      }
      return;
    }

    if (code === 1) {
      if (this.isExplicitlyPaused || !usePlayerStore.getState().isPlaying) {
        try {
          this.ytPlayers[playerIndex]?.pauseVideo?.();
        } catch {}
        this.silenceYtDeck(this.ytPlayers[playerIndex], true);
        return;
      }
      playbackMetrics.finish(this.playSequenceId,'youtube');
      this.consecutiveEndedCount = 0;
      this.consecutiveFailedTracks = 0;
      this.isTransitioning = false;
      this.isExplicitlyPaused = false;
      this.isSystemInterrupted = false;
      this.wasPlayingBeforeInterruption = false;
      this.interruptionTimestamp = 0;
      this.startCarrier();
      this.checkAndSkipAd();
      usePlayerStore.setState({ isPlaying: true });
      this.verifyPlayingSource(0, this.ytPlayer?.getDuration?.() || 0);
      this.startProgressTicker();
      if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
        try { navigator.mediaSession.playbackState = 'playing'; } catch {}
      }
    } else if (code === 2) {
      if (this.isExplicitlyPaused || this.isSystemInterrupted || this.wasPlayingBeforeInterruption) {
        this.stopCarrier();
        this.stopProgressTicker();
        usePlayerStore.setState({ isPlaying: false });
        if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
          try { navigator.mediaSession.playbackState = 'paused'; } catch {}
        }
        return;
      }

      if (this.isTransitioning || this.isCrossfading) {
        return;
      }

      if (Date.now() - this.lastTrackStartTime < 2500 && usePlayerStore.getState().isPlaying) {
        this.startCarrier();
        try { this.ytPlayer?.playVideo?.(); } catch {}
        return;
      }

      // Check if an external app (WhatsApp voice note, recording, call, car audio focus) paused WebView.
      // Delay a brief second verification check (350ms) so an external app buffering its voice stream
      // does not get its audio focus immediately stolen back by ytPlayer.playVideo().
      const checkExternal = typeof window !== 'undefined' ? (window as any).__spotifreeCheckExternalAudio : null;
      if (typeof checkExternal === 'function' && Date.now() - this.lastTrackStartTime > 3500) {
        const expectedTrackId = this.currentTrackId;
        void Promise.resolve(checkExternal())
          .then(async (externalActive) => {
            if (externalActive) {
              this.pauseForSystemInterruption('external_audio');
              return;
            }
            await new Promise((r) => setTimeout(r, 350));
            if (this.currentTrackId !== expectedTrackId || this.isExplicitlyPaused || this.isSystemInterrupted || this.wasPlayingBeforeInterruption) {
              return;
            }
            const delayedExternalActive = await Promise.resolve(checkExternal()).catch(() => false);
            if (delayedExternalActive) {
              this.pauseForSystemInterruption('external_audio');
              return;
            }
            if (!this.isExplicitlyPaused && !this.isSystemInterrupted && !this.wasPlayingBeforeInterruption && usePlayerStore.getState().isPlaying) {
              this.startCarrier();
              try {
                if (this.ytPlayer && typeof this.ytPlayer.playVideo === 'function') {
                  this.ytPlayer.playVideo();
                }
                if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
                  navigator.mediaSession.playbackState = 'playing';
                }
              } catch (_) {}
            }
          })
          .catch(() => {});
        return;
      }

      // Involuntary pause (YouTube internal buffering, network hiccup, or seek settle):
      // Keep carrier alive, maintain isPlaying in store and attempt immediate resume.
      this.startCarrier();
      try {
        if (this.ytPlayer && typeof this.ytPlayer.playVideo === 'function') {
          this.ytPlayer.playVideo();
        }
        if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
          navigator.mediaSession.playbackState = 'playing';
        }
      } catch (_) {}
    } else if (code === 3) {
      this.checkAndSkipAd();
    } else if (code === 0) {
      this.stopProgressTicker();
      if (this.videoRetry?.pending) return;
      if (this.isCrossfading) {
        // Complete crossfade cleanly if primary track naturally reached end during transition
        this.finishCrossfade();
        return;
      }

      // CRITICAL SHIELD: If track started recently (< 5000ms) or a transition/crossfade finished recently (< 12000ms),
      // ignore this ENDED event completely! It is a delayed event from the outgoing video, player initialization, or ad blip.
      if (
        this.isTransitioning ||
        (Date.now() - this.lastTrackStartTime < 5000) ||
        (Date.now() - this.lastCrossfadeFinishTime < 12000)
      ) {
        console.log('[AudioEngine] Ignored delayed/premature ENDED event', {
          sinceStart: Date.now() - this.lastTrackStartTime,
          sinceCrossfade: Date.now() - this.lastCrossfadeFinishTime,
          isTransitioning: this.isTransitioning,
        });
        return;
      }

      // If playback is halted by circuit breaker or stopped, do not trigger auto-skips
      if (!usePlayerStore.getState().isPlaying) {
        return;
      }

      // Debounce false-positive immediate ends:
      // If currentTime < 3.5s or duration is not yet established, ignore as premature / initialization event
      const curTime = typeof this.ytPlayer?.getCurrentTime === 'function' ? this.ytPlayer.getCurrentTime() : (event?.currentTime ?? 0);
      const durTime = typeof this.ytPlayer?.getDuration === 'function' ? this.ytPlayer.getDuration() : (event?.duration ?? 0);
      if (curTime < 3.5) {
        console.warn('[AudioEngine] Ignored premature track end (<3.5s)', { curTime, durTime });
        return;
      }

      // Guard: If a crossfade or outro truncation just completed (< 3500ms), ignore this ENDED event
      // from the outgoing player so we don't skip the incoming song!
      if (Date.now() - this.lastCrossfadeFinishTime < 3500) {
        console.warn('[AudioEngine] Ignored ENDED event right after crossfade/truncation');
        return;
      }

      // Circuit Breaker: If 2 or more consecutive rapid ENDED events occur (<1500ms),
      // halt automatic skipping to protect the mobile user from an infinite 0/1 loop!
      const now = Date.now();
      if (now - this.lastEndedTimestamp < 1500) {
        this.consecutiveEndedCount++;
        if (this.consecutiveEndedCount >= 2) {
          console.warn('[AudioEngine] Circuit breaker triggered: halting rapid skip loop');
          this.consecutiveEndedCount = 2; // Stay tripped until code === 1 (PLAYING)
          this.stopCarrier();
          usePlayerStore.setState({ isPlaying: false });
          return;
        }
      } else {
        this.consecutiveEndedCount = 1;
        this.lastEndedTimestamp = now;
      }

      const state = usePlayerStore.getState();
      if (state.repeatMode === 'one') {
        const masterVolume = state.isMuted ? 0 : this.getEffectiveVolume();
        const primaryYt = this.ytPlayers[this.activeYtIndex];
        if (primaryYt && typeof primaryYt.setVolume === 'function') {
          try { primaryYt.setVolume(Math.round(masterVolume * 100)); } catch {}
        }
        const strip = this.deckStrips[this.activeYtIndex];
        if (strip && this.audioContext) {
          const now = this.audioContext.currentTime;
          cancelScheduledAutomations(strip, now);
          strip.outputNode.gain.cancelScheduledValues(now);
          strip.outputNode.gain.setValueAtTime(masterVolume, now);
        }
        this.seek(0);
        this.resume();
        usePlayerStore.setState({ isPlaying: true, progressMs: 0 });
      } else {
        state.nextTrack();
      }
    }
  }

  private desyncTicks = 0;
  private checkAudioUiSync() {
    if (this.isTransitioning || this.isCrossfading || this.isSeeking || this.isAuditioning) {
      this.desyncTicks = 0;
      return;
    }
    const state = usePlayerStore.getState();
    if (!state.isPlaying || !state.currentTrack) {
      this.desyncTicks = 0;
      return;
    }

    const cleanEngine = (this.currentTrackId || '').replace(/^spotify:track:/i, '').split('?')[0].trim();
    const cleanState = (state.currentTrack.id || '').replace(/^spotify:track:/i, '').split('?')[0].trim();

    if (cleanEngine && cleanState && cleanEngine !== cleanState) {
      this.desyncTicks++;
      const maxTicks = this.isMobileOrPWA() ? 60 : 35; // ~6s on mobile to prevent spurious resync during track switches
      if (this.desyncTicks >= maxTicks) {
        console.warn(`[AudioWatchdog] Desync detected: UI shows "${state.currentTrack.name}" (${state.currentTrack.id}) but audio engine playing (${this.currentTrackId}). Resyncing audio immediately...`);
        this.desyncTicks = 0;
        const artist = state.currentTrack.artists?.[0]?.name || '';
        const query = `${state.currentTrack.name} ${artist}`.trim();
        this.playTrack(state.currentTrack.id, query, Math.floor(state.progressMs / 1000));
      }
    } else {
      this.desyncTicks = 0;
    }
  }

  /**
   * Outro dead air and post-song silence truncation.
   * If a YouTube video contains trailing credits, end-cards or sponsors beyond the official studio duration,
   * advance seamlessly to the next track right as the music finishes.
   */
  private checkOutroTruncation(curSec: number, durSec: number) {
    if (this.isCrossfading || this.isTransitioning) return;
    if (curSec < 10 || durSec < 20) return; // Guard: Opening seconds must never trigger truncation
    if (Date.now() - this.lastTrackStartTime < 5000) return; // Guard: Stale or newly loaded track
    if (Date.now() - this.lastCrossfadeFinishTime < 15000) return;
    const state = usePlayerStore.getState();
    if (!state.isPlaying || state.repeatMode === 'one') return;
    const curTrack = state.currentTrack;
    // Guard against 30s preview metadata (e.g. from iTunes / Apple Music): previews are NOT full studio duration.
    if (!curTrack || !curTrack.duration_ms || curTrack.duration_ms <= 45000) return;

    const spotifyDurationSec = curTrack.duration_ms / 1000;
    // If YouTube duration has extra dead air (> 3s longer than studio audio, up to 120s)
    if (durSec > spotifyDurationSec + 3.0 && (durSec - spotifyDurationSec) < 120) {
      if (curSec >= spotifyDurationSec) {
        console.log(`[AudioEngine] Truncating dead outro (${curSec.toFixed(1)}s >= ${spotifyDurationSec.toFixed(1)}s), advancing cleanly to next track`);
        this.lastCrossfadeFinishTime = Date.now();
        this.lastEndedTimestamp = Date.now();
        state.nextTrack();
      }
    }
  }

  /**
   * Stuck audio watchdog: recovers playback automatically if video buffers or freezes for >6s
   */
  private checkStuckPlaybackWatchdog(curSec: number) {
    const now = Date.now();
    const state = usePlayerStore.getState();
    if (!state.isPlaying || this.isSeeking || this.isTransitioning || this.isCrossfading || this.isAuditioning) {
      this.lastObservedSec = curSec;
      this.lastObservedAdvanceTime = now;
      this.stuckRecoveryAttempts = 0;
      return;
    }

    if (Math.abs(curSec - this.lastObservedSec) > 0.2) {
      this.lastObservedSec = curSec;
      this.lastObservedAdvanceTime = now;
      this.stuckRecoveryAttempts = 0;
      return;
    }

    const stuckDurationMs = now - this.lastObservedAdvanceTime;
    if (stuckDurationMs > 6000 && this.stuckRecoveryAttempts === 0) {
      this.stuckRecoveryAttempts = 1;
      console.warn(`[AudioEngine] Playback stuck at ${curSec}s for >6s. Attempting resume kick...`);
      try {
        if (this.ytPlayer && typeof this.ytPlayer.playVideo === 'function') {
          this.ytPlayer.playVideo();
        }
      } catch {}
    } else if (stuckDurationMs > 10000 && this.currentVideoId) {
      this.lastObservedAdvanceTime = now;
      this.retrySameVideo(this.currentVideoId);
    }
  }

  /**
   * Safety net: outside a crossfade, a DJ audition or a karaoke voice blend, only the active deck may be
   * heard. Any other deck that is audibly playing is a leftover (stale preload, interrupted crossfade,
   * karaoke turned off) and is paused, so two songs never overlap. Muted pre-warmed decks are left alone.
   */
  private enforceSingleAudibleDeck() {
    if (this.isCrossfading || this.isAuditioning) return;
    const level = this.karaokeState.vocalLevel ?? 100;
    const karaokeBlend = this.karaokeState.active && level < 100 && !!this.secondaryKaraokeLoadedSource;
    const ytActive = this.activeEngine === 'youtube' ? this.ytPlayer : null;
    const audioActive = this.activeEngine === 'html5' ? this.audio : null;
    for (const p of this.ytPlayers) {
      if (!p || p === ytActive || typeof p.getPlayerState !== 'function') continue;
      if (karaokeBlend && this.activeEngine === 'youtube' && p === this.secondaryYtPlayer) continue;
      try {
        const muted = (typeof p.isMuted === 'function' && p.isMuted()) || (typeof p.getVolume === 'function' && p.getVolume() === 0);
        if (p.getPlayerState() === 1 && !muted) {
          this.silenceYtDeck(p, false);
        }
      } catch {}
    }
    for (const a of this.audios) {
      if (!a || a === audioActive || a.paused || a.muted || a.volume === 0) continue;
      if (karaokeBlend && a === this.secondaryAudio) continue;
      this.silenceHtml5Deck(a);
    }
  }

  private startProgressTicker() {
    this.stopProgressTicker();
    if (this.isAuditioning) return;
    this.progressInterval = window.setInterval(() => {
      if (this.isSeeking || this.isAuditioning) return;
      this.enforceSingleAudibleDeck();
      this.checkAudioUiSync();

      if (this.activeEngine === 'youtube' && this.ytPlayer && typeof this.ytPlayer.getCurrentTime === 'function') {
        try {
          this.checkAndSkipAd();
          const inKaraokeVocalSilence = this.isKaraokeVocalBlendActive() && (this.karaokeState.vocalLevel ?? 100) === 0;
          if (!this.isCrossfading && !inKaraokeVocalSilence && typeof this.ytPlayer.isMuted === 'function' && this.ytPlayer.isMuted()) {
            const { isMuted } = usePlayerStore.getState();
            if (!isMuted) {
              this.ytPlayer.unMute();
              const vocalScale = this.isKaraokeVocalBlendActive() ? ((this.karaokeState.vocalLevel ?? 100) / 100) : 1;
              this.ytPlayer.setVolume(Math.round(this.getEffectiveVolume() * vocalScale * 100));
            }
          }
          const curSec = this.ytPlayer.getCurrentTime();
          const durSec = this.ytPlayer.getDuration();
          // Reloading the iframe briefly reports zero even with a non-zero startSeconds.
          if (this.videoRetry && (this.videoRetry.pending || (curSec === 0 && this.videoRetry.position > 0))) return;
          // Filter out stale progress from previous video during the initial second of loading (unless user seeked)
          if (Date.now() - this.lastTrackStartTime < 1800 && Date.now() - this.lastSeekTime > 3000 && curSec > 5) {
            return;
          }
          if (isFinite(curSec) && curSec >= 0) {
            if (this.videoRetry && !this.videoRetry.pending && curSec > this.videoRetry.position + 12) this.videoRetry = null;
            usePlayerStore.getState().setProgress(curSec * 1000);
            this.checkStuckPlaybackWatchdog(curSec);

            // Dual-Deck Karaoke continuous millisecond time-lock & drift correction
            if (
              this.secondaryKaraokeLoadedSource &&
              !this.isCrossfading &&
              this.secondaryYtPlayer &&
              typeof this.secondaryYtPlayer.getCurrentTime === 'function' &&
              typeof this.secondaryYtPlayer.getPlayerState === 'function'
            ) {
              const secState = this.secondaryYtPlayer.getPlayerState();
              const primState = typeof this.ytPlayer.getPlayerState === 'function' ? this.ytPlayer.getPlayerState() : -1;
              const curKaraokeActive = this.karaokeState.active && (this.karaokeState.vocalLevel ?? 100) < 100;
              const isSecActiveBlending = Boolean(
                this.secondaryKaraokeLoadedSource &&
                this.currentVideoId !== this.secondaryKaraokeLoadedSource &&
                this.karaokeState.active
              );
              if (primState === 1) {
                if (curKaraokeActive && isSecActiveBlending) {
                  if (secState !== 1 && secState !== 3 && typeof this.secondaryYtPlayer.playVideo === 'function') {
                    try { this.secondaryYtPlayer.playVideo(); } catch {}
                  }
                  const secSec = this.secondaryYtPlayer.getCurrentTime();
                  if (isFinite(secSec) && curSec > 0.5) {
                    const drift = Math.abs(curSec - secSec);
                    const nowSync = Date.now();
                    if (drift > 0.15 && typeof this.secondaryYtPlayer.seekTo === 'function' && nowSync - this.lastSecondarySyncTime > 4000) {
                      this.lastSecondarySyncTime = nowSync;
                      try { this.secondaryYtPlayer.seekTo(curSec, true); } catch {}
                    }
                  }
                } else {
                  if (secState === 1 && typeof this.secondaryYtPlayer.pauseVideo === 'function') {
                    try {
                      this.secondaryYtPlayer.setVolume?.(0);
                      this.secondaryYtPlayer.mute?.();
                      this.secondaryYtPlayer.pauseVideo();
                    } catch {}
                  }
                }
              } else if (primState === 2) {
                if (secState === 1 && typeof this.secondaryYtPlayer.pauseVideo === 'function') {
                  try { this.secondaryYtPlayer.pauseVideo(); } catch {}
                }
              }
            }
          }
          if (isFinite(durSec) && durSec > 0) {
            usePlayerStore.getState().setDuration(durSec * 1000);
            if (isFinite(curSec) && !this.isCrossfading) {
              this.verifyPlayingSource(curSec, durSec);
              this.checkCrossfade(curSec, durSec);
              this.checkOutroTruncation(curSec, durSec);
            }
          }
        } catch {}
      } else if (this.activeEngine === 'html5' && this.audio) {
        const curSec = this.audio.currentTime;
        const now = Date.now();
        const storePlaying = usePlayerStore.getState().isPlaying;

        if (this.videoRetry && curSec === 0 && this.pendingHtml5Seek) return;
        if (!this.audio.paused && isFinite(curSec) && curSec >= 0) {
          usePlayerStore.getState().setProgress(curSec * 1000);
          if (this.playlistMixActive() && !this.isCrossfading && Number.isFinite(this.audio.duration)) this.checkCrossfade(curSec, this.audio.duration);
        }

        // Recover involuntary pauses/stalls on HTML5 streams (SoundCloud, imported, offline, DSP)
        if (storePlaying && !this.isExplicitlyPaused && !this.isTransitioning && !this.isCrossfading) {
          if (this.audio.paused && !this.audio.seeking && !this.audio.ended && this.audio.readyState >= 2) {
            this.audio.play().catch(() => {});
          }

          if (isFinite(curSec)) {
            if (Math.abs(curSec - this.html5LastSec) > 0.2) {
              this.html5LastSec = curSec;
              this.html5LastAdvanceTime = now;
              this.html5StuckAttempts = 0;
            } else if (!this.audio.seeking && !this.audio.ended && this.html5LastAdvanceTime > 0) {
              const stalledMs = now - this.html5LastAdvanceTime;
              if (stalledMs > 6500 && this.html5StuckAttempts === 0) {
                this.html5StuckAttempts = 1;
                this.audio.play().catch(() => {});
              } else if (stalledMs > 13000 && this.html5StuckAttempts === 1) {
                this.html5StuckAttempts = 2;
                const track = usePlayerStore.getState().currentTrack;
                const q = this.currentTrackQuery || (track ? `${track.name} ${track.artists?.[0]?.name || ''}`.trim() : '');
                if (q) {
                  void this.resolveAndPlayAlternate(q, this.currentVideoId || undefined);
                }
              }
            } else if (this.html5LastAdvanceTime === 0) {
              this.html5LastSec = curSec;
              this.html5LastAdvanceTime = now;
            }
          }
        } else {
          this.html5LastSec = isFinite(curSec) ? curSec : -1;
          this.html5LastAdvanceTime = now;
        }

        // HTML5 Karaoke dual-deck sync: ONLY active when karaoke blend is genuinely enabled
        const isHtml5KaraokeBlend = this.isKaraokeVocalBlendActive() && !this.isCrossfading;
        if (this.secondaryAudio && isHtml5KaraokeBlend) {
          if (!this.audio.paused) {
            if (this.secondaryAudio.paused) {
              this.secondaryAudio.play().catch(() => {});
            }
            const drift = Math.abs(this.audio.currentTime - this.secondaryAudio.currentTime);
            if (drift > 0.15) {
              try { this.secondaryAudio.currentTime = this.audio.currentTime; } catch {}
            }
          } else if (!this.secondaryAudio.paused) {
            try { this.secondaryAudio.pause(); } catch {}
          }
        } else if (this.secondaryAudio && !this.isCrossfading && !this.secondaryAudio.paused) {
          this.silenceHtml5Deck(this.secondaryAudio);
        }
      }
    }, 100);
  }

  private stopProgressTicker() {
    if (this.progressInterval !== null) {
      clearInterval(this.progressInterval);
      this.progressInterval = null;
    }
  }

  private applyPendingHtml5Seek(audioEl: HTMLAudioElement, idx: number) {
    if (!this.pendingHtml5Seek || this.pendingHtml5Seek.deckIndex !== idx) return;
    const rawTarget = this.pendingHtml5Seek.sec;
    this.pendingHtml5Seek = null;
    try {
      const storeDur = (usePlayerStore.getState().durationMs || 0) / 1000;
      const dur = isFinite(audioEl.duration) && audioEl.duration > 0 ? audioEl.duration : storeDur;
      const clamped = dur > 0 ? Math.min(Math.max(0, rawTarget), Math.max(0, dur - 0.35)) : Math.max(0, rawTarget);
      audioEl.currentTime = clamped;
    } catch {}
  }

  private setupHtml5Listeners() {
    this.audios.forEach((audioEl, idx) => {
      audioEl.addEventListener('loadedmetadata', () => {
        if (this.pendingHtml5Seek?.deckIndex === idx) {
          this.applyPendingHtml5Seek(audioEl, idx);
        }
        const srcStr = audioEl.currentSrc || audioEl.src || '';
        if (audioEl.duration === Infinity && srcStr.startsWith('blob:')) {
          // Chromium WebM Blob duration fix (local blobs only — never remote streams!)
          const prevTime = audioEl.currentTime;
          audioEl.currentTime = 1e101;
          const onTimeUpdate = () => {
            audioEl.removeEventListener('timeupdate', onTimeUpdate);
            try {
              audioEl.currentTime = prevTime || 0;
            } catch {}
          };
          audioEl.addEventListener('timeupdate', onTimeUpdate, { once: true });
        }

        // Guard against 30s preview snippet: if audio duration <= 36s but the song's expected studio length is > 45s
        if (this.activeEngine === 'html5' && this.activeAudioIndex === idx) {
          const curTrk = usePlayerStore.getState().currentTrack;
          const expectedDurSec = curTrk?.duration_ms ? curTrk.duration_ms / 1000 : 0;
          if (audioEl.duration > 0 && audioEl.duration <= 36 && expectedDurSec > 45 && !srcStr.startsWith('blob:')) {
            console.warn(`[AudioEngine] Detected 30s preview snippet (${audioEl.duration.toFixed(1)}s) for "${curTrk?.name}". Rejecting and switching to full studio audio.`);
            audioEl.pause();
            const curSeq = this.playSequenceId;
            const curQuery = `${curTrk?.name || ''} ${curTrk?.artists?.[0]?.name || ''}`.trim();
            const currentVid = this.currentVideoId;
            if (currentVid && !/^[\w-]{11}$/.test(currentVid)) this.failedVideoIds.add(currentVid);
            setTimeout(() => {
              if (this.playSequenceId === curSeq && this.currentTrackId === curTrk?.id) {
                void this.resolveAndPlayAlternate(curQuery, currentVid || undefined);
              }
            }, 50);
            return;
          }
        }
      });

      audioEl.addEventListener('canplay', () => {
        if (this.activeEngine === 'html5' && this.activeAudioIndex === idx) {
          if (this.pendingHtml5Seek?.deckIndex === idx) {
            this.applyPendingHtml5Seek(audioEl, idx);
          }
          if (usePlayerStore.getState().isPlaying && !this.isExplicitlyPaused && audioEl.paused && !audioEl.ended) {
            audioEl.play().catch(() => {});
          }
        }
      });

      audioEl.addEventListener('seeked', () => {
        if (this.activeEngine === 'html5' && this.activeAudioIndex === idx) {
          this.html5LastSec = audioEl.currentTime;
          this.html5LastAdvanceTime = Date.now();
          this.html5StuckAttempts = 0;
          if (Date.now() - this.lastSeekTime >= 80) {
            if (this.seekResetTimer) {
              clearTimeout(this.seekResetTimer);
              this.seekResetTimer = null;
            }
            this.isSeeking = false;
          }
          if (usePlayerStore.getState().isPlaying && !this.isExplicitlyPaused && audioEl.paused && !audioEl.ended) {
            audioEl.play().catch(() => {});
          }
        }
      });

      audioEl.addEventListener('timeupdate', () => {
        if (this.activeEngine === 'html5' && this.activeAudioIndex === idx && !this.isSeeking) {
          const cur = audioEl.currentTime;
          usePlayerStore.getState().setProgress(cur * 1000);
          const dur = audioEl.duration;
          if (dur && isFinite(dur) && !this.isCrossfading) {
            this.checkCrossfade(cur, dur);
          }
        }
      });

      audioEl.addEventListener('durationchange', () => {
        if (this.activeEngine === 'html5' && this.activeAudioIndex === idx && audioEl.duration && isFinite(audioEl.duration) && audioEl.duration > 0) {
          usePlayerStore.getState().setDuration(audioEl.duration * 1000);
        } else if (this.activeEngine === 'html5' && this.activeAudioIndex === idx) {
          const trackDur = usePlayerStore.getState().currentTrack?.duration_ms;
          if (trackDur && trackDur > 0) {
            usePlayerStore.getState().setDuration(trackDur);
          }
        }
      });

      audioEl.addEventListener('ended', () => {
        if (this.activeEngine !== 'html5' || this.activeAudioIndex !== idx) return;
        if (this.isSeeking || audioEl.seeking || Date.now() - this.lastSeekTime < 1000) {
          return;
        }
        if (this.isCrossfading) {
          this.finishCrossfade();
          return;
        }
        if (this.isTransitioning || (Date.now() - this.lastCrossfadeFinishTime < 5000)) {
          return;
        }
        const state = usePlayerStore.getState();
        if (state.repeatMode === 'one') {
          audioEl.currentTime = 0;
          audioEl.play().catch(() => {});
        } else {
          state.nextTrack();
        }
      });

      audioEl.addEventListener('playing', () => {
        if (this.activeEngine === 'html5' && this.activeAudioIndex === idx) {
          if (!this.isExplicitlyPaused) playbackMetrics.finish(this.playSequenceId, audioEl.currentSrc.startsWith('blob:') ? 'blob' : 'html5');
          this.stuckRecoveryAttempts = 0;
          this.html5StuckAttempts = 0;
          this.consecutiveFailedTracks = 0;
          this.isTransitioning = false;
          this.html5LastSec = audioEl.currentTime;
          this.html5LastAdvanceTime = Date.now();
          if (!usePlayerStore.getState().isPlaying && !this.isExplicitlyPaused) {
            usePlayerStore.setState({ isPlaying: true });
          }
        }
      });

      audioEl.addEventListener('play', () => {
        if (this.activeEngine === 'html5' && this.activeAudioIndex === idx && !this.isExplicitlyPaused && !usePlayerStore.getState().isPlaying) {
          usePlayerStore.setState({ isPlaying: true });
        }
      });

      audioEl.addEventListener('pause', () => {
        if (this.activeEngine !== 'html5' || this.activeAudioIndex !== idx) return;
        if (audioEl.ended) return;
        if (!this.isExplicitlyPaused) {
          // Do NOT kill playback during startup settle, seek, low-buffer stall, or track transition!
          if (
            Date.now() - this.lastTrackStartTime < 2500 ||
            this.isSeeking ||
            audioEl.seeking ||
            Date.now() - this.lastSeekTime < 2500 ||
            this.isTransitioning ||
            this.isCrossfading ||
            audioEl.readyState < 3
          ) {
            if (Date.now() - this.lastTrackStartTime < 2500 && usePlayerStore.getState().isPlaying && audioEl.readyState >= 2) {
              audioEl.play().catch(() => {});
            }
            return;
          }
          if (usePlayerStore.getState().isPlaying) {
            this.wasPlayingBeforeInterruption = true;
            this.isSystemInterrupted = true;
            this.interruptionTimestamp = Date.now();
            this.stopCarrier();
            this.stopProgressTicker();
          }
        }
        if (usePlayerStore.getState().isPlaying && !this.isCrossfading && !this.isTransitioning) {
          usePlayerStore.setState({ isPlaying: false });
        }
        if (typeof navigator !== 'undefined' && 'mediaSession' in navigator && (this.isExplicitlyPaused || this.isSystemInterrupted)) {
          try { navigator.mediaSession.playbackState = 'paused'; } catch {}
        }
      });

      audioEl.addEventListener('error', () => {
        if (this.activeEngine !== 'html5' || this.activeAudioIndex !== idx) return;
        if (!audioEl.currentSrc || !this.currentTrackId || this.isExplicitlyPaused || this.isCrossfading) return;
        if (!audioEl.error || this.stuckRecoveryAttempts >= 2) return;
        this.stuckRecoveryAttempts++;
        this.isTransitioning = false;
        this.isSeeking = false;
        const track = usePlayerStore.getState().currentTrack;
        const query = this.currentTrackQuery || (track ? `${track.name} ${track.artists?.[0]?.name || ''}`.trim() : '');
        if (query) {
          console.warn('[AudioEngine] HTML5 audio error, trying alternate source for:', query);
          this.resolveAndPlayAlternate(query, this.currentVideoId || undefined);
        }
      });
    });
  }

  private initAudioContext() {
    if (typeof window === 'undefined') return;
    try {
      if (!this.audioContext) {
        const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
        if (!AudioCtx) return;
        try {
          this.audioContext = new AudioCtx({ latencyHint: 'playback' });
        } catch {
          this.audioContext = new AudioCtx();
        }
        try {
          const savedSink = window.localStorage.getItem('spotifree_audio_output');
          if (savedSink && savedSink !== 'default' && typeof (this.audioContext as any)?.setSinkId === 'function') {
            void (this.audioContext as any).setSinkId(savedSink).catch(() => {});
          }
        } catch {}
      }

      if (this.audioContext.state === 'suspended') {
        this.audioContext.resume().catch(() => {});
      }

      // 1. Initialize Master Output Bus: masterGain -> karaoke DSP -> graphic EQ filters -> compressorNode -> destination
      if (!this.masterGain) {
        this.masterGain = this.audioContext.createGain();
        this.masterGain.gain.value = 1.0;

        // 1b. Real-Time Center-Channel Vocal Remover with Bass Crossover (Web Audio DSP)
        this.karaokeDspOutput = this.audioContext.createGain();
        this.karaokeDspOutput.gain.value = 1.0;

        this.karaokeDryGain = this.audioContext.createGain();
        this.karaokeDryGain.gain.value = 1.0;
        this.masterGain.connect(this.karaokeDryGain);
        this.karaokeDryGain.connect(this.karaokeDspOutput);

        this.karaokeWetGain = this.audioContext.createGain();
        this.karaokeWetGain.gain.value = 0.0;
        this.masterGain.connect(this.karaokeWetGain);

        // Bass preservation crossover: passes frequencies below 200Hz untouched (Kick & Bass)
        this.karaokeBassFilter = this.audioContext.createBiquadFilter();
        this.karaokeBassFilter.type = 'lowpass';
        this.karaokeBassFilter.frequency.value = 200;
        this.karaokeBassFilter.Q.value = 0.707;
        this.karaokeWetGain.connect(this.karaokeBassFilter);
        this.karaokeBassFilter.connect(this.karaokeDspOutput);

        // Vocal cancellation path for mids/highs (>200Hz)
        this.karaokeHighFilter = this.audioContext.createBiquadFilter();
        this.karaokeHighFilter.type = 'highpass';
        this.karaokeHighFilter.frequency.value = 200;
        this.karaokeHighFilter.Q.value = 0.707;
        this.karaokeWetGain.connect(this.karaokeHighFilter);

        this.karaokeSplitter = this.audioContext.createChannelSplitter(2);
        this.karaokeHighFilter.connect(this.karaokeSplitter);

        // Center channel sum: (L + R) * 0.5
        this.karaokeCenterSum = this.audioContext.createGain();
        this.karaokeCenterSum.gain.value = 0.5;
        this.karaokeSplitter.connect(this.karaokeCenterSum, 0); // L
        this.karaokeSplitter.connect(this.karaokeCenterSum, 1); // R

        this.karaokeCenterGain = this.audioContext.createGain();
        this.karaokeCenterGain.gain.value = 1.0;
        this.karaokeCenterSum.connect(this.karaokeCenterGain);

        // Side channel difference: (L - R) * 0.5
        this.karaokeSideDiff = this.audioContext.createGain();
        this.karaokeSideDiff.gain.value = 0.5;
        this.karaokeSideInvertR = this.audioContext.createGain();
        this.karaokeSideInvertR.gain.value = -0.5;
        this.karaokeSplitter.connect(this.karaokeSideDiff, 0); // +0.5 * L
        this.karaokeSplitter.connect(this.karaokeSideInvertR, 1); // -0.5 * R
        this.karaokeSideInvertR.connect(this.karaokeSideDiff);

        this.karaokeSideNeg = this.audioContext.createGain();
        this.karaokeSideNeg.gain.value = -1.0;
        this.karaokeSideDiff.connect(this.karaokeSideNeg);

        this.karaokeMerger = this.audioContext.createChannelMerger(2);
        // Left Ear = Center * V + Side
        this.karaokeCenterGain.connect(this.karaokeMerger, 0, 0);
        this.karaokeSideDiff.connect(this.karaokeMerger, 0, 0);
        // Right Ear = Center * V - Side
        this.karaokeCenterGain.connect(this.karaokeMerger, 0, 1);
        this.karaokeSideNeg.connect(this.karaokeMerger, 0, 1);

        this.karaokeMerger.connect(this.karaokeDspOutput);

        let savedBands: number[] = [0, 0, 0, 0, 0, 0];
        try {
          if (typeof window !== 'undefined') savedBands = effectiveEqGains();
        } catch {}

        this.eqTargets = [...savedBands];
        this.updateEqHeadroom(true);
        let lastNode: AudioNode = this.karaokeDspOutput;
        this.filterNodes = this.eqFrequencies.map((freq, idx) => {
          const filter = this.audioContext!.createBiquadFilter();
          if (idx === 0) {
            filter.type = 'lowshelf';
          } else if (idx === this.eqFrequencies.length - 1) {
            filter.type = 'highshelf';
          } else {
            filter.type = 'peaking';
            filter.Q.value = 1.0;
          }
          filter.frequency.value = freq;
          filter.gain.value = (savedBands[idx] ?? 0) + this.karaokeCuts[idx];

          lastNode.connect(filter);
          lastNode = filter;
          return filter;
        });

        this.compressorNode = this.audioContext.createDynamicsCompressor();
        const normalizeSaved = typeof window !== 'undefined' ? window.localStorage.getItem('spotifree_normalize_volume') : null;
        const isNorm = normalizeSaved !== 'false';
        this.configureDynamics(isNorm, true);
        lastNode.connect(this.compressorNode);

        // Spatial Audio & Mono Output Bus
        this.spatialPannerNode = typeof this.audioContext.createStereoPanner === 'function' ? this.audioContext.createStereoPanner() : null;
        this.spatialRearFilter = this.audioContext.createBiquadFilter();
        this.spatialRearFilter.type = 'lowshelf';
        this.spatialRearFilter.frequency.value = 3200;
        this.spatialRearFilter.gain.value = 0;

        let postComp: AudioNode = this.compressorNode;
        if (this.spatialPannerNode) {
          postComp.connect(this.spatialPannerNode);
          this.spatialPannerNode.connect(this.spatialRearFilter);
        } else {
          postComp.connect(this.spatialRearFilter);
        }

        // Stereo direct branch
        this.stereoPassGain = this.audioContext.createGain();
        this.stereoPassGain.gain.value = 1.0;
        this.spatialRearFilter.connect(this.stereoPassGain);
        this.stereoPassGain.connect(this.audioContext.destination);

        // Mono summed branch (pure 50% L + 50% R to both ears)
        this.monoSplitter = this.audioContext.createChannelSplitter(2);
        this.monoMerger = this.audioContext.createChannelMerger(2);
        this.monoSumNode = this.audioContext.createGain();
        this.monoSumNode.gain.value = 0.5;
        this.monoPassGain = this.audioContext.createGain();
        this.monoPassGain.gain.value = 0.0;

        this.spatialRearFilter.connect(this.monoSplitter);
        this.monoSplitter.connect(this.monoSumNode, 0); // L
        this.monoSplitter.connect(this.monoSumNode, 1); // R
        this.monoSumNode.connect(this.monoMerger, 0, 0); // Out L
        this.monoSumNode.connect(this.monoMerger, 0, 1); // Out R
        this.monoMerger.connect(this.monoPassGain);
        this.monoPassGain.connect(this.audioContext.destination);

        this.monoNode = this.monoPassGain;

        void import('./labsService')
          .then(({ getEffectiveSpatialSettings, getEffectiveSpeedSettings }) => {
            this.setSpatialAndMono(getEffectiveSpatialSettings());
            const spd = getEffectiveSpeedSettings();
            if (spd.active) {
              this.setPlaybackSpeedAndPitch(spd.rate, spd.preservesPitch);
            }
          })
          .catch(() => {});
      }

      // 2. Instantiate Dual DJ Channel Strips connected to Master Gain Bus
      for (let i = 0; i < 2; i++) {
        if (!this.deckStrips[i]) {
          this.deckStrips[i] = createDJChannelStrip(this.audioContext);
          this.deckStrips[i]!.outputNode.connect(this.masterGain);
        }
      }

      // 3. Connect HTMLMediaElements to their respective channel strips (guarded, at most once per element)
      for (let i = 0; i < 2; i++) {
        if (!this.sourceNodes[i] && this.audios[i] && this.deckStrips[i]) {
          try {
            this.sourceNodes[i] = this.audioContext.createMediaElementSource(this.audios[i]);
            this.sourceNodes[i]!.connect(this.deckStrips[i]!.inputNode);
          } catch (e) {
            console.warn(`[AudioEngine] Failed to connect MediaElementSource ${i}:`, e);
          }
        }
      }
    } catch (e) {
      console.warn('[AudioEngine] Web Audio DSP initialization failed:', e);
    }
  }

  // ---------------------------------------------------------------------------
  // Audio source (which YouTube upload plays a song): checks, automatic and manual switch
  // ---------------------------------------------------------------------------

  /** Songs whose source was already checked (trackId|videoId) and automatic switches per track */
  private verifiedSources = new Set<string>();

  private switchingSource = false;

  /**
   * The paused/active player must hold the video of the song shown. If something else was
   * cued in it (or the player was reset while the app was in the background), reload the
   * right video at the saved position. Returns true when it reloaded.
   */
  private ensureActiveVideoMatches(): boolean {
    const p = this.ytPlayer;
    if (!p || !this.currentVideoId || this.activeEngine !== 'youtube' || this.isCrossfading) return false;
    try {
      const loaded = typeof p.getVideoData === 'function' ? p.getVideoData()?.video_id : null;
      const st = typeof p.getPlayerState === 'function' ? p.getPlayerState() : -1;
      const wrong = Boolean(loaded && loaded !== this.currentVideoId);
      const empty = !loaded && (st === -1 || st === 5);
      if (!wrong && !empty) return false;
      const sec = Math.max(0, (usePlayerStore.getState().progressMs || 0) / 1000);
      console.warn(`[AudioEngine] Player held ${loaded || 'nothing'} instead of ${this.currentVideoId}; reloading at ${sec.toFixed(1)}s`);
      this.lastTrackStartTime = Date.now();
      const { isMuted } = usePlayerStore.getState();
      if (typeof p.unMute === 'function') p.unMute();
      if (typeof p.setVolume === 'function') p.setVolume(isMuted ? 0 : Math.round(this.getEffectiveVolume() * 100));
      p.loadVideoById({ videoId: this.currentVideoId, startSeconds: sec });
      p.playVideo();
      return true;
    } catch {
      return false;
    }
  }

  /** Uploads of a song ranked by the resolver (songs-only "audio" uploads first). */
  // Start metadata resolution before rebuilding a large playlist. Never change the playing deck here.
  public primeSelection(track: Track, context?:string|null) {
    try {
      if (!track?.id || !track.name || this.currentTrackId===track.id ||
          /^(?:yt-|rec-ytm?-|sc-|local-)/i.test(AudioEngine.cleanId(track.id)) ||
          track.id.startsWith(DEVICE_PREFIX) || isLocalTrackId(track.id) || getSourceOverride(track.id) ||
          navigator.onLine===false || (navigator as any).connection?.saveData ||
          this.isDownloadedContextActive(context) || findDeviceMatch(track) || savedPlayback(track)) return;
      void this.fetchSourceCandidates(track,true).catch(()=>{});
    } catch { /* Playback can still resolve the track on demand. */ }
  }

  private candidateJobs=new Map<string,Promise<SourceCandidate[]>>();
  public fetchSourceCandidates(track:Track,quick=false):Promise<SourceCandidate[]> {
    const key=JSON.stringify([AudioEngine.cleanId(track.id),track.name?.trim(),track.artists?.[0]?.name?.trim(),Math.round((track.duration_ms||0)/1000),quick]);
    const old=this.candidateJobs.get(key);
    if(old) return old;
    const job=this.lookupSourceCandidates(track,quick);
    if(this.candidateJobs.size>=64) this.candidateJobs.delete(this.candidateJobs.keys().next().value!);
    this.candidateJobs.set(key,job);
    void job.then(rows=>{
      const remove=()=>{if(this.candidateJobs.get(key)===job)this.candidateJobs.delete(key);};
      if(rows.length) setTimeout(remove,quick && rows.some(r=>r.match) ? 600000 : 120000); else remove();
    },()=>{if(this.candidateJobs.get(key)===job)this.candidateJobs.delete(key);});
    return job;
  }

  private async lookupSourceCandidates(track: Track,quick=false): Promise<SourceCandidate[]> {
    const artist = track.artists?.[0]?.name || '';
    const params = new URLSearchParams();
    if(quick) params.set('quick','1');
    params.set('q', `${track.name} ${artist}`.trim());
    params.set('title', track.name || '');
    if (artist) params.set('artist', artist);
    if (track.duration_ms) params.set('duration', String(Math.round(track.duration_ms / 1000)));
    try {
      const res = await fetch(`${API_BASE}/api/audio/candidates?${params.toString()}`, {
        signal: AbortSignal.timeout ? AbortSignal.timeout(8000) : undefined,
      });
      if (!res.ok) return [];
      const data = await res.json();
      return Array.isArray(data?.candidates) ? (data.candidates as SourceCandidate[]) : [];
    } catch {
      return [];
    }
  }

  /** Video playing the current song (null when not on YouTube) */
  public getActiveVideoInfo(): { videoId: string; title: string; author: string; durationSec: number } | null {
    const p = this.ytPlayer;
    if (this.activeEngine === 'html5' && this.currentVideoId && /^[\w-]{11}$/.test(this.currentVideoId)) {
      return { videoId: this.currentVideoId, title: '', author: '', durationSec: Number(this.audio?.duration) || 0 };
    }
    if (this.activeEngine !== 'youtube' || !p || !this.currentVideoId) return null;
    try {
      const d = typeof p.getVideoData === 'function' ? p.getVideoData() : null;
      return {
        videoId: this.currentVideoId,
        title: d?.title || '',
        author: d?.author || '',
        durationSec: typeof p.getDuration === 'function' ? Number(p.getDuration()) || 0 : 0,
      };
    } catch {
      return { videoId: this.currentVideoId, title: '', author: '', durationSec: 0 };
    }
  }

  /**
   * Plays another upload of the current song, from the same second.
   * videoId = null picks the best one not tried yet. `manual` choices are remembered for the song.
   */
  public async switchSource(videoId: string | null, opts: { manual?: boolean; reason?: string } = {}): Promise<boolean> {
    const track = usePlayerStore.getState().currentTrack;
    if (!track || this.switchingSource) return false;
    const trackId = track.id;
    const query = `${track.name} ${track.artists?.[0]?.name || ''}`.trim();
    this.switchingSource = true;
    try {
      let target = videoId;
      if (!target) {
        if (this.currentVideoId) this.failedVideoIds.add(this.currentVideoId);
        const cands = await this.fetchSourceCandidates(track);
        const firstVerified = cands.find(
          (c) =>
            c.match &&
            !this.failedVideoIds.has(c.videoId) &&
            c.videoId !== this.currentVideoId &&
            judgeSource(track, c.title || '', c.artist || '', c.durationSec || 0).ok
        );
        target = firstVerified?.videoId || null;
      }
      if (!target) return false;
      if (usePlayerStore.getState().currentTrack?.id !== trackId) return false; // song changed meanwhile

      // Remembered for this song: by hand as the user's choice, automatically as the app's own choice
      // (the automatic one used to be only in the search cache, which other lookups could replace,
      // so the wrong audio came back the next time the song played)
      if (opts.manual) setSourceOverride(trackId, target, query);
      else setAutoSource(trackId, target, query);
      persistVideoId(query, target);
      this.verifiedSources.add(`${trackId}|${target}`);
      console.info(`[AudioEngine] Audio source -> ${target}${opts.reason ? ` (${opts.reason})` : ''}`);

      void saveCommunitySource(trackId, target, query, {
        manual: Boolean(opts.manual),
        title: track.name,
        artist: track.artists?.[0]?.name || '',
      });

      if (this.isCrossfading) this.resetTransitionState();
      this.preloadedNext = null;
      const pos = Math.max(0, (usePlayerStore.getState().progressMs || 0) / 1000);
      const shouldPlay = !this.isExplicitlyPaused;
      const isHtml5Target =
        target === 'offline' ||
        target.startsWith('sc:') ||
        target.startsWith('sc-') ||
        target.startsWith('mono:') ||
        target.startsWith('dsp:') ||
        target.startsWith('http://') ||
        target.startsWith('https://');

      if (isHtml5Target) {
        for (const yp of this.ytPlayers) this.silenceYtDeck(yp, true);
        const normId = target.startsWith('dsp:')
          ? target.slice(4)
          : target.startsWith('mono:')
          ? target.slice(5)
          : target.startsWith('sc-')
          ? `sc:${target.slice(3)}`
          : target;
        const streamUrl = target === 'offline'
          ? await this.resolveOfflinePlaybackUrl(track)
          : this.buildStreamUrl(track, query, normId);

        this.resetKaraokeForTrack(trackId);
        this.activeEngine = 'html5';
        this.currentVideoId = target === 'offline' ? null : target;
        this.currentTrackId = trackId;
        this.currentTrackQuery = query;
        this.lastTrackStartTime = Date.now();
        this.html5LastSec = pos;
        this.html5LastAdvanceTime = Date.now();
        this.html5StuckAttempts = 0;
        const { isMuted } = usePlayerStore.getState();
        this.audio.muted = isMuted;
        this.audio.volume = isMuted ? 0 : this.getEffectiveVolume();
        if (streamUrl) {
          this.setHtml5DeckSource(this.activeAudioIndex, streamUrl, pos > 2 ? pos : 0);
          if (shouldPlay) {
            try {
              await this.audio.play();
              usePlayerStore.setState({ isPlaying: true });
              this.startProgressTicker();
              this.startCarrier();
            } catch (playErr) {
              console.warn('[AudioEngine] HTML5 switchSource play error:', playErr);
            }
          }
        }
        setTimeout(() => this.preloadUpcomingTracks(), 1500);
        return true;
      }

      await this.ensureYouTubeReady();
      const p = this.ytPlayer;
      if (!p || typeof p.loadVideoById !== 'function') {
        const altUrl = this.buildStreamUrl(track, query, target);
        if (altUrl) {
          for (const yp of this.ytPlayers) this.silenceYtDeck(yp, true);
          this.activeEngine = 'html5';
          this.currentVideoId = target;
          this.currentTrackId = trackId;
          this.currentTrackQuery = query;
          this.audio.volume = this.getEffectiveVolume();
          this.setHtml5DeckSource(this.activeAudioIndex, altUrl, pos > 2 ? pos : 0);
          if (shouldPlay) {
            await this.audio.play().catch(() => {});
            usePlayerStore.setState({ isPlaying: true });
            this.startProgressTicker();
            this.startCarrier();
          }
          return true;
        }
        return false;
      }

      for (const a of this.audios) this.silenceHtml5Deck(a, true);
      for (const op of this.ytPlayers) {
        if (op && op !== p) this.silenceYtDeck(op, true);
      }
      this.resetKaraokeForTrack(trackId);
      this.activeEngine = 'youtube';
      this.currentVideoId = target;
      this.currentTrackId = trackId;
      this.currentTrackQuery = query;
      this.lastTrackStartTime = Date.now();
      this.videoRetry = null;
      const switchSeq = ++this.playSequenceId;
      this.isTransitioning = true;
      setTimeout(() => { if (this.playSequenceId === switchSeq) this.isTransitioning = false; }, 3000);
      const { isMuted } = usePlayerStore.getState();
      if (typeof p.unMute === 'function') p.unMute();
      if (typeof p.setVolume === 'function') p.setVolume(isMuted ? 0 : Math.round(this.getEffectiveVolume() * 100));

      const safePos = pos > 2 ? pos : 0;
      if (shouldPlay) {
        p.loadVideoById({ videoId: target, startSeconds: safePos });
        p.playVideo();
        usePlayerStore.setState({ isPlaying: true });
        this.startProgressTicker();
        this.startCarrier();
      } else {
        p.cueVideoById({ videoId: target, startSeconds: safePos });
      }

      if (shouldPlay) {
        setTimeout(() => {
          if (this.playSequenceId !== switchSeq || this.currentTrackId !== trackId || this.activeEngine !== 'youtube') return;
          if (p.getPlayerState?.() !== 1 && !(p.getCurrentTime?.() > 0)) this.retrySameVideo(target);
        }, 5000);
      }
      setTimeout(() => this.preloadUpcomingTracks(), 1500);
      return true;
    } catch (e) {
      console.warn('[AudioEngine] switchSource failed', e);
      return false;
    } finally {
      this.switchingSource = false;
    }
  }

  private emitKaraokeChange() {
    for (const fn of this.karaokeListeners) {
      try { fn(); } catch {}
    }
  }

  public subscribeKaraoke(listener: () => void): () => void {
    this.karaokeListeners.add(listener);
    return () => {
      this.karaokeListeners.delete(listener);
    };
  }

  public getKaraokeState(trackId?: string | null): KaraokeState {
    if (trackId && AudioEngine.cleanId(trackId) !== this.karaokeState.trackId) {
      const clean = AudioEngine.cleanId(trackId);
      const cached = clean ? this.instrumentalCache.get(clean) ?? null : null;
      return {
        trackId: clean || null,
        active: false,
        switching: false,
        originalSourceId: null,
        instrumental: cached,
        vocalLevel: 100,
      };
    }
    return {
      ...this.karaokeState,
      vocalLevel: this.karaokeState.vocalLevel ?? 100,
    };
  }

  private resetKaraokeForTrack(trackId?: string | null) {
    if (this.karaokeSwapDebounceTimer) {
      clearTimeout(this.karaokeSwapDebounceTimer);
      this.karaokeSwapDebounceTimer = null;
    }
    this.secondaryKaraokeLoadedSource = null;
    this.isSecondaryKaraokePreparing = false;
    this.silenceYtDeck(this.secondaryYtPlayer, true);
    this.silenceHtml5Deck(this.secondaryAudio, false);
    const clean = AudioEngine.cleanId(trackId);
    const cached = clean ? this.instrumentalCache.get(clean) ?? null : null;
    this.karaokeState = {
      trackId: clean || null,
      active: false,
      switching: false,
      originalSourceId: null,
      instrumental: cached,
      vocalLevel: 100,
    };
    this.emitKaraokeChange();
  }

  /**
   * Pre-warms and synchronizes secondary audio/video deck in background at volume 0.
   * Ensures instant, zero-latency dual-deck volume blending without stutter, buffering or silence.
   */
  public async prepareKaraokeDeck(trackArg?: Track | null): Promise<boolean> {
    const track = trackArg || usePlayerStore.getState().currentTrack;
    if (!track?.id) return false;
    const clean = AudioEngine.cleanId(track.id);
    if (!clean) return false;
    const seqSnapshot = this.playSequenceId;

    const inst = await this.checkInstrumentalSource(track);
    if (!inst?.sourceId) return false;
    if (this.playSequenceId !== seqSnapshot || AudioEngine.cleanId(this.currentTrackId) !== clean) return false;

    // Safety guard: instrumental deck must never duplicate active primary vocal track
    if (this.currentVideoId && inst.sourceId === this.currentVideoId) {
      return false;
    }

    const currentLevel = this.karaokeState.vocalLevel ?? 100;
    const isKaraokeActive = this.karaokeState.active && currentLevel < 100;

    if (this.activeEngine === 'youtube') {
      const isSecHtml5 = inst.sourceId.startsWith('sc:') ||
                         inst.sourceId.startsWith('sc-') ||
                         inst.sourceId.startsWith('mono:') ||
                         inst.sourceId.startsWith('dsp:') ||
                         inst.provider === 'soundcloud' ||
                         inst.provider === 'monochrome';

      if (isSecHtml5 && this.secondaryAudio) {
        const curTime = typeof this.ytPlayer?.getCurrentTime === 'function' ? this.ytPlayer.getCurrentTime() : 0;
        const instRatio = (100 - currentLevel) / 100;
        const targetInstVol = isKaraokeActive ? this.getEffectiveVolume() * instRatio : 0;
        const normId = inst.sourceId.startsWith('sc-') ? `sc:${inst.sourceId.slice(3)}` : inst.sourceId;
        const srcUrl = this.buildStreamUrl(track, `${track.name} ${track.artists?.[0]?.name || ''}`, normId);
        const secIdx: 0 | 1 = this.activeAudioIndex === 0 ? 1 : 0;

        if (this.secondaryKaraokeLoadedSource !== inst.sourceId) {
          this.secondaryKaraokeLoadedSource = inst.sourceId;
          this.secondaryAudio.volume = targetInstVol;
          this.setHtml5DeckSource(secIdx, srcUrl, curTime);
          if (isKaraokeActive) {
            this.secondaryAudio.play().catch(() => {});
          } else {
            this.secondaryAudio.pause();
          }
        } else {
          if (isKaraokeActive) {
            if (this.secondaryAudio.paused && usePlayerStore.getState().isPlaying) {
              this.secondaryAudio.play().catch(() => {});
            }
            if (Math.abs(curTime - this.secondaryAudio.currentTime) > 0.15) {
              try { this.secondaryAudio.currentTime = curTime; } catch {}
            }
            this.secondaryAudio.volume = targetInstVol;
          } else {
            this.silenceHtml5Deck(this.secondaryAudio);
          }
        }
        return true;
      }

      const activeYt = this.ytPlayer;
      const secYt = this.secondaryYtPlayer;
      if (!activeYt || !secYt || typeof secYt.loadVideoById !== 'function') return false;

      const masterVol = this.getEffectiveVolume();
      const instRatio = (100 - currentLevel) / 100;
      const targetInstVol = isKaraokeActive ? Math.round(masterVol * instRatio * 100) : 0;
      const curTime = typeof activeYt.getCurrentTime === 'function' ? activeYt.getCurrentTime() : 0;

      if (this.secondaryKaraokeLoadedSource === inst.sourceId) {
        if (isKaraokeActive) {
          const secState = typeof secYt.getPlayerState === 'function' ? secYt.getPlayerState() : -1;
          if (secState !== 1 && secState !== 3 && typeof secYt.playVideo === 'function') {
            try { secYt.playVideo(); } catch {}
          }
          const secTime = typeof secYt.getCurrentTime === 'function' ? secYt.getCurrentTime() : 0;
          if (isFinite(curTime) && isFinite(secTime) && Math.abs(curTime - secTime) > 0.15 && typeof secYt.seekTo === 'function') {
            try { secYt.seekTo(curTime, true); } catch {}
          }
          if (typeof secYt.setVolume === 'function') secYt.setVolume(targetInstVol);
        } else {
          if (typeof secYt.setVolume === 'function') secYt.setVolume(0);
          try {
            secYt.mute?.();
            secYt.pauseVideo?.();
          } catch {}
        }
        return true;
      }

      this.secondaryKaraokeLoadedSource = inst.sourceId;
      this.isSecondaryKaraokePreparing = true;

      try {
        if (typeof secYt.setVolume === 'function') secYt.setVolume(targetInstVol);
        if (isKaraokeActive) {
          if (typeof secYt.unMute === 'function') secYt.unMute();
          secYt.loadVideoById({ videoId: inst.sourceId, startSeconds: curTime });
          if (typeof secYt.playVideo === 'function') secYt.playVideo();
        } else {
          if (typeof secYt.mute === 'function') secYt.mute();
          if (typeof secYt.cueVideoById === 'function') {
            secYt.cueVideoById({ videoId: inst.sourceId, startSeconds: curTime });
          } else {
            secYt.loadVideoById({ videoId: inst.sourceId, startSeconds: curTime });
            if (typeof secYt.pauseVideo === 'function') secYt.pauseVideo();
          }
        }
      } catch (e) {
        console.warn('[AudioEngine] prepareKaraokeDeck load error:', e);
      }
      return true;
    } else if (this.audio && this.secondaryAudio) {
      const curTime = this.audio.currentTime || 0;
      const instRatio = (100 - currentLevel) / 100;
      const targetInstVol = isKaraokeActive ? this.getEffectiveVolume() * instRatio : 0;

      if (inst.sourceId && this.secondaryKaraokeLoadedSource !== inst.sourceId) {
        this.secondaryKaraokeLoadedSource = inst.sourceId;
        this.secondaryAudio.src = inst.sourceId;
        this.secondaryAudio.currentTime = curTime;
        this.secondaryAudio.volume = targetInstVol;
        if (isKaraokeActive) {
          this.secondaryAudio.play().catch(() => {});
        } else {
          this.secondaryAudio.pause();
        }
      } else if (this.secondaryKaraokeLoadedSource === inst.sourceId) {
        if (isKaraokeActive) {
          if (this.secondaryAudio.paused && !this.audio.paused) {
            this.secondaryAudio.play().catch(() => {});
          }
          if (Math.abs(this.audio.currentTime - this.secondaryAudio.currentTime) > 0.15) {
            try { this.secondaryAudio.currentTime = this.audio.currentTime; } catch {}
          }
          this.secondaryAudio.volume = targetInstVol;
        } else {
          this.secondaryAudio.volume = 0;
          this.secondaryAudio.pause();
        }
      }
      return true;
    }
    return false;
  }

  /**
   * Checks whether a verified instrumental / "sin voces" version exists for this song.
   * Returns null unless a real instrumental source was confirmed.
   */
  public async checkInstrumentalSource(track?: Track | null): Promise<InstrumentalSourceInfo | null> {
    if (!track?.id || !track?.name) return null;
    const clean = AudioEngine.cleanId(track.id);
    if (!clean) return null;
    if (this.instrumentalCache.has(clean)) {
      const cached = this.instrumentalCache.get(clean) || null;
      if (this.karaokeState.trackId === clean && this.karaokeState.instrumental !== cached) {
        this.karaokeState = { ...this.karaokeState, instrumental: cached };
        this.emitKaraokeChange();
      }
      return cached;
    }
    if (this.instrumentalPending.has(clean)) {
      return this.instrumentalPending.get(clean)!;
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return null;

    const p = (async () => {
      try {
        const artist = track.artists?.[0]?.name || '';
        const params = new URLSearchParams({ title: track.name });
        if (artist) params.set('artist', artist);
        if (track.duration_ms && track.duration_ms > 35000) {
          params.set('duration', String(Math.round(track.duration_ms / 1000)));
        }
        const res = await fetch(`${API_BASE}/api/audio/instrumental?${params.toString()}`, {
          signal: AbortSignal.timeout ? AbortSignal.timeout(7000) : undefined,
        });
        if (!res.ok) return null;
        const data = await res.json();
        const cand: InstrumentalSourceInfo | null = data?.found && data?.candidate?.sourceId ? data.candidate : null;
        this.instrumentalCache.set(clean, cand);
        if (this.karaokeState.trackId === clean) {
          this.karaokeState = { ...this.karaokeState, instrumental: cand };
          this.emitKaraokeChange();

          // Pre-cue instrumental on secondary player and prepare karaoke deck synchronously
          if (
            cand?.sourceId &&
            cand.provider === 'youtube' &&
            !this.isCrossfading &&
            !this.isTransitioning &&
            this.secondaryYtPlayer &&
            typeof this.secondaryYtPlayer.cueVideoById === 'function'
          ) {
            try {
              if (usePlayerStore.getState().isPlaying) {
                void this.prepareKaraokeDeck(track);
              } else {
                this.secondaryYtPlayer.cueVideoById({ videoId: cand.sourceId, startSeconds: 0 });
              }
            } catch {}
          }
        }
        return cand;
      } catch {
        return null;
      } finally {
        this.instrumentalPending.delete(clean);
      }
    })();

    this.instrumentalPending.set(clean, p);
    return p;
  }

  /**
   * Seamless 0ms hot-swap between original audio and instrumental track.
   * Keeps the currently audible deck playing smoothly while buffering the target deck,
   * then crossfades and swaps active decks without a single millisecond of silence.
   */
  private async seamlessAudioSourceSwap(
    sourceId: string,
    startSeconds: number,
    wasPlaying: boolean,
    track: Track
  ): Promise<boolean> {
    const cleanTargetTrack = AudioEngine.cleanId(track.id);
    const isHtml5Target =
      sourceId === 'offline' ||
      sourceId.startsWith('sc:') ||
      sourceId.startsWith('sc-') ||
      sourceId.startsWith('mono:') ||
      sourceId.startsWith('dsp:');

    // If not actively playing, use standard load
    if (!wasPlaying) {
      return this.loadAudioSourceAtPosition(sourceId, startSeconds, false, track);
    }

    const { isMuted } = usePlayerStore.getState();
    const masterVol = isMuted ? 0 : this.getEffectiveVolume();

    // Case 1: Both current engine and incoming target are YouTube
    if (!isHtml5Target && this.activeEngine === 'youtube') {
      await this.ensureYouTubeReady();
      const currentActiveYt = this.ytPlayer;
      const targetSecYt = this.secondaryYtPlayer;

      if (!targetSecYt || typeof targetSecYt.loadVideoById !== 'function' || !currentActiveYt) {
        console.warn('[AudioEngine] Secondary YouTube player unavailable for seamless swap, keeping current audio continuous');
        return false;
      }

      this.isTransitioning = true;
      try {
        // 1. Target secondary player starts silently in background while original plays continuously!
        if (typeof targetSecYt.setVolume === 'function') targetSecYt.setVolume(0);
        if (typeof targetSecYt.unMute === 'function') targetSecYt.unMute();

        const safeSec = startSeconds > 0.5 ? startSeconds : 0;
        targetSecYt.loadVideoById({ videoId: sourceId, startSeconds: safeSec });
        targetSecYt.playVideo();

        // 2. Poll until target player is rolling (playing audio) while the current player keeps playing audibly!
        let started = false;
        const maxWaitMs = 3000;
        const startPoll = Date.now();

        while (Date.now() - startPoll < maxWaitMs) {
          if (AudioEngine.cleanId(usePlayerStore.getState().currentTrack?.id) !== cleanTargetTrack) {
            this.silenceYtDeck(targetSecYt, true);
            this.isTransitioning = false;
            return false;
          }
          const st = typeof targetSecYt.getPlayerState === 'function' ? targetSecYt.getPlayerState() : -1;
          const ct = typeof targetSecYt.getCurrentTime === 'function' ? targetSecYt.getCurrentTime() : 0;
          if (st === 1 || ct > 0.1) {
            started = true;
            break;
          }
          await new Promise((r) => setTimeout(r, 40));
        }

        if (started && AudioEngine.cleanId(usePlayerStore.getState().currentTrack?.id) === cleanTargetTrack) {
          // Sync positions tightly if drift > 0.4s
          const curTime = typeof currentActiveYt.getCurrentTime === 'function' ? currentActiveYt.getCurrentTime() : safeSec;
          const nextTime = typeof targetSecYt.getCurrentTime === 'function' ? targetSecYt.getCurrentTime() : safeSec;
          if (Math.abs(curTime - nextTime) > 0.35 && typeof targetSecYt.seekTo === 'function') {
            try { targetSecYt.seekTo(curTime, true); } catch {}
          }

          // 3. Smooth 800ms equal-power sinusoidal crossfade (0-ms silence, music never cuts!)
          const steps = 16;
          for (let i = 1; i <= steps; i++) {
            if (AudioEngine.cleanId(usePlayerStore.getState().currentTrack?.id) !== cleanTargetTrack) {
              this.silenceYtDeck(targetSecYt, true);
              this.isTransitioning = false;
              return false;
            }
            const frac = i / steps;
            const inVol = Math.round(masterVol * Math.sin(frac * Math.PI * 0.5) * 100);
            const outVol = Math.round(masterVol * Math.cos(frac * Math.PI * 0.5) * 100);
            try {
              if (typeof targetSecYt.setVolume === 'function') targetSecYt.setVolume(inVol);
              if (typeof currentActiveYt.setVolume === 'function') currentActiveYt.setVolume(outVol);
            } catch {}
            await new Promise((r) => setTimeout(r, 50));
          }

          // 4. Swap active YouTube deck index
          this.activeYtIndex = this.activeYtIndex === 0 ? 1 : 0;
          this.currentVideoId = sourceId;
          this.lastTrackStartTime = Date.now();

          // 5. Pause old player & ensure no HTML5 decks remain active
          this.silenceYtDeck(currentActiveYt, true);
          if (this.secondaryYtPlayer) {
            this.silenceYtDeck(this.secondaryYtPlayer, true);
          }
          for (const a of this.audios) this.silenceHtml5Deck(a, true);

          this.secondaryKaraokeLoadedSource = null;
          this.isSecondaryKaraokePreparing = false;

          this.startProgressTicker();
          this.startCarrier();
          return true;
        }

        // If target player failed to buffer in time, NEVER kill current track!
        this.silenceYtDeck(targetSecYt, true);
        return false;
      } catch (e) {
        console.warn('[AudioEngine] Seamless YouTube hot-swap failed, fallback:', e);
        return false;
      } finally {
        this.isTransitioning = false;
      }
    }

    // Case 2: Target is HTML5 while YouTube was playing
    if (isHtml5Target && this.activeEngine === 'youtube') {
      const swapSeq = this.playSequenceId;
      let srcUrl: string | null = null;
      if (sourceId === 'offline') {
        srcUrl = await this.resolveOfflinePlaybackUrl(track);
      } else {
        const normId = sourceId.startsWith('dsp:')
          ? sourceId.slice(4)
          : sourceId.startsWith('mono:')
          ? sourceId.slice(5)
          : sourceId.startsWith('sc-')
          ? `sc:${sourceId.slice(3)}`
          : sourceId;
        const swapQuery = `${track.name} ${track.artists?.[0]?.name || ''}`.trim();
        srcUrl = this.buildStreamUrl(track, swapQuery, normId);
      }
      if (!srcUrl) return this.loadAudioSourceAtPosition(sourceId, startSeconds, wasPlaying, track);

      const targetIdx = this.activeAudioIndex === 0 ? 1 : 0;
      const targetAudio = this.audios[targetIdx] || this.secondaryAudio || this.audio;
      targetAudio.volume = 0;
      this.setHtml5DeckSource(targetIdx, srcUrl, Math.max(0, startSeconds));
      try {
        await targetAudio.play();
        if (this.playSequenceId !== swapSeq || AudioEngine.cleanId(usePlayerStore.getState().currentTrack?.id) !== cleanTargetTrack) {
          this.silenceHtml5Deck(targetAudio, true);
          return false;
        }
        const curYt = this.ytPlayer;
        for (let i = 1; i <= 4; i++) {
          if (AudioEngine.cleanId(usePlayerStore.getState().currentTrack?.id) !== cleanTargetTrack) {
            this.silenceHtml5Deck(targetAudio, true);
            return false;
          }
          const frac = i / 4;
          targetAudio.volume = masterVol * frac;
          if (curYt?.setVolume) curYt.setVolume(Math.round(masterVol * (1 - frac) * 100));
          await new Promise((r) => setTimeout(r, 25));
        }
        for (const yp of this.ytPlayers) this.silenceYtDeck(yp, true);
        this.secondaryKaraokeLoadedSource = null;
        this.isSecondaryKaraokePreparing = false;
        this.activeAudioIndex = targetIdx;
        for (let i = 0; i < this.audios.length; i++) {
          if (i !== this.activeAudioIndex) this.silenceHtml5Deck(this.audios[i], true);
        }
        this.activeEngine = 'html5';
        this.currentVideoId = sourceId === 'offline' ? null : sourceId;
        this.html5LastSec = Math.max(0, startSeconds);
        this.html5LastAdvanceTime = Date.now();
        this.html5StuckAttempts = 0;
        this.startProgressTicker();
        return true;
      } catch {
        this.silenceHtml5Deck(targetAudio, true);
      }
    }

    // Case 3: Target is YouTube while HTML5 was playing
    if (!isHtml5Target && this.activeEngine === 'html5') {
      const swapSeq = this.playSequenceId;
      await this.ensureYouTubeReady();
      const p = this.ytPlayer;
      if (p && typeof p.loadVideoById === 'function') {
        try {
          p.setVolume?.(0);
          p.unMute?.();
          p.loadVideoById({ videoId: sourceId, startSeconds: Math.max(0, startSeconds) });
          p.playVideo?.();
          let started = false;
          const startPoll = Date.now();
          while (Date.now() - startPoll < 2500) {
            if (this.playSequenceId !== swapSeq || AudioEngine.cleanId(usePlayerStore.getState().currentTrack?.id) !== cleanTargetTrack) {
              this.silenceYtDeck(p, true);
              return false;
            }
            if (p.getPlayerState?.() === 1 || p.getCurrentTime?.() > 0.1) {
              started = true;
              break;
            }
            await new Promise((r) => setTimeout(r, 40));
          }
          if (started && AudioEngine.cleanId(usePlayerStore.getState().currentTrack?.id) === cleanTargetTrack) {
            for (let i = 1; i <= 4; i++) {
              if (AudioEngine.cleanId(usePlayerStore.getState().currentTrack?.id) !== cleanTargetTrack) {
                this.silenceYtDeck(p, true);
                return false;
              }
              const frac = i / 4;
              p.setVolume?.(Math.round(masterVol * frac * 100));
              if (this.audio) this.audio.volume = masterVol * (1 - frac);
              await new Promise((r) => setTimeout(r, 25));
            }
            for (const a of this.audios) this.silenceHtml5Deck(a, true);
            if (this.secondaryYtPlayer) this.silenceYtDeck(this.secondaryYtPlayer, true);
            this.secondaryKaraokeLoadedSource = null;
            this.isSecondaryKaraokePreparing = false;
            this.activeEngine = 'youtube';
            this.currentVideoId = sourceId;
            this.startProgressTicker();
            return true;
          }
          this.silenceYtDeck(p, true);
        } catch {}
      }
    }

    // Default fallback: if audio was playing, NEVER pause or cut currently playing track
    if (wasPlaying) {
      console.warn('[AudioEngine] Seamless swap fallback: preserving continuous playback of current track');
      return false;
    }
    return this.loadAudioSourceAtPosition(sourceId, startSeconds, false, track);
  }

  private async loadAudioSourceAtPosition(sourceId: string, startSeconds: number, wasPlaying: boolean, track: Track): Promise<boolean> {
    const cleanTargetTrack = AudioEngine.cleanId(track.id);
    const startSeq = this.playSequenceId;
    const isHtml5Target =
      sourceId === 'offline' ||
      sourceId.startsWith('sc:') ||
      sourceId.startsWith('sc-') ||
      sourceId.startsWith('mono:') ||
      sourceId.startsWith('dsp:');

    this.isTransitioning = true;
    setTimeout(() => {
      if (this.playSequenceId === startSeq) this.isTransitioning = false;
    }, 3500);

    for (const yp of this.ytPlayers) this.silenceYtDeck(yp, true);
    for (const a of this.audios) this.silenceHtml5Deck(a, true);
    this.secondaryKaraokeLoadedSource = null;
    this.isSecondaryKaraokePreparing = false;

    const { isMuted } = usePlayerStore.getState();

    if (isHtml5Target) {
      let srcUrl: string | null = null;
      if (sourceId === 'offline') {
        srcUrl = await this.resolveOfflinePlaybackUrl(track);
      } else {
        const normId = sourceId.startsWith('dsp:')
          ? sourceId.slice(4)
          : sourceId.startsWith('mono:')
          ? sourceId.slice(5)
          : sourceId.startsWith('sc-')
          ? `sc:${sourceId.slice(3)}`
          : sourceId;
        const loadQuery = `${track.name} ${track.artists?.[0]?.name || ''}`.trim();
        srcUrl = this.buildStreamUrl(track, loadQuery, normId);
      }
      if (!srcUrl) {
        if (this.playSequenceId === startSeq) this.isTransitioning = false;
        return false;
      }
      if (this.playSequenceId !== startSeq || AudioEngine.cleanId(usePlayerStore.getState().currentTrack?.id) !== cleanTargetTrack) {
        return false;
      }

      if (startSeconds > 0) {
        this.isSeeking = true;
        this.lastSeekTime = Date.now();
        if (this.seekResetTimer) clearTimeout(this.seekResetTimer);
        this.seekResetTimer = setTimeout(() => {
          this.isSeeking = false;
        }, 1800);
      }
      this.activeEngine = 'html5';
      this.currentVideoId = sourceId === 'offline' ? null : sourceId;
      this.lastTrackStartTime = Date.now();
      this.html5LastSec = Math.max(0, startSeconds);
      this.html5LastAdvanceTime = Date.now();
      this.html5StuckAttempts = 0;
      this.audio.volume = isMuted ? 0 : this.getEffectiveVolume();
      this.setHtml5DeckSource(this.activeAudioIndex, srcUrl, Math.max(0, startSeconds));
      if (wasPlaying) {
        await this.audio.play();
        if (this.playSequenceId !== startSeq || AudioEngine.cleanId(usePlayerStore.getState().currentTrack?.id) !== cleanTargetTrack) {
          this.silenceHtml5Deck(this.audio, true);
          return false;
        }
        this.startCarrier();
      }
      this.startProgressTicker();
      return true;
    }

    await this.ensureYouTubeReady();
    const p = this.ytPlayer;
    if (!p || typeof p.loadVideoById !== 'function') return false;
    if (this.playSequenceId !== startSeq || AudioEngine.cleanId(usePlayerStore.getState().currentTrack?.id) !== cleanTargetTrack) return false;

    this.activeEngine = 'youtube';
    this.currentVideoId = sourceId;
    this.lastTrackStartTime = Date.now();
    this.secondaryKaraokeLoadedSource = null;
    this.isSecondaryKaraokePreparing = false;
    if (this.secondaryYtPlayer) {
      this.silenceYtDeck(this.secondaryYtPlayer, true);
    }
    if (isMuted) {
      if (typeof p.mute === 'function') p.mute();
    } else {
      if (typeof p.unMute === 'function') p.unMute();
    }
    if (typeof p.setVolume === 'function') p.setVolume(isMuted ? 0 : Math.round(this.getEffectiveVolume() * 100));
    const safeSec = startSeconds > 1 ? startSeconds : 0;
    if (wasPlaying) {
      p.loadVideoById({ videoId: sourceId, startSeconds: safeSec });
      p.playVideo();
      this.startCarrier();
      this.startProgressTicker();
    } else {
      p.cueVideoById({ videoId: sourceId, startSeconds: safeSec });
    }
    return true;
  }

  /**
   * Toggles Karaoke mode ("Sin voces") for the active track at the exact playback second
   * using dual-deck blending so primary playback NEVER restarts from 0:00.
   */
  public async toggleKaraokeMode(trackArg?: Track | null): Promise<boolean> {
    const track = trackArg || usePlayerStore.getState().currentTrack;
    if (!track?.id) return false;
    const clean = AudioEngine.cleanId(track.id);
    if (!clean) return false;

    if (this.karaokeState.switching) return this.karaokeState.active;

    const inst = await this.checkInstrumentalSource(track);
    const currentlyActive = this.karaokeState.trackId === clean && this.karaokeState.active && (this.karaokeState.vocalLevel ?? 100) < 100;
    const nextLevel = currentlyActive ? 100 : 0;
    const posSec = Math.max(0, this.getCurrentTime() || (usePlayerStore.getState().progressMs || 0) / 1000);
    const wasPlaying = usePlayerStore.getState().isPlaying;

    if (!currentlyActive && !inst?.sourceId) {
      return false;
    }

    this.karaokeState = {
      ...this.karaokeState,
      trackId: clean,
      instrumental: inst,
      active: nextLevel < 100,
      vocalLevel: nextLevel,
      switching: true,
    };
    this.emitKaraokeChange();

    try {
      if (!currentlyActive) {
        // Turning ON Karaoke: keep the primary vocal deck rolling continuously (zero restart),
        // prepare the instrumental on the secondary deck at posSec, and blend directly via setKaraokeLevel.
        if (!this.karaokeState.originalSourceId && this.currentVideoId && this.currentVideoId !== inst?.sourceId) {
          this.karaokeState.originalSourceId = this.currentVideoId;
        }
        await this.prepareKaraokeDeck(track);
      } else {
        // Turning OFF Karaoke: if primary deck was already the original track (dual-deck mode),
        // setKaraokeLevel(100) unmutes it at its exact current position without reloading anything.
        // Only reload if the primary deck itself was replaced by the instrumental source.
        const isPrimaryInstrumental = Boolean(inst?.sourceId && this.currentVideoId === inst.sourceId);
        if (isPrimaryInstrumental) {
          const artist = track.artists?.[0]?.name || '';
          const query = `${track.name} ${artist}`.trim();
          const restoreId =
            this.karaokeState.originalSourceId ||
            getSourceOverride(track.id) ||
            getAutoSource(track.id) ||
            (await this.resolveVideoId(query, track.id, track.name, artist)) ||
            '';
          this.karaokeState.originalSourceId = null;
          if (restoreId && this.currentVideoId !== restoreId) {
            const ok = await this.seamlessAudioSourceSwap(restoreId, posSec, wasPlaying, track);
            if (!ok) {
              await this.loadAudioSourceAtPosition(restoreId, posSec, wasPlaying, track);
            }
          }
        }
      }
    } finally {
      this.karaokeState.switching = false;
      this.emitKaraokeChange();
    }

    await this.setKaraokeLevel(nextLevel, track);

    return this.karaokeState.active;
  }

  /**
   * Sets variable karaoke vocal attenuation level (0 to 100).
   * 0% = maximum vocal attenuation (clean instrumental)
   * 100% = original full vocals with singer's full volume
   * Blends dual tracks seamlessly in real-time without buffering, pausing or sudden discrete track hops.
   */
  public async setKaraokeLevel(level: number, track?: Track): Promise<void> {
    const targetTrack = track || usePlayerStore.getState().currentTrack;
    if (!targetTrack) return;
    const clean = AudioEngine.cleanId(targetTrack.id);
    const clamped = Math.max(0, Math.min(100, Math.round(level)));

    this.karaokeState = {
      ...this.karaokeState,
      trackId: clean,
      vocalLevel: clamped,
      active: clamped < 100,
      switching: false,
    };
    this.emitKaraokeChange();

    const masterVol = this.getEffectiveVolume();
    const vocalRatio = clamped / 100;
    const instRatio = (100 - clamped) / 100;

    const activeYt = this.ytPlayer;
    const secYt = this.secondaryYtPlayer;
    let inst = this.karaokeState.instrumental || this.instrumentalCache.get(clean) || null;
    const instSource = inst?.sourceId;

    if (!inst && targetTrack && clamped < 100) {
      void this.checkInstrumentalSource(targetTrack).then((foundInst) => {
        if (foundInst?.sourceId && AudioEngine.cleanId(usePlayerStore.getState().currentTrack?.id) === clean) {
          void this.prepareKaraokeDeck(targetTrack).then(() => {
            void this.setKaraokeLevel(this.karaokeState.vocalLevel ?? 0, targetTrack);
          });
        }
      });
    }

    // Check secondary player status
    const secState = secYt && typeof secYt.getPlayerState === 'function' ? secYt.getPlayerState() : -1;
    const isSecPlaying = secState === 1;

    // Vocal volume on primary deck:
    // If secondary deck is confirmed playing OR vocal level is comfortable (>=40%), scale directly to vocalRatio.
    // If secondary deck is still buffering/loading, maintain safe floor (0.35 + 0.65*vocalRatio) so music NEVER goes silent!
    const effectiveVocalRatio = (isSecPlaying || clamped >= 40) ? vocalRatio : (0.35 + 0.65 * vocalRatio);
    const finalVocalRatio = clamped === 0 ? 0 : effectiveVocalRatio;
    const vocalVol = Math.round(masterVol * finalVocalRatio * 100);
    const instVol = Math.round(masterVol * (clamped === 0 ? 1 : instRatio) * 100);
    const targetVol = vocalVol;

    const isSecHtml5 = instSource ? (
      instSource.startsWith('sc:') ||
      instSource.startsWith('sc-') ||
      instSource.startsWith('mono:') ||
      instSource.startsWith('dsp:') ||
      inst?.provider === 'soundcloud' ||
      inst?.provider === 'monochrome'
    ) : false;

    const isPlayingInstrumental = Boolean(instSource && this.currentVideoId === instSource);

    // 1. YouTube Single/Dual Deck Safe Modulation
    if (this.activeEngine === 'youtube' && activeYt) {
      if (isPlayingInstrumental) {
        // Deck is already playing clean instrumental audio: keep active deck at 100% full music!
        if (typeof activeYt.setVolume === 'function') {
          activeYt.setVolume(Math.round(masterVol * 100));
        }
        if (this.ytPlayer && typeof this.ytPlayer.setVolume === 'function') {
          this.ytPlayer.setVolume(Math.round(masterVol * 100));
        }
        if (typeof secYt?.setVolume === 'function') {
          secYt.setVolume(0);
          try {
            secYt.mute?.();
            secYt.pauseVideo?.();
          } catch {}
        }
        for (const a of this.audios) this.silenceHtml5Deck(a, true);
        this.secondaryKaraokeLoadedSource = null;
        this.isSecondaryKaraokePreparing = false;
      } else if (instSource && isSecHtml5 && this.secondaryAudio) {
        if (secYt) this.silenceYtDeck(secYt, true);
        const secIdx = this.activeAudioIndex === 0 ? 1 : 0;
        if (this.secondaryKaraokeLoadedSource !== instSource && clamped < 100) {
          this.secondaryKaraokeLoadedSource = instSource;
          const curTime = this.getCurrentTime() || 0;
          const normId = instSource.startsWith('sc-') ? `sc:${instSource.slice(3)}` : instSource;
          const kQuery = `${targetTrack.name} ${targetTrack.artists?.[0]?.name || ''}`.trim();
          const streamUrl = this.buildStreamUrl(targetTrack, kQuery, normId);
          this.setHtml5DeckSource(secIdx, streamUrl, curTime);
          this.secondaryAudio.volume = masterVol * (clamped === 0 ? 1 : instRatio);
          this.secondaryAudio.play().catch(() => {});
        } else if (this.secondaryKaraokeLoadedSource === instSource && this.secondaryAudio.paused && usePlayerStore.getState().isPlaying && clamped < 100) {
          this.secondaryAudio.play().catch(() => {});
        }
        if (typeof activeYt.setVolume === 'function') {
          if (clamped === 0) {
            activeYt.setVolume(0);
            try { activeYt.mute?.(); } catch {}
          } else {
            try { activeYt.unMute?.(); } catch {}
            activeYt.setVolume(vocalVol);
          }
        }
        this.secondaryAudio.volume = clamped === 100 ? 0 : masterVol * (clamped === 0 ? 1 : instRatio);
        if (clamped === 100) {
          this.silenceHtml5Deck(this.secondaryAudio, true);
          this.secondaryKaraokeLoadedSource = null;
          this.isSecondaryKaraokePreparing = false;
        }
      } else if (instSource && secYt) {
        for (const a of this.audios) this.silenceHtml5Deck(a, true);
        // Start secondary player ONCE if not already loaded or queued
        if (this.secondaryKaraokeLoadedSource !== instSource && clamped < 100) {
          this.secondaryKaraokeLoadedSource = instSource;
          const curTime = typeof activeYt.getCurrentTime === 'function' ? activeYt.getCurrentTime() : 0;
          if (typeof secYt.setVolume === 'function') secYt.setVolume(instVol);
          if (typeof secYt.unMute === 'function') secYt.unMute();
          if (typeof secYt.loadVideoById === 'function') {
            secYt.loadVideoById({ videoId: instSource, startSeconds: curTime });
            if (typeof secYt.playVideo === 'function') secYt.playVideo();
          }
        } else if (this.secondaryKaraokeLoadedSource === instSource && clamped < 100) {
          const sState = typeof secYt.getPlayerState === 'function' ? secYt.getPlayerState() : -1;
          if (sState !== 1 && sState !== 3 && typeof secYt.playVideo === 'function') {
            try { secYt.playVideo(); } catch {}
          }
        }

        // Real-time simultaneous volume modulation
        if (typeof activeYt.setVolume === 'function') {
          if (clamped === 0) {
            activeYt.setVolume(0);
            try { activeYt.mute?.(); } catch {}
          } else {
            try { activeYt.unMute?.(); } catch {}
            activeYt.setVolume(vocalVol);
          }
        }
        if (this.ytPlayer && typeof this.ytPlayer.setVolume === 'function') {
          this.ytPlayer.setVolume(targetVol);
        }
        if (typeof secYt.setVolume === 'function') {
          secYt.setVolume(instVol);
        }

        // At 100% full original vocals, silence secondary deck and restore primary deck
        if (clamped === 100) {
          if (typeof activeYt.unMute === 'function') {
            try { activeYt.unMute(); } catch {}
          }
          if (typeof activeYt.setVolume === 'function') {
            activeYt.setVolume(Math.round(masterVol * 100));
          }
          if (this.ytPlayer && typeof this.ytPlayer.setVolume === 'function') {
            this.ytPlayer.setVolume(Math.round(masterVol * 100));
          }

          if (usePlayerStore.getState().isPlaying && !this.isExplicitlyPaused && typeof activeYt.playVideo === 'function') {
            try {
              const pState = typeof activeYt.getPlayerState === 'function' ? activeYt.getPlayerState() : -1;
              if (pState !== 1) {
                activeYt.playVideo();
              }
            } catch {}
          }

          if (typeof secYt.setVolume === 'function') {
            secYt.setVolume(0);
            try {
              secYt.mute?.();
              secYt.pauseVideo?.();
            } catch {}
            this.secondaryKaraokeLoadedSource = null;
            this.isSecondaryKaraokePreparing = false;
          }
        }

        // Debounced volume stabilization at 0%
        if (this.karaokeSwapDebounceTimer) {
          clearTimeout(this.karaokeSwapDebounceTimer);
          this.karaokeSwapDebounceTimer = null;
        }
        if (clamped === 0 && !this.isTransitioning) {
          this.karaokeSwapDebounceTimer = setTimeout(() => {
            if (this.karaokeState.vocalLevel === 0 && activeYt && typeof activeYt.setVolume === 'function') {
              try {
                activeYt.setVolume(0);
                activeYt.mute?.();
              } catch {}
            }
          }, 450);
        }
      } else {
        // Single player mode / No secondary instrumental
        if (typeof activeYt.setVolume === 'function') {
          if (clamped === 100) {
            try { activeYt.unMute?.(); } catch {}
          }
          activeYt.setVolume(targetVol);
        }
        if (this.ytPlayer && typeof this.ytPlayer.setVolume === 'function') {
          this.ytPlayer.setVolume(targetVol);
        }
        if (clamped === 100) {
          if (secYt) this.silenceYtDeck(secYt, true);
          for (const a of this.audios) this.silenceHtml5Deck(a, true);
          this.secondaryKaraokeLoadedSource = null;
          this.isSecondaryKaraokePreparing = false;
          if (usePlayerStore.getState().isPlaying && !this.isExplicitlyPaused && typeof activeYt.playVideo === 'function') {
            try { activeYt.playVideo(); } catch {}
          }
        }
      }
    }

    // 2. HTML5 Dual-Deck / Audio Elements (strictly only when activeEngine is 'html5')
    if (this.activeEngine === 'html5' && this.audio) {
      for (const yp of this.ytPlayers) this.silenceYtDeck(yp, true);
      if (isPlayingInstrumental) {
        this.audio.volume = masterVol;
        if (this.secondaryAudio) this.silenceHtml5Deck(this.secondaryAudio, true);
        this.secondaryKaraokeLoadedSource = null;
        this.isSecondaryKaraokePreparing = false;
      } else if (this.secondaryAudio && instSource) {
        const secIdx = this.activeAudioIndex === 0 ? 1 : 0;
        if (this.secondaryKaraokeLoadedSource !== instSource && clamped < 100) {
          this.secondaryKaraokeLoadedSource = instSource;
          const normId = instSource.startsWith('sc-') ? `sc:${instSource.slice(3)}` : instSource;
          const kQuery = `${targetTrack.name} ${targetTrack.artists?.[0]?.name || ''}`.trim();
          const streamUrl = this.buildStreamUrl(targetTrack, kQuery, normId);
          this.setHtml5DeckSource(secIdx, streamUrl, this.audio.currentTime);
          this.secondaryAudio.volume = masterVol * (clamped === 0 ? 1 : instRatio);
          this.secondaryAudio.play().catch(() => {});
        } else if (this.secondaryKaraokeLoadedSource === instSource && this.secondaryAudio.paused && !this.audio.paused && clamped < 100) {
          this.secondaryAudio.play().catch(() => {});
        }
        this.audio.volume = masterVol * finalVocalRatio;
        this.secondaryAudio.volume = clamped === 100 ? 0 : masterVol * (clamped === 0 ? 1 : instRatio);
        if (clamped === 100) {
          if (this.secondaryAudio) {
            this.silenceHtml5Deck(this.secondaryAudio, true);
          }
          this.secondaryKaraokeLoadedSource = null;
          this.isSecondaryKaraokePreparing = false;
          this.audio.volume = masterVol;
          this.audio.muted = false;
          if (usePlayerStore.getState().isPlaying && !this.isExplicitlyPaused && this.audio.paused) {
            this.audio.play().catch(() => {});
          }
        }
      } else {
        this.audio.volume = masterVol * (clamped === 0 ? 1 : finalVocalRatio);
        if (clamped === 100) {
          if (this.secondaryAudio) this.silenceHtml5Deck(this.secondaryAudio, true);
          this.secondaryKaraokeLoadedSource = null;
          this.isSecondaryKaraokePreparing = false;
          this.audio.volume = masterVol;
          this.audio.muted = false;
          if (usePlayerStore.getState().isPlaying && !this.isExplicitlyPaused && this.audio.paused) {
            this.audio.play().catch(() => {});
          }
        }
      }
    }

    // 3. Web Audio Real-Time Center-Channel Cancellation with Bass Crossover DSP
    try {
      this.initAudioContext();
      if (this.audioContext) {
        if (this.audioContext.state === 'suspended') {
          this.audioContext.resume().catch(() => {});
        }
        const now = this.audioContext.currentTime;
        const v = Math.max(0, Math.min(1, clamped / 100));
        if (this.karaokeDryGain) {
          this.karaokeDryGain.gain.setValueAtTime(clamped === 100 ? 1.0 : 0.0, now);
        }
        if (this.karaokeWetGain) {
          this.karaokeWetGain.gain.setValueAtTime(clamped === 100 ? 0.0 : 1.0, now);
        }
        if (this.karaokeCenterGain) {
          this.karaokeCenterGain.gain.cancelScheduledValues(now);
          this.karaokeCenterGain.gain.setTargetAtTime(v, now, 0.02);
        }

        // Notch shaping on filters for legacy compatibility
        const attenRatio = (100 - clamped) / 100;
        const vocalMidCut = -36 * attenRatio;
        const vocalPresCut = -24 * attenRatio;
        const vocalLowCut = -14 * attenRatio;

        this.karaokeCuts = [0,vocalLowCut,vocalMidCut,vocalPresCut,0,0];
        for (let i=1;i<=3;i++) this.setEqualizerBand(i,this.eqTargets[i] ?? 0);
      }
    } catch {}

    if (clamped === 100 && usePlayerStore.getState().isPlaying && !this.isExplicitlyPaused) {
      this.startProgressTicker();
      this.startCarrier();
      if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
        try { navigator.mediaSession.playbackState = 'playing'; } catch {}
      }
    }
  }

  /**
   * Once per song: does the video really play this song? Compares the YouTube title/channel
   * with the song and artist, and its length with Spotify's. A different song, or a version far
   * longer/shorter (video clip with intro, live, cut) is replaced by the next best upload.
   */
  private verifyPlayingSource(_curSec: number, durSec: number) {
    if (this.switchingSource || this.isCrossfading || this.isTransitioning || this.isAuditioning) return;
    if (Date.now() - this.lastTrackStartTime < 1500) return;
    if (!this.currentVideoId) return;
    const track = usePlayerStore.getState().currentTrack;
    if (!track || !this.currentTrackId || AudioEngine.cleanId(track.id) !== AudioEngine.cleanId(this.currentTrackId)) return;
    if (
      (this.karaokeState.active && this.karaokeState.trackId === AudioEngine.cleanId(track.id)) ||
      (this.karaokeState.instrumental?.sourceId && this.currentVideoId === this.karaokeState.instrumental.sourceId) ||
      (this.secondaryKaraokeLoadedSource && this.currentVideoId === this.secondaryKaraokeLoadedSource) ||
      (this.karaokeState.vocalLevel !== undefined && this.karaokeState.vocalLevel < 100)
    ) {
      return;
    }
    const key = `${track.id}|${this.currentVideoId}`;
    if (this.verifiedSources.has(key)) return;
    if (getSourceOverride(track.id) === this.currentVideoId) {
      this.verifiedSources.add(key); // chosen by the user
      return;
    }
    if (getAutoSource(track.id) === this.currentVideoId) {
      this.verifiedSources.add(key); // the app already checked and switched to this one
      return;
    }
    let data: any = null;
    try { data = this.ytPlayer?.getVideoData?.(); } catch {}
    if (!data || !data.title) return; // not known yet, try on the next tick

    const effectiveDur = durSec > 0 ? durSec : (typeof this.ytPlayer?.getDuration === 'function' ? this.ytPlayer.getDuration() : 0);
    const verdict = judgeSource(track, String(data.title || ''), String(data.author || ''), effectiveDur);
    if (data.video_id && data.video_id !== this.currentVideoId) return;
    if (verdict.ok) {
      // Early player metadata can lack duration. Retry verification on the next progress tick.
      if (!(effectiveDur > 0) || !data.video_id) return;
      rememberPlayable(track,this.currentVideoId);
      this.verifiedSources.add(key);
      return;
    }

    // A playable upload can have incomplete or different metadata. Never interrupt it.
    this.verifiedSources.add(key);
    console.debug('[AudioEngine] Uncertain source metadata', verdict.reason);
  }

  /** Unified Fast Video ID resolution: Cache -> Robust Server Resolution with smart retries */
  public async resolveVideoId(
    query: string,
    trackId?: string,
    trackTitle?: string,
    trackArtist?: string,
    trackDurationSec?: number
  ): Promise<string | null> {
    if (!query) return null;
    const cleanQuery = query.trim();
    const cleanTrackRef = (trackId || '').replace(/^spotify:track:/i, '').split('?')[0].trim();
    const isScTrack = Boolean(cleanTrackRef && /^sc-(\d+)(?:-dup-\d+)?$/.test(cleanTrackRef));

    // Check manual override first, then only trust saved auto-source if verified; otherwise default to #1 from resolver
    const override = getSourceOverride(trackId);
    if (override && !this.failedVideoIds.has(override)) {
      if (isScTrack && override.startsWith('sc:')) return null;
      if (!override.startsWith('sc:')) return override;
    }
    const autoPick = isScTrack ? getAutoSource(trackId) : null;
    if (autoPick && !this.failedVideoIds.has(autoPick)) {
      if (isScTrack && autoPick.startsWith('sc:')) return null;
      if (!autoPick.startsWith('sc:')) return autoPick;
    }

    if (isScTrack) {
      const missAt = this.notInSpotifreeCache.get(cleanTrackRef);
      if (missAt && Date.now() - missAt < 30 * 60_000) return null;
      const storeCur = usePlayerStore.getState().currentTrack;
      const scTrackCtx = storeCur && AudioEngine.cleanId(storeCur.id) === cleanTrackRef ? storeCur : null;
      if (
        this.isExclusiveSoundCloudTrack(
          scTrackCtx || ({ id: trackId || '', name: trackTitle || cleanQuery, artists: trackArtist ? [{ id: '', name: trackArtist }] : [] } as Track),
          cleanQuery
        )
      ) {
        return null;
      }
    }

    // Direct yt-<11-char> IDs from YouTube / AI DJ recommendations already identify the exact video
    const directYtMatch = cleanTrackRef.match(/^(?:yt-|rec-ytm?-)([a-zA-Z0-9_-]{11})$/i);
    if (directYtMatch && !this.failedVideoIds.has(directYtMatch[1])) {
      persistVideoId(cleanQuery, directYtMatch[1]);
      return directYtMatch[1];
    }

    const parsedMeta = isScTrack
      ? this.parseLookupMeta(cleanQuery, trackTitle, trackArtist)
      : { title: trackTitle || '', artist: trackArtist || '', query: cleanQuery };

    const verified =
      getVerifiedVideoId(cleanQuery, trackTitle, trackArtist) ||
      getVerifiedVideoId(parsedMeta.query, parsedMeta.title, parsedMeta.artist);
    if (verified && !this.failedVideoIds.has(verified)) {
      persistVideoId(cleanQuery, verified);
      return verified;
    }

    const cached = VIDEO_ID_CACHE.get(cleanQuery) || VIDEO_ID_CACHE.get(parsedMeta.query);
    if (cached && !this.failedVideoIds.has(cached)) return cached;

    let rejectedTrack: Track | undefined;
    let provisional: string | null = null;
    let resolvedId: string | null = null;

    let definitiveMiss = false;
    // 1. Primary backend resolve with title, artist & duration parameters
    const backendPromise = (async () => {
      try {
        const params = new URLSearchParams();
        params.set('q', parsedMeta.query || cleanQuery);
        if (trackId) params.set('trackId', trackId);
        if (parsedMeta.title) params.set('title', parsedMeta.title);
        if (parsedMeta.artist) params.set('artist', parsedMeta.artist);
        if (trackDurationSec && trackDurationSec > 0) params.set('duration', Math.round(trackDurationSec).toString());
        if (isScTrack) params.set('strict', '1');
        const url = `${API_BASE}/api/audio/resolve?${params.toString()}`;
        const timeoutMs = isScTrack ? (this.currentTrackId === trackId ? 500 : 1350) : 6500;
        const res = await fetch(url, { signal: AbortSignal.timeout ? AbortSignal.timeout(timeoutMs) : undefined });
        if (res.ok) {
          const data = await res.json();
          if (isScTrack && data && data.found === false) {
            definitiveMiss = true;
            return null;
          }
          if (data && data.videoId) {
            // Pre-validate candidate before cueing/playing to eliminate delay and bad audio blips
            const checkTitle = parsedMeta.title || trackTitle;
            const checkArtist = parsedMeta.artist || trackArtist;
            if (checkTitle && data.title) {
              const testTrack: Track = {
                id: trackId || 'temp',
                name: checkTitle,
                artists: checkArtist ? [{ id: '', name: checkArtist }] : [],
                duration_ms: (trackDurationSec || 0) * 1000,
                album: { id: '', name: '', images: [] },
              };
              const verdict = judgeSource(testTrack, String(data.title || ''), String(data.artist || ''), data.duration || trackDurationSec || 0);
              if (!verdict.ok) {
                rejectedTrack = testTrack;
                if (!this.failedVideoIds.has(data.videoId)) provisional ??= data.videoId;
                console.warn(`[AudioEngine] Pre-validation filtered out mismatched source for "${checkTitle}": ${verdict.reason}`);
                return null;
              }
            }
            return data.videoId as string;
          }
        }
      } catch {}
      return null;
    })();

    // 2. Retry once if the first request fails (skipped for SoundCloud catalog probe to keep latency low)
    const fallbackPromise = isScTrack
      ? Promise.resolve(null)
      : (async () => {
          if (await backendPromise) return null;
          try {
            const params = new URLSearchParams();
            params.set('q', cleanQuery);
            if (trackId) params.set('trackId', trackId);
            if (trackTitle) params.set('title', trackTitle);
            if (trackArtist) params.set('artist', trackArtist);
            if (trackDurationSec && trackDurationSec > 0) params.set('duration', Math.round(trackDurationSec).toString());
            const altUrl = `${API_BASE}/api/audio/resolve?${params.toString()}`;
            const res = await fetch(altUrl, { signal: AbortSignal.timeout ? AbortSignal.timeout(5500) : undefined });
            if (res.ok) {
              const data = await res.json();
              if (data && data.videoId) {
                // Pre-validate candidate before cueing/playing to eliminate delay and bad audio blips
                if (trackTitle && data.title) {
                  const testTrack: Track = {
                    id: trackId || 'temp',
                    name: trackTitle,
                    artists: trackArtist ? [{ id: '', name: trackArtist }] : [],
                    duration_ms: (trackDurationSec || 0) * 1000,
                    album: { id: '', name: '', images: [] },
                  };
                  const verdict = judgeSource(testTrack, String(data.title || ''), String(data.artist || ''), data.duration || trackDurationSec || 0);
                  if (!verdict.ok) {
                    rejectedTrack = testTrack;
                    if (!this.failedVideoIds.has(data.videoId)) provisional ??= data.videoId;
                    console.warn(`[AudioEngine] Pre-validation filtered out mismatched source for "${trackTitle}": ${verdict.reason}`);
                    return null;
                  }
                }
                return data.videoId as string;
              }
            }
          } catch {}
          return null;
        })();

    try {
      resolvedId = (await backendPromise) || (await fallbackPromise);
    } catch {}

    if (!resolvedId && rejectedTrack && !isScTrack) {
      const expected = rejectedTrack;
      const candidates = await this.fetchSourceCandidates(expected);
      resolvedId = candidates.find(c => c.match && !this.failedVideoIds.has(c.videoId) &&
        judgeSource(expected, c.title, c.artist, c.durationSec).ok)?.videoId ||
        provisional || candidates.find(c => !this.failedVideoIds.has(c.videoId))?.videoId || null;
    }
    if (resolvedId) {
      persistVideoId(cleanQuery, resolvedId);
      if (parsedMeta.query && parsedMeta.query !== cleanQuery) {
        persistVideoId(parsedMeta.query, resolvedId);
      }
      if (isScTrack && trackId) {
        setAutoSource(trackId, resolvedId);
      }
      return resolvedId;
    }

    if (isScTrack && cleanTrackRef && definitiveMiss) {
      this.notInSpotifreeCache.set(cleanTrackRef, Date.now());
      if (this.notInSpotifreeCache.size > 400) {
        const firstMiss = this.notInSpotifreeCache.keys().next().value;
        if (firstMiss) this.notInSpotifreeCache.delete(firstMiss);
      }
    }

    return null;
  }

  private warmSequence = 0;
  // Some embeds report CUED before publishing video_id. Only trust an acknowledged
  // command on an idle player with no competing cue. Reported IDs always win.
  private cueReceipts = new WeakMap<object,{id:string;seconds:number;ready:boolean}>();
  private cueSong(player:any,id:string,seconds:number) {
    const state=player.getPlayerState?.();
    const previous=this.cueReceipts.get(player);
    if (previous?.id===id && previous.seconds===seconds && !previous.ready && state===5) return;
    this.cueReceipts.delete(player);
    // An empty embed can start in CUED before a video has been assigned.
    // Wait for a new event after our command, never accept that initial state.
    const empty = state===5 && !player.getVideoData?.()?.video_id &&
      !/[?&]v=|youtu\.be\/|\/embed\/[\w-]{11}/.test(player.getVideoUrl?.() || '');
    if ((state===-1 || state===0 || empty) && !previous) this.cueReceipts.set(player,{id,seconds,ready:false});
    try { player.cueVideoById({videoId:id,startSeconds:seconds}); }
    catch (error) { this.cueReceipts.delete(player); throw error; }
  }

  private matchesCue(player:any,id:string,seconds:number) {
    if (player?.getPlayerState?.()!==5) return false;
    const reported=player.getVideoData?.()?.video_id;
    if (reported) return reported===id;
    const receipt=this.cueReceipts.get(player);
    return !!receipt?.ready && receipt.id===id && receipt.seconds===seconds;
  }
  private firstCue: {player:any; videoId:string; seconds:number} | null = null;

  // Share the ranked request with Play. No speculative track downloads or queue fan-out.
  public warmupInitialTracks(tracks: Track[]): void {
    const state = usePlayerStore.getState();
    if (state.isPlaying || this.currentTrackId || !tracks?.length) return;
    const track = state.currentTrack || tracks[0];
    const generation = ++this.warmSequence;
    if (!track?.id || !track.name || isLocalTrackId(track.id) || this.isDownloadedContextActive()) return;
    if (typeof navigator !== 'undefined' && (navigator.onLine === false || (navigator as any).connection?.saveData)) return;
    const seq = this.playSequenceId;
    const valid = () => {
      const now = usePlayerStore.getState();
      return generation === this.warmSequence && seq === this.playSequenceId && !this.currentTrackId &&
        !now.isPlaying && (!now.currentTrack || now.currentTrack.id === track.id);
    };
    const prepare = async () => {
      if (!valid() || findDeviceMatch(track)) return;
      const clean = AudioEngine.cleanId(track.id);
      const manual = getSourceOverride(track.id);
      if (manual?.startsWith('sc:')) return;
      const direct = clean.match(/^(?:yt-|rec-ytm?-)([\w-]{11})$/i)?.[1];
      let id = manual || direct;
      if (!id && /^sc-\d+/.test(clean)) {
        const artist=track.artists?.[0]?.name || '';
        id = await this.resolveVideoId((track.name+' '+artist).trim(),track.id,track.name,artist,track.duration_ms/1000) || undefined;
        if (!id && valid()) void this.prepareSoundCloudTrack(track);
      } else if (!id) {
        id = savedPlayback(track) || (await this.fetchSourceCandidates(track,true)).find(row=>row.match)?.videoId;
      }
      if (!id || !/^[\w-]{11}$/.test(id) || !valid()) return;
      await this.ensureYouTubeReady();
      const p = this.ytPlayer;
      if (!valid() || !p?.cueVideoById || getSourceOverride(track.id) !== manual) return;
      const now = usePlayerStore.getState();
      const seconds = now.currentTrack ? Math.floor((now.progressMs || 0)/1000) : 0;
      const cue=this.firstCue;
      if (cue && cue.player===p && cue.videoId===id && cue.seconds===seconds) return;
      this.cueSong(p,id,seconds);
      this.firstCue = {player:p,videoId:id,seconds};
    };
    void prepare().catch(()=>{ /* Play still has all its normal fallbacks. */ });
  }

  private reuseQueueCue(trackId:string, seconds:number) {
    const next=this.preloadedNext;
    if (seconds!==0 || !next?.videoId || next.track.id!==trackId || next.offlineUrl || next.combined ||
        this.isCrossfading || this.isAuditioning || this.karaokeState.active || this.secondaryKaraokeLoadedSource ||
        this.playlistMixActive() || this.activeEngine!=='youtube') return false;
    const player=this.secondaryYtPlayer;
    try {
      if (!this.matchesCue(player,next.videoId,seconds)) return false;
      this.activeYtIndex=this.activeYtIndex===0?1:0;
      this.firstCue={player,videoId:next.videoId,seconds};
      return true;
    } catch { return false; }
  }

  private consumeFirstCue(videoId:string, seconds:number): boolean {
    const cue=this.firstCue;
    this.firstCue=null;
    try {
      return !!cue && cue.player===this.ytPlayer && cue.videoId===videoId && cue.seconds===seconds &&
        this.matchesCue(cue.player,videoId,seconds);
    } catch { return false; }
  }

  public async playTrack(trackId: string, query: string, startSeconds = 0) {
    const cleanNew = (trackId || '').replace(/^spotify:track:/i, '').split('?')[0].trim();
    const cleanCur = (this.currentTrackId || '').replace(/^spotify:track:/i, '').split('?')[0].trim();

    // Guard against duplicate rapid playTrack triggers while resolving or if already actively playing this track:
    if (cleanNew && cleanCur === cleanNew) {
      if (this.isTransitioning) {
        // Already resolving and loading this exact track in active sequence, avoid restarting to 0!
        return;
      }
      if (startSeconds === 0 && (this.activeEngine === 'youtube' ? this.currentVideoId : this.audio?.currentSrc)) {
        // Already loaded this exact track, resume playback smoothly without duplicate playback!
        this.resume();
        return;
      }
    }

    if (this.activeMixSequence === this.playSequenceId) {
      this.mixCooldown = 600;
      this.mixClock = undefined;
    }
    if (this.mixUrl) URL.revokeObjectURL(this.mixUrl);
    this.mixUrl = undefined;
    this.updateRows([]);
    this.preparedMix = undefined;
    const keptCue = this.reuseQueueCue(trackId,startSeconds);
    const preparedUrl = !this.preloadedNext?.combined && this.usePlaylistDeck(trackId) && this.preloadedNext?.track.id === trackId &&
      this.preloadedNext.offlineUrl?.startsWith('blob:') ? this.preloadedNext.offlineUrl : null;
    djTransitionService.clearPlaylistDecks();
    this.playSequenceId++;
    const currentSeq = this.playSequenceId;
    playbackMetrics.begin(currentSeq);
    this.lastTrackStartTime = Date.now();
    this.lastPreloadAttempt = 0;
    if (this.djStandby?.forId !== trackId) this.djStandby = null;

    if (this.crossfadeInterval !== null) {
      clearInterval(this.crossfadeInterval);
      this.crossfadeInterval = null;
    }
    this.isCrossfading = false;
    this.preloadedNext = null;
    this.stopAuxiliaryTransitionFX();
    this.desyncTicks = 0;
    if (this.audioContext) {
      const now = this.audioContext.currentTime;
      if (this.deckStrips[0]) cancelScheduledAutomations(this.deckStrips[0], now);
      if (this.deckStrips[1]) cancelScheduledAutomations(this.deckStrips[1], now);
    }

    // Check if an HTML5 deck was pre-cued for this exact incoming track before clearing buffers
    let preservedPrecuedIdx: 0 | 1 | -1 = -1;
    if (startSeconds === 0 && cleanNew !== cleanCur) {
      const preTrk = usePlayerStore.getState().currentTrack;
      const expectedPreUrl = preparedUrl || this.buildStreamUrl(
        preTrk?.id === trackId ? preTrk : ({ id: trackId, name: query, artists: [], duration_ms: 0, album: { id: '', name: '', images: [] } } as Track),
        query
      );
      for (const idx of [0, 1] as const) {
        const el = this.audios[idx];
        const preSrc = el?.getAttribute('data-precued-src') || '';
        if (el && preSrc && preSrc === expectedPreUrl && el.readyState >= 1) {
          preservedPrecuedIdx = idx;
          break;
        }
      }
    }

    // Silence EVERY deck (both YouTube players and both HTML5 decks), not only the "active" one:
    // after a crossfade or karaoke swap the old song can live on either deck, and pausing only one
    // left two songs playing at once (dislike, skip, SoundCloud playlists).
    if (cleanNew !== cleanCur) {
      for (const p of this.ytPlayers) {
        if (p && typeof p.pauseVideo === 'function') {
          try { p.setVolume?.(0); p.mute?.(); if (p!==this.firstCue?.player || p.getPlayerState?.()!==5) p.pauseVideo(); } catch {}
        }
      }
      for (const a of this.audios) {
        if (a) {
          this.silenceHtml5Deck(a, false);
        }
      }
    }
    // Mobile always plays on deck 0 unless deck 1 already holds a verified pre-buffered stream for this track
    if (this.isMobileOrPWA()) {
      if (!keptCue) this.activeYtIndex = 0;
      this.activeAudioIndex = preservedPrecuedIdx !== -1 ? preservedPrecuedIdx : 0;
    } else if (preservedPrecuedIdx !== -1) {
      this.activeAudioIndex = preservedPrecuedIdx;
    }

    // Stop secondary player
    const secYt = this.secondaryYtPlayer;
    if (secYt) {
      this.silenceYtDeck(secYt, true);
    }
    const secAudio = this.secondaryAudio;
    if (secAudio) {
      this.silenceHtml5Deck(secAudio, true);
    }

    this.currentTrackId = trackId;
    this.currentTrackQuery = query;
    this.currentVideoId = null;
    this.videoRetry = null;
    this.failedVideoIds.clear();
    this.stuckRecoveryAttempts = 0;
    this.html5StuckAttempts = 0;
    this.pendingHtml5Seek = null;
    this.html5LastSec = startSeconds;
    this.html5LastAdvanceTime = Date.now();
    this.lastObservedSec = startSeconds;
    this.lastObservedAdvanceTime = Date.now();
    this.isSeeking = false;
    this.isTransitioning = true;
    this.isExplicitlyPaused = false;
    this.isSystemInterrupted = false;
    this.wasPlayingBeforeInterruption = false;
    this.interruptionTimestamp = 0;
    if (cleanNew !== cleanCur) {
      this.resetKaraokeForTrack(cleanNew);
    }

    usePlayerStore.getState().setProgress(startSeconds * 1000);
    // Start silent carrier audio synchronously during the user gesture.
    // This establishes top-level document MediaSession ownership in Brave / Android!
    this.startCarrier();

    if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
      try { navigator.mediaSession.playbackState = 'playing'; } catch {}
    }

    try {
      const curTrk = usePlayerStore.getState().currentTrack;
      const tTitle = curTrk?.id === trackId ? curTrk.name : undefined;
      const tArtist = curTrk?.id === trackId ? curTrk.artists?.[0]?.name : undefined;
      const tDur = curTrk?.id === trackId && curTrk.duration_ms ? curTrk.duration_ms / 1000 : undefined;

      // 0. Songs from the user's own files ("Archivos locales"), then offline storage ("musica-spotifree")
      try {
        // A playlist song that is also on the phone plays from the phone (no internet needed)
        const playing = usePlayerStore.getState().currentTrack;
        const deviceCopy = !isLocalTrackId(trackId) && playing?.id === trackId ? findDeviceMatch(playing) : null;
        if (deviceCopy) console.info('[AudioEngine] Playing the copy on this phone:', playing?.name);
        const shouldCheckDownloaded = this.isDownloadedContextActive();
        const offlineBlobUrl = this.readyAudio.get(trackId)?.url ?? (trackId.startsWith(DEVICE_PREFIX)
          ? getDeviceTrackUrl(trackId)
          : deviceCopy
          ? getDeviceTrackUrl(deviceCopy)
          : isLocalTrackId(trackId)
          ? await getLocalTrackUrl(trackId)
          : shouldCheckDownloaded
          ? await getDownloadedTrackBlobUrl(trackId)
          : null);
        if (this.playSequenceId !== currentSeq || this.currentTrackId !== trackId) return;
        if (isLocalTrackId(trackId) && !offlineBlobUrl) {
          console.warn('[AudioEngine] Local file not found on this device:', trackId);
          usePlayerStore.setState({ isPlaying: false });
          this.isTransitioning = false;
          return;
        }
        if (offlineBlobUrl) {
          playbackMetrics.resolved(currentSeq);
          for (const yp of this.ytPlayers) this.silenceYtDeck(yp, true);
          for (let i = 0; i < this.audios.length; i++) {
            if (i !== this.activeAudioIndex) this.silenceHtml5Deck(this.audios[i], true);
          }
          this.activeEngine = 'html5';
          this.currentVideoId = null;
          const { isMuted } = usePlayerStore.getState();
          this.audio.muted = isMuted;
          this.audio.volume = isMuted ? 0 : this.getEffectiveVolume();
          this.setHtml5DeckSource(this.activeAudioIndex, offlineBlobUrl, startSeconds);
          try {
            await this.audio.play();
          } catch (playErr: any) {
            if (this.playSequenceId !== currentSeq || this.currentTrackId !== trackId) return;
            if (playErr?.name !== 'NotAllowedError' && playErr?.name !== 'AbortError') {
              console.warn('[AudioEngine] Offline/local HTML5 play error:', playErr?.message);
              usePlayerStore.setState({ isPlaying: false });
              this.isTransitioning = false;
              return;
            }
          }
          if (this.playSequenceId !== currentSeq || this.currentTrackId !== trackId) {
            this.silenceHtml5Deck(this.audio, true);
            return;
          }
          this.consecutiveFailedTracks = 0;
          this.startCarrier();
          this.startProgressTicker();
          usePlayerStore.setState({ isPlaying: true });
          this.isTransitioning = false;
          return;
        }
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          console.warn('[AudioEngine] Offline / Modo avión: pista no descargada:', trackId);
          usePlayerStore.setState({ isPlaying: false });
          this.isTransitioning = false;
          try {
            window.dispatchEvent(
              new CustomEvent('spotifree:toast', {
                detail: { message: 'Modo avión: esta canción no está descargada para escuchar sin conexión' }
              })
            );
          } catch {}
          return;
        }
      } catch {}

      // 0a-bis. Native-first catalog resolution: if a SoundCloud / imported track exists in Spotifree
      // natively (without being an exclusive leak/slowed/bootleg or forced manually to sc:), play our fast catalog source!
      let scNativeOverrideId: string | null = null;
      if (/^sc-(\d+)(?:-dup-\d+)?$/.test(cleanNew)) {
        const manualSrc = getSourceOverride(trackId);
        const readyNative = preservedPrecuedIdx !== -1 && this.audios[preservedPrecuedIdx].readyState >= 2;
        if (!manualSrc?.startsWith('sc:') && (!readyNative || manualSrc || getAutoSource(trackId))) {
          scNativeOverrideId = await this.resolveVideoId(query, trackId, tTitle, tArtist, tDur);
          if (this.playSequenceId !== currentSeq || this.currentTrackId !== trackId) return;
        }
      }

      // 0b. SoundCloud tracks (`sc-<id>`): stream MP3 progressive / HLS fMP4 directly via backend
      // `-dup-N` is added by the importer to repeated songs in a playlist; it is still the same SoundCloud track
      const scDirectMatch = cleanNew.match(/^sc-(\d+)(?:-dup-\d+)?$/);
      const useCatalogStream = !!preparedUrl && this.usePlaylistDeck(trackId);
      if ((scDirectMatch && !scNativeOverrideId) || useCatalogStream) {
        playbackMetrics.resolved(currentSeq);
        const scExplicit = scDirectMatch ? 'sc:' + scDirectMatch[1] : null;
        for (const yp of this.ytPlayers) this.silenceYtDeck(yp, true);
        for (let i = 0; i < this.audios.length; i++) {
          if (i !== this.activeAudioIndex) this.silenceHtml5Deck(this.audios[i], true);
        }
        this.activeEngine = 'html5';
        this.currentVideoId = scExplicit;
        this.html5LastSec = startSeconds;
        this.html5LastAdvanceTime = Date.now();
        this.html5StuckAttempts = 0;
        const { isMuted } = usePlayerStore.getState();
        this.audio.muted = isMuted;
        this.audio.volume = isMuted ? 0 : this.getEffectiveVolume();
        const scStreamUrl = preparedUrl || this.buildStreamUrl(
          curTrk?.id === trackId ? curTrk : ({ id: trackId, name: query, artists: [], duration_ms: 0, album: { id: '', name: '', images: [] } } as Track),
          query,
          scExplicit
        );
        const otherDeckIdx: 0 | 1 = this.activeAudioIndex === 0 ? 1 : 0;
        const otherDeck = this.audios[otherDeckIdx];
        const hasOtherPrecuedMatch = startSeconds === 0 && otherDeck?.getAttribute('data-precued-src') === scStreamUrl && otherDeck.readyState >= 1;
        const hasPrecuedMatch = startSeconds === 0 && this.audio.getAttribute('data-precued-src') === scStreamUrl && this.audio.readyState >= 1;

        if (hasOtherPrecuedMatch) {
          otherDeck.removeAttribute('data-precued-src');
          this.silenceHtml5Deck(this.audio, true);
          this.activeAudioIndex = otherDeckIdx;
          this.audio.muted = isMuted;
          this.audio.volume = isMuted ? 0 : this.getEffectiveVolume();
        } else if (hasPrecuedMatch) {
          this.audio.removeAttribute('data-precued-src');
        } else {
          this.setHtml5DeckSource(this.activeAudioIndex, scStreamUrl, startSeconds);
        }
        if (scDirectMatch) this.activateSoundCloudWarmSession();
        try {
          if (useCatalogStream && curTrk && curTrk.id === trackId) {
            const deck = this.audio;
            const stillCurrent = () => this.playSequenceId === currentSeq && this.audio === deck &&
              !this.isExplicitlyPaused && !this.isAuditioning && !this.isCrossfading;
            // Keep the instant streaming path. A provider can leave play() pending
            // forever on the first range, even when the complete file is available.
            const play = deck.play();
            const playing = play.then(() => true);
            const deadline = (ms: number) => new Promise<null>(resolve => setTimeout(() => resolve(null), ms));
            const started = await Promise.race([playing, deadline(4000)]);
            if (!started && stillCurrent()) {
              const data = await Promise.race([playing, readDJStream(curTrk).catch(() => null), deadline(3000)]);
              if (!stillCurrent()) return;
              if (data instanceof Blob) {
                const position = this.djSeekTarget?.sequence === currentSeq ? this.djSeekTarget.seconds : startSeconds;
                this.setHtml5DeckSource(this.activeAudioIndex, URL.createObjectURL(data), position);
                if (!await Promise.race([deck.play().then(() => true), deadline(3000)])) {
                  throw new Error('Buffered playlist audio did not start');
                }
              } else if (!data) {
                throw new Error('Playlist audio did not load');
              }
            }
            if (!stillCurrent()) return;
          } else {
            await this.audio.play();
          }
        } catch (playErr: any) {
          if (this.playSequenceId !== currentSeq || this.currentTrackId !== trackId) return;
          if (useCatalogStream && (this.isExplicitlyPaused || this.isAuditioning || playErr?.name === 'AbortError' || playErr?.name === 'NotAllowedError')) {
            this.isTransitioning = false;
            if (!this.isAuditioning) usePlayerStore.setState({ isPlaying: false });
            return;
          }
          if (playErr?.name !== 'NotAllowedError' && playErr?.name !== 'AbortError') {
            console.warn('[AudioEngine] HTML5 play rejected, resolving alternate:', playErr?.message);
            if (this.playSequenceId === currentSeq) this.isTransitioning = false;
            await this.resolveAndPlayAlternate(query, scExplicit ?? undefined, useCatalogStream);
            return;
          }
        }
        if (this.playSequenceId !== currentSeq || this.currentTrackId !== trackId) {
          this.silenceHtml5Deck(this.audio, true);
          return;
        }
        this.consecutiveFailedTracks = 0;
        this.startCarrier();
        this.startProgressTicker();
        usePlayerStore.setState({ isPlaying: true });
        setTimeout(() => {
          if (this.playSequenceId === currentSeq) this.isTransitioning = false;
        }, 2500);
        setTimeout(() => {
          if (this.playSequenceId === currentSeq) void this.preloadUpcomingTracks();
        }, 1500);
        // No karaoke pre-warm for SoundCloud: it downloaded a second full track in parallel and made every
        // song of a SoundCloud playlist slow to start. Karaoke still loads on demand when the user turns it on.
        return;
      }

      // 1. Resolve videoId instantly via unified cache & resolver with accurate track metadata
      // Keep direct IDs, manual choices and native sources authoritative.
      const native= /^(?:yt-|rec-ytm?-|sc-|local-)/i.test(AudioEngine.cleanId(trackId));
      const manual=getSourceOverride(trackId);
      const resolve=()=>this.resolveVideoId(query,trackId,tTitle,tArtist,tDur).catch(()=>null);
      const spatialModule = import('./labsService').catch(() => null);
      const automatic=curTrk?.id===trackId && !native && !manual && !scNativeOverrideId;
      let videoId=scNativeOverrideId || (automatic ? await choosePlayback(curTrk!,this.failedVideoIds,
        ()=>this.fetchSourceCandidates(curTrk!,true).then(rows=>rows.find(c=>c.match && !this.failedVideoIds.has(c.videoId))?.videoId),
        resolve) : await resolve());
      if(videoId && this.failedVideoIds.has(videoId)) videoId=null;
      if (!videoId && automatic && this.playSequenceId===currentSeq && this.currentTrackId===trackId) {
        const choices = (await this.fetchSourceCandidates(curTrk!)).filter(c=>!this.failedVideoIds.has(c.videoId));
        videoId = (choices.find(c=>c.match) ?? choices[0])?.videoId ?? null;
      }
      if(automatic && videoId && this.playSequenceId===currentSeq && this.currentTrackId===trackId){
        persistVideoId(query,videoId);
      }
      if (this.playSequenceId !== currentSeq || this.currentTrackId !== trackId) {
        return;
      }

      if (videoId) {
        playbackMetrics.resolved(currentSeq);
        this.currentVideoId = videoId;

        // If user has Audio Mono or 3D Spatial enabled, route directly to HTML5 stream for real-time DSP
        let wantsDSP = false;
        try {
          const spat = (await spatialModule)?.getEffectiveSpatialSettings();
          wantsDSP = Boolean(spat?.mono || spat?.spatialEnabled);
        } catch {}

        if (this.playSequenceId !== currentSeq || this.currentTrackId !== trackId) return;
        if (wantsDSP) {
          const ok = await this.loadAudioSourceAtPosition(
            `dsp:${videoId}`,
            startSeconds,
            true,
            curTrk || ({ id: trackId, name: tTitle || query, artists: [{ name: tArtist || '' }] } as any)
          );
          if (this.playSequenceId !== currentSeq || this.currentTrackId !== trackId) return;
          if (ok) {
            this.consecutiveFailedTracks = 0;
            this.isTransitioning = false;
            return;
          }
          for (const a of this.audios) this.silenceHtml5Deck(a, true);
        }

        this.activeEngine = 'youtube';
        await this.ensureYouTubeReady();
        if (this.isExplicitlyPaused || this.playSequenceId !== currentSeq || this.currentTrackId !== trackId) {
          return;
        }

        if (this.ytPlayer && typeof this.ytPlayer.loadVideoById === 'function') {
          for (const a of this.audios) this.silenceHtml5Deck(a, true);
          if (this.secondaryYtPlayer) this.silenceYtDeck(this.secondaryYtPlayer, true);

          const { isMuted } = usePlayerStore.getState();
          if (isMuted) {
            if (typeof this.ytPlayer.mute === 'function') this.ytPlayer.mute();
          } else {
            if (typeof this.ytPlayer.unMute === 'function') this.ytPlayer.unMute();
          }
          if (typeof this.ytPlayer.setVolume === 'function') {
            this.ytPlayer.setVolume(isMuted ? 0 : Math.round(this.getEffectiveVolume() * 100));
          }

          if (!this.consumeFirstCue(videoId,startSeconds)) {
            this.ytPlayer.loadVideoById({ videoId, startSeconds });
          }
          this.ytPlayer.playVideo();
          this.consecutiveFailedTracks = 0;
          this.startCarrier();
          usePlayerStore.setState({ isPlaying: true });
          this.startProgressTicker();

          // Ensure MediaSession is instantly marked playing with duration
          if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
            try {
              navigator.mediaSession.playbackState = 'playing';
            } catch (_) {}
          }

          // Safety transition release after 4 seconds
          setTimeout(() => {
            if (this.playSequenceId === currentSeq) this.isTransitioning = false;
          }, 4000);

          // Preload upcoming tracks N+1 and N+2 after initial playback settles
          setTimeout(() => {
            if (this.playSequenceId === currentSeq) this.preloadUpcomingTracks();
          }, 1500);

          // Pre-warm karaoke instrumental deck ONLY when karaoke mode is active (otherwise load on demand)
          if (this.karaokeState.active || (this.karaokeState.vocalLevel !== undefined && this.karaokeState.vocalLevel < 100)) {
            setTimeout(() => {
              if (this.playSequenceId !== currentSeq) return;
              const track = usePlayerStore.getState().currentTrack;
              if (track?.id) void this.prepareKaraokeDeck(track);
            }, 900);
          }
          return;
        }
      }
      // A slow iframe may miss its readiness deadline even with a valid ID.
      if (this.playSequenceId !== currentSeq || this.isExplicitlyPaused) return;
      {
        console.warn('[AudioEngine] Video player unavailable, streaming via HTML5 fallback');
        for (const yp of this.ytPlayers) this.silenceYtDeck(yp, true);
        for (let i = 0; i < this.audios.length; i++) {
          if (i !== this.activeAudioIndex) this.silenceHtml5Deck(this.audios[i], true);
        }
        this.activeEngine = 'html5';
        const { isMuted } = usePlayerStore.getState();
        this.audio.muted = isMuted;
        this.audio.volume = isMuted ? 0 : this.getEffectiveVolume();
        const fallbackUrl = this.buildStreamUrl(
          curTrk?.id === trackId ? curTrk : ({ id: trackId, name: query, artists: [], duration_ms: 0, album: { id: '', name: '', images: [] } } as Track),
          query, videoId
        );
        this.setHtml5DeckSource(this.activeAudioIndex, fallbackUrl, startSeconds);
        try {
          await this.audio.play();
        } catch (playErr: any) {
          if (this.playSequenceId !== currentSeq || this.currentTrackId !== trackId) return;
          if (playErr?.name !== 'NotAllowedError' && playErr?.name !== 'AbortError') {
            console.warn('[AudioEngine] HTML5 fallback play failed:', playErr?.message);
            if (this.playSequenceId === currentSeq) this.isTransitioning = false;
            await this.resolveAndPlayAlternate(query);
            return;
          }
        }
        if (this.playSequenceId !== currentSeq || this.currentTrackId !== trackId) {
          this.silenceHtml5Deck(this.audio, true);
          return;
        }
        this.consecutiveFailedTracks = 0;
        this.startCarrier();
        usePlayerStore.setState({ isPlaying: true });
        this.startProgressTicker();
        setTimeout(() => {
          if (this.playSequenceId === currentSeq) this.isTransitioning = false;
        }, 3000);
        if (this.karaokeState.active || (this.karaokeState.vocalLevel !== undefined && this.karaokeState.vocalLevel < 100)) {
          setTimeout(() => {
            if (this.playSequenceId !== currentSeq) return;
            const track = usePlayerStore.getState().currentTrack;
            if (track?.id) void this.prepareKaraokeDeck(track);
          }, 900);
        }
        return;
      }
    } catch (err: any) {
      console.warn('[AudioEngine] Play error:', err?.message);
      if (this.playSequenceId === currentSeq && this.currentTrackId === trackId) {
        this.isTransitioning = false;
        if (err?.name !== 'NotAllowedError' && err?.name !== 'AbortError') {
          await this.resolveAndPlayAlternate(query, this.currentVideoId || undefined);
          return;
        }
      }
    }

    if (this.playSequenceId === currentSeq) {
      this.isTransitioning = false;
    }
  }

  private videoRetry: {seq:number; id:string; position:number; attempts:number; pending:boolean} | null = null;

  private retrySameVideo(id: string) {
    const seq = this.playSequenceId;
    const trackId = this.currentTrackId;
    const valid = () => this.playSequenceId === seq && this.currentVideoId === id &&
      this.currentTrackId === trackId && !this.isExplicitlyPaused && !this.isSystemInterrupted &&
      !this.isAuditioning && usePlayerStore.getState().isPlaying;
    if (!trackId || !valid()) return;
    const position = Math.max(0, (usePlayerStore.getState().progressMs || 0) / 1000);
    if (!this.videoRetry || this.videoRetry.seq !== seq || this.videoRetry.id !== id) {
      this.videoRetry = {seq,id,position,attempts:0,pending:false};
    }
    const retry = this.videoRetry;
    if (retry.pending) return;
    if (position > retry.position + 12) retry.attempts = 0;
    if (position > 0 && position >= retry.position) retry.position = position;
    if (retry.attempts >= 3 || !this.ytPlayer?.loadVideoById) {
      retry.attempts = 3;
      this.pause();
      this.videoRetry = retry;
      this.isTransitioning = false;
      usePlayerStore.getState().setProgress(retry.position * 1000);
      showGlobalToast('YouTube no responde. Pulsa reproducir para reintentar o elige otra fuente.', 5500);
      return;
    }
    retry.pending = true;
    playbackMetrics.retry(seq);
    const delay = [250, 1000, 2500][retry.attempts++];
    setTimeout(() => {
      retry.pending = false;
      if (!valid() || this.videoRetry !== retry) return;
      try {
        // Use the same upload through the audio element if the embedded player fails again.
        if (retry.attempts === 2 && this.activeEngine === 'youtube' && this.audio &&
            !this.isCrossfading && !this.karaokeState.active && !this.secondaryKaraokeLoadedSource) {
          const start = retry.position;
          const el = this.audio;
          const track = usePlayerStore.getState().currentTrack;
          const url = this.buildStreamUrl(track, this.currentTrackQuery || '', id);
          this.activeEngine = 'html5';
          this.silenceYtDeck(this.ytPlayer, true);
          this.lastTrackStartTime = this.html5LastAdvanceTime = Date.now();
          this.html5StuckAttempts = 0;
          this.isTransitioning = false;
          this.setHtml5DeckSource(this.activeAudioIndex, url, start);
          el.muted = usePlayerStore.getState().isMuted;
          el.volume = this.getEffectiveVolume();
          const stillHere = () => valid() && this.videoRetry === retry && retry.attempts === 2 &&
            this.activeEngine === 'html5' && this.audio === el;
          void el.play().catch(() => { if (stillHere()) this.retrySameVideo(id); });
          this.startProgressTicker();
          setTimeout(() => {
            if (stillHere() && el.currentTime <= start + 0.2 && !this.isSeeking) this.retrySameVideo(id);
          }, 9500);
          return;
        }
        if (this.activeEngine === 'html5') {
          this.activeEngine = 'youtube';
          this.silenceHtml5Deck(this.audio, true);
        }
        // If the iframe itself wedged, use the idle player for the exact same video.
        if (retry.attempts > 1 && !this.isCrossfading && !this.karaokeState.active &&
            !this.secondaryKaraokeLoadedSource && this.secondaryYtPlayer?.loadVideoById) {
          this.preloadedNext = null;
          this.silenceYtDeck(this.ytPlayer, true);
          this.activeYtIndex = this.activeYtIndex === 0 ? 1 : 0;
        }
        this.activeEngine = 'youtube';
        this.lastTrackStartTime = this.lastObservedAdvanceTime = Date.now();
        this.stuckRecoveryAttempts = 0;
        this.isTransitioning = false;
        const attempt = retry.attempts;
        const start = retry.position;
        this.lastObservedSec = start;
        this.ytPlayer.loadVideoById({videoId:id, startSeconds:start});
        if (!usePlayerStore.getState().isMuted) this.ytPlayer.unMute?.();
        this.applyCurrentVolume();
        this.ytPlayer.playVideo();
        this.startProgressTicker();
        setTimeout(() => {
          if (!valid() || this.videoRetry !== retry || retry.attempts !== attempt || this.isSeeking) return;
          const time = this.ytPlayer?.getCurrentTime?.() || 0;
          if (time <= start + 0.2 && !this.isCrossfading) this.retrySameVideo(id);
        }, 5500);
      } catch {
        this.retrySameVideo(id);
      }
    }, delay);
  }

  private async resolveAndPlayAlternate(originalQuery: string, failedId?: string, djStartup = false) {
    // Once a YouTube upload has been selected, never run another catalog lookup.
    if (this.currentVideoId && /^[\w-]{11}$/.test(this.currentVideoId)) {
      if (!failedId || failedId === this.currentVideoId) this.retrySameVideo(this.currentVideoId);
      return;
    }
    playbackMetrics.retry(this.playSequenceId);
    if (failedId) {
      this.failedVideoIds.add(failedId);
      const playing=usePlayerStore.getState().currentTrack;
      if (playing && savedPlayback(playing)===failedId) rememberPlayable(playing,null);
    }
    const ownerSeq = this.playSequenceId;
    const ownerTrackId = this.currentTrackId;
    // If the user moved to another song while we searched an alternate, never load the old song's audio
    const isStale = () => this.playSequenceId !== ownerSeq || this.currentTrackId !== ownerTrackId ||
      (djStartup && (this.isExplicitlyPaused || this.isAuditioning));
    const resumePosition = () => djStartup && this.djSeekTarget?.sequence === ownerSeq
      ? this.djSeekTarget.seconds : Math.max(0, (usePlayerStore.getState().progressMs || 0) / 1000);
    try {
      // Another upload of the SAME song (same title, artist and length), never a loose
      // "official video" search, which could bring a different song
      const track = usePlayerStore.getState().currentTrack;
      const candidates = track ? await this.fetchSourceCandidates(track) : [];
      const pick = candidates.find((c) => !this.failedVideoIds.has(c.videoId) && c.videoId !== this.currentVideoId && c.match &&
        track && judgeSource(track, c.title, c.artist, c.durationSec).ok);
      const videoId = pick?.videoId || null;

      if (isStale()) return;

      if (videoId && this.ytPlayer && typeof this.ytPlayer.loadVideoById === 'function') {
        // Continue from where the song was (same song, so the same second)
        const pos = resumePosition();
        for (const a of this.audios) this.silenceHtml5Deck(a, true);
        if (this.secondaryYtPlayer) this.silenceYtDeck(this.secondaryYtPlayer, true);
        this.isSeeking = false;
        this.isTransitioning = false;
        this.currentVideoId = videoId;
        persistVideoId(originalQuery, videoId);
        this.activeEngine = 'youtube';
        this.lastTrackStartTime = Date.now();
        const { isMuted } = usePlayerStore.getState();
        if (isMuted) {
          if (typeof this.ytPlayer.mute === 'function') this.ytPlayer.mute();
        } else {
          if (typeof this.ytPlayer.unMute === 'function') this.ytPlayer.unMute();
        }
        if (typeof this.ytPlayer.setVolume === 'function') {
          this.ytPlayer.setVolume(isMuted ? 0 : Math.round(this.getEffectiveVolume() * 100));
        }
        this.ytPlayer.loadVideoById({ videoId, startSeconds: djStartup || pos > 3 ? pos : 0 });
        this.ytPlayer.playVideo();
        this.consecutiveFailedTracks = 0;
        this.startBackgroundCarrier();
        usePlayerStore.setState({ isPlaying: true });
        this.startProgressTicker();
        if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
          try { navigator.mediaSession.playbackState = 'playing'; } catch (_) {}
        }
      } else {
        const scAlt = track?.scAltId && track.scAltId !== failedId ? track.scAltId : undefined;
        const altUrl = this.buildStreamUrl(
          track || ({ id: ownerTrackId || '', name: originalQuery, artists: [], duration_ms: 0, album: { id: '', name: '', images: [] } } as Track),
          originalQuery,
          scAlt
        );
        console.warn('[AudioEngine] Alternate YouTube resolve failed, streaming via HTML5 fallback');
        for (const yp of this.ytPlayers) this.silenceYtDeck(yp, true);
        for (let i = 0; i < this.audios.length; i++) {
          if (i !== this.activeAudioIndex) this.silenceHtml5Deck(this.audios[i], true);
        }
        this.isSeeking = false;
        this.isTransitioning = false;
        this.activeEngine = 'html5';
        this.currentVideoId = scAlt || null;
        this.html5LastSec = 0;
        this.html5LastAdvanceTime = Date.now();
        this.html5StuckAttempts = 0;
        const { isMuted } = usePlayerStore.getState();
        this.audio.muted = isMuted;
        this.audio.volume = isMuted ? 0 : this.getEffectiveVolume();
        this.setHtml5DeckSource(this.activeAudioIndex, altUrl, djStartup ? resumePosition() : 0);
        await this.audio.play();
        if (isStale()) {
          this.silenceHtml5Deck(this.audio, true);
          return;
        }
        this.consecutiveFailedTracks = 0;
        this.startCarrier();
        usePlayerStore.setState({ isPlaying: true });
        this.startProgressTicker();
      }
    } catch (e) {
      console.warn('[AudioEngine] Alternate resolve error:', e);
      if (!isStale()) {
        try {
          const fallbackBlob = ownerTrackId ? await getDownloadedTrackBlobUrl(ownerTrackId) : null;
          if (fallbackBlob && !isStale()) {
            console.info('[AudioEngine] Rescuing playback with cached offline audio track:', ownerTrackId);
            this.setHtml5DeckSource(this.activeAudioIndex, fallbackBlob, 0);
            await this.audio.play();
            if (!isStale()) {
              this.consecutiveFailedTracks = 0;
              this.startCarrier();
              usePlayerStore.setState({ isPlaying: true });
              this.startProgressTicker();
              this.isTransitioning = false;
              return;
            }
          }
        } catch {}

        this.isTransitioning = false;
        audioIssue('No se pudo cargar el audio de las fuentes disponibles');
        playbackMetrics.failed(this.playSequenceId);
        this.consecutiveFailedTracks += 1;
        if (this.consecutiveFailedTracks < 3 && !this.isExplicitlyPaused) {
          console.warn('[AudioEngine] Alternate resolve exhausted or failed, advancing to next song');
          try {
            window.dispatchEvent(new CustomEvent('spotifree:toast', { detail: { message: 'Pista no disponible, pasando a la siguiente...' } }));
          } catch {}
          usePlayerStore.getState().nextTrack();
        } else {
          console.warn('[AudioEngine] Consecutive track failures reached limit, stopping cleanly');
          this.consecutiveFailedTracks = 0;
          usePlayerStore.setState({ isPlaying: false });
        }
      }
    }
  }

    public startCarrier() {
    if (typeof window === 'undefined') return;
    if (this.carrierAudio) {
      try {
        if (this.carrierAudio.paused) {
          this.carrierAudio.play().catch(() => {});
        }
      } catch {}
    }
    this.startBackgroundCarrier();
  }

  public stopCarrier() {
    if (this.carrierAudio) {
      try {
        this.carrierAudio.pause();
      } catch {}
    }
    this.stopBackgroundCarrier();
  }

  public async startBackgroundCarrier() {
    // Acquire Screen Wake Lock on mobile devices so user can keep lyrics / player on without screen sleep
    if (typeof navigator !== 'undefined' && 'wakeLock' in navigator && (navigator as any).wakeLock?.request) {
      try {
        if (!this.wakeLockSentinel) {
          this.wakeLockSentinel = await (navigator as any).wakeLock.request('screen');
          this.wakeLockSentinel.addEventListener('release', () => {
            this.wakeLockSentinel = null;
          });
        }
      } catch {}
    }
  }

  public stopBackgroundCarrier() {
    if (this.wakeLockSentinel) {
      try { this.wakeLockSentinel.release(); } catch {}
      this.wakeLockSentinel = null;
    }
  }

  public unlockAudio() {
    try {
      this.startCarrier();
      if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'default') {
        Notification.requestPermission().catch(() => {});
      }
      if (this.ytPlayer && typeof this.ytPlayer.unMute === 'function') {
        this.ytPlayer.unMute();
        const { isMuted } = usePlayerStore.getState();
        if (!isMuted) this.ytPlayer.setVolume(Math.round(this.getEffectiveVolume() * 100));
      }
    } catch {}
  }

  public togglePlay() {
    const isPlaying = usePlayerStore.getState().isPlaying;
    if (isPlaying) {
      this.pause();
    } else {
      this.resume();
    }
  }

  private haltAllActivePlayback() {
    this.stopSoundCloudWarmTimer();
    this.stopCarrier();
    this.stopProgressTicker();
    this.stopAuxiliaryTransitionFX();
    if (this.audioContext) {
      const now = this.audioContext.currentTime;
      if (this.deckStrips[0]) cancelScheduledAutomations(this.deckStrips[0], now);
      if (this.deckStrips[1]) cancelScheduledAutomations(this.deckStrips[1], now);
    }
    if (this.activeEngine === 'youtube') {
      if (this.ytPlayers[0] && typeof this.ytPlayers[0].pauseVideo === 'function') {
        try { this.ytPlayers[0].pauseVideo(); } catch {}
      }
      if (this.ytPlayers[1] && typeof this.ytPlayers[1].pauseVideo === 'function') {
        try { this.ytPlayers[1].pauseVideo(); } catch {}
      }
    }
    if (this.audios[0]) {
      try { this.audios[0].pause(); } catch {}
    }
    if (this.audios[1]) {
      try { this.audios[1].pause(); } catch {}
    }
    if (typeof window !== 'undefined') {
      try {
        (window as any).__aiDJVoiceService?.stopSpeaking();
        this.restoreDuckedVolume(0);
      } catch {}
    }
    usePlayerStore.setState({ isPlaying: false });
    if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
      try { navigator.mediaSession.playbackState = 'paused'; } catch {}
    }
  }

  public pauseForOutputLoss() {
    if (this.isAuditioning) this.stopTransitionAudition();
    // Android can already have paused the media element. Clear the pending
    // interruption even in that case, so focus or a timer cannot resume it.
    this.pause();
  }

  public pause() {
    this.videoRetry = null;
    this.wasPlayingBeforeInterruption = false;
    this.isSystemInterrupted = false;
    this.interruptionTimestamp = 0;
    this.isExplicitlyPaused = true;
    this.haltAllActivePlayback();
  }

  public resetForRestoredTrack() {
    this.firstCue = null;
    this.warmSequence++;
    this.isExplicitlyPaused = true;
    this.scWarmUntil = 0;
    this.stopSoundCloudWarmTimer();
    this.isTransitioning = false;
    this.isCrossfading = false;
    this.preloadedNext = null;
    djTransitionService.clearPlaylistDecks();
    this.currentTrackId = null;
    this.currentTrackQuery = null;
    this.currentVideoId = null;
    this.stuckRecoveryAttempts = 0;
    if (this.crossfadeInterval !== null) {
      clearInterval(this.crossfadeInterval);
      this.crossfadeInterval = null;
    }
    this.stopCarrier();
    this.stopProgressTicker();
    this.stopAuxiliaryTransitionFX();
    for (const p of this.ytPlayers) {
      if (p && typeof p.pauseVideo === 'function') {
        try { p.pauseVideo(); } catch {}
      }
    }
    for (const a of this.audios) {
      if (a) {
        try {
          a.pause();
          a.removeAttribute('src');
          a.load();
        } catch {}
      }
    }
  }

  public resume() {
    const failed = this.videoRetry;
    this.videoRetry = null;
    this.wasPlayingBeforeInterruption = false;
    this.isSystemInterrupted = false;
    this.interruptionTimestamp = 0;
    this.isExplicitlyPaused = false;
    this.startCarrier();
    const { volume, isMuted } = usePlayerStore.getState();
    const targetVol = isMuted ? 0 : volume;

    const currentTrack = usePlayerStore.getState().currentTrack;
    const cleanCurrent = currentTrack ? AudioEngine.cleanId(currentTrack.id) : '';
    const cleanEngine = this.currentTrackId ? AudioEngine.cleanId(this.currentTrackId) : '';
    if (failed && failed.id === this.currentVideoId && failed.seq === this.playSequenceId && cleanCurrent === cleanEngine &&
        failed.attempts >= 3 && this.ytPlayer?.loadVideoById) {
      this.activeEngine = 'youtube';
      this.lastTrackStartTime = this.lastObservedAdvanceTime = Date.now();
      this.isTransitioning = false;
      this.ytPlayer.loadVideoById({videoId:failed.id, startSeconds:failed.position});
    }
    const missingSource =
      this.activeEngine === 'youtube' ? !this.currentVideoId : !this.audio?.currentSrc;

    if (currentTrack && ((cleanCurrent && cleanEngine !== cleanCurrent) || missingSource)) {
      const artistName = currentTrack.artists?.[0]?.name || '';
      const query = `${currentTrack.name} ${artistName}`.trim();
      const startSec = Math.floor((usePlayerStore.getState().progressMs || 0) / 1000);
      this.playTrack(currentTrack.id, query, startSec);
      return;
    }

    if (this.activeEngine === 'youtube') {
      if (this.ytPlayer && typeof this.ytPlayer.playVideo === 'function') {
        try {
          if (this.ensureActiveVideoMatches()) {
            this.startProgressTicker();
            usePlayerStore.setState({ isPlaying: true });
            return;
          }
          if (typeof this.ytPlayer.unMute === 'function') {
            this.ytPlayer.unMute();
          }
          if (!this.isCrossfading && typeof this.ytPlayer.setVolume === 'function') {
            if (this.karaokeState.active) {
              const curLevel = this.karaokeState.vocalLevel ?? 100;
              const curVocalVol = Math.round(targetVol * (curLevel / 100) * 100);
              this.ytPlayer.setVolume(curVocalVol);
              if (curLevel === 0 && typeof this.ytPlayer.mute === 'function') {
                try { this.ytPlayer.mute(); } catch {}
              }
            } else {
              this.ytPlayer.setVolume(Math.round(targetVol * 100));
            }
          }
          this.ytPlayer.playVideo();
          if (
            (this.isCrossfading || Boolean(this.secondaryKaraokeLoadedSource)) &&
            this.secondaryYtPlayer &&
            typeof this.secondaryYtPlayer.playVideo === 'function'
          ) {
            const curLevel = this.karaokeState.vocalLevel ?? 100;
            if (this.isCrossfading || (this.karaokeState.active && curLevel < 100)) {
              if (typeof this.secondaryYtPlayer.unMute === 'function') this.secondaryYtPlayer.unMute();
              const instVol = Math.round(targetVol * ((100 - curLevel) / 100) * 100);
              if (typeof this.secondaryYtPlayer.setVolume === 'function') {
                this.secondaryYtPlayer.setVolume(instVol);
              }
              this.secondaryYtPlayer.playVideo();
            } else {
              try {
                this.secondaryYtPlayer.setVolume(0);
                this.secondaryYtPlayer.mute?.();
                this.secondaryYtPlayer.pauseVideo();
              } catch {}
            }
          }
          this.startProgressTicker();
        } catch {}
        usePlayerStore.setState({ isPlaying: true });
        if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
          try { navigator.mediaSession.playbackState = 'playing'; } catch {}
        }
        return;
      }
    }

    if (this.audio) {
      if (!this.isCrossfading) {
        if (this.karaokeState.active) {
          const curLevel = this.karaokeState.vocalLevel ?? 100;
          this.audio.volume = targetVol * (curLevel / 100);
        } else {
          this.audio.volume = targetVol;
        }
      }
      this.audio.play().catch(() => {});
      if (
        (this.isCrossfading || Boolean(this.secondaryKaraokeLoadedSource)) &&
        this.secondaryAudio
      ) {
        const curLevel = this.karaokeState.vocalLevel ?? 100;
        if (this.isCrossfading || (this.karaokeState.active && curLevel < 100)) {
          this.secondaryAudio.volume = targetVol * ((100 - curLevel) / 100);
          this.secondaryAudio.play().catch(() => {});
        } else {
          this.secondaryAudio.volume = 0;
          this.secondaryAudio.pause();
        }
      }
    }
    usePlayerStore.setState({ isPlaying: true });
    if (Date.now() < this.scWarmUntil || /^sc[:-]/i.test(String(this.currentVideoId || ''))) {
      this.activateSoundCloudWarmSession();
    }
    if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
      try { navigator.mediaSession.playbackState = 'playing'; } catch {}
    }
  }

  public markInterruptedBySystem() {
    if (usePlayerStore.getState().isPlaying && !this.isExplicitlyPaused) {
      this.wasPlayingBeforeInterruption = true;
      this.isSystemInterrupted = true;
      this.interruptionTimestamp = Date.now();
    }
  }

  public pauseForSystemInterruption(_reason: string = 'external') {
    if (this.isExplicitlyPaused) return;
    const storePlaying = usePlayerStore.getState().isPlaying;
    if (!storePlaying && !this.wasPlayingBeforeInterruption) return;

    this.wasPlayingBeforeInterruption = true;
    this.isSystemInterrupted = true;
    this.interruptionTimestamp = Date.now();
    // Do NOT set isExplicitlyPaused = true so external-audio completion can resume cleanly
    this.haltAllActivePlayback();
  }

  public recoverFromSystemInterruption() {
    if (this.wasPlayingBeforeInterruption && !this.isExplicitlyPaused) {
      this.wasPlayingBeforeInterruption = false;
      this.isSystemInterrupted = false;
      this.interruptionTimestamp = 0;
      this.resume();
    }
  }

  public seek(seconds: number) {
    this.videoRetry = null;
    if (!isFinite(seconds)) return;
    seconds = Math.max(0, seconds);
    if (this.playlistMixActive()) this.djSeekTarget = { sequence: this.playSequenceId, seconds };
    this.isSeeking = true;
    this.lastSeekTime = Date.now();
    this.lastObservedSec = seconds;
    this.lastObservedAdvanceTime = Date.now();
    this.html5LastSec = seconds;
    this.html5LastAdvanceTime = Date.now();
    this.html5StuckAttempts = 0;
    this.stuckRecoveryAttempts = 0;
    if (this.seekResetTimer) {
      clearTimeout(this.seekResetTimer);
      this.seekResetTimer = null;
    }

    if (this.isCrossfading) {
      if (this.crossfadeInterval !== null) {
        clearInterval(this.crossfadeInterval);
        this.crossfadeInterval = null;
      }
      this.isCrossfading = false;
      this.stopAuxiliaryTransitionFX();
      if (this.audioContext) {
        const now = this.audioContext.currentTime;
        if (this.deckStrips[0]) cancelScheduledAutomations(this.deckStrips[0], now);
        if (this.deckStrips[1]) cancelScheduledAutomations(this.deckStrips[1], now);
      }
      if (this.secondaryYtPlayer) this.silenceYtDeck(this.secondaryYtPlayer, true);
      if (this.secondaryAudio) this.silenceHtml5Deck(this.secondaryAudio, true);
      const { volume, isMuted } = usePlayerStore.getState();
      this.setVolume(isMuted ? 0 : volume);
    }

    const shouldBePlaying = usePlayerStore.getState().isPlaying && !this.isExplicitlyPaused;

    if (this.activeEngine === 'youtube') {
      if (this.ytPlayer && typeof this.ytPlayer.seekTo === 'function') {
        try {
          this.ytPlayer.seekTo(seconds, true);
          if (shouldBePlaying && typeof this.ytPlayer.playVideo === 'function') {
            this.ytPlayer.playVideo();
          }
        } catch {}
      }
      if (
        this.isKaraokeVocalBlendActive() &&
        this.secondaryKaraokeLoadedSource &&
        this.secondaryYtPlayer &&
        typeof this.secondaryYtPlayer.seekTo === 'function'
      ) {
        try {
          this.secondaryYtPlayer.seekTo(seconds, true);
        } catch {}
      }
    } else if (this.audio) {
      try {
        const el = this.audio;
        const dur = el.duration;
        const storeDurSec = (usePlayerStore.getState().durationMs || 0) / 1000;
        const knownDur = isFinite(dur) && dur > 0 ? dur : storeDurSec;
        const maxSec = knownDur > 0 ? Math.max(0, knownDur - 0.25) : 999999;
        const target = Math.min(seconds, maxSec);

        if (el.readyState === 0) {
          this.pendingHtml5Seek = { deckIndex: this.activeAudioIndex, sec: target };
        } else {
          this.pendingHtml5Seek = null;
          if (typeof (el as any).fastSeek === 'function') {
            try { (el as any).fastSeek(target); } catch {}
          }
          el.currentTime = target;
        }

        if (shouldBePlaying && el.paused) {
          el.play().catch(() => {});
        }

        if (this.secondaryAudio && (this.isCrossfading || this.isKaraokeVocalBlendActive())) {
          try {
            this.secondaryAudio.currentTime = target;
          } catch {}
        }
      } catch (err) {
        console.warn('[AudioEngine] HTML5 seek error:', err);
      }
    }

    if (shouldBePlaying) {
      this.startProgressTicker();
    }

    usePlayerStore.getState().setProgress(seconds * 1000);

    // Update MediaSession position state
    if (typeof navigator !== 'undefined' && 'mediaSession' in navigator && (navigator.mediaSession as any).setPositionState) {
      try {
        const dur = this.getDuration();
        if (dur > 0) {
          (navigator.mediaSession as any).setPositionState({
            duration: dur,
            playbackRate: 1,
            position: Math.max(0, seconds),
          });
        }
      } catch (_) {}
    }

    this.seekResetTimer = setTimeout(() => {
      this.isSeeking = false;
      this.seekResetTimer = null;
    }, 1000);
  }

  public isAudioDucked: boolean = false;
  // Scale the live user volume once, on the deck. Never save a stale slider value.
  private duckScale = 1;
  private duckTarget = 1;
  private duckFadeInterval: ReturnType<typeof setInterval> | null = null;

  public setDuckedVolume(fraction = 0.32, fadeDurationMs = 750) {
    this.fadeMusicTo(Math.min(1, Math.max(0, fraction)), fadeDurationMs);
  }

  public restoreDuckedVolume(fadeDurationMs = 1000) {
    this.fadeMusicTo(1, fadeDurationMs);
  }

  private fadeMusicTo(target: number, duration: number) {
    if (this.duckTarget === target && (duration > 0 || this.duckScale === target)) return;
    if (this.duckFadeInterval !== null) clearInterval(this.duckFadeInterval);
    this.duckFadeInterval = null;
    this.duckTarget = target;
    const start = this.duckScale;
    const started = performance.now();
    this.isAudioDucked = target < 1 || start < 1;
    const step = () => {
      const t = duration <= 0 || start === target ? 1 : Math.min(1,(performance.now()-started)/duration);
      this.duckScale = start + (target-start)*(1-Math.cos(Math.PI*t))/2;
      if (t >= 1) {
        if (this.duckFadeInterval !== null) clearInterval(this.duckFadeInterval);
        this.duckFadeInterval = null;
        this.duckScale = target;
        this.isAudioDucked = target < 1;
      }
      this.applyCurrentVolume();
    };
    if (duration <= 0 || start === target) step();
    else this.duckFadeInterval = setInterval(step, 25);
  }

  public getEffectiveVolume(): number {
    const {volume,isMuted} = usePlayerStore.getState();
    return isMuted || volume <= 0.001 ? 0 : volume*this.duckScale;
  }

  private applyMasterGainToActiveDecks(rawVol: number) {
    if (this.isCrossfading) return;
    const masterLinear = Math.max(0, Math.min(1, rawVol));
    const instSource = this.karaokeState.instrumental?.sourceId;
    const isPlayingInstrumental = Boolean(instSource && this.currentVideoId === instSource);
    const karaokeBlend = this.isKaraokeVocalBlendActive() && !isPlayingInstrumental;
    const vocalLevel = karaokeBlend ? (this.karaokeState.vocalLevel ?? 100) : 100;
    const vocalRatio = vocalLevel / 100;
    const instRatio = karaokeBlend ? (vocalLevel === 0 ? 1 : (100 - vocalLevel) / 100) : 0;

    if (this.activeEngine === 'youtube') {
      const activeYt = this.ytPlayer;
      const secYt = this.secondaryYtPlayer;
      if (activeYt) {
        const ytVol = Math.round(masterLinear * vocalRatio * 100);
        try {
          if (ytVol <= 0) {
            activeYt.setVolume?.(0);
            activeYt.mute?.();
          } else {
            activeYt.unMute?.();
            activeYt.setVolume?.(ytVol);
          }
        } catch {}
      }

      const secIsHtml5 = Boolean(
        this.secondaryKaraokeLoadedSource &&
          (this.secondaryKaraokeLoadedSource.startsWith('sc:') ||
            this.secondaryKaraokeLoadedSource.startsWith('sc-') ||
            this.secondaryKaraokeLoadedSource.startsWith('mono:') ||
            this.secondaryKaraokeLoadedSource.startsWith('dsp:'))
      );

      if (secYt) {
        if (karaokeBlend && this.secondaryKaraokeLoadedSource && !secIsHtml5 && masterLinear > 0.001) {
          try {
            secYt.unMute?.();
            secYt.setVolume?.(Math.round(masterLinear * instRatio * 100));
          } catch {}
        } else {
          try {
            secYt.setVolume?.(0);
            secYt.mute?.();
          } catch {}
        }
      }

      for (let i = 0; i < this.audios.length; i++) {
        const a = this.audios[i];
        if (!a) continue;
        if (karaokeBlend && secIsHtml5 && i !== this.activeAudioIndex && this.secondaryAudio === a) {
          a.volume = masterLinear * instRatio;
        } else {
          a.volume = 0;
        }
      }
    } else {
      for (const p of this.ytPlayers) {
        if (!p) continue;
        try {
          p.setVolume?.(0);
          p.mute?.();
        } catch {}
      }
      if (this.audio) {
        this.audio.volume = masterLinear * (isPlayingInstrumental ? 1 : vocalRatio);
      }
      if (this.secondaryAudio) {
        this.secondaryAudio.volume = karaokeBlend && this.secondaryKaraokeLoadedSource ? masterLinear * instRatio : 0;
      }
    }
  }

  private applyCurrentVolume() {
    this.applyMasterGainToActiveDecks(this.getEffectiveVolume());
  }

  public setVolume(val: number) {
    this.applyMasterGainToActiveDecks(usePlayerStore.getState().isMuted ? 0 : val*this.duckScale);
  }

  public setMuted(muted: boolean) {
    if (muted) {
      const players = [this.ytPlayer, this.secondaryYtPlayer, ...(Array.isArray(this.ytPlayers) ? this.ytPlayers : [])];
      for (const p of new Set(players)) {
        if (!p) continue;
        try {
          p.setVolume?.(0);
          p.mute?.();
        } catch {}
      }
      for (const a of [this.audio, this.secondaryAudio, ...(Array.isArray(this.audios) ? this.audios : [])]) {
        if (a) a.muted = true;
      }
      this.applyCurrentVolume();
      return;
    }

    for (const a of [this.audio, this.secondaryAudio, ...(Array.isArray(this.audios) ? this.audios : [])]) {
      if (!a) continue;
      if (this.isCrossfading) {
        a.muted = false;
      } else if (a === this.audio && this.activeEngine === 'html5') {
        a.muted = false;
      } else if (a === this.secondaryAudio && this.isKaraokeVocalBlendActive() && this.secondaryKaraokeLoadedSource) {
        a.muted = false;
      } else {
        a.muted = true;
      }
    }
    this.applyCurrentVolume();
  }

  // Leave headroom for positive EQ, including overlapping bands. Flat stays at unity.
  private updateEqHeadroom(initial = false) {
    if (!this.masterGain || !this.audioContext) return;
    const boost = Math.max(0,...this.eqTargets);
    let margin = boost + Math.min(1.5, boost*0.25);
    // Predict the response of the entire EQ chain at its target gains.
    // Probe only on EQ changes, never per audio frame or on a flat preset.
    if (boost && this.eqFrequencies?.length) {
      try {
        const ctx = this.audioContext;
        if (this.eqProbe?.context !== ctx) this.eqProbe = ctx.createBiquadFilter();
        const probe = this.eqProbe;
        const hz = Float32Array.from({length:192}, (_,i) => 10 * (ctx.sampleRate/20.01)**(i/191));
        const mag = new Float32Array(hz.length);
        const phase = new Float32Array(hz.length);
        const total = new Float32Array(hz.length).fill(1);
        for (let i=0;i<this.eqFrequencies.length;i++) {
          if (!this.eqTargets[i]) continue;
          probe.type = i===0 ? 'lowshelf' : i===this.eqFrequencies.length-1 ? 'highshelf' : 'peaking';
          probe.Q.value = 1;
          probe.frequency.value = this.eqFrequencies[i];
          probe.gain.value = this.eqTargets[i];
          probe.getFrequencyResponse(hz,mag,phase);
          for (let j=0;j<hz.length;j++) total[j] *= mag[j];
        }
        const peak = 20*Math.log10(Math.max(...total));
        if (Number.isFinite(peak)) margin = Math.max(margin,peak+1);
      } catch { /* Older WebViews retain the per-band fallback. */ }
    }
    const scale = 10 ** (-margin/20);
    const gain = this.masterGain.gain;
    if (initial || this.audioContext.state !== 'running') gain.value = scale;
    else {
      const t = this.audioContext.currentTime;
      gain.cancelScheduledValues(t);
      gain.setTargetAtTime(scale,t,scale < gain.value ? 0.008 : 0.04);
    }
  }

  public setEqualizerBand(index: number, gainDb: number) {
    if (!this.filterNodes[index] || !Number.isFinite(gainDb)) return;
    if (this.eqTargets[index] !== gainDb) {
      this.eqTargets[index] = gainDb;
      this.updateEqHeadroom();
    }
    gainDb += this.karaokeCuts[index] ?? 0;
    if (this.filterNodes[index]) {
      if (this.audioContext && this.audioContext.state === 'running') {
        const t = this.audioContext.currentTime;
        this.filterNodes[index].gain.cancelScheduledValues(t);
        this.filterNodes[index].gain.setTargetAtTime(gainDb, t, 0.02);
      } else {
        this.filterNodes[index].gain.value = gainDb;
      }
    }
  }

  /** Applies EQ gains (dB per band) without touching the saved settings. */
  public applyEqualizerGains(gains: number[]) {
    this.initAudioContext();
    if (this.audioContext && this.audioContext.state === 'suspended') {
      this.audioContext.resume().catch(() => {});
    }
    gains.forEach((g, i) => this.setEqualizerBand(i, g));
  }

  /** True when the current song plays through the app's own audio path (EQ and DJ filters apply). */
  public isProcessingAudio(): boolean {
    return this.activeEngine === 'html5';
  }

  public setVolumeNormalization(enabled: boolean) {
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem('spotifree_normalize_volume', String(enabled));
      } catch {}
    }
    this.initAudioContext();
    this.configureDynamics(enabled);
  }

  private configureDynamics(enabled: boolean, initial = false) {
    const node = this.compressorNode;
    if (!node || !this.audioContext) return;
    const t = this.audioContext.currentTime;
    const set = (p: AudioParam, value: number) => {
      if (initial) p.value = value;
      else {
        p.cancelScheduledValues(t);
        p.setTargetAtTime(value,t,0.05);
      }
    };
    set(node.threshold,enabled ? -10 : 0);
    set(node.ratio,enabled ? 1.65 : 1);
    set(node.knee,enabled ? 8 : 0);
    set(node.attack,0.012);
    set(node.release,0.18);
  }

  public setAllEqualizerBands(bands: { label: string; value: number }[]) {
    this.initAudioContext();
    if (this.audioContext && this.audioContext.state === 'suspended') {
      this.audioContext.resume().catch(() => {});
    }
    try {
      if (typeof window !== 'undefined') {
        window.localStorage.setItem('spotifree_eq_bands', JSON.stringify(bands.map((b) => b.value)));
      }
    } catch {}
    bands.forEach((b,idx)=>this.setEqualizerBand(idx,b.value));
  }

  public setPlaybackSpeedAndPitch(rate: number, preservesPitch: boolean): void {
    const clampedRate = Math.min(2.0, Math.max(0.5, rate || 1.0));
    this.currentSpeedRate = clampedRate;
    this.currentPreservesPitch = preservesPitch;

    for (const a of [this.audio, this.secondaryAudio, ...(Array.isArray(this.audios) ? this.audios : [])]) {
      if (a) {
        try {
          a.playbackRate = clampedRate;
          a.preservesPitch = preservesPitch;
          (a as any).mozPreservesPitch = preservesPitch;
          (a as any).webkitPreservesPitch = preservesPitch;
        } catch {}
      }
    }

    for (const p of this.ytPlayers) {
      if (p && typeof p.setPlaybackRate === 'function') {
        try { p.setPlaybackRate(clampedRate); } catch {}
      }
    }
  }

  public getPlaybackSpeed(): number {
    return this.currentSpeedRate;
  }

  public getPreservesPitch(): boolean {
    return this.currentPreservesPitch;
  }

  public setSpatialAndMono(opts: { mono: boolean; spatialEnabled: boolean; x: number; y: number }): void {
    this.initAudioContext();
    if (!this.audioContext) return;
    if (this.audioContext.state === 'suspended') {
      this.audioContext.resume().catch(() => {});
    }
    const now = this.audioContext.currentTime;

    if (this.stereoPassGain && this.monoPassGain) {
      if (opts.mono) {
        this.stereoPassGain.gain.setTargetAtTime(0, now, 0.03);
        this.monoPassGain.gain.setTargetAtTime(1, now, 0.03);
      } else {
        this.stereoPassGain.gain.setTargetAtTime(1, now, 0.03);
        this.monoPassGain.gain.setTargetAtTime(0, now, 0.03);
      }
    }

    if (this.monoNode) {
      this.monoNode.channelCount = opts.mono ? 1 : 2;
    }

    if (opts.mono || !opts.spatialEnabled) {
      if (this.spatialPannerNode) {
        try { this.spatialPannerNode.pan.setTargetAtTime(0, now, 0.03); } catch {}
      }
      if (this.spatialRearFilter) {
        try { this.spatialRearFilter.gain.setTargetAtTime(0, now, 0.03); } catch {}
      }
    } else {
      const clampedX = Math.min(1, Math.max(-1, opts.x || 0));
      const clampedY = Math.min(1, Math.max(-1, opts.y || 0));

      if (this.spatialPannerNode) {
        try { this.spatialPannerNode.pan.setTargetAtTime(clampedX, now, 0.03); } catch {}
      }

      if (this.spatialRearFilter) {
        const filterGain = clampedY < 0 ? clampedY * 8 : clampedY * 3.5;
        try {
          this.spatialRearFilter.frequency.setTargetAtTime(3200, now, 0.03);
          this.spatialRearFilter.gain.setTargetAtTime(filterGain, now, 0.03);
        } catch {}
      }
    }

    if ((opts.mono || opts.spatialEnabled) && this.activeEngine === 'youtube' && this.currentVideoId) {
      this.ensureDSPProcessingMode();
    }
  }

  public ensureDSPProcessingMode(): void {
    const currentTrack = usePlayerStore.getState().currentTrack;
    if (this.activeEngine === 'youtube' && this.currentVideoId && currentTrack) {
      const posSec = this.getCurrentTime();
      const wasPlaying = usePlayerStore.getState().isPlaying;
      this.loadAudioSourceAtPosition(`dsp:${this.currentVideoId}`, posSec, wasPlaying, currentTrack).catch(() => {});
    }
  }

  public getCurrentTrackId(): string | null {
    return this.currentTrackId;
  }

  public getCurrentTime(): number {
    if (this.activeEngine === 'youtube' && this.ytPlayer && typeof this.ytPlayer.getCurrentTime === 'function') {
      try {
        return this.ytPlayer.getCurrentTime() || 0;
      } catch {}
    }
    return this.audio.currentTime || 0;
  }

  public getDuration(): number {
    if (this.activeEngine === 'youtube' && this.ytPlayer && typeof this.ytPlayer.getDuration === 'function') {
      try {
        const d = this.ytPlayer.getDuration();
        if (d && isFinite(d) && d > 0) return d;
      } catch {}
    }
    const stateDur = (usePlayerStore.getState().durationMs || 0) / 1000;
    if (stateDur > 0) return stateDur;
    return this.audio.duration || 0;
  }

  public async preloadTrack(trackId: string, query: string) {
    if (this.usePlaylistDeck(trackId) || !query || VIDEO_ID_CACHE.has(query)) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    try {
      const resolveUrl = `${API_BASE}/api/audio/resolve?q=${encodeURIComponent(query)}&trackId=${encodeURIComponent(trackId)}`;
      const res = await fetch(resolveUrl, { signal: AbortSignal.timeout?.(4000) });
      if (res.ok) {
        const data = await res.json();
        if (data.videoId) {
          persistVideoId(query, data.videoId);
        }
      }
    } catch {}
  }

  public async prefetchTrack(query: string, trackId?: string) {
    return this.preloadTrack(trackId || 'temp', query);
  }

  public getCurrentVideoId(): string | null {
    if (this.currentVideoId) return this.currentVideoId;
    if (this.currentTrackQuery && VIDEO_ID_CACHE.has(this.currentTrackQuery)) {
      return VIDEO_ID_CACHE.get(this.currentTrackQuery) || null;
    }
    return null;
  }

  public async resolveVideoIdForTrack(query: string, trackId: string): Promise<string | null> {
    if (VIDEO_ID_CACHE.has(query)) {
      return VIDEO_ID_CACHE.get(query)!;
    }
    try {
      const res = await fetch(`${API_BASE}/api/audio/resolve?q=${encodeURIComponent(query)}&trackId=${encodeURIComponent(trackId)}`, {
        signal: AbortSignal.timeout?.(5000),
      });
      if (res.ok) {
        const data = await res.json();
        if (data.videoId) {
          persistVideoId(query, data.videoId);
          return data.videoId;
        }
      }
    } catch {}
    return null;
  }
}

export const audioEngine = new AudioEngine();
if (typeof window !== 'undefined') {
  (window as any).__audioEngine = audioEngine;
}
