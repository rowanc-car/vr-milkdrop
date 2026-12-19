/**
 * The PC's sender page (sender.html). Two modes: capture the screen and system sound (MilkDrop 3),
 * or play a folder of music files; either is streamed to the headset. The networking and the Allow / Deny logic live in StreamSender; this is the page.
 */
import { defaultStorage, readItem, writeItem } from './stream/allowList';
import { captureErrorMessage, captureOptions, NO_CAPTURE_API, parseQuality, videoConstraints, type Quality } from './stream/capture';
import { formatCode } from './stream/pairing';
import { MusicSource, type MusicState } from './stream/MusicSource';
import { describeSender, StreamSender, type HeadsetRequest, type SenderStatus } from './stream/StreamSender';

const QUALITY_KEY = 'vrmd.stream.quality';
const MODE_KEY = 'vrmd.stream.mode';
type Mode = 'screen' | 'music';
const TITLE = document.title;

const storage = defaultStorage();
const sender = new StreamSender({ storage });

const codeEl = byId('code');
const statusEl = byId('status');
const requestEl = byId('request');
const requestText = byId('request-text');
const allowButton = byId<HTMLButtonElement>('allow');
const denyButton = byId<HTMLButtonElement>('deny');
const noAudioEl = byId('no-audio');
const messageEl = byId('message');
const startButton = byId<HTMLButtonElement>('start');
const stopButton = byId<HTMLButtonElement>('stop');
const newCodeButton = byId<HTMLButtonElement>('new-code');

let quality: Quality = parseQuality(readItem(storage, QUALITY_KEY));
let stream: MediaStream | null = null;
let request: HeadsetRequest | null = null;
let wakeLock: WakeLockSentinel | null = null;
let mode: Mode = readItem(storage, MODE_KEY) === 'music' ? 'music' : 'screen';
const music = new MusicSource();

// ---- Code, status, requests ----

function showCode(): void {
  codeEl.textContent = formatCode(sender.code);
}

function showStatus(s: SenderStatus): void {
  statusEl.textContent = describeSender(s).replace('the picture and sound', mode === 'music' ? 'the music' : 'the picture and sound');
  music.setListening(mode === 'music' && s.headset?.receiving === true);
  const bad = s.broker === 'offline' || s.broker === 'code-in-use' || s.broker === 'unsupported';
  statusEl.dataset.tone = s.headset?.receiving ? 'ok' : bad && !s.headset ? 'bad' : '';
}

function showRequest(r: HeadsetRequest | null): void {
  request = r;
  requestEl.hidden = !r;
  requestText.textContent = r
    ? `A headset (“${r.name}”) wants to ${mode === 'music' ? 'play this music' : 'show this screen'}.`
    : '';
  // The page is usually behind MilkDrop: the tab title shows on the taskbar.
  document.title = r ? `Allow headset? · ${TITLE}` : TITLE;
}

sender.onStatus(showStatus);
sender.onRequest(showRequest);
allowButton.addEventListener('click', () => request?.allow());
denyButton.addEventListener('click', () => request?.deny());

newCodeButton.addEventListener('click', () => {
  sender.newCode();
  showCode();
});

// ---- Sharing ----

async function startSharing(): Promise<void> {
  messageEl.textContent = '';
  const devices = navigator.mediaDevices;
  if (!devices?.getDisplayMedia) {
    messageEl.textContent = NO_CAPTURE_API;
    return;
  }
  startButton.disabled = true;
  try {
    const captured = await devices.getDisplayMedia(captureOptions(quality));
    const video = captured.getVideoTracks()[0];
    if (!video) {
      captured.getTracks().forEach((t) => t.stop());
      messageEl.textContent = 'No picture was shared. Click Start sharing and choose Entire screen.';
      return;
    }
    // MilkDrop is all motion: keep the frame rate and let detail give, not the other way round.
    video.contentHint = 'motion';
    // The browser's own "Stop sharing" bar ends the track.
    video.addEventListener('ended', () => {
      if (stream === captured) stopSharing();
    });
    stream = captured;
    noAudioEl.hidden = captured.getAudioTracks().length > 0;
    sender.setStream(captured);
    void keepAwake();
  } catch (err) {
    messageEl.textContent = captureErrorMessage(err);
  } finally {
    startButton.disabled = false;
    showButtons();
  }
}

function stopSharing(): void {
  const old = stream;
  stream = null;
  sender.setStream(null);
  old?.getTracks().forEach((t) => t.stop());
  noAudioEl.hidden = true;
  void releaseWakeLock();
  showButtons();
}

function showButtons(): void {
  startButton.hidden = stream !== null;
  stopButton.hidden = stream === null;
}

startButton.addEventListener('click', () => void startSharing());
stopButton.addEventListener('click', stopSharing);

// ---- Music folder mode ----

