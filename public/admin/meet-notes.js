// Yvy Meet: In-person AI meeting notes & live transcription module

import { api, esc, toast, fmtDateTime } from './api.js';
import { icon } from './icons.js';

export function formatMeetingDuration(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export function createMeetState() {
  return {
    meetings: [],
    loaded: false,
    activeMeeting: null, // full meeting object or null (setup screen)
    setupTitle: '',
    setupParticipants: '',
    setupContext: '',
    isRecording: false,
    isPaused: false,
    isSynthesizing: false,
    isUploadingChunk: false,
    isAsking: false,
    pendingUploads: 0,
    chunksSinceSynth: 0,
    elapsedSec: 0,
    activeSpeaker: '',
    rightTab: 'transcript', // 'transcript' | 'ask'
    mobileTab: 'notes', // 'notes' | 'transcript' | 'ask'
    transcriptFilter: '',
    interimCaption: '',
    askHistory: [], // [{ role, text }]
    // Live audio internals
    stream: null,
    audioCtx: null,
    analyser: null,
    recorder: null,
    chunks: [],
    raf: null,
    timerInterval: null,
    wakeLock: null,
    speechRec: null,
    chunkStartedAt: 0,
    chunkMaxRms: 0,
    chunkSpokeAt: 0,
    chunkSilenceSince: 0,
    uploadChain: Promise.resolve(),
    stopIntent: null, // null | 'pause' | 'finish' | 'cleanup'
  };
}

function pickSupportedAudioMime() {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
  ];
  for (const mime of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(mime)) return mime;
    } catch {
      // ignore
    }
  }
  return '';
}

async function releaseWakeLock(ms) {
  try {
    if (ms.wakeLock) {
      await ms.wakeLock.release();
      ms.wakeLock = null;
    }
  } catch {
    ms.wakeLock = null;
  }
}

async function acquireWakeLock(ms) {
  try {
    if ('wakeLock' in navigator && !ms.wakeLock) {
      ms.wakeLock = await navigator.wakeLock.request('screen');
    }
  } catch {
    // non-fatal
  }
}

function stopInterimSpeechRecognition(ms) {
  try {
    if (ms.speechRec) {
      ms.speechRec.onend = null;
      ms.speechRec.onresult = null;
      ms.speechRec.onerror = null;
      ms.speechRec.stop();
    }
  } catch {
    // ignore
  }
  ms.speechRec = null;
  ms.interimCaption = '';
}

function startInterimSpeechRecognition(ms, onUpdate) {
  stopInterimSpeechRecognition(ms);
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return;
  try {
    const rec = new SR();
    rec.lang = 'es-AR';
    rec.continuous = true;
    rec.interimResults = true;
    rec.onresult = (ev) => {
      let interim = '';
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        interim += ev.results[i][0]?.transcript || '';
      }
      ms.interimCaption = interim.trim().slice(-240);
      const capEl = document.getElementById('yvy-meet-interim');
      if (capEl) {
        capEl.textContent = ms.interimCaption ? `Escuchando: "${ms.interimCaption}"` : '';
        capEl.style.display = ms.interimCaption ? 'block' : 'none';
      }
    };
    rec.onerror = () => {
      // silently ignore browser SR quirks; Whisper is authoritative
    };
    rec.onend = () => {
      if (ms.isRecording && !ms.isPaused) {
        try {
          rec.start();
        } catch {
          // ignore
        }
      }
    };
    rec.start();
    ms.speechRec = rec;
    if (onUpdate) onUpdate();
  } catch {
    // ignore
  }
}

export function stopMeetAudioEngine(ms, { keepStream = false } = {}) {
  if (ms.raf) {
    cancelAnimationFrame(ms.raf);
    ms.raf = null;
  }
  if (ms.timerInterval) {
    clearInterval(ms.timerInterval);
    ms.timerInterval = null;
  }
  stopInterimSpeechRecognition(ms);
  if (ms.recorder && ms.recorder.state !== 'inactive') {
    try {
      ms.recorder.stop();
    } catch {
      // ignore
    }
  }
  ms.recorder = null;
  if (!keepStream) {
    if (ms.stream) {
      ms.stream.getTracks().forEach((t) => t.stop());
      ms.stream = null;
    }
    if (ms.audioCtx) {
      try {
        ms.audioCtx.close();
      } catch {
        // ignore
      }
      ms.audioCtx = null;
      ms.analyser = null;
    }
    releaseWakeLock(ms);
  }
}

export async function loadMeetList(ms) {
  try {
    const data = await api('/api/yvy/meetings', { cache: false, silent: true });
    ms.meetings = data.meetings || [];
    ms.loaded = true;
  } catch (err) {
    console.error('loadMeetList error:', err);
  }
}

export async function openMeetById(ms, meetingId, render) {
  if (ms.isRecording) {
    toast('Pausá o finalizá la reunión en curso antes de cambiar.', 'err');
    return;
  }
  if (!meetingId) {
    ms.activeMeeting = null;
    ms.askHistory = [];
    ms.elapsedSec = 0;
    ms.activeSpeaker = '';
    render();
    return;
  }
  try {
    const data = await api(`/api/yvy/meetings/${encodeURIComponent(meetingId)}`, { cache: false });
    ms.activeMeeting = data.meeting;
    ms.elapsedSec = Number(data.meeting?.duration_sec || 0);
    ms.askHistory = [];
    ms.activeSpeaker = '';
    render();
  } catch (err) {
    toast(err.message || 'No se pudo abrir la reunión', 'err');
  }
}

