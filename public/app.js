// Interface for photo and camera measurement. All measurement logic lives in measure.js.
import { measure, assessFrame, CONFIG } from './measure.js?v=two-modes-v1';
import { CARD_HELP, CARD_TRACK_MAX_AGE_MS, canCaptureCard, enableContinuousFocus, measureCardRing, trackCardFrame } from './card-camera.js?v=endpoint-camera-v6';
import { sizeFor, tableRows, TABLE } from './sizing.js';

const MAX_SIDE = 4096; // photos larger than this are downscaled before measuring
const $ = (s) => document.querySelector(s);
const out = $('#result'), engineMsg = $('#engine'), fileInput = $('#file'), pick = $('#pick');
const fmt = (v, d = 1) => v.toFixed(d);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ---------- engine ----------
let engineRequest;
function loadEngine() {
  if (engineRequest) return engineRequest;
  engineMsg.textContent = 'Loading the photo tools…';
  let script;
  engineRequest = new Promise((resolve, reject) => {
    script = document.createElement('script');
    script.src = 'vendor/opencv.js';
    script.async = true;
    const timer = setTimeout(() => reject(new Error('The photo tools took too long to load. Try again.')), 30000);
    script.onload = async () => {
      try {
        let cv = window.cv;
        if (cv && typeof cv.then === 'function') cv = await cv;
        if (!cv) throw new Error('The photo tools couldn’t start. Try again.');
        if (!cv.Mat) await new Promise((done) => { cv.onRuntimeInitialized = done; });
        clearTimeout(timer);
        resolve(cv);
      } catch (error) { clearTimeout(timer); reject(error); }
    };
    script.onerror = () => {
      clearTimeout(timer);
      reject(new Error('The photo tools couldn’t load. Check your connection and try again.'));
    };
    document.head.appendChild(script);
  }).then((cv) => {
    engineMsg.textContent = 'Your photo stays on this device.';
    engineMsg.classList.remove('fail');
    return cv;
  }, (error) => {
    script?.remove();
    engineRequest = undefined;
    engineMsg.textContent = error.message;
    engineMsg.classList.add('fail');
    throw error;
  });
  return engineRequest;
}

// ---------- paper size ----------
// Put the sheet for the visitor's likely paper size first. Both stay available.
try {
  const region = new Intl.Locale(navigator.language).maximize().region;
  if (['US', 'CA', 'MX', 'PH'].includes(region)) {
    const row = $('#sheets');
    row.prepend(row.querySelector('[data-paper="letter"]'), ' ');
  }
} catch { /* keep the default order */ }

// ---------- print scale of the sheet ----------
// Optional, one-off: the ruler reading of the sheet's 100 mm check line. It describes the
// printed sheet, not the photo or the ring, and is only needed when the sheet was resized.
const lineInput = $('#lineMm'), lineMsg = $('#lineMsg');
let printScale = 1;
let printScaleValid = true;
function setLine(v, save) {
  const n = parseFloat(v);
  const badInput = lineInput.validity.badInput;
  printScaleValid = !badInput && (v === '' || (Number.isFinite(n) && n >= 70 && n <= 130));
  if (!badInput && v === '') { printScale = 1; lineMsg.textContent = ''; lineMsg.className = 'fine'; }
  else if (!printScaleValid) { lineMsg.textContent = 'Enter a length between 70 and 130 mm. Outside that the sheet must be reprinted.'; lineMsg.className = 'fine fail'; }
  else {
    printScale = n / 100;
    const pct = Math.abs(n - 100);
    lineMsg.textContent = pct < 0.05 ? 'Sheet is at 100%. No adjustment.' : `Sheet is ${fmt(pct)}% too ${n > 100 ? 'large' : 'small'}. Results are adjusted for it.`;
    lineMsg.className = pct < 0.05 ? 'fine' : 'fine adjusted';
  }
  if (save) { try { !printScaleValid || printScale === 1 ? localStorage.removeItem('ringSizer.lineMm') : localStorage.setItem('ringSizer.lineMm', String(n)); } catch { /* storage unavailable */ } }
}
lineInput.addEventListener('input', () => setLine(lineInput.value.trim(), true));
try {
  const saved = localStorage.getItem('ringSizer.lineMm');
  if (saved) { lineInput.value = saved; setLine(saved, false); if (!printScaleValid || printScale !== 1) $('#printFix').open = true; }
} catch { /* storage unavailable */ }

// ---------- sizing table ----------
const tbody = $('#sizeTable tbody');
tbody.innerHTML = tableRows().map((r) =>
  `<tr data-iso="${r.iso}"><td>${r.iso}</td><td>${fmt(r.diameterMm, 2)}</td><td>${fmt(r.lowMm, 2)} – ${fmt(r.highMm, 2)}</td><td>${r.us}</td></tr>`).join('');

// ---------- input ----------
let current = null;
let photoEpoch = 0;
function beginPhoto() {
  stopLive();
  current = null;
  window.__lastResult = null;
  return ++photoEpoch;
}
function printScaleError() {
  showStart();
  $('#printFix').open = true;
  lineInput.focus();
  lineMsg.textContent = 'Correct the check line (70–130 mm), or clear it if you printed and verified it at 100%.';
  lineMsg.className = 'fine fail';
}

