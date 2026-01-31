let lines = [];
let currentIndex = 0;
let syncedLines = []; // {time: seconds, text: string}
let spotifySyncEnabled = false;
let syncPseudoOff = false; // Sync on but no synced lyrics — allows manual control, auto-re-enables
let spotifyStatusInterval = null;
let currentSpotifyTrackId = null;
let spotifyPollingErrorCount = 0;

// Local interpolation variables
let lastSpotifyStatus = null;
let lastStatusReceivedTime = 0;
let interpolationInterval = null;

function syncDelayInputs(el) {
    const val = el.value;
    const otherId = (el.id === 'sync-delay') ? 'sync-delay-display' : 'sync-delay';
    const otherEl = document.getElementById(otherId);
    if (otherEl) otherEl.value = val;
    
    // Trigger updates immediately
    if (lastSpotifyStatus) {
        const now = Date.now();
        const elapsedSinceLastUpdate = now - lastStatusReceivedTime;
        const estimatedProgressMs = lastSpotifyStatus.progress_ms + elapsedSinceLastUpdate;
        updateSpotifyProgressBar(estimatedProgressMs, lastSpotifyStatus.duration_ms, parseFloat(val) || 0);
    }
}

async function searchCurrentSpotifySong() {
    if (!lastSpotifyStatus || !lastSpotifyStatus.title) {
        const status = document.getElementById('search-status');
        if (status) {
            status.className = 'search-status error';
            status.textContent = 'No song currently playing on Spotify.';
        }
        return;
    }
    const btn = document.getElementById('spotify-search-btn');
    const oldHtml = btn ? btn.innerHTML : null;
    if (btn) {
        btn.disabled = true;
        btn.innerHTML = '&#9203; Searching...';
    }

    try {
        const query = `${lastSpotifyStatus.artist} - ${lastSpotifyStatus.title}`;
        await searchSong(query);
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.innerHTML = oldHtml;
        }
    }
}

async function searchSong(forceQuery = null) {
    const query = forceQuery || document.getElementById('search-input').value.trim();
    if (!query) return;

    const btn = document.getElementById('search-btn');
    const status = document.getElementById('search-status');
    const resultsEl = document.getElementById('search-results');
    btn.disabled = true;
    btn.innerHTML = '&#9203; Searching...';
    status.className = 'search-status';
    status.textContent = 'Searching...';
    resultsEl.innerHTML = '';

    try {
        const res = await fetch('/api/search?q=' + encodeURIComponent(query));
        const data = await res.json();
        if (data.error) {
            status.className = 'search-status error';
            status.textContent = data.error;
        } else {
            status.textContent = `Found ${data.results.length} result(s). Pick one:`;
            data.results.forEach(song => {
                const div = document.createElement('div');
                div.className = 'search-result';
                div.onclick = () => pickSong(song.id, div);
                if (song.thumbnail) {
                    const img = document.createElement('img');
                    img.src = song.thumbnail;
                    img.alt = '';
                    div.appendChild(img);
                }
                const infoDiv = document.createElement('div');
                infoDiv.className = 'song-info';
                infoDiv.innerHTML = `
                    <div class="song-title">${escapeHtml(song.title)}</div>
                    <div class="song-artist">${escapeHtml(song.artist)}</div>`;
                div.appendChild(infoDiv);
                const loadBtn = document.createElement('button');
                loadBtn.className = 'load-btn';
                loadBtn.innerHTML = '&#9654; Load';
                loadBtn.onclick = (event) => { event.stopPropagation(); loadSongDirect(song.id, loadBtn); };
                div.appendChild(loadBtn);
                resultsEl.appendChild(div);
            });
        }
    } catch (err) {
        status.className = 'search-status error';
        status.textContent = 'Search request failed.';
    } finally {
        btn.disabled = false;
        btn.innerHTML = '&#128269; Search';
    }
}

async function pickSong(songId, el) {
    const status = document.getElementById('search-status');
    status.className = 'search-status';
    status.textContent = 'Loading lyrics...';

    // Dim all results and highlight the picked one
    document.querySelectorAll('.search-result').forEach(r => r.style.opacity = '0.4');
    el.style.opacity = '1';

    try {
        const res = await fetch('/api/lyrics?id=' + encodeURIComponent(songId));
        const data = await res.json();
        if (data.error) {
            status.className = 'search-status error';
            status.textContent = data.error;
            document.querySelectorAll('.search-result').forEach(r => r.style.opacity = '1');
        } else {
            status.textContent = `Loaded: ${data.artist} - ${data.title}`;
            document.getElementById('lyrics-input').value = data.lyrics;
        }
    } catch (err) {
        status.className = 'search-status error';
        status.textContent = 'Failed to load lyrics.';
        document.querySelectorAll('.search-result').forEach(r => r.style.opacity = '1');
    }
}