function enqueueChunkUpload(ms, blob, elapsedAtChunk, { forceSynthesize = false, render, onUsageUpdate }) {
  if (!ms.activeMeeting?.id || !blob || blob.size < 1600) return;
  const meetingId = ms.activeMeeting.id;
  const speaker = ms.activeSpeaker || '';

  ms.pendingUploads++;
  ms.isUploadingChunk = true;
  updateLiveStatusBadge(ms);

  ms.uploadChain = ms.uploadChain
    .then(async () => {
      const autoSynth = forceSynthesize || ms.chunksSinceSynth >= 2;
      const form = new FormData();
      const ext = blob.type.includes('mp4') ? 'm4a' : blob.type.includes('ogg') ? 'ogg' : 'webm';
      form.append('audio', blob, `chunk-${elapsedAtChunk}.${ext}`);
      form.append('elapsedSec', String(elapsedAtChunk));
      if (speaker) form.append('speaker', speaker);
      form.append('language', 'es');
      if (autoSynth) form.append('autoSynthesize', 'true');

      const data = await api(`/api/yvy/meetings/${encodeURIComponent(meetingId)}/chunk`, {
        method: 'POST',
        body: form,
        silent: true,
        timeoutMs: 60000,
      });

      if (data?.meeting && ms.activeMeeting?.id === meetingId) {
        ms.activeMeeting = data.meeting;
        if (data.segment) {
          ms.chunksSinceSynth = autoSynth ? 0 : ms.chunksSinceSynth + 1;
        }
        // Keep sidebar list synced
        const idx = ms.meetings.findIndex((m) => m.id === meetingId);
        if (idx >= 0) {
          ms.meetings[idx] = { ...ms.meetings[idx], ...data.meeting };
        }
        if (onUsageUpdate && data.usage) onUsageUpdate(data.usage);
        render();
      }
    })
    .catch((err) => {
      console.error('Meeting chunk upload error:', err);
    })
    .finally(() => {
      ms.pendingUploads = Math.max(0, ms.pendingUploads - 1);
      ms.isUploadingChunk = ms.pendingUploads > 0;
      updateLiveStatusBadge(ms);
    });
}

function updateLiveStatusBadge(ms) {
  const el = document.getElementById('yvy-meet-sync-badge');
  if (!el) return;
  if (ms.isSynthesizing) {
    el.innerHTML = `<span class="os-spinner" style="width:11px;height:11px;border-width:1.8px;"></span> Actualizando notas IA…`;
    el.style.display = 'inline-flex';
  } else if (ms.isUploadingChunk) {
    el.innerHTML = `<span class="os-spinner" style="width:11px;height:11px;border-width:1.8px;"></span> Transcribiendo bloque…`;
    el.style.display = 'inline-flex';
  } else {
    el.style.display = 'none';
  }
}

function startRecordingChunk(ms, { render, onUsageUpdate }) {
  if (!ms.isRecording || ms.isPaused || !ms.stream) return;
  const mime = pickSupportedAudioMime();
  let rec;
  try {
    rec = mime ? new MediaRecorder(ms.stream, { mimeType: mime }) : new MediaRecorder(ms.stream);
  } catch {
    rec = new MediaRecorder(ms.stream);
  }

  ms.recorder = rec;
  ms.chunks = [];
  ms.chunkStartedAt = Date.now();
  ms.chunkMaxRms = 0;
  ms.chunkSpokeAt = 0;
  ms.chunkSilenceSince = 0;

  rec.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) ms.chunks.push(ev.data);
  };

  rec.onstop = () => {
    const blob = new Blob(ms.chunks, { type: rec.mimeType || mime || 'audio/webm' });
    const hadSpeech = ms.chunkMaxRms >= 0.015;
    const elapsedSnapshot = ms.elapsedSec;
    ms.chunks = [];

    if (hadSpeech && blob.size >= 1600 && ms.stopIntent !== 'cleanup') {
      enqueueChunkUpload(ms, blob, elapsedSnapshot, { render, onUsageUpdate });
    }

    if (ms.isRecording && !ms.isPaused && !ms.stopIntent) {
      startRecordingChunk(ms, { render, onUsageUpdate });
    }
  };

  rec.start();
}

function startAudioMonitorLoop(ms) {
  if (!ms.analyser) return;
  const data = new Uint8Array(ms.analyser.fftSize);

  const tick = () => {
    if (!ms.isRecording || ms.isPaused || !ms.analyser) return;
    ms.analyser.getByteTimeDomainData(data);
    let sumSq = 0;
    for (let i = 0; i < data.length; i++) {
      const v = (data[i] - 128) / 128;
      sumSq += v * v;
    }
    const rms = Math.sqrt(sumSq / data.length);
    if (rms > ms.chunkMaxRms) ms.chunkMaxRms = rms;

    // Animate waveform bars
    const bars = document.querySelectorAll('#yvy-meet-bars span');
    if (bars.length) {
      const level = Math.min(1, rms * 6.5);
      bars.forEach((b, i) => {
        const wave = 0.55 + Math.sin(Date.now() / 130 + i * 1.1) * 0.45;
        const h = Math.max(4, Math.round(4 + level * 18 * wave));
        b.style.height = `${h}px`;
      });
    }

    const now = Date.now();
    const chunkAge = now - ms.chunkStartedAt;
    if (rms > 0.022) {
      ms.chunkSpokeAt = now;
      ms.chunkSilenceSince = 0;
    } else if (ms.chunkSpokeAt > 0) {
      if (!ms.chunkSilenceSince) ms.chunkSilenceSince = now;
    }

    // Smart natural-pause cut after >=10s with 1.3s silence, or hard cap at 20s
    const shouldCutOnPause = chunkAge >= 10000 && ms.chunkSpokeAt > 0 && ms.chunkSilenceSince > 0 && now - ms.chunkSilenceSince >= 1300;
    const shouldCutOnCap = chunkAge >= 20000;
    if ((shouldCutOnPause || shouldCutOnCap) && ms.recorder && ms.recorder.state === 'recording') {
      try {
        ms.recorder.stop();
      } catch {
        // ignore
      }
    }

    ms.raf = requestAnimationFrame(tick);
  };
  ms.raf = requestAnimationFrame(tick);
}

async function beginLiveCapture(ms, { render, onUsageUpdate }) {
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
    toast('Tu navegador no soporta grabación de audio en vivo.', 'err');
    return false;
  }

  try {
    if (!ms.stream) {
      ms.stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    }
    if (!ms.audioCtx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        ms.audioCtx = new AudioCtx();
        const src = ms.audioCtx.createMediaStreamSource(ms.stream);
        ms.analyser = ms.audioCtx.createAnalyser();
        ms.analyser.fftSize = 512;
        src.connect(ms.analyser);
      }
    }
    ms.isRecording = true;
    ms.isPaused = false;
    ms.stopIntent = null;
    await acquireWakeLock(ms);

    if (ms.timerInterval) clearInterval(ms.timerInterval);
    ms.timerInterval = setInterval(() => {
      if (!ms.isRecording || ms.isPaused) return;
      ms.elapsedSec++;
      const timerEl = document.getElementById('yvy-meet-timer');
      if (timerEl) timerEl.textContent = formatMeetingDuration(ms.elapsedSec);
    }, 1000);

    startRecordingChunk(ms, { render, onUsageUpdate });
    startAudioMonitorLoop(ms);
    startInterimSpeechRecognition(ms);
    return true;
  } catch (err) {
    toast(
      err?.name === 'NotAllowedError'
        ? 'Permiso de micrófono denegado. Habilitalo para grabar la reunión.'
        : 'No se pudo iniciar el micrófono.',
      'err'
    );
    return false;
  }
}