fileInput.addEventListener('change', () => { const f = fileInput.files[0]; if (f) handleBlob(f, f.name); fileInput.value = ''; });
document.querySelectorAll('[data-sample]').forEach((b) => b.addEventListener('click', async () => {
  if (b.hasAttribute('data-sample-entry')) document.dispatchEvent(new Event('ring-open-photo'));
  const job = beginPhoto();
  showBusy('Fetching sample photo…');
  try {
    const res = await fetch(b.dataset.sample);
    if (!res.ok) throw new Error('Sample photo could not be loaded.');
    await handleBlob(await res.blob(), `${b.textContent.trim()} (synthetic sample)`, true, null, job);
  } catch (e) { if (job === photoEpoch) showError(e.message); }
}));

async function decode(blob) {
  let src;
  try { src = await createImageBitmap(blob, { imageOrientation: 'from-image' }); }
  catch {
    const url = URL.createObjectURL(blob);
    try {
      src = await new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('This file is not a photo the browser can read. Use a JPEG or PNG.'));
        img.src = url;
      });
    } finally { URL.revokeObjectURL(url); }
  }
  const sw = src.width || src.naturalWidth, sh = src.height || src.naturalHeight;
  const k = Math.min(1, MAX_SIDE / Math.max(sw, sh));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(sw * k); canvas.height = Math.round(sh * k);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(src, 0, 0, canvas.width, canvas.height);
  if (src.close) src.close();
  return { canvas, imageData: ctx.getImageData(0, 0, canvas.width, canvas.height) };
}

async function handleBlob(blob, name, isSample = false, fromLive = null, job = beginPhoto()) {
  if (job !== photoEpoch) return;
  if (!isSample && fromLive?.reference !== 'card' && !printScaleValid) { printScaleError(); return; }
  const scale = isSample ? 1 : printScale;
  showBusy('Measuring…');
  try {
    const t0 = performance.now();
    const { canvas, imageData } = await decode(blob);
    if (job !== photoEpoch) return;
    current = { canvas, imageData, decodeMs: performance.now() - t0, name, isSample, fromLive, scale };
    await run(undefined, job, current);
  } catch (e) { if (job === photoEpoch) showError(e.message || String(e)); }
}

async function run(select, job, measurement) {
  const cv = await loadEngine();
  await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0))); // let the spinner paint
  if (job !== photoEpoch || measurement !== current) return;
  const t0 = performance.now();
  // Sample photos are rendered at nominal size, so the sheet correction does not apply to them.
  const res = current.fromLive?.reference === 'card' ? measureCardRing(cv, current.imageData, { confirmedStandardCard: true }) : measure(cv, current.imageData, {
    select, printScale: current.scale,
    sensorTiltDeg: current.fromLive && current.fromLive.sensorTiltDeg !== null ? current.fromLive.sensorTiltDeg : undefined,
  });
  current.measureMs = performance.now() - t0;
  render(res);
}

// ---------- live camera check (optional) ----------
// A preview that says "move back", "level the phone" or "good" BEFORE the photo is taken,
// and takes the photo by itself once the position has been good for about a second.
// It is guidance only: the photo still goes through measure() and every check. The upload
// button works without it, and on browsers without camera access this button stays hidden.
// minPhotoPxPerMm: the photo the live check can take is often small, so "too far" is judged by how
// many pixels the ring will get, not by distance alone.
const LIVE = { minCm: 16, maxCm: 38, minPhotoPxPerMm: 6.5, maxTiltDeg: 9, maxRingOff: 0.12, everyMs: 220, maxSide: 960, greenAfter: 2, shootAfter: 5 };
const liveEl = $('#live'), liveVideo = $('#liveVideo'), liveMsg = $('#liveMsg'), liveInfo = $('#liveInfo');
const liveCardBtn = $('#liveCardBtn'), cardConfirm = $('#card-confirm'), cardEdges = $('#liveCardEdges'), cardQuad = $('#liveCardQuad'), cardRing = $('#liveCardRing');
let liveReference = 'printed', cardTrack = null, cardExpiry = null, lastCardFrame = null;
function clearCardTracking() {
  cardTrack = null;
  clearTimeout(cardExpiry);
  cardQuad.setAttribute('points', ''); cardRing.setAttribute('points', '');
  cardEdges.setAttribute('data-tracking', 'unconfirmed');
}
function loseCardTracking() {
  clearCardTracking();
  liveShotBtn.disabled = true; liveShotBtn.classList.remove('ready'); liveEl.classList.remove('good');
}
liveVideo.addEventListener('resize', () => {
  if (liveReference !== 'card' || !liveStream) return;
  lastCardFrame = null; loseCardTracking();
  liveMsg.textContent = 'Rechecking the camera view…'; liveMsg.className = 'live-msg wait'; liveInfo.textContent = '';
});