async function loadSongDirect(songId, btn) {
    const status = document.getElementById('search-status');
    status.className = 'search-status';
    btn.disabled = true;
    const oldHtml = btn.innerHTML;
    btn.innerHTML = '&#9203; Loading...';

    try {
        const res = await fetch('/api/lyrics?id=' + encodeURIComponent(songId));
        const data = await res.json();
        if (data.error) {
            status.className = 'search-status error';
            status.textContent = data.error;
            btn.disabled = false;
            btn.innerHTML = oldHtml;
        } else {
            document.getElementById('lyrics-input').value = data.lyrics;
            btn.disabled = false;
            btn.innerHTML = oldHtml;
            loadLyrics();
        }
    } catch (err) {
        status.className = 'search-status error';
        status.textContent = 'Failed to load lyrics.';
        btn.disabled = false;
        btn.innerHTML = oldHtml;
    }
}

let recognitionSocket = null;
let mediaRecorder = null;
let audioContext = null;
let analyser = null;
let animationFrame = null;
let stream = null;

// Initialize device list on load
window.addEventListener('load', async () => {
    await updateDeviceList();
    // Re-check devices when they change
    navigator.mediaDevices.ondevicechange = updateDeviceList;

    // Save selection to localStorage
    const select = document.getElementById('audio-source');
    if (select) {
        select.addEventListener('change', () => {
            localStorage.setItem('selectedAudioInput', select.value);
        });
    }

    // Initialize Spotify status polling
    startSpotifyPolling();
    
    // Start local interpolation loop (50fps)
    if (interpolationInterval) clearInterval(interpolationInterval);
    interpolationInterval = setInterval(runInterpolation, 20);
});

function runInterpolation() {
    if (!lastSpotifyStatus || !lastSpotifyStatus.is_playing) return;

    const now = Date.now();
    const elapsedSinceLastUpdate = now - lastStatusReceivedTime;
    const estimatedProgressMs = lastSpotifyStatus.progress_ms + elapsedSinceLastUpdate;

    // Update UI and Sync based on estimated time
    const delayInput = document.getElementById('sync-delay-display') || document.getElementById('sync-delay');
    const delay = parseFloat(delayInput.value) || 0;
    updateSpotifyProgressBar(estimatedProgressMs, lastSpotifyStatus.duration_ms, delay);
    
    if (spotifySyncEnabled) {
        handleSpotifySync(lastSpotifyStatus, estimatedProgressMs);
    }
}

function loginSpotify() {
    window.location.href = '/api/spotify/login';
}

function startSpotifyPolling() {
    if (spotifyStatusInterval) clearInterval(spotifyStatusInterval);
    spotifyStatusInterval = setInterval(updateSpotifyStatus, 2000);
    updateSpotifyStatus();
}

async function updateSpotifyStatus() {
    try {
        const res = await fetch('/api/spotify/status');
        spotifyPollingErrorCount = 0; // Reset error count on success

        if (res.status === 401) {
            document.getElementById('spotify-login-btn').style.display = 'block';
            document.getElementById('spotify-status').style.display = 'none';
            
            // If we get a 401, stop polling to avoid flooding the console with 401s
            if (spotifyStatusInterval) {
                console.log('[Spotify] Not authenticated. Stopping polling.');
                clearInterval(spotifyStatusInterval);
                spotifyStatusInterval = null;
            }
            return;
        }
        
        const data = await res.json();
        
        // If data is invalid or doesn't have essential fields, don't update state
        if (!data || data.is_playing === undefined) {
            return;
        }

        // Update interpolation state
        lastSpotifyStatus = data;
        lastStatusReceivedTime = Date.now();

        document.getElementById('spotify-login-btn').style.display = 'none';
        document.getElementById('spotify-status').style.display = 'flex';

        if (data.is_playing) {
            document.getElementById('spotify-track-info').textContent = `Playing: ${data.artist} - ${data.title}`;
            
            // runInterpolation will handle the UI/Sync updates more frequently
            // but we call it once here to snap to the latest authoritative data
            const delayInput = document.getElementById('sync-delay-display') || document.getElementById('sync-delay');
            const delay = parseFloat(delayInput.value) || 0;
            updateSpotifyProgressBar(data.progress_ms, data.duration_ms, delay);
            if (spotifySyncEnabled) {
                handleSpotifySync(data, data.progress_ms);
            }
        } else {
            document.getElementById('spotify-track-info').textContent = 'Spotify Paused';
            // Update UI with static state
            const delayInput = document.getElementById('sync-delay-display') || document.getElementById('sync-delay');
            const delay = parseFloat(delayInput.value) || 0;
            updateSpotifyProgressBar(data.progress_ms, data.duration_ms, delay);
        }
    } catch (err) {
        spotifyPollingErrorCount++;
        console.warn(`Spotify status fetch failed (${spotifyPollingErrorCount}):`, err);
        
        // If we have many consecutive errors, the server might be down
        if (spotifyPollingErrorCount > 5) {
            document.getElementById('spotify-track-info').textContent = 'Connection Error (Server down?)';
            document.getElementById('spotify-status').style.display = 'flex';
        }
    }
}