export function renderMeetWorkspaceHtml(ms, { selectedModel, renderMarkdown }) {
  const m = ms.activeMeeting;
  const notes = m?.notes || null;
  const transcript = Array.isArray(m?.transcript) ? m.transcript : [];
  const filteredTranscript = ms.transcriptFilter.trim()
    ? transcript.filter((s) =>
        `${s.speaker || ''} ${s.text || ''}`.toLowerCase().includes(ms.transcriptFilter.trim().toLowerCase())
      )
    : transcript;

  const sidebarHtml = `
    <aside class="yvy-sidebar">
      <button type="button" class="os-btn os-btn-accent os-btn-pill" id="yvy-meet-new-side" style="width:100%;margin-bottom:12px;">
        ${icon('mic', 14)} Nueva reunión
      </button>
      <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:var(--os-text-3);margin:4px 6px 8px;">
        Reuniones (${ms.meetings.length})
      </div>
      <div class="yvy-chat-list">
        ${
          ms.meetings.length
            ? ms.meetings
                .map((item) => {
                  const isLive = item.status === 'recording' && m?.id === item.id && ms.isRecording;
                  const statusDot = isLive
                    ? '<span class="yvy-meet-dot is-live"></span>'
                    : item.status === 'completed'
                      ? '<span class="yvy-meet-dot is-done"></span>'
                      : '<span class="yvy-meet-dot is-paused"></span>';
                  return `
                    <div class="yvy-chat-item ${m?.id === item.id ? 'active' : ''}" data-meet-open="${esc(item.id)}">
                      <div style="min-width:0;flex:1;">
                        <div class="yvy-chat-item-title" style="display:flex;align-items:center;gap:6px;">
                          ${statusDot}
                          <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(item.title)}</span>
                        </div>
                        <div style="font-size:11px;color:var(--os-text-3);margin-top:2px;">
                          ${esc(formatMeetingDuration(item.duration_sec))} · ${esc(item.segment_count || 0)} bloques
                        </div>
                      </div>
                      <button type="button" class="os-icon-action is-danger yvy-chat-del" data-meet-del="${esc(item.id)}" title="Eliminar reunión" style="width:22px;height:22px;">×</button>
                    </div>`;
                })
                .join('')
            : `<div style="padding:10px 8px;font-size:12px;color:var(--os-text-3);">Aún no grabaste reuniones presenciales.</div>`
        }
      </div>
    </aside>
  `;

  if (!m) {
    return `
      <div class="yvy-layout yvy-meet-layout">
        ${sidebarHtml}
        <section class="yvy-main yvy-meet-setup-wrap">
          <div class="yvy-meet-setup-card">
            <div class="yvy-meet-badge-row">
              <span class="os-pill os-pill--accent">${icon('sparkles', 12)} Yvy Meet · Notas con IA</span>
              <span style="font-size:11.5px;color:var(--os-text-3);">Transcripción en vivo · ${selectedModel.startsWith('gemini:') ? 'Motor avanzado' : 'Yvy Pro'}</span>
            </div>
            <h1 class="yvy-meet-hero-title">Tomar notas de una reunión presencial</h1>
            <p class="yvy-meet-hero-sub">
              Dejá el micrófono escuchando la reunión: Yvy transcribe en vivo en español de Argentina, arma el resumen ejecutivo, detecta decisiones y extrae próximos pasos automáticamente.
            </p>

            <div class="yvy-meet-form">
              <label class="yvy-meet-field">
                <span>Título de la reunión <small>(opcional — Yvy lo sugiere automáticamente)</small></span>
                <input type="text" class="os-input" id="yvy-meet-setup-title" placeholder="Ej: Reunión con cliente Smart Techs · Presupuesto" value="${esc(ms.setupTitle)}">
              </label>
              <label class="yvy-meet-field">
                <span>Participantes <small>(opcional, separados por coma — mejora la precisión)</small></span>
                <input type="text" class="os-input" id="yvy-meet-setup-participants" placeholder="Ej: Agustín, Marcos, Sofía" value="${esc(ms.setupParticipants)}">
              </label>
              <label class="yvy-meet-field">
                <span>Contexto o agenda breve <small>(opcional)</small></span>
                <textarea class="os-input" id="yvy-meet-setup-context" rows="2" placeholder="Ej: Revisión de alcance del proyecto, fechas de entrega y presupuesto en ARS/USD">${esc(ms.setupContext)}</textarea>
              </label>
            </div>

            <div class="yvy-meet-setup-actions">
              <button type="button" class="os-btn os-btn-accent os-btn-pill" id="yvy-meet-start-live" style="padding:10px 20px;font-size:13.5px;">
                ${icon('mic', 15)} Iniciar reunión y tomar notas
              </button>
              <button type="button" class="os-btn os-btn-ghost os-btn-pill" id="yvy-meet-upload-audio">
                ${icon('upload', 14)} Subir audio grabado
              </button>
            </div>

            <div class="yvy-meet-features-grid">
              <div class="yvy-meet-feat">
                <strong>${icon('mic', 14)} Transcripción continua</strong>
                <span>Bloques inteligentes con corte en pausas naturales y filtro de silencio.</span>
              </div>
              <div class="yvy-meet-feat">
                <strong>${icon('sparkles', 14)} Notas en tiempo real</strong>
                <span>Resumen ejecutivo, temas tratados, decisiones y próximos pasos automáticos.</span>
              </div>
              <div class="yvy-meet-feat">
                <strong>${icon('checkSquare', 14)} Integrado a Admin OS</strong>
                <span>Exportá la minuta a Mis Notas y creá tareas reales con un clic.</span>
              </div>
            </div>
          </div>
        </section>
      </div>
    `;
  }

  const isLiveRec = ms.isRecording && !ms.isPaused;
  const isCompleted = m.status === 'completed' && !ms.isRecording;

  const notesPaneHtml = notes
    ? `
      <div class="yvy-meet-notes-doc">
        ${
          notes.summary
            ? `<div class="yvy-meet-section yvy-meet-summary-box">
                 <div class="yvy-meet-sec-head">${icon('sparkles', 14)} Resumen ejecutivo</div>
                 <p>${esc(notes.summary)}</p>
               </div>`
            : ''
        }

        ${
          Array.isArray(notes.key_points) && notes.key_points.length
            ? `<div class="yvy-meet-section">
                 <div class="yvy-meet-sec-head">${icon('list', 14)} Temas tratados y detalles</div>
                 <div class="yvy-meet-topics">
                   ${notes.key_points
                     .map(
                       (kp) => `
                     <div class="yvy-meet-topic-card">
                       <div class="yvy-meet-topic-title">
                         <strong>${esc(kp.topic || 'Tema')}</strong>
                         ${kp.timestamp ? `<span class="yvy-meet-ts">${esc(kp.timestamp)}</span>` : ''}
                       </div>
                       <ul>
                         ${(Array.isArray(kp.bullets) && kp.bullets.length ? kp.bullets : [kp.details])
                           .filter(Boolean)
                           .map((b) => `<li>${esc(b)}</li>`)
                           .join('')}
                       </ul>
                     </div>`
                     )
                     .join('')}
                 </div>
               </div>`
            : ''
        }

        ${
          Array.isArray(notes.decisions) && notes.decisions.length
            ? `<div class="yvy-meet-section">
                 <div class="yvy-meet-sec-head">${icon('check', 14)} Decisiones tomadas</div>
                 <ul class="yvy-meet-decisions">
                   ${notes.decisions.map((d) => `<li><span class="yvy-meet-check">✓</span> <span>${esc(d)}</span></li>`).join('')}
                 </ul>
               </div>`
            : ''
        }

        ${
          Array.isArray(notes.action_items) && notes.action_items.length
            ? `<div class="yvy-meet-section">
                 <div class="yvy-meet-sec-head" style="justify-content:space-between;">
                   <span style="display:inline-flex;align-items:center;gap:6px;">${icon('checkSquare', 14)} Próximos pasos sugeridos (${notes.action_items.length})</span>
                   ${
                     notes.action_items.some((a) => !a.created_todo_id)
                       ? `<button type="button" class="os-btn os-btn-accent os-btn-sm os-btn-pill" id="yvy-meet-create-all-todos">+ Crear todas en Tareas</button>`
                       : `<span class="os-pill os-pill--accent" style="font-size:10.5px;">✓ Todas en Tareas</span>`
                   }
                 </div>
                 <div class="yvy-meet-actions-list">
                   ${notes.action_items
                     .map(
                       (a, idx) => `
                     <div class="yvy-meet-action-row">
                       <div style="min-width:0;flex:1;">
                         <div class="yvy-meet-action-task">${esc(a.task)}</div>
                         <div class="yvy-meet-action-meta">
                           ${a.owner ? `<span class="os-pill">${icon('users', 10)} ${esc(a.owner)}</span>` : ''}
                           ${a.due_date ? `<span class="os-pill">${icon('calendar', 10)} ${esc(a.due_date)}</span>` : ''}
                           <span class="os-pill ${a.priority === 'high' ? 'os-pill--danger' : a.priority === 'low' ? '' : 'os-pill--warn'}">${a.priority === 'high' ? 'Alta' : a.priority === 'low' ? 'Baja' : 'Media'}</span>
                         </div>
                       </div>
                       ${
                         a.created_todo_id
                           ? `<span class="os-pill os-pill--accent" style="font-size:11px;">✓ En Tareas</span>`
                           : `<button type="button" class="os-btn os-btn-ghost os-btn-sm os-btn-pill" data-meet-todo-idx="${idx}">+ Tarea</button>`
                       }
                     </div>`
                     )
                     .join('')}
                 </div>
               </div>`
            : ''
        }

        ${
          Array.isArray(notes.open_questions) && notes.open_questions.length
            ? `<div class="yvy-meet-section">
                 <div class="yvy-meet-sec-head">${icon('info', 14)} Preguntas abiertas y pendientes</div>
                 <ul class="yvy-meet-plain-list">
                   ${notes.open_questions.map((q) => `<li>${esc(q)}</li>`).join('')}
                 </ul>
               </div>`
            : ''
        }

        ${
          Array.isArray(notes.highlights) && notes.highlights.length
            ? `<div class="yvy-meet-section">
                 <div class="yvy-meet-sec-head">${icon('star', 14)} Datos y frases clave</div>
                 <div class="yvy-meet-highlights">
                   ${notes.highlights
                     .map(
                       (h) => `
                     <blockquote>
                       "${esc(h.quote)}"
                       <footer>${h.speaker ? `<strong>${esc(h.speaker)}</strong>` : ''} ${h.timestamp ? `<span class="yvy-meet-ts">${esc(h.timestamp)}</span>` : ''}</footer>
                     </blockquote>`
                     )
                     .join('')}
                 </div>
               </div>`
            : ''
        }
      </div>
    `
    : `
      <div class="yvy-meet-empty-notes">
        <div class="yvy-welcome-orb" style="width:52px;height:52px;margin-bottom:10px;">${icon('sparkles', 22)}</div>
        <h3>${isLiveRec ? 'Yvy está escuchando la reunión…' : 'Todavía no se generaron las notas IA'}</h3>
        <p>${
          isLiveRec
            ? 'A medida que se transcriben los bloques de conversación, las notas ejecutivas se actualizan solas (o tocá "Actualizar notas" cuando quieras).'
            : 'Iniciá la grabación, agregá una nota o tocá "Actualizar notas" para sintetizar la transcripción.'
        }</p>
        ${
          transcript.length
            ? `<button type="button" class="os-btn os-btn-accent os-btn-sm os-btn-pill" id="yvy-meet-synth-empty">${icon('sparkles', 13)} Generar notas ahora</button>`
            : ''
        }
      </div>
    `;

  const transcriptPaneHtml = `
    <div class="yvy-meet-transcript-wrap">
      <div class="yvy-meet-transcript-tools">
        <input type="text" class="os-input" id="yvy-meet-search-tr" placeholder="Buscar en la transcripción…" value="${esc(ms.transcriptFilter)}" style="font-size:12px;padding:6px 10px;">
        ${
          m.participants?.length
            ? `<div class="yvy-meet-speaker-bar">
                 <span style="font-size:11px;color:var(--os-text-3);">Habla:</span>
                 <button type="button" class="yvy-meet-sp-chip ${!ms.activeSpeaker ? 'active' : ''}" data-meet-speaker="">Auto</button>
                 ${m.participants
                   .map(
                     (p) =>
                       `<button type="button" class="yvy-meet-sp-chip ${ms.activeSpeaker === p ? 'active' : ''}" data-meet-speaker="${esc(p)}">${esc(p)}</button>`
                   )
                   .join('')}
               </div>`
            : ''
        }
      </div>

      <div id="yvy-meet-interim" class="yvy-meet-interim" style="display:${ms.interimCaption ? 'block' : 'none'};">
        ${ms.interimCaption ? esc(`Escuchando: "${ms.interimCaption}"`) : ''}
      </div>

      <div class="yvy-meet-transcript-list" id="yvy-meet-tr-scroll">
        ${
          filteredTranscript.length
            ? filteredTranscript
                .map(
                  (seg) => `
                <div class="yvy-meet-seg ${seg.isMarker ? 'is-marker' : ''}">
                  <div class="yvy-meet-seg-head">
                    <span class="yvy-meet-ts">${esc(formatMeetingDuration(seg.elapsedSec || 0))}</span>
                    ${seg.speaker ? `<strong>${esc(seg.speaker)}</strong>` : ''}
                    ${seg.isMarker ? `<span class="os-pill os-pill--accent" style="font-size:10px;">★ Marcador</span>` : ''}
                  </div>
                  <div class="yvy-meet-seg-text">${esc(seg.text)}</div>
                </div>`
                )
                .join('')
            : `<div style="padding:18px 10px;text-align:center;font-size:12.5px;color:var(--os-text-3);">
                 ${ms.transcriptFilter ? 'Sin coincidencias en la transcripción.' : 'La transcripción en vivo aparecerá aquí en bloques cada pocos segundos.'}
               </div>`
        }
      </div>

      <div class="yvy-meet-marker-bar">
        <input type="text" class="os-input" id="yvy-meet-marker-input" placeholder="Anotar un marcador rápido en este minuto… (Enter)" style="font-size:12px;">
        <button type="button" class="os-btn os-btn-ghost os-btn-sm" id="yvy-meet-marker-send" title="Guardar marcador destacado">${icon('star', 13)}</button>
      </div>
    </div>
  `;

  const askPaneHtml = `
    <div class="yvy-meet-ask-wrap">
      <div class="yvy-meet-ask-chips">
        <button type="button" class="yvy-meet-sp-chip" data-meet-quick-ask="¿Qué decisiones concretas se tomaron en esta reunión?">¿Qué se decidió?</button>
        <button type="button" class="yvy-meet-sp-chip" data-meet-quick-ask="¿Qué tareas o pendientes quedaron asignados a Agustín?">Mis tareas</button>
        <button type="button" class="yvy-meet-sp-chip" data-meet-quick-ask="Redactá un mensaje profesional de seguimiento (para mail o WhatsApp) resumiendo los acuerdos y próximos pasos de esta reunión.">Mail de seguimiento</button>
        <button type="button" class="yvy-meet-sp-chip" data-meet-quick-ask="Haceme un resumen ultra breve en 3 viñetas clave.">Resumen en 3 líneas</button>
      </div>
      <div class="yvy-meet-ask-thread" id="yvy-meet-ask-scroll">
        ${
          ms.askHistory.length
            ? ms.askHistory
                .map((msg) =>
                  msg.role === 'user'
                    ? `<div class="yvy-meet-ask-msg is-user">${esc(msg.text)}</div>`
                    : `<div class="yvy-meet-ask-msg is-ai">${renderMarkdown(msg.text).html}</div>`
                )
                .join('')
            : `<div style="padding:18px 10px;text-align:center;font-size:12.5px;color:var(--os-text-3);">
                 Preguntale a Yvy cualquier detalle, acuerdo o seguimiento sobre esta reunión.
               </div>`
        }
        ${
          ms.isAsking
            ? `<div class="yvy-meet-ask-msg is-ai"><div class="yvy-typing"><span></span><span></span><span></span></div></div>`
            : ''
        }
      </div>
      <div class="yvy-meet-marker-bar">
        <input type="text" class="os-input" id="yvy-meet-ask-input" placeholder="Preguntale a Yvy sobre esta reunión…" style="font-size:12.5px;" ${ms.isAsking ? 'disabled' : ''}>
        <button type="button" class="os-btn os-btn-accent os-btn-sm os-btn-pill" id="yvy-meet-ask-send" ${ms.isAsking ? 'disabled' : ''}>${icon('send', 13)}</button>
      </div>
    </div>
  `;

  return `
    <div class="yvy-layout yvy-meet-layout">
      ${sidebarHtml}
      <section class="yvy-main yvy-meet-main">
        <header class="yvy-meet-topbar">
          <div class="yvy-meet-title-group">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <span class="yvy-meet-status-pill ${isLiveRec ? 'is-live' : ms.isPaused ? 'is-paused' : 'is-done'}">
                <span class="yvy-meet-dot ${isLiveRec ? 'is-live' : ms.isPaused ? 'is-paused' : 'is-done'}"></span>
                ${isLiveRec ? 'Grabando' : ms.isPaused ? 'Pausada' : isCompleted ? 'Finalizada' : 'Lista'}
              </span>
              <span class="yvy-meet-timer" id="yvy-meet-timer">${esc(formatMeetingDuration(ms.elapsedSec))}</span>
              ${
                isLiveRec
                  ? `<span class="yvy-rec-bars" id="yvy-meet-bars"><span></span><span></span><span></span><span></span><span></span></span>`
                  : ''
              }
              <span class="yvy-meet-sync-badge" id="yvy-meet-sync-badge" style="display:${ms.isSynthesizing || ms.isUploadingChunk ? 'inline-flex' : 'none'};">
                <span class="os-spinner" style="width:11px;height:11px;border-width:1.8px;"></span>
                ${ms.isSynthesizing ? 'Actualizando notas IA…' : 'Transcribiendo bloque…'}
              </span>
            </div>
            <input type="text" class="yvy-meet-title-input" id="yvy-meet-title-edit" value="${esc(m.title)}" title="Editar título de la reunión">
            <div style="font-size:11.5px;color:var(--os-text-3);display:flex;gap:10px;flex-wrap:wrap;">
              <span>${m.created_at ? fmtDateTime(m.created_at) : ''}</span>
              ${m.participants?.length ? `<span>👥 ${esc(m.participants.join(', '))}</span>` : ''}
              <span>${transcript.length} bloques transcriptos</span>
            </div>
          </div>

          <div class="yvy-meet-controls">
            ${
              !ms.isRecording
                ? `<button type="button" class="os-btn os-btn-accent os-btn-sm os-btn-pill" id="yvy-meet-resume-rec">
                     ${icon('mic', 13)} ${transcript.length ? 'Seguir grabando' : 'Grabar'}
                   </button>`
                : ms.isPaused
                  ? `<button type="button" class="os-btn os-btn-accent os-btn-sm os-btn-pill" id="yvy-meet-resume-rec">
                       ${icon('play', 13)} Reanudar
                     </button>`
                  : `<button type="button" class="os-btn os-btn-ghost os-btn-sm os-btn-pill" id="yvy-meet-pause-rec">
                       Pausar
                     </button>`
            }
            ${
              ms.isRecording
                ? `<button type="button" class="os-btn os-btn-danger os-btn-sm os-btn-pill" id="yvy-meet-finish-rec">
                     Finalizar y resumir
                   </button>`
                : ''
            }
            <button type="button" class="os-btn os-btn-ghost os-btn-sm os-btn-pill" id="yvy-meet-refresh-notes" ${ms.isSynthesizing || !transcript.length ? 'disabled' : ''} title="Re-sintetizar notas con IA">
              ${icon('sparkles', 13)} Actualizar notas
            </button>
            <button type="button" class="os-btn os-btn-ghost os-btn-sm os-btn-pill" id="yvy-meet-export-note" ${!notes && !transcript.length ? 'disabled' : ''}>
              ${icon('fileText', 13)} ${m.workspace_page_id ? 'Actualizar en Mis Notas' : 'Guardar en Mis Notas'}
            </button>
            <button type="button" class="os-btn os-btn-ghost os-btn-sm" id="yvy-meet-copy-md" ${!m.notes_markdown ? 'disabled' : ''} title="Copiar minuta en Markdown">
              Copiar
            </button>
            <button type="button" class="os-btn os-btn-ghost os-btn-sm" id="yvy-meet-download-md" ${!m.notes_markdown ? 'disabled' : ''} title="Descargar minuta (.md)">
              ${icon('download', 13)}
            </button>
          </div>
        </header>

        <div class="yvy-meet-mobile-tabs">
          <button type="button" class="os-btn os-btn-sm ${ms.mobileTab === 'notes' ? 'os-btn-accent' : 'os-btn-ghost'}" data-meet-mob-tab="notes">${icon('sparkles', 13)} Notas IA</button>
          <button type="button" class="os-btn os-btn-sm ${ms.mobileTab === 'transcript' ? 'os-btn-accent' : 'os-btn-ghost'}" data-meet-mob-tab="transcript">${icon('mic', 13)} Transcripción (${transcript.length})</button>
          <button type="button" class="os-btn os-btn-sm ${ms.mobileTab === 'ask' ? 'os-btn-accent' : 'os-btn-ghost'}" data-meet-mob-tab="ask">${icon('messageSquare', 13)} Preguntar</button>
        </div>

        <div class="yvy-meet-split mobile-tab-${ms.mobileTab}">
          <div class="yvy-meet-col-notes">
            <div class="yvy-meet-col-head">
              <span>${icon('sparkles', 14)} Notas de la reunión (IA)</span>
              ${notes?.updated_at ? `<small style="color:var(--os-text-3);font-weight:400;">Actualizado ${fmtDateTime(notes.updated_at)}</small>` : ''}
            </div>
            <div class="yvy-meet-col-body">
              ${notesPaneHtml}
            </div>
          </div>

          <div class="yvy-meet-col-side">
            <div class="yvy-meet-col-head yvy-meet-side-tabs">
              <button type="button" class="yvy-meet-tab-btn ${ms.rightTab === 'transcript' ? 'active' : ''}" data-meet-right-tab="transcript">
                ${icon('mic', 13)} Transcripción (${transcript.length})
              </button>
              <button type="button" class="yvy-meet-tab-btn ${ms.rightTab === 'ask' ? 'active' : ''}" data-meet-right-tab="ask">
                ${icon('sparkles', 13)} Preguntale a Yvy
              </button>
            </div>
            <div class="yvy-meet-col-body">
              ${ms.rightTab === 'ask' ? askPaneHtml : transcriptPaneHtml}
            </div>
          </div>
        </div>
      </section>
    </div>
  `;
}