const liveBtn = $('#liveBtn'), liveShotBtn = $('#liveShot'), liveLevel = $('#liveLevel'), liveDot = $('#liveDot');
let liveStream = null, liveTimer = null, liveGood = 0, liveTaking = false, cameraEpoch = 0;
const stopTracks = (stream) => stream?.getTracks().forEach((track) => track.stop());
const liveCanvas = document.createElement('canvas');

// The phone's own orientation sensor, where there is one: a bubble level. Lying flat with
// the screen up, beta (front-back) and gamma (left-right) are both zero.
let orient = null;
function onOrient(e) {
  if (e.beta === null || e.gamma === null) return;
  orient = { beta: e.beta, gamma: e.gamma, t: performance.now() };
  // like a real bubble, the dot drifts towards whichever edge of the phone is higher
  let x = -e.gamma, y = -e.beta;
  const turn = (screen.orientation && screen.orientation.angle) || 0;
  if (turn === 90) [x, y] = [-y, x]; else if (turn === 270) [x, y] = [y, -x]; else if (turn === 180) [x, y] = [-x, -y];
  const k = 32 / 15, lim = (v) => Math.max(-32, Math.min(32, v * k)); // ring radius reached at 15 degrees
  liveDot.style.transform = `translate(${lim(x)}px, ${lim(y)}px)`;
  liveLevel.hidden = false;
  liveLevel.classList.toggle('level', Math.hypot(e.beta, e.gamma) <= CONFIG.sensorLevelDeg);
}
const sensorTilt = () => (orient && performance.now() - orient.t < 1500 ? Math.hypot(orient.beta, orient.gamma) : null);

// What to tell the user for one assessed frame. Most important problem first.
function liveAdvice(a, previewScale) {
  const sensor = sensorTilt();
  if (!a.marker) return { state: 'bad', text: 'Point the camera at the sheet: marker not found', info: sensor === null ? '' : `phone tilt ${fmt(sensor, 0)}°` };
  const cm = a.cameraHeightMm / 10;
  // the phone's sensor is far steadier than an angle worked out from one small marker
  const tilt = sensor === null ? a.tiltDeg : sensor, tiltMax = sensor === null ? LIVE.maxTiltDeg : CONFIG.sensorLevelDeg;
  const info = `distance ≈ ${fmt(cm, 0)} cm · tilt ≈ ${fmt(tilt, 0)}°`;
  if (cm < LIVE.minCm) return { state: 'bad', text: 'Too close: move the phone back', info };
  if (cm > LIVE.maxCm || a.pxPerMm / previewScale < LIVE.minPhotoPxPerMm) return { state: 'bad', text: 'Too far: move the phone closer', info };
  if (tilt > tiltMax) return { state: 'bad', text: sensor === null ? 'Level the phone: hold it flat above the sheet' : 'Level the phone: bring the dot into the circle', info };
  if (a.ringOffCentre > LIVE.maxRingOff) return { state: 'bad', text: 'Put the ring inside the dashed circle', info };
  return { state: 'good', text: 'Good. Hold still…', info };
}