function updateSpotifyProgressBar(progressMs, durationMs, delaySeconds = 0) {
    const currentEl = document.getElementById('spotify-time-current');
    const totalEl = document.getElementById('spotify-time-total');
    const barEl = document.getElementById('spotify-progress-bar');
    
    if (!currentEl || !totalEl || !barEl) return;

    // Adjust progress by delay (delay is subtracted from time for lyrics, so we show that adjusted time)
    const adjustedProgressMs = Math.max(0, Math.min(durationMs, progressMs - (delaySeconds * 1000)));

    const formatTime = (ms) => {
        const totalSeconds = Math.floor(ms / 1000);
        const minutes = Math.floor(totalSeconds / 60);
        const seconds = totalSeconds % 60;
        return `${minutes}:${seconds.toString().padStart(2, '0')}`;
    };

    currentEl.textContent = formatTime(adjustedProgressMs);
    totalEl.textContent = formatTime(durationMs);
    
    const percent = (adjustedProgressMs / durationMs) * 100;
    barEl.style.width = `${percent}%`;

    // Update per-line progress bar if synced lyrics are loaded
    if (syncedLines.length > 0 && currentIndex < syncedLines.length) {
        const currentLineTime = syncedLines[currentIndex].time;
        const nextLineTime = (currentIndex + 1 < syncedLines.length) 
            ? syncedLines[currentIndex + 1].time 
            : durationMs / 1000;
        
        const progressSec = adjustedProgressMs / 1000;
        const lineDuration = nextLineTime - currentLineTime;
        
        if (lineDuration > 0) {
            let linePercent = ((progressSec - currentLineTime) / lineDuration) * 100;
            linePercent = Math.max(0, Math.min(100, linePercent));
            
            const activeLineEl = document.querySelector('.full-lyrics .lyrics-line.active .line-progress-bar');
            if (activeLineEl) {
                activeLineEl.style.width = `${linePercent}%`;
            }

            const viewerProgressBar = document.getElementById('viewer-line-progress');
            if (viewerProgressBar) {
                viewerProgressBar.style.width = `${linePercent}%`;
            }
        } else {
            // If line duration is 0 or negative (shouldn't happen with valid LRC but just in case)
            const viewerProgressBar = document.getElementById('viewer-line-progress');
            if (viewerProgressBar) viewerProgressBar.style.width = '100%';
            
            const activeLineEl = document.querySelector('.full-lyrics .lyrics-line.active .line-progress-bar');
            if (activeLineEl) activeLineEl.style.width = '100%';
        }
    } else {
        // Clear bars if no synced lyrics or at the end
        const viewerProgressBar = document.getElementById('viewer-line-progress');
        if (viewerProgressBar) viewerProgressBar.style.width = '0%';
    }
}

function toggleSpotifySync(event) {
    const toggle = document.getElementById('spotify-sync-toggle');

    const caller = event ? event.currentTarget : null;

    // Support being called from either button
    if (caller && (caller.id === 'sync-mode-toggle-btn' || caller.classList?.contains('sync-mode-btn'))) {
        spotifySyncEnabled = !spotifySyncEnabled;
        if (toggle) toggle.checked = spotifySyncEnabled;
    } else {
        spotifySyncEnabled = toggle ? toggle.checked : false;
    }

    // Reset pseudo-off when user manually toggles sync off
    if (!spotifySyncEnabled) {
        syncPseudoOff = false;
    }

    updateSyncModeVisuals();
}