const folderInput = byId<HTMLInputElement>('music-folder');
const nowPlaying = byId('now-playing');
const trackList = byId('track-list');
const musicToggle = byId<HTMLButtonElement>('music-toggle');
const musicPrev = byId<HTMLButtonElement>('music-prev');
const musicNext = byId<HTMLButtonElement>('music-next');
let listedTracks: MusicState['tracks'] | null = null;

function showMusic(s: MusicState): void {
  if (s.tracks !== listedTracks) {
    // A new folder: rebuild the list (once, not on every play/pause).
    listedTracks = s.tracks;
    trackList.replaceChildren(
      ...s.tracks.map((t, i) => {
        const li = document.createElement('li');
        li.textContent = t.title;
        if (t.folder) {
          const small = document.createElement('small');
          small.textContent = t.folder;
          li.append(small);
        }
        li.addEventListener('click', () => music.jump(i));
        return li;
      }),
    );
  }
  [...trackList.children].forEach((li, i) => li.setAttribute('aria-current', String(i === s.current)));
  const track = s.tracks[s.current];
  const none = s.tracks.length === 0;
  musicToggle.disabled = musicPrev.disabled = musicNext.disabled = none;
  musicToggle.textContent = s.wantPlaying ? 'Pause' : 'Play';
  nowPlaying.textContent = none
    ? ''
    : s.playing
      ? `♪ ${track?.title ?? ''}`
      : s.wantPlaying
        ? `${track?.title ?? ''} · waiting for the headset`
        : `${track?.title ?? ''} · paused`;
  if (mode === 'music') {
    messageEl.textContent = s.message;
    sender.setInfo(track ? { track: track.title, playing: s.playing } : null);
  }
}

music.onChange(showMusic);
folderInput.addEventListener('change', () => {
  music.setFolder(Array.from(folderInput.files ?? []));
  if (mode === 'music') sender.setStream(music.stream);
});
musicToggle.addEventListener('click', () => music.toggle());
musicPrev.addEventListener('click', () => music.prev());
musicNext.addEventListener('click', () => music.next());
byId<HTMLInputElement>('music-shuffle').addEventListener('change', (e) => music.setShuffle((e.target as HTMLInputElement).checked));
byId<HTMLInputElement>('music-local').addEventListener('change', (e) => music.setPlayLocally((e.target as HTMLInputElement).checked));
// The headset's wrist menu.
sender.onControl((action) => {
  if (mode !== 'music') return;
  if (action === 'next') music.next();
  else if (action === 'prev') music.prev();
  else music.toggle();
});

function setMode(next: Mode): void {
  mode = next;
  writeItem(storage, MODE_KEY, mode);
  for (const input of document.querySelectorAll<HTMLInputElement>('input[name="mode"]')) input.checked = input.value === mode;
  byId('screen-steps').hidden = byId('screen-mode').hidden = mode !== 'screen';
  byId('music-steps').hidden = byId('music-mode').hidden = mode !== 'music';
  messageEl.textContent = '';
  if (mode === 'music') {
    if (stream) stopSharing(); // one thing at a time
    sender.setStream(music.stream);
  } else {
    sender.setInfo(null);
    sender.setStream(stream);
  }
  showStatus(sender.status);
  showMusic(music.state);
}
for (const input of document.querySelectorAll<HTMLInputElement>('input[name="mode"]')) {
  input.addEventListener('change', () => input.checked && setMode(input.value === 'music' ? 'music' : 'screen'));
}

// ---- Quality ----

function setUpQuality(): void {
  for (const input of document.querySelectorAll<HTMLInputElement>('input[name="height"], input[name="fps"]')) {
    const current = input.name === 'height' ? quality.height : quality.fps;
    input.checked = Number(input.value) === current;
    input.addEventListener('change', () => {
      const value = Number(input.value);
      quality =
        input.name === 'height' ? { ...quality, height: value === 720 ? 720 : 1080 } : { ...quality, fps: value === 30 ? 30 : 60 };
      writeItem(storage, QUALITY_KEY, JSON.stringify(quality));
      // Takes effect at once while sharing, no need to share again.
      const video = stream?.getVideoTracks()[0];
      video?.applyConstraints(videoConstraints(quality)).catch((err) => console.warn("Couldn't change the quality", err));
    });
  }
}

// ---- Keep the PC awake while sharing ----

async function keepAwake(): Promise<void> {
  if (!stream || wakeLock || !('wakeLock' in navigator)) return;
  try {
    const lock = await navigator.wakeLock.request('screen');
    lock.addEventListener('release', () => {
      if (wakeLock === lock) wakeLock = null;
    });
    wakeLock = lock;
  } catch (err) {
    // Not allowed while the page is hidden, or not supported: the PC's own power settings apply.
    console.warn('No screen wake lock', err);
  }
}

async function releaseWakeLock(): Promise<void> {
  const lock = wakeLock;
  wakeLock = null;
  await lock?.release().catch(() => undefined);
}

// The browser drops the lock whenever the page is hidden; take it again on return.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') void keepAwake();
});

function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`sender: missing #${id}`);
  return el as T;
}

showCode();
setUpQuality();
showButtons();
setMode(mode);
sender.start();