async function liveTick(session) {
  if (session !== cameraEpoch || !liveStream || liveTaking) return;
  try {
    const cv = await loadEngine();
    if (session !== cameraEpoch || !liveStream || liveTaking) return;
    const vw = liveVideo.videoWidth, vh = liveVideo.videoHeight;
    if (vw && vh) {
      const frameTime = liveVideo.currentTime, frameKey = `${vw}x${vh}`;
      if (liveReference === 'card' && lastCardFrame?.key === frameKey && lastCardFrame.time === frameTime) {
        liveTimer = setTimeout(() => liveTick(session), 235);
        return;
      }
      const k = Math.min(1, (liveReference === 'card' ? 1200 : LIVE.maxSide) / Math.max(vw, vh));
      liveCanvas.width = Math.round(vw * k); liveCanvas.height = Math.round(vh * k);
      const ctx = liveCanvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(liveVideo, 0, 0, liveCanvas.width, liveCanvas.height);
      const image = ctx.getImageData(0, 0, liveCanvas.width, liveCanvas.height);
      if (liveReference === 'card') {
        const now = performance.now();
        lastCardFrame = {key:frameKey,time:frameTime};
        const a = measureCardRing(cv, image, { confirmedStandardCard: true, preview: true });
        cardTrack = trackCardFrame(cardTrack,{...a,overlay:Object.fromEntries(Object.entries(a.overlay).map(([key,list]) =>
          [key,list.map(([x,y]) => [x*vw/image.width,y*vh/image.height])]))},{width:vw,height:vh,time:now,frameTime});
        // Analyze a downscaled frame, but map the overlay back to the exact
        // uncropped video rectangle that object-fit:contain displays.
        const points = list => list.map(p => p.join(',')).join(' ');
        cardEdges.setAttribute('viewBox', `0 0 ${vw} ${vh}`);
        cardEdges.setAttribute('data-tracking', cardTrack.state);
        cardQuad.setAttribute('points', points(cardTrack.cardDraw));
        cardRing.setAttribute('points', points(cardTrack.ringDraw));
        const ready = canCaptureCard(cardTrack,performance.now()), valid = a.status === 'preview';
        const label = cardTrack.state === 'both' ? 'Card and ring found.' :
          cardTrack.state === 'card-only' ? 'Card found. Ring not confirmed.' :
          cardTrack.state === 'card-hint' ? 'Possible card found. Its edges aren’t clear enough yet.' : 'Card and ring not confirmed.';
        liveMsg.textContent = ready ? 'Card and ring ready. Take photo.' :
          valid ? 'Both found. Hold still…' : CARD_HELP[a.reasons[0].code];
        liveMsg.className = `live-msg ${ready ? 'good' : cardTrack.state !== 'unconfirmed' ? 'wait' : ''}`;
        liveInfo.textContent = ready || valid ? 'The photo is checked again before showing a size.' : label;
        liveEl.classList.toggle('good', ready);
        liveShotBtn.classList.toggle('ready', ready);
        liveShotBtn.disabled = !ready;
        const observed = cardTrack;
        clearTimeout(cardExpiry);
        cardExpiry = setTimeout(() => {
          if (session !== cameraEpoch || liveTaking || cardTrack !== observed) return;
          loseCardTracking();
          liveMsg.textContent = 'Waiting for a fresh camera view…'; liveMsg.className = 'live-msg wait'; liveInfo.textContent = '';
        }, Math.max(0,CARD_TRACK_MAX_AGE_MS-(performance.now()-now)));
        liveTimer = setTimeout(() => liveTick(session), 235);
        return;
      }
      const advice = liveAdvice(assessFrame(cv, image, { printScale }), k);
      // a few good frames in a row before turning green, so it does not flicker
      liveGood = advice.state === 'good' ? liveGood + 1 : 0;
      const good = liveGood >= LIVE.greenAfter;
      const left = Math.max(1, LIVE.shootAfter - liveGood);
      liveMsg.textContent = advice.state !== 'good' ? advice.text : good ? `Good. Hold still: taking the photo${'.'.repeat(4 - Math.min(3, left))}` : 'Almost: hold steady';
      liveMsg.className = `live-msg ${good ? 'good' : advice.state === 'good' ? 'wait' : ''}`;
      liveInfo.textContent = advice.info;
      liveEl.classList.toggle('good', good);
      liveShotBtn.classList.toggle('ready', good);
      if (liveGood >= LIVE.shootAfter) { liveShot(); return; } // position held for about a second: take it
    }
  } catch (e) { if (session !== cameraEpoch) return; if (liveReference === 'card') loseCardTracking(); liveMsg.textContent = liveReference === 'card' ? 'Card camera could not assess the frame. Cancel and try again.' : 'Live check stopped working. Cancel and use "Upload a photo".'; liveMsg.className = 'live-msg'; return; }
  if (session === cameraEpoch && liveStream && !liveTaking) liveTimer = setTimeout(() => liveTick(session), liveReference === 'card' ? 235 : LIVE.everyMs);
}

async function startLive(reference = 'printed') {
  if (reference !== 'card' && !printScaleValid) { printScaleError(); return; }
  stopLive();
  photoEpoch++; // a new camera session supersedes pending photo work
  const session = cameraEpoch;
  liveReference = reference; clearCardTracking();
  cardEdges.toggleAttribute('hidden', reference !== 'card');
  cardQuad.setAttribute('points', ''); cardRing.setAttribute('points', '');
  liveEl.classList.toggle('card-mode', reference === 'card');
  liveShotBtn.disabled = true;
  liveEl.hidden = false; liveEl.classList.remove('good'); liveGood = 0; liveTaking = false; orient = null; liveLevel.hidden = true;
  liveMsg.textContent = 'Starting the camera…'; liveMsg.className = 'live-msg wait'; liveInfo.textContent = '';
  // Level sensor: some browsers ask for permission, and only from a tap like this one.
  try {
    if (reference !== 'card' && window.DeviceOrientationEvent && typeof DeviceOrientationEvent.requestPermission === 'function') await DeviceOrientationEvent.requestPermission();
  } catch { /* no sensor: the angle estimated from the marker is used instead */ }
  if (session !== cameraEpoch) return;
  if (reference !== 'card') window.addEventListener('deviceorientation', onOrient);
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: reference === 'card' ? { exact: 'environment' } : { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 } } });
    if (session !== cameraEpoch) { stopTracks(stream); return; }
    liveStream = stream;
    liveVideo.srcObject = stream;
    await liveVideo.play();
    if (session !== cameraEpoch) return;
    liveShotBtn.disabled = reference === 'card';
    // Let supported rear cameras continuously refocus without blocking preview
    // or changing lenses, zoom, crop or manually forcing focal distance.
    if (reference === 'card') void enableContinuousFocus(stream.getVideoTracks()[0]);
    else { try { await stream.getVideoTracks()[0].applyConstraints({ advanced: [{ focusMode: 'continuous' }] }); } catch { /* default behavior */ } }
    if (session === cameraEpoch) liveTick(session);
  } catch (e) {
    if (session !== cameraEpoch) return;
    window.removeEventListener('deviceorientation', onOrient);
    stopTracks(liveStream);
    liveStream = null;
    liveVideo.srcObject = null;
    liveMsg.textContent = reference === 'card' ? 'A rear camera could not be opened. Check camera permission or use Measure on screen.' : 'The camera could not be opened. Cancel and use "Upload a photo".'; liveMsg.className = 'live-msg';
  }
}