function updateSyncModeVisuals() {
    const displayToggle = document.getElementById('sync-mode-toggle-btn');
    if (!displayToggle) return;

    const effectivelyOn = spotifySyncEnabled && !syncPseudoOff;

    if (spotifySyncEnabled) {
        displayToggle.classList.add('active');
        displayToggle.textContent = syncPseudoOff ? 'Sync Mode: On (Manual)' : 'Sync Mode: On';
    } else {
        displayToggle.classList.remove('active');
        displayToggle.textContent = 'Sync Mode: Off';
    }

    if (effectivelyOn) {
        document.body.classList.add('sync-mode');
        document.getElementById('reset-btn').style.display = 'none';
        document.getElementById('edit-btn').style.display = 'none';
        document.getElementById('clear-chat-btn').style.display = 'none';
        document.getElementById('resend-btn').style.display = 'none';
    } else {
        document.body.classList.remove('sync-mode');
        document.getElementById('reset-btn').style.display = '';
        document.getElementById('edit-btn').style.display = '';
        document.getElementById('clear-chat-btn').style.display = '';
        document.getElementById('resend-btn').style.display = '';
    }
}

async function handleSpotifySync(data, overrideProgressMs = null) {
    // If track changed, reset and try to fetch synced lyrics
    if (data.track_id && data.track_id !== currentSpotifyTrackId) {
        currentSpotifyTrackId = data.track_id;
        
        // Only reset if we actually have a new track ID (not null/undefined)
        // Clear current synced state to prevent "fast forward" jumps while loading new lyrics
        syncedLines = [];
        lines = ["(Loading new lyrics...)"];
        currentIndex = 0;
        updateDisplay();

        await fetchSyncedLyrics(data.title, data.artist);
    }

    if (syncedLines.length > 0) {
        const delayInput = document.getElementById('sync-delay-display') || document.getElementById('sync-delay');
        const delay = parseFloat(delayInput.value) || 0;
        const progressMs = (overrideProgressMs !== null) ? overrideProgressMs : data.progress_ms;
        const progressSec = (progressMs / 1000) - delay;
        
        // Find the current line based on time
        let index = 0;
        for (let i = 0; i < syncedLines.length; i++) {
            if (syncedLines[i].time <= progressSec) {
                index = i;
            } else {
                break;
            }
        }

        // Avoid jumping back to 0 if we already have a higher index, unless time actually went backwards significantly
        if (index < currentIndex && currentIndex > 0) {
            // Allow small backwards adjustments (e.g. within 2 seconds) but ignore jumps to 0 if time is clearly ahead
            if (index === 0 && currentIndex < syncedLines.length && progressSec > syncedLines[currentIndex].time) {
                // This is likely a glitch where the search for index failed or progressMs was momentarily 0
                return;
            }
            // Ignore small jitter if time is still basically at the same spot
            if (currentIndex < syncedLines.length && Math.abs(progressSec - syncedLines[currentIndex].time) < 0.5) {
                return;
            }
        }

        if (index !== currentIndex) {
            // Validation check
            if (syncedLines.length !== lines.length) {
                console.error(`[Sync] Mismatch detected! syncedLines: ${syncedLines.length}, lines: ${lines.length}`);
                // Attempt to resync
                loadLyricsFromSync();
                if (syncedLines.length !== lines.length) {
                    console.error(`[Sync] Critical: Synced lines (${syncedLines.length}) and display lines (${lines.length}) still do not match after resync.`);
                    return;
                }
            }

            const oldIndex = currentIndex;
            currentIndex = index;
            
            console.log(`[Sync] Index change: ${oldIndex} -> ${index} | Time: ${progressSec.toFixed(2)}s | Delay: ${delay}s | Line: "${syncedLines[index]?.text}"`);

            // Only update display if we are in display section
            if (document.getElementById('display-section').style.display === 'flex') {
                updateDisplay();
            }
        }
    }
}

async function fetchSyncedLyrics(title, artist) {
    try {
        const res = await fetch(`/api/lrclib?title=${encodeURIComponent(title)}&artist=${encodeURIComponent(artist)}`);
        if (!res.ok) {
            if (spotifySyncEnabled) {
                syncedLines = [];
                console.log('[Sync] Fetch failed, entering pseudo-off mode (manual control enabled)');
                syncPseudoOff = true;
                updateSyncModeVisuals();
                lines = ["(No synced lyrics found — manual mode)"];
                currentIndex = 0;
                updateDisplay();
            }
            return;
        }
        const data = await res.json();
        if (data.compressedSyncedLyrics) {
            loadCompressedLyrics(data.compressedSyncedLyrics, data.syncedLyrics);
        } else if (data.syncedLyrics) {
            parseLRC(data.syncedLyrics);
            // parseLRC handles exiting pseudo-off and loading lyrics
        } else if (data.plainLyrics) {
            // No synced lyrics but plain lyrics available — enter pseudo-off for manual use
            document.getElementById('lyrics-input').value = data.plainLyrics;
            syncedLines = [];
            if (spotifySyncEnabled) {
                console.log('[Sync] No synced lyrics, plain lyrics loaded — entering pseudo-off mode');
                syncPseudoOff = true;
                updateSyncModeVisuals();
                loadLyrics();
            }
        } else {
            if (spotifySyncEnabled) {
                syncedLines = [];
                console.log('[Sync] No lyrics found, entering pseudo-off mode (manual control enabled)');
                syncPseudoOff = true;
                updateSyncModeVisuals();
                lines = ["(No synced lyrics found — manual mode)"];
                currentIndex = 0;
                updateDisplay();
            }
        }
    } catch (err) {
        console.error('LRCLIB error:', err);
    }
}