export function wireMeetWorkspaceEvents(
  container,
  ms,
  { selectedModel, render, onOpenPage, onUsageUpdate }
) {
  // Sidebar
  document.getElementById('yvy-meet-new-side')?.addEventListener('click', () => openMeetById(ms, null, render));

  container.querySelectorAll('[data-meet-open]').forEach((el) => {
    el.onclick = (e) => {
      if (e.target.closest('[data-meet-del]')) return;
      openMeetById(ms, el.dataset.meetOpen, render);
    };
  });

  container.querySelectorAll('[data-meet-del]').forEach((btn) => {
    btn.onclick = async (e) => {
      e.stopPropagation();
      const id = btn.dataset.meetDel;
      if (ms.isRecording && ms.activeMeeting?.id === id) {
        toast('Finalizá la grabación antes de borrar esta reunión.', 'err');
        return;
      }
      if (!confirm('¿Eliminar esta reunión y su transcripción?')) return;
      await api(`/api/yvy/meetings/${encodeURIComponent(id)}`, { method: 'DELETE' });
      ms.meetings = ms.meetings.filter((x) => x.id !== id);
      if (ms.activeMeeting?.id === id) {
        ms.activeMeeting = null;
        ms.askHistory = [];
      }
      toast('Reunión eliminada');
      render();
    };
  });

  // Setup screen inputs
  const titleInp = document.getElementById('yvy-meet-setup-title');
  const partInp = document.getElementById('yvy-meet-setup-participants');
  const ctxInp = document.getElementById('yvy-meet-setup-context');
  if (titleInp) titleInp.oninput = () => { ms.setupTitle = titleInp.value; };
  if (partInp) partInp.oninput = () => { ms.setupParticipants = partInp.value; };
  if (ctxInp) ctxInp.oninput = () => { ms.setupContext = ctxInp.value; };

  // Start live meeting
  document.getElementById('yvy-meet-start-live')?.addEventListener('click', async () => {
    try {
      const created = await api('/api/yvy/meetings', {
        method: 'POST',
        body: {
          title: ms.setupTitle.trim() || undefined,
          participants: ms.setupParticipants,
          context_hint: ms.setupContext,
          model: selectedModel,
        },
      });
      ms.activeMeeting = created.meeting;
      ms.meetings = [created.meeting, ...ms.meetings.filter((x) => x.id !== created.meeting.id)];
      ms.elapsedSec = 0;
      ms.chunksSinceSynth = 0;
      ms.askHistory = [];
      ms.setupTitle = '';
      ms.setupParticipants = '';
      ms.setupContext = '';
      const started = await beginLiveCapture(ms, { render, onUsageUpdate });
      if (started) toast('Reunión iniciada · Yvy está escuchando y tomando notas');
      render();
    } catch (err) {
      toast(err.message || 'No se pudo iniciar la reunión', 'err');
    }
  });

  // Upload pre-recorded audio file
  document.getElementById('yvy-meet-upload-audio')?.addEventListener('click', () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'audio/*,.mp3,.m4a,.wav,.webm,.ogg';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      if (file.size > 8 * 1024 * 1024) {
        toast('El archivo de audio supera el límite de 8 MB.', 'err');
        return;
      }
      try {
        toast('Transcribiendo audio y generando notas de reunión…');
        const created = await api('/api/yvy/meetings', {
          method: 'POST',
          body: {
            title: ms.setupTitle.trim() || file.name.replace(/\.[^.]+$/, ''),
            participants: ms.setupParticipants,
            context_hint: ms.setupContext,
            model: selectedModel,
            status: 'completed',
          },
        });
        const meetingId = created.meeting.id;
        ms.activeMeeting = created.meeting;
        ms.meetings = [created.meeting, ...ms.meetings];
        ms.isSynthesizing = true;
        render();

        const form = new FormData();
        form.append('audio', file, file.name);
        form.append('elapsedSec', '0');
        form.append('language', 'es');
        await api(`/api/yvy/meetings/${encodeURIComponent(meetingId)}/chunk`, {
          method: 'POST',
          body: form,
          timeoutMs: 90000,
        });

        const syn = await api(`/api/yvy/meetings/${encodeURIComponent(meetingId)}/synthesize`, {
          method: 'POST',
          body: { mode: 'final', model: selectedModel },
          timeoutMs: 90000,
        });
        ms.activeMeeting = syn.meeting;
        ms.meetings = [syn.meeting, ...ms.meetings.filter((x) => x.id !== meetingId)];
        if (onUsageUpdate && syn.usage) onUsageUpdate(syn.usage);
        toast('Notas de reunión generadas');
      } catch (err) {
        toast(err.message || 'No se pudo procesar el audio', 'err');
      } finally {
        ms.isSynthesizing = false;
        render();
      }
    };
    input.click();
  });

  if (!ms.activeMeeting) return;
  const meetingId = ms.activeMeeting.id;

  // Title inline edit
  const titleEdit = document.getElementById('yvy-meet-title-edit');
  if (titleEdit) {
    const saveTitle = async () => {
      const next = titleEdit.value.trim();
      if (!next || next === ms.activeMeeting.title) return;
      try {
        const res = await api(`/api/yvy/meetings/${encodeURIComponent(meetingId)}`, {
          method: 'PATCH',
          body: { title: next },
          silent: true,
        });
        ms.activeMeeting = res.meeting;
        const idx = ms.meetings.findIndex((x) => x.id === meetingId);
        if (idx >= 0) ms.meetings[idx] = { ...ms.meetings[idx], title: res.meeting.title };
        render();
      } catch {
        // ignore
      }
    };
    titleEdit.onblur = saveTitle;
    titleEdit.onkeydown = (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        titleEdit.blur();
      }
    };
  }

  // Pause
  document.getElementById('yvy-meet-pause-rec')?.addEventListener('click', async () => {
    ms.isPaused = true;
    ms.stopIntent = 'pause';
    stopMeetAudioEngine(ms, { keepStream: true });
    await api(`/api/yvy/meetings/${encodeURIComponent(meetingId)}`, {
      method: 'PATCH',
      body: { status: 'paused', duration_sec: ms.elapsedSec },
      silent: true,
    }).catch(() => {});
    if (ms.activeMeeting) ms.activeMeeting.status = 'paused';
    toast('Reunión en pausa');
    render();
  });

  // Resume / Start recording on existing meeting
  document.getElementById('yvy-meet-resume-rec')?.addEventListener('click', async () => {
    const ok = await beginLiveCapture(ms, { render, onUsageUpdate });
    if (ok) {
      await api(`/api/yvy/meetings/${encodeURIComponent(meetingId)}`, {
        method: 'PATCH',
        body: { status: 'recording' },
        silent: true,
      }).catch(() => {});
      if (ms.activeMeeting) ms.activeMeeting.status = 'recording';
      toast('Grabación activa');
      render();
    }
  });

  // Finish & Final Deep Summary
  document.getElementById('yvy-meet-finish-rec')?.addEventListener('click', async () => {
    ms.stopIntent = 'finish';
    ms.isRecording = false;
    ms.isPaused = false;
    stopMeetAudioEngine(ms, { keepStream: false });
    ms.isSynthesizing = true;
    render();

    try {
      // Wait for any in-flight final audio chunk to finish transcribing
      await ms.uploadChain;
      await api(`/api/yvy/meetings/${encodeURIComponent(meetingId)}`, {
        method: 'PATCH',
        body: { status: 'completed', duration_sec: ms.elapsedSec },
        silent: true,
      }).catch(() => {});

      const syn = await api(`/api/yvy/meetings/${encodeURIComponent(meetingId)}/synthesize`, {
        method: 'POST',
        body: { mode: 'final', model: selectedModel },
        timeoutMs: 90000,
      });
      ms.activeMeeting = syn.meeting;
      const idx = ms.meetings.findIndex((x) => x.id === meetingId);
      if (idx >= 0) ms.meetings[idx] = { ...ms.meetings[idx], ...syn.meeting };
      if (onUsageUpdate && syn.usage) onUsageUpdate(syn.usage);
      toast('Reunión finalizada · Minuta lista');
    } catch (err) {
      toast(err.message || 'Reunión detenida (sin transcripción suficiente para resumir)', 'err');
      await openMeetById(ms, meetingId, render);
    } finally {
      ms.isSynthesizing = false;
      render();
    }
  });

  // Manual synthesize
  const triggerSynthesize = async () => {
    if (ms.isSynthesizing) return;
    ms.isSynthesizing = true;
    render();
    try {
      const syn = await api(`/api/yvy/meetings/${encodeURIComponent(meetingId)}/synthesize`, {
        method: 'POST',
        body: { mode: ms.isRecording ? 'live' : 'final', model: selectedModel },
        timeoutMs: 90000,
      });
      ms.activeMeeting = syn.meeting;
      ms.chunksSinceSynth = 0;
      const idx = ms.meetings.findIndex((x) => x.id === meetingId);
      if (idx >= 0) ms.meetings[idx] = { ...ms.meetings[idx], ...syn.meeting };
      if (onUsageUpdate && syn.usage) onUsageUpdate(syn.usage);
      toast('Notas actualizadas con IA');
    } catch (err) {
      toast(err.message || 'No se pudieron actualizar las notas', 'err');
    } finally {
      ms.isSynthesizing = false;
      render();
    }
  };
  document.getElementById('yvy-meet-refresh-notes')?.addEventListener('click', triggerSynthesize);
  document.getElementById('yvy-meet-synth-empty')?.addEventListener('click', triggerSynthesize);

  // Export to Mis Notas
  document.getElementById('yvy-meet-export-note')?.addEventListener('click', async () => {
    try {
      const res = await api(`/api/yvy/meetings/${encodeURIComponent(meetingId)}/export-note`, {
        method: 'POST',
      });
      if (ms.activeMeeting) ms.activeMeeting.workspace_page_id = res.pageId;
      toast('Minuta guardada en Mis Notas');
      render();
      if (onOpenPage && res.pageId && confirm('Minuta guardada en Mis Notas. ¿Querés abrirla ahora?')) {
        onOpenPage(res.pageId);
      }
    } catch (err) {
      toast(err.message || 'No se pudo guardar en Mis Notas', 'err');
    }
  });

  // Copy & Download Markdown
  document.getElementById('yvy-meet-copy-md')?.addEventListener('click', async () => {
    if (!ms.activeMeeting?.notes_markdown) return;
    await navigator.clipboard.writeText(ms.activeMeeting.notes_markdown);
    toast('Minuta copiada en Markdown');
  });

  document.getElementById('yvy-meet-download-md')?.addEventListener('click', () => {
    if (!ms.activeMeeting?.notes_markdown) return;
    const blob = new Blob([ms.activeMeeting.notes_markdown], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(ms.activeMeeting.title || 'reunion').replace(/[^a-z0-9\-_áéíóúñ ]/gi, '').trim().replace(/\s+/g, '-')}.md`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  // Create todos from action items
  document.getElementById('yvy-meet-create-all-todos')?.addEventListener('click', async () => {
    try {
      const res = await api(`/api/yvy/meetings/${encodeURIComponent(meetingId)}/create-todos`, {
        method: 'POST',
        body: {},
      });
      ms.activeMeeting = res.meeting;
      toast(`${res.createdCount} tarea(s) agregada(s) a Tareas`);
      render();
    } catch (err) {
      toast(err.message || 'No se pudieron crear las tareas', 'err');
    }
  });

  container.querySelectorAll('[data-meet-todo-idx]').forEach((btn) => {
    btn.onclick = async () => {
      const idx = Number(btn.dataset.meetTodoIdx);
      try {
        const res = await api(`/api/yvy/meetings/${encodeURIComponent(meetingId)}/create-todos`, {
          method: 'POST',
          body: { indices: [idx] },
        });
        ms.activeMeeting = res.meeting;
        toast('Tarea creada en Tareas');
        render();
      } catch (err) {
        toast(err.message || 'No se pudo crear la tarea', 'err');
      }
    };
  });

  // Right tabs & mobile tabs
  container.querySelectorAll('[data-meet-right-tab]').forEach((btn) => {
    btn.onclick = () => {
      ms.rightTab = btn.dataset.meetRightTab;
      render();
    };
  });

  container.querySelectorAll('[data-meet-mob-tab]').forEach((btn) => {
    btn.onclick = () => {
      ms.mobileTab = btn.dataset.meetMobTab;
      if (ms.mobileTab === 'transcript' || ms.mobileTab === 'ask') {
        ms.rightTab = ms.mobileTab;
      }
      render();
    };
  });

  // Speaker chips
  container.querySelectorAll('[data-meet-speaker]').forEach((btn) => {
    btn.onclick = () => {
      ms.activeSpeaker = btn.dataset.meetSpeaker || '';
      render();
    };
  });

  // Transcript search
  const searchTr = document.getElementById('yvy-meet-search-tr');
  if (searchTr) {
    searchTr.oninput = () => {
      ms.transcriptFilter = searchTr.value;
      render();
      const restored = document.getElementById('yvy-meet-search-tr');
      if (restored) {
        restored.focus();
        restored.setSelectionRange(restored.value.length, restored.value.length);
      }
    };
  }

  // Manual live marker
  const markerInp = document.getElementById('yvy-meet-marker-input');
  const sendMarker = async () => {
    const text = String(markerInp?.value || '').trim();
    if (!text) return;
    markerInp.value = '';
    try {
      const data = await api(`/api/yvy/meetings/${encodeURIComponent(meetingId)}/chunk`, {
        method: 'POST',
        body: {
          text,
          elapsedSec: ms.elapsedSec,
          speaker: ms.activeSpeaker || 'Agustín',
          isMarker: true,
        },
        silent: true,
      });
      ms.activeMeeting = data.meeting;
      toast('Marcador guardado');
      render();
    } catch (err) {
      toast(err.message || 'No se pudo guardar el marcador', 'err');
    }
  };
  document.getElementById('yvy-meet-marker-send')?.addEventListener('click', sendMarker);
  if (markerInp) {
    markerInp.onkeydown = (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        sendMarker();
      }
    };
  }

  // Ask Yvy about meeting
  const sendAsk = async (questionOverride = null) => {
    const inp = document.getElementById('yvy-meet-ask-input');
    const q = String(questionOverride ?? inp?.value ?? '').trim();
    if (!q || ms.isAsking) return;
    if (inp) inp.value = '';
    ms.askHistory.push({ role: 'user', text: q });
    ms.isAsking = true;
    render();
    try {
      const res = await api(`/api/yvy/meetings/${encodeURIComponent(meetingId)}/ask`, {
        method: 'POST',
        body: { question: q, model: selectedModel },
        timeoutMs: 60000,
      });
      ms.askHistory.push({ role: 'assistant', text: res.answer || 'Sin respuesta.' });
      if (onUsageUpdate && res.usage) onUsageUpdate(res.usage);
    } catch (err) {
      ms.askHistory.push({ role: 'assistant', text: `⚠️ ${err.message || 'Error consultando la reunión.'}` });
    } finally {
      ms.isAsking = false;
      render();
      const sc = document.getElementById('yvy-meet-ask-scroll');
      if (sc) sc.scrollTop = sc.scrollHeight;
    }
  };

  document.getElementById('yvy-meet-ask-send')?.addEventListener('click', () => sendAsk());
  const askInp = document.getElementById('yvy-meet-ask-input');
  if (askInp) {
    askInp.onkeydown = (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        sendAsk();
      }
    };
  }
  container.querySelectorAll('[data-meet-quick-ask]').forEach((btn) => {
    btn.onclick = () => sendAsk(btn.dataset.meetQuickAsk);
  });

  // Auto-scroll transcript to bottom when recording
  if (ms.isRecording) {
    const trScroll = document.getElementById('yvy-meet-tr-scroll');
    if (trScroll) trScroll.scrollTop = trScroll.scrollHeight;
  }
}
