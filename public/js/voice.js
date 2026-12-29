// Voice input: browser speech recognition first, recorded clip sent to Gemini as the fallback.

const SR = typeof window !== 'undefined' ? window.SpeechRecognition || window.webkitSpeechRecognition : null;

export function voiceSupport() {
  return {
    secure: window.isSecureContext,
    speech: Boolean(SR),
    recorder: Boolean(navigator.mediaDevices?.getUserMedia && window.MediaRecorder),
  };
}

export const SPEECH_ERRORS = {
  'not-allowed': 'Microphone access was blocked. Allow it in your browser’s site settings, or type your request.',
  'service-not-allowed': 'Speech recognition is turned off in this browser. Type your request instead.',
  'audio-capture': 'No microphone was found. Check that one is connected, or type your request.',
  'no-speech': 'I didn’t hear anything. Tap the mic and try again.',
  network: 'Speech recognition needs a network connection.',
  'language-not-supported': 'Speech recognition doesn’t support your language setting.',
};

/** Live transcription. Resolves through callbacks; returns a handle with stop(). */
export function startSpeech({ onInterim, onFinal, onError }) {
  const r = new SR();
  r.lang = navigator.language || 'en-US';
  r.interimResults = true;
  r.continuous = false;
  r.maxAlternatives = 1;
  let finalText = '';
  let failed = false;
  r.onresult = (e) => {
    let interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const res = e.results[i];
      if (res.isFinal) finalText += res[0].transcript;
      else interim += res[0].transcript;
    }
    onInterim((finalText + interim).trim());
  };
  r.onerror = (e) => {
    failed = true;
    onError(e.error);
  };
  r.onend = () => {
    if (!failed) onFinal(finalText.trim());
  };
  r.start();
  return { stop: () => r.stop(), abort: () => r.abort() };
}

/** Record a short clip (for browsers without speech recognition). */
export async function startRecording({ maxMs = 15000 } = {}) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const mime = ['audio/ogg;codecs=opus', 'audio/webm;codecs=opus', 'audio/mp4', 'audio/webm'].find((m) => MediaRecorder.isTypeSupported?.(m)) || '';
  const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
  const chunks = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const done = new Promise((resolve, reject) => {
    rec.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      resolve(new Blob(chunks, { type: rec.mimeType || mime || 'audio/webm' }));
    };
    rec.onerror = (e) => {
      stream.getTracks().forEach((t) => t.stop());
      reject(e.error || new Error('Recording failed'));
    };
  });
  rec.start();
  const timer = setTimeout(() => rec.state !== 'inactive' && rec.stop(), maxMs);
  return {
    stop() {
      clearTimeout(timer);
      if (rec.state !== 'inactive') rec.stop();
    },
    done,
  };
}

export const blobToBase64 = (blob) =>
  new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result).split(',')[1] || '');
    fr.onerror = () => reject(fr.error);
    fr.readAsDataURL(blob);
  });

export function speak(text) {
  if (!('speechSynthesis' in window) || !text) return;
  try {
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text.replace(/[“”]/g, '').slice(0, 280));
    u.lang = navigator.language || 'en-US';
    u.rate = 1.05;
    window.speechSynthesis.speak(u);
  } catch {
    /* not critical */
  }
}