function loadCompressedLyrics(compressed, rawLrc) {
    syncedLines = compressed;
    
    if (syncedLines.length > 0) {
        // Populates textarea with original uncompressed lines for readability
        const tempParsed = [];
        const timeRegex = /\[(\d+):(\d+(?:\.\d+)?)\](.*)/;
        rawLrc.split('\n').forEach(line => {
            const match = timeRegex.exec(line);
            if (match) tempParsed.push(match[3].trim());
        });
        document.getElementById('lyrics-input').value = tempParsed.filter(t => t).join('\n');

        // If we are already in sync mode, refresh the display lines immediately
        if (spotifySyncEnabled) {
            if (syncPseudoOff) {
                console.log('[Sync] Compressed lyrics found, exiting pseudo-off mode (auto-sync enabled)');
                syncPseudoOff = false;
                updateSyncModeVisuals();
            }
            loadLyricsFromSync();
        }
    }
}

function parseLRC(lrc) {
    const lines = lrc.split('\n');
    syncedLines = [];
    const timeRegex = /\[(\d+):(\d+(?:\.\d+)?)\](.*)/;
    
    lines.forEach(line => {
        const match = timeRegex.exec(line);
        if (match) {
            const minutes = parseInt(match[1]);
            const seconds = parseFloat(match[2]);
            const text = match[3].trim();
            if (text) { // Only add non-empty lines
                syncedLines.push({
                    time: minutes * 60 + seconds,
                    text: text
                });
            }
        }
    });

    if (syncedLines.length > 0) {
        document.getElementById('lyrics-input').value = syncedLines.map(l => l.text).join('\n');

        // If we are already in sync mode, refresh the display lines immediately
        if (spotifySyncEnabled) {
            if (syncPseudoOff) {
                console.log('[Sync] Synced lyrics found, exiting pseudo-off mode (auto-sync enabled)');
                syncPseudoOff = false;
                updateSyncModeVisuals();
            }
            loadLyricsFromSync();
        }
    }
}

function loadLyricsFromSync() {
    if (syncedLines.length === 0) return;
    
    // Build lines[] from syncedLines.map(l => l.text) instead of parsing textarea.
    // This ensures 1:1 correspondence even when entries contain \n
    lines = syncedLines.map(l => l.text);
    // currentIndex is already set by handleSpotifySync
    
    document.getElementById('input-section').style.display = 'none';
    document.getElementById('display-section').style.display = 'flex';

    renderFullLyrics();
    updateDisplay();
}

async function updateDeviceList() {
    const select = document.getElementById('audio-source');
    if (!select) return;

    try {
        // Request permission once to get labels
        await navigator.mediaDevices.getUserMedia({ audio: true });
        const devices = await navigator.mediaDevices.enumerateDevices();
        const audioInputs = devices.filter(device => device.kind === 'audioinput');

        const savedValue = localStorage.getItem('selectedAudioInput');
        const currentValue = select.value || savedValue;

        select.innerHTML = '';
        audioInputs.forEach(device => {
            const option = document.createElement('option');
            option.value = device.deviceId;
            option.text = device.label || `Microphone ${select.length + 1}`;
            select.appendChild(option);
        });
        
        if (currentValue && [...select.options].some(opt => opt.value === currentValue)) {
            select.value = currentValue;
        }
    } catch (err) {
        console.error('Error listing devices:', err);
    }
}