function stopLive() {
  cameraEpoch++;
  liveShotBtn.disabled = true;
  clearTimeout(liveTimer);
  window.removeEventListener('deviceorientation', onOrient);
  stopTracks(liveStream);
  liveStream = null; liveVideo.srcObject = null; liveEl.hidden = true; liveEl.classList.remove('good', 'card-mode');
  lastCardFrame = null; clearCardTracking(); cardEdges.toggleAttribute('hidden', true);
}

async function liveShot() {
  if (!liveStream || liveTaking) return;
  if (liveReference === 'card' && (liveVideo.paused || !canCaptureCard(cardTrack,performance.now()) ||
      cardTrack.frameKey !== `${liveVideo.videoWidth}x${liveVideo.videoHeight}` || liveStream.getVideoTracks()[0]?.muted)) return;
  const session = cameraEpoch;
  liveTaking = true;
  liveShotBtn.disabled = true;
  clearTimeout(liveTimer);
  const levelAtShot = sensorTilt(), reference = liveReference;
  liveMsg.textContent = 'Taking the photo…'; liveMsg.className = `live-msg ${liveEl.classList.contains('good') ? 'good' : 'wait'}`;
  let blob = null;
  // Full-resolution still where the browser offers it; otherwise the preview frame at its own size.
  if ('ImageCapture' in window) {
    let cap;
    try {
      cap = new ImageCapture(liveStream.getVideoTracks()[0]);
      const pc = await cap.getPhotoCapabilities();
      if (session !== cameraEpoch) return;
      blob = await cap.takePhoto({ imageWidth: pc.imageWidth.max, imageHeight: pc.imageHeight.max });
    } catch { blob = null; }
    if (session !== cameraEpoch) return;
    if (!blob && cap) { try { blob = await cap.takePhoto(); } catch { blob = null; } }
  }
  if (session !== cameraEpoch) return;
  if (!blob && liveVideo.videoWidth && liveVideo.videoHeight) {
    const c = document.createElement('canvas');
    c.width = liveVideo.videoWidth; c.height = liveVideo.videoHeight;
    try {
      c.getContext('2d').drawImage(liveVideo, 0, 0);
      blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.95));
    } catch { blob = null; }
  }
  if (session !== cameraEpoch) return;
  stopLive();
  if (blob) handleBlob(blob, 'Photo from live check', false, { sensorTiltDeg: levelAtShot, reference }); else showError(reference === 'card' ? 'The photo could not be taken. Try the card camera again or use Measure on screen.' : 'The photo could not be taken. Use "Upload a photo".');
}

if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
  liveBtn.hidden = false;
  liveBtn.addEventListener('click', () => startLive());
  $('#card-camera').hidden = false;
  liveCardBtn.addEventListener('click', () => cardConfirm.showModal());
  $('#card-start').addEventListener('click', () => { cardConfirm.close(); startLive('card'); });
  $('#liveCancel').addEventListener('click', stopLive);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !liveEl.hidden) stopLive(); });
  window.addEventListener('pagehide', stopLive);
  liveShotBtn.addEventListener('click', liveShot);
}

// ---------- output ----------
// The result takes the place of the instructions, so it is visible without scrolling.
// One tap from any result to the next photo: upload, live check, or back to the start screen.
const HAS_CAMERA = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
const BAR = `<div class="res-bar"><button class="btn primary" type="button" data-pick>Choose another photo</button>${HAS_CAMERA ? '<button class="btn ghost" type="button" data-live>Live check (printed marker)</button>' : '' }<button class="btn ghost" type="button" data-back>Back to photo setup</button></div>`;
function showResult(html) {
  out.innerHTML = html;
  out.hidden = false;
  document.body.classList.add('has-result');
  out.focus({preventScroll:true});
  out.scrollIntoView({block:'start'});
}
function showStart() {
  beginPhoto();
  document.body.classList.remove('has-result');
  out.hidden = true;
  out.innerHTML = '';
  $('#photo-title').focus({preventScroll:true});
  $('#start').scrollIntoView({block:'start'});
}
document.addEventListener('ring-method-switch', () => {
  beginPhoto();
  document.body.classList.remove('has-result');
  out.hidden = true;
  out.replaceChildren();
});
out.addEventListener('click', (ev) => {
  if (ev.target.closest('[data-back]')) showStart();
  else if (ev.target.closest('[data-live]')) startLive();
  else if (ev.target.closest('[data-pick]')) fileInput.click();
});
function showBusy(msg) {
  showResult(`<div class="busy"><div class="spin"></div><p style="margin:0">${esc(msg)}</p><button class="btn ghost small" type="button" data-back>Cancel</button></div>`);
}
function showError(msg) {
  showResult(`${BAR}<div class="verdict retake"><div class="ico">!</div><div><h3>Something went wrong</h3><p>${esc(msg)}</p></div></div>`);
}

