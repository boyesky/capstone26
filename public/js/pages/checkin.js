import { checkIn } from '../api.js';
import { getSession, renderNav } from '../session.js';
import { el, formatDate } from '../ui.js';

const statusEl = document.querySelector('#status');
const errorEl = document.querySelector('#error');
const resultEl = document.querySelector('#result');
const formEl = document.querySelector('#checkin-form');
const codeEl = document.querySelector('#code');
const eventIdEl = document.querySelector('#eventId');
const buttonEl = document.querySelector('#checkin-button');
const scanButtonEl = document.querySelector('#scan-button');
const videoEl = document.querySelector('#scanner-video');

renderNav(undefined, () => {
  window.location.href = '/login';
});

const session = getSession();
if (!session) {
  statusEl.append(
    document.createTextNode('Please '),
    el('a', { href: '/login', textContent: 'log in as staff' }),
    document.createTextNode(' to check people in.'),
  );
} else if (session.user.role !== 'staff') {
  statusEl.textContent = 'This page is for staff accounts only.';
}

const params = new URLSearchParams(window.location.search);
if (params.get('eventId')) eventIdEl.value = params.get('eventId');

let scanStream = null;
let scanTimerId = null;

function stopScanning() {
  if (scanTimerId !== null) clearInterval(scanTimerId);
  scanTimerId = null;
  if (scanStream) {
    for (const track of scanStream.getTracks()) track.stop();
    scanStream = null;
  }
  videoEl.hidden = true;
  scanButtonEl.disabled = false;
  scanButtonEl.textContent = 'Scan with camera';
}

async function submitCode(rawCode) {
  errorEl.textContent = '';
  resultEl.textContent = '';
  const token = String(rawCode ?? '').trim();
  if (!token) {
    errorEl.textContent = 'Paste or scan a ticket code first.';
    return;
  }
  buttonEl.disabled = true;
  buttonEl.textContent = 'Checking...';
  try {
    const result = await checkIn({ token, eventId: eventIdEl.value.trim() || undefined });
    const when = result.checkedInAt ? ` at ${formatDate(result.checkedInAt)}` : '';
    resultEl.textContent = `Admitted — booking ${result.booking.reference} checked in${when}.`;
    codeEl.value = '';
  } catch (error) {
    const firstUsed = error.details?.firstCheckedInAt || error.details?.checkedInAt;
    errorEl.textContent = firstUsed && !error.message.includes(firstUsed)
      ? `${error.message} (first used at ${formatDate(firstUsed)})`
      : error.message;
  } finally {
    buttonEl.disabled = false;
    buttonEl.textContent = 'Check in';
  }
}

formEl.addEventListener('submit', async (event) => {
  event.preventDefault();
  await submitCode(codeEl.value);
});

scanButtonEl.addEventListener('click', async () => {
  errorEl.textContent = '';
  if (typeof BarcodeDetector === 'undefined') {
    errorEl.textContent = 'Camera scanning is not supported in this browser — paste the ticket code instead.';
    return;
  }
  try {
    scanStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'environment' },
      audio: false,
    });
    videoEl.srcObject = scanStream;
    videoEl.hidden = false;
    await videoEl.play();
    scanButtonEl.disabled = true;
    scanButtonEl.textContent = 'Scanning… (tap Check in after)';
    const detector = new BarcodeDetector({ formats: ['qr_code'] });
    scanTimerId = setInterval(async () => {
      try {
        const codes = await detector.detect(videoEl);
        if (codes?.length && codes[0].rawValue) {
          const scanned = codes[0].rawValue;
          stopScanning();
          codeEl.value = scanned;
          await submitCode(scanned);
        }
      } catch {
        // Keep scanning; a single failed frame is not fatal.
      }
    }, 300);
  } catch (error) {
    stopScanning();
    errorEl.textContent = `Could not start the camera (${error.message}). Paste the ticket code instead.`;
  }
});