async function recognizeSong() {
    const btn = document.getElementById('recognize-btn');
    const overlay = document.getElementById('recognition-overlay');
    const status = document.getElementById('recognition-status');
    const deviceId = document.getElementById('audio-source').value;

    if (recognitionSocket) {
        stopRecognition();
        return;
    }

    try {
        const constraints = {
            audio: deviceId ? { deviceId: { exact: deviceId } } : true
        };
        stream = await navigator.mediaDevices.getUserMedia(constraints);
        
        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        recognitionSocket = new WebSocket(`${protocol}//${window.location.host}/ws/recognize`);

        recognitionSocket.onopen = () => {
            overlay.style.display = 'flex';
            status.textContent = 'Listening...';
            status.className = 'recognition-status';

            mediaRecorder = new MediaRecorder(stream, { mimeType: 'audio/webm' });
            mediaRecorder.ondataavailable = (event) => {
                if (event.data.size > 0 && recognitionSocket && recognitionSocket.readyState === WebSocket.OPEN) {
                    recognitionSocket.send(event.data);
                }
            };
            mediaRecorder.start(500); 

            startVisualizer(stream);
        };

        recognitionSocket.onmessage = (event) => {
            let data;
            try {
                data = JSON.parse(event.data);
            } catch (e) {
                console.error('WebSocket: Failed to parse message:', e);
                status.textContent = 'Error: Invalid server response';
                status.className = 'recognition-status error';
                setTimeout(stopRecognition, 2000);
                return;
            }
            if (data.status === 'recognizing') {
                status.textContent = 'Recognizing...';
                status.className = 'recognition-status recognizing';
            } else if (data.status === 'listening') {
                status.textContent = `Listening... (${Math.round(data.elapsed)}s)`;
                status.className = 'recognition-status';
            } else if (data.status === 'match') {
                status.textContent = `Match Found: ${data.artist} - ${data.title}`;
                status.className = 'recognition-status';
                
                // Keep the success message visible for a moment before closing
                setTimeout(() => {
                    stopRecognition();
                    const query = `${data.artist} ${data.title}`;
                    searchSong(query);
                }, 1500);
            } else if (data.status === 'no_match') {
                status.textContent = 'No match found.';
                status.className = 'recognition-status error';
                setTimeout(stopRecognition, 2000);
            } else if (data.status === 'error') {
                status.textContent = `Error: ${data.message}`;
                status.className = 'recognition-status error';
                setTimeout(stopRecognition, 3000);
            }
        };

        recognitionSocket.onclose = () => {
            if (recognitionSocket) stopRecognition();
        };

        recognitionSocket.onerror = (err) => {
            console.error('WebSocket Error:', err);
            status.textContent = 'Connection error.';
            status.className = 'recognition-status error';
            setTimeout(stopRecognition, 2000);
        };

    } catch (err) {
        console.error('Microphone Error:', err);
        alert('Microphone access denied or device not found.');
        stopRecognition();
    }
}

function startVisualizer(stream) {
    audioContext = new (window.AudioContext || window.webkitAudioContext)();
    const source = audioContext.createMediaStreamSource(stream);
    analyser = audioContext.createAnalyser();
    analyser.fftSize = 256;
    source.connect(analyser);

    const canvas = document.getElementById('visualizer');
    const ctx = canvas.getContext('2d');
    const bufferLength = analyser.frequencyBinCount;
    const dataArray = new Uint8Array(bufferLength);

    // Set canvas size
    const rect = canvas.getBoundingClientRect();
    canvas.width = rect.width;
    canvas.height = rect.height;

    function draw() {
        animationFrame = requestAnimationFrame(draw);
        analyser.getByteFrequencyData(dataArray);

        ctx.clearRect(0, 0, canvas.width, canvas.height);

        const centerX = canvas.width / 2;
        const centerY = canvas.height / 2;
        const baseRadius = 60; // Same as shazam-circle radius

        // Calculate average volume for pulse effect
        let sum = 0;
        for (let i = 0; i < bufferLength; i++) {
            sum += dataArray[i];
        }
        const average = sum / bufferLength;
        const pulse = average / 255 * 30;

        // Draw shazam-like pulse ripples
        ctx.beginPath();
        ctx.arc(centerX, centerY, baseRadius + pulse, 0, 2 * Math.PI);
        ctx.strokeStyle = `rgba(108, 99, 255, ${0.5 - pulse / 60})`;
        ctx.lineWidth = 2;
        ctx.stroke();

        // Draw frequency bars in a circle
        const barCount = 64;
        for (let i = 0; i < barCount; i++) {
            const angle = (i / barCount) * Math.PI * 2;
            const value = dataArray[i % bufferLength];
            const barHeight = (value / 255) * 40;
            
            const x1 = centerX + Math.cos(angle) * (baseRadius + 5);
            const y1 = centerY + Math.sin(angle) * (baseRadius + 5);
            const x2 = centerX + Math.cos(angle) * (baseRadius + 5 + barHeight);
            const y2 = centerY + Math.sin(angle) * (baseRadius + 5 + barHeight);

            ctx.beginPath();
            ctx.moveTo(x1, y1);
            ctx.lineTo(x2, y2);
            ctx.strokeStyle = `rgba(108, 99, 255, ${value / 255 + 0.2})`;
            ctx.lineWidth = 3;
            ctx.lineCap = 'round';
            ctx.stroke();
        }
    }

    draw();
}