function drawOverlay(canvas, res, view) {
  // view: {x, y, w, h} region of the source photo shown on this canvas
  const src = current.canvas, ctx = canvas.getContext('2d');
  const s = canvas.width / view.w;
  ctx.drawImage(src, view.x, view.y, view.w, view.h, 0, 0, canvas.width, canvas.height);
  const P = (p) => [(p[0] - view.x) * s, (p[1] - view.y) * s];
  const path = (pts, close = true) => { ctx.beginPath(); pts.forEach((p, i) => { const [x, y] = P(p); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }); if (close) ctx.closePath(); };
  const lw = Math.max(2, canvas.width / 320);
  const label = (text, p, color) => {
    const [x, y] = P(p);
    ctx.font = `600 ${Math.max(13, canvas.width / 42)}px system-ui, sans-serif`;
    const w = ctx.measureText(text).width + 10, h = Math.max(13, canvas.width / 42) + 8;
    const bx = Math.min(Math.max(2, x - w / 2), canvas.width - w - 2), by = Math.min(Math.max(2, y), canvas.height - h - 2);
    ctx.fillStyle = color; ctx.fillRect(bx, by, w, h);
    ctx.fillStyle = '#fff'; ctx.textBaseline = 'middle'; ctx.fillText(text, bx + 5, by + h / 2 + 1);
  };
  const o = res.overlay;
  if (o.marker) {
    path(o.marker); ctx.lineWidth = lw; ctx.strokeStyle = '#00b386'; ctx.stroke();
    if (!view.close) { const low = o.marker.reduce((a, b) => (b[1] > a[1] ? b : a)); const cx = o.marker.reduce((s2, p) => s2 + p[0], 0) / 4; label('20 mm scale', [cx, low[1] + 6 / s], '#007a5c'); }
  }
  if (o.card && !view.close) { path(o.card); ctx.lineWidth = lw; ctx.strokeStyle = '#00b386'; ctx.stroke(); }
  if (o.inner) {
    path(o.inner); ctx.lineWidth = view.close ? Math.max(1.5, lw * 0.6) : lw; ctx.strokeStyle = '#e6007a'; ctx.stroke();
    if (o.diameterLine) {
      path(o.diameterLine, false); ctx.setLineDash([lw * 3, lw * 2]); ctx.lineWidth = Math.max(1.5, lw * 0.6); ctx.stroke(); ctx.setLineDash([]);
      // A retake can still carry a fitted circle (shown so the user sees what was found), but no diameter.
      if (!view.close && res.status === 'ok') { const top = o.inner.reduce((a, b) => (b[1] < a[1] ? b : a)); label(`${fmt(res.diameterMm, 2)} mm`, [top[0], top[1] - (Math.max(13, canvas.width / 42) + 14) / s], '#b3005f'); }
    }
  }
  (o.candidates || []).forEach((c, i) => {
    path(c); ctx.lineWidth = lw; ctx.strokeStyle = '#e08a00'; ctx.stroke();
    const cx = c.reduce((a, p) => a + p[0], 0) / c.length, cy = c.reduce((a, p) => a + p[1], 0) / c.length;
    if (res.status === 'choose') label(`Ring ${i + 1}`, [cx, cy - 10 / s], '#8a5a00');
  });
}

function viewsHtml(res) {
  const hasInner = !!res.overlay.inner;
  return `<div class="views">
    <figure><canvas id="ovMain"></canvas><figcaption>Your photo with what was detected</figcaption></figure>
    ${hasInner ? '<figure><canvas id="ovClose"></canvas><figcaption>Close-up: the pink line should sit on the ring\'s inner edge</figcaption></figure>' : ''}
  </div>
  <p class="legend"><span><i style="background:#00b386"></i>scale reference (${res.reference === 'card' ? 'bank-size card' : '20 mm marker'})</span>${hasInner ? `<span><i style="background:#e6007a"></i>${res.status === 'ok' ? 'detected inner boundary and diameter' : 'best circle found (not accepted)'}</span>` : ''}${res.overlay.candidates ? '<span><i style="background:#e08a00"></i>ring candidates</span>' : ''}</p>`;
}

function paintViews(res) {
  const W = current.canvas.width, H = current.canvas.height;
  const main = $('#ovMain');
  if (main) {
    main.width = Math.min(1400, W); main.height = Math.round(main.width * H / W);
    drawOverlay(main, res, { x: 0, y: 0, w: W, h: H });
    if (res.status === 'choose') {
      main.style.cursor = 'pointer';
      main.addEventListener('click', (ev) => {
        const r = main.getBoundingClientRect();
        const x = (ev.clientX - r.left) / r.width * W, y = (ev.clientY - r.top) / r.height * H;
        let best = 0, bd = Infinity;
        res.overlay.candidates.forEach((c, i) => {
          const cx = c.reduce((a, p) => a + p[0], 0) / c.length, cy = c.reduce((a, p) => a + p[1], 0) / c.length;
          const d = Math.hypot(cx - x, cy - y); if (d < bd) { bd = d; best = i; }
        });
        choose(best);
      });
    }
  }
  const close = $('#ovClose');
  if (close && res.overlay.inner) {
    const xs = res.overlay.inner.map((p) => p[0]), ys = res.overlay.inner.map((p) => p[1]);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    const side = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) * 1.7;
    close.width = close.height = 720;
    drawOverlay(close, res, { x: cx - side / 2, y: cy - side / 2, w: side, h: side, close: true });
  }
}