function stopRecognition() {
    if (animationFrame) {
        cancelAnimationFrame(animationFrame);
        animationFrame = null;
    }

    if (audioContext) {
        audioContext.close();
        audioContext = null;
    }

    if (mediaRecorder && mediaRecorder.state !== 'inactive') {
        mediaRecorder.stop();
    }
    mediaRecorder = null;

    if (stream) {
        stream.getTracks().forEach(track => track.stop());
        stream = null;
    }

    if (recognitionSocket) {
        const socket = recognitionSocket;
        recognitionSocket = null; // Prevent recursion
        socket.close();
    }

    const overlay = document.getElementById('recognition-overlay');
    if (overlay) overlay.style.display = 'none';
}

function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
}

function sendToVRC(text, duration = null) {
    const body = { text };
    if (duration !== null) body.duration = duration;
    if (!spotifySyncEnabled || syncPseudoOff) body.keep_alive = false;

    fetch('/osc/chatbox', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
    }).then(res => {
        if (!res.ok) return res.json().then(data => { throw new Error(data.error || 'OSC send failed'); });
    }).catch(err => {
        console.warn('OSC send failed:', err);
        showOscError(err.message || 'OSC send failed');
    });
}

function resendLine() {
    if (currentIndex < lines.length) {
        sendToVRC(lines[currentIndex]);
    }
}

function showOscError(msg) {
    let toast = document.getElementById('osc-toast');
    if (!toast) {
        toast = document.createElement('div');
        toast.id = 'osc-toast';
        toast.style.cssText = 'position:fixed;bottom:20px;right:20px;background:#ff4444;color:#fff;padding:10px 18px;border-radius:6px;font-size:0.9rem;z-index:999;opacity:0;transition:opacity 0.3s;';
        document.body.appendChild(toast);
    }
    toast.textContent = msg;
    toast.style.opacity = '1';
    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => { toast.style.opacity = '0'; }, 3000);
}

function loadLyrics() {
    const raw = document.getElementById('lyrics-input').value.trim();
    if (!raw) return;

    lines = raw.split('\n').filter(line => line.trim() !== '');
    currentIndex = 0;

    document.getElementById('input-section').style.display = 'none';
    document.getElementById('display-section').style.display = 'flex';

    renderFullLyrics();
    updateDisplay();
}

function renderFullLyrics() {
    const container = document.getElementById('full-lyrics');
    container.innerHTML = '';
    lines.forEach((line, i) => {
        const div = document.createElement('div');
        div.className = 'lyrics-line';
        div.dataset.index = i;
        
        const progress = document.createElement('div');
        progress.className = 'line-progress-bar';
        div.appendChild(progress);

        const text = document.createElement('span');
        text.className = 'lyrics-line-text';
        text.innerText = line;
        div.appendChild(text);

        div.onclick = (e) => {
            if (spotifySyncEnabled && !syncPseudoOff) return; // Prevent manual selection in sync mode
            e.stopPropagation();
            currentIndex = i;
            updateDisplay();
        };
        div.style.cursor = 'pointer';
        container.appendChild(div);
    });
}

function updateDisplay() {
    const currentEl = document.getElementById('current-line');
    const nextEl = document.getElementById('next-line');
    const progressEl = document.getElementById('progress');

    if (currentIndex >= lines.length) {
        currentEl.className = 'end-message';
        currentEl.innerText = 'End of lyrics';
        nextEl.innerText = '';
        document.querySelector('.current-line-label').style.display = 'none';
        document.querySelector('.next-line-label').style.display = 'none';
        
        const viewerProgressBar = document.getElementById('viewer-line-progress');
        if (viewerProgressBar) viewerProgressBar.style.width = '0%';

        sendToVRC('');
    } else {
        // Verification before display
        if (spotifySyncEnabled && syncedLines.length > 0 && currentIndex < syncedLines.length) {
            if (lines[currentIndex] !== syncedLines[currentIndex].text) {
                console.error(`[Display] Content mismatch at index ${currentIndex}!`);
                console.error(`Lines: "${lines[currentIndex]}"`);
                console.error(`Synced: "${syncedLines[currentIndex].text}"`);
                return;
            }
        }

        currentEl.className = 'current-line';
        document.querySelector('.current-line-label').style.display = '';
        document.querySelector('.next-line-label').style.display = '';

        currentEl.innerText = lines[currentIndex];

        let duration = null;
        if (spotifySyncEnabled && syncedLines.length > 0) {
            if (currentIndex + 1 < syncedLines.length) {
                // Approximate duration until next line
                duration = syncedLines[currentIndex + 1].time - syncedLines[currentIndex].time;
            } else if (lastSpotifyStatus && lastSpotifyStatus.duration_ms) {
                // Duration until end of song
                duration = (lastSpotifyStatus.duration_ms / 1000) - syncedLines[currentIndex].time;
            }
        }
        sendToVRC(lines[currentIndex], duration);

        if (currentIndex + 1 < lines.length) {
            nextEl.innerText = lines[currentIndex + 1];
        } else {
            nextEl.innerText = '(end)';
        }
    }

    progressEl.innerText = `Line ${Math.min(currentIndex + 1, lines.length)} / ${lines.length}`;

    // Update full lyrics highlighting and progress bars
    const allLines = document.querySelectorAll('.full-lyrics .lyrics-line');
    allLines.forEach((el, i) => {
        el.className = 'lyrics-line';
        const pBar = el.querySelector('.line-progress-bar');
        
        if (i === currentIndex) {
            el.classList.add('active');
            if (pBar) pBar.style.display = 'block';
        } else if (i === currentIndex + 1) {
            el.classList.add('next');
            if (pBar) {
                pBar.style.display = 'none';
                pBar.style.width = '0%';
            }
        } else if (i < currentIndex) {
            el.classList.add('past');
            if (pBar) {
                pBar.style.display = 'none';
                pBar.style.width = '100%';
            }
        } else {
            if (pBar) {
                pBar.style.display = 'none';
                pBar.style.width = '0%';
            }
        }
    });

    // Scroll active line into view
    const activeLine = document.querySelector('.full-lyrics .lyrics-line.active');
    if (activeLine) {
        activeLine.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
}

function nextLine() {
    if (spotifySyncEnabled && !syncPseudoOff) return; // Prevent manual advance in sync mode
    if (currentIndex < lines.length) {
        currentIndex++;
        updateDisplay();
    }
}

function resetLyrics() {
    currentIndex = 0;
    updateDisplay();
}

function editLyrics() {
    document.getElementById('input-section').style.display = 'flex';
    document.getElementById('display-section').style.display = 'none';
}

function clearLyrics() {
    lines = [];
    currentIndex = 0;
    syncedLines = [];
    currentSpotifyTrackId = null;
    syncPseudoOff = false;
    
    // Ensure we exit sync mode when going back to menu
    if (spotifySyncEnabled) {
        spotifySyncEnabled = false;
        const toggle = document.getElementById('spotify-sync-toggle');
        if (toggle) toggle.checked = false;
        toggleSpotifySync(null); // Update UI
    }

    document.getElementById('lyrics-input').value = '';
    document.getElementById('search-input').value = '';
    document.getElementById('search-results').innerHTML = '';
    document.getElementById('search-status').textContent = '';
    document.getElementById('search-status').className = 'search-status';
    document.getElementById('input-section').style.display = 'flex';
    document.getElementById('display-section').style.display = 'none';
    clearChatbox();
}

function clearChatbox() {
    sendToVRC('');
}

// Touch support: treat any touch (including drags) as advancing
document.getElementById('lyrics-viewer').addEventListener('touchend', (e) => {
    if (spotifySyncEnabled && !syncPseudoOff) return; // Prevent manual advance in sync mode
    e.preventDefault();
    nextLine();
});

// Keyboard support
document.addEventListener('keydown', (e) => {
    if (document.getElementById('display-section').style.display === 'flex') {
        if (spotifySyncEnabled && !syncPseudoOff) return; // Ignore keys in sync mode
        if (e.code === 'Space' || e.code === 'ArrowRight' || e.code === 'ArrowDown') {
            e.preventDefault();
            nextLine();
        } else if (e.code === 'ArrowLeft' || e.code === 'ArrowUp') {
            e.preventDefault();
            if (currentIndex > 0) {
                currentIndex--;
                updateDisplay();
            }
        } else if (e.code === 'Home') {
            e.preventDefault();
            resetLyrics();
        }
    }
});