function choose(i) {
  if (!current) return;
  const job = ++photoEpoch;
  window.__lastResult = null;
  showBusy(`Measuring ring ${i + 1}…`);
  run(i, job, current).catch((e) => { if (job === photoEpoch) showError(e.message || String(e)); });
}

function checksHtml(res) {
  const c = res.checks, rows = [];
  const row = (name, value, state) => rows.push(`<tr><td>${name}</td><td>${value}</td><td class="${state}">${state === 'pass' ? 'OK' : state === 'warn' ? 'Marginal' : 'Failed'}</td></tr>`);
  if (c.markerScore === undefined) { row('Scale marker (20 mm)', 'not found', 'fail'); }
  else {
    row('Scale marker (20 mm)', `match ${fmt(c.markerScore * 100, 0)}%`, 'pass');
    row(`Photo scale (min ${CONFIG.minPxPerMm} px/mm)`, `${fmt(c.pxPerMm)} px/mm`, c.pxPerMm >= CONFIG.minPxPerMm ? 'pass' : 'fail');
    if (c.cameraHeightMm !== undefined) row(`Camera distance (min ${CONFIG.minCameraHeightMm / 10} cm, estimated)`, `≈ ${fmt(c.cameraHeightMm / 10, 0)} cm`, c.cameraHeightMm < CONFIG.minCameraHeightMm ? 'fail' : c.cameraHeightMm < CONFIG.minCameraHeightWarnMm ? 'warn' : 'pass');
    row(`Sharpness: edge blur (max ${CONFIG.blurRejectMm} mm)`, `${fmt(c.blurMm, 2)} mm`, c.blurMm > CONFIG.blurRejectMm ? 'fail' : c.blurMm > CONFIG.blurWarnMm ? 'warn' : 'pass');
    const steep = c.tiltDeg > CONFIG.tiltRejectDeg || c.foreshorteningDeg > CONFIG.foreshorteningRejectDeg;
    const level = c.sensorTiltDeg !== undefined && c.sensorTiltDeg <= CONFIG.sensorLevelDeg; // phone's own sensor said level
    if (level && !(c.foreshorteningDeg > CONFIG.foreshorteningRejectDeg)) row('Camera angle from overhead (phone level sensor)', `${fmt(c.sensorTiltDeg, 0)}° · marker ≈ ${fmt(c.tiltDeg, 0)}°`, 'pass');
    else row(`Camera angle from overhead (max ${CONFIG.tiltRejectDeg}°)`, `≈ ${fmt(Math.max(c.tiltDeg, steep ? c.foreshorteningDeg : 0), 0)}°`, steep ? 'fail' : c.tiltDeg > CONFIG.tiltWarnDeg ? 'warn' : 'pass');
  }
  if (c.inlierFrac !== undefined) {
    const need = c.inlierMin ?? CONFIG.minInlierFrac;
    const bad = c.inlierFrac < need || c.arcGapDeg > CONFIG.maxArcGapDeg;
    row(`Inner edge agreeing with one circle (min ${fmt(need * 100, 0)}%)`, `${fmt(c.inlierFrac * 100, 0)}%`, bad ? 'fail' : c.inlierFrac < 0.85 ? 'warn' : 'pass');
    row(`Ring to marker distance (max ${CONFIG.ringFarMm} mm)`, `${fmt(c.ringToMarkerMm, 0)} mm`, c.ringToMarkerMm > CONFIG.ringFarMm ? 'fail' : 'pass');
  }
  const flagged = rows.filter((r) => !r.includes('class="pass"')).length;
  const summary = flagged ? `Photo checks: ${flagged} of ${rows.length} need attention` : `Photo checks: all ${rows.length} passed`;
  return `<details class="checks-d"${flagged ? ' open' : ''}><summary>${summary}</summary><table class="checks"><tbody>${rows.join('')}</tbody></table></details>`;
}

function meterHtml() {
  const total = current.decodeMs + current.measureMs;
  return `<div class="meter">
    <div><div class="k">Processing time</div><div class="v">${fmt(total / 1000, 2)} s</div><div class="d">read photo ${fmt(current.decodeMs, 0)} ms + measure ${fmt(current.measureMs, 0)} ms, on this device</div></div>
    <div><div class="k">Cost for this image</div><div class="v">$0.00</div><div class="d">variable cost: runs on your device, no paid API or upload. Hosting is separate.</div></div>
  </div>`;
}

function render(res) {
  if (res.reference === 'card') {
    let html = BAR;
    if (res.status === 'ok') {
      const u = Math.ceil(res.uncertaintyMm * 10) / 10;
      const sz = sizeFor(res.diameterMm, u);
      html += `<div class="verdict ok"><div class="ico">✓</div><div><h3>Estimated inner diameter</h3>
        <p class="big">≈ ${fmt(res.diameterMm)} mm <small>± ${fmt(u)} mm (estimated)</small></p>
        <p class="fine">Camera beta. Assumes a standard-size card and a flat ring. Repeat the measurement and check the seller’s chart before ordering.</p></div></div>`;
      if (sz.inRange) html += `<div class="sizes"><div class="size"><div class="k">ISO size range</div><div class="v">${sz.iso.low === sz.iso.high ? sz.iso.low : `${sz.iso.low}–${sz.iso.high}`}</div></div>
        <div class="size"><div class="k">US / Canada range ≈</div><div class="v">${sz.us.low === sz.us.high ? sz.us.low : `${sz.us.low}–${sz.us.high}`}</div></div></div>`;
    } else {
      html += `<div class="verdict retake"><div class="ico">↻</div><div><h3>Retake needed</h3><p>${esc(res.reasons[0].fix ?? 'The card and ring could not be confirmed.')}</p></div></div>`;
    }
    if (res.overlay.card) html += viewsHtml(res);
    showResult(html);
    paintViews(res);
    out.focus({ preventScroll: true });
    window.__lastResult = res;
    return;
  }
  document.querySelectorAll('#sizeTable tr.hit').forEach((r) => r.classList.remove('hit'));
  let html = '';
  if (res.status === 'ok') {
    const u = res.uncertaintyMm;
    const sz = sizeFor(res.diameterMm, res.uncertaintyMm);
    const isoRange = sz.iso.low === sz.iso.high ? 'uncertainty stays within this size' : `estimated range ${sz.iso.low === sz.iso.high ? sz.iso.low : `${sz.iso.low}–${sz.iso.high}`}`;
    const usRange = sz.us.low === sz.us.high ? 'uncertainty stays within this size' : `estimated range ${sz.us.low === sz.us.high ? sz.us.low : `${sz.us.low}–${sz.us.high}`}`;
    html += `<div class="verdict ok"><div class="ico">✓</div><div><h3>Estimated inner diameter</h3>
      <p class="big">${fmt(res.diameterMm, 2)} mm <small>± ${fmt(u, 2)} mm</small></p>
      <p class="fine${res.printScale !== 1 ? ' adjusted' : ''}">${res.printScale !== 1 ? `Adjusted for your sheet: check line ${fmt(res.printScale * 100)} mm instead of 100.` : 'Estimated uncertainty. Assumes the check line on the sheet measured 100 mm.'}</p></div></div>`;
    html += sz.inRange
      ? `<div class="sizes"><div class="size"><div class="k">ISO 8653 size</div><div class="v">${sz.iso.label}</div><div class="r">${isoRange}</div></div>
         <div class="size"><div class="k">US / Canada ≈</div><div class="v">${sz.us.label}</div><div class="r">${usRange}</div></div></div>`
      : `<p class="notes" style="padding-left:12px">This diameter is outside the sizing table (${TABLE.name}, sizes ${TABLE.isoMin}–${TABLE.isoMax}), so no ring size is given.</p>`;
    html += '<p class="result-advice">Measure again and check the seller’s sizing chart before ordering.</p>' + viewsHtml(res);
    if (res.warnings.length) html += `<ul class="notes">${res.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>`;
    const row = document.querySelector(`#sizeTable tr[data-iso="${sz.iso.size}"]`);
    if (row && sz.inRange) row.classList.add('hit');
  } else if (res.status === 'choose') {
    html += `<div class="verdict choose"><div class="ico">?</div><div><h3>Which ring should be measured?</h3><p>${esc(res.message)}</p></div></div>`;
    html += viewsHtml(res);
    html += `<p class="btn-row" style="margin-bottom:14px">${res.overlay.candidates.map((_, i) => `<button class="btn ghost small" data-choose="${i}">Measure ring ${i + 1}</button>`).join('')}</p>`;
  } else {
    const r = res.reasons[0];
    html += `<div class="verdict retake"><div class="ico">↻</div><div><h3>Retake needed: ${esc(r.title)}</h3><p>${esc(r.fix)}</p></div></div>`;
    html += `<p class="fine">No diameter is shown because the photo does not meet the conditions needed for a trustworthy measurement.</p>`;
    if (current.fromLive && r.code === 'LOW_RES') html += `<p class="notes" style="padding-left:12px">The live camera on this phone gives a small picture (${current.canvas.width} × ${current.canvas.height} px). Keep the phone where it was and use "Choose another photo" to take the photo with the phone's own camera.</p>`;
    if (res.overlay.marker || res.overlay.candidates) html += viewsHtml(res);
  }
  html += BAR;
  html += '<details class="result-checks"><summary>Photo and measurement details</summary>' + checksHtml(res) + meterHtml();
  html += `<p class="fine" style="margin-top:10px">Photo: ${esc(current.name)} · ${current.canvas.width} × ${current.canvas.height} px</p></details>`;
  showResult(html);
  paintViews(res);
  out.querySelectorAll('[data-choose]').forEach((b) => b.addEventListener('click', () => choose(+b.dataset.choose)));
  out.focus({ preventScroll: true });
  window.__lastResult = res; // for debugging and automated checks
}
