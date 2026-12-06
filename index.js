(() => {
    const panelId = 'rita-tt-android-keepalive';
    const audioUrl = new URL('./keepalive.wav', import.meta.url);
    const ios = window.__TAURITAVERN_HOST__?.platform === 'ios';
    const settings = document.getElementById('extensions_settings2')
        || document.getElementById('extensions_settings');
    if (!settings || document.getElementById(panelId)) return;

    const modeDetails = {
        "wav": "用内置播放器循环播放低音量音频，适合先从这个方式试起。有些手机会显示媒体控件，其他 App 播放音频时可能打断它。",
        "web-audio": "用网页音频引擎播放同一段低音量音频。WAV 在你的手机上容易断时，可以换这个试；首次开启可能需要点一下页面。",
        "webrtc": "在本机建立连接，不播放声音，也不用装配套 App。需要系统 WebView 支持；连接中断后，回到酒馆会尝试重连。"
    };

    const panel = document.createElement('div');
    panel.id = panelId;
    panel.className = 'extension_container';
    panel.innerHTML = `
        <div class="inline-drawer">
            <div class="inline-drawer-toggle inline-drawer-header">
                <b>Rita后台保活</b>
                <div class="inline-drawer-icon fa-solid fa-circle-chevron-down"></div>
            </div>
            <div class="inline-drawer-content">
                <div class="rita-settings">
                    <div class="rita-run">
                        <div class="rita-run-copy">
                            <strong>后台保活</strong>
                            <span id="rita-tt-android-keepalive-status" class="st-keepalive-status" role="status">未开启</span>
                        </div>
                        <button id="rita-tt-android-keepalive-toggle" class="menu_button rita-action" type="button" aria-pressed="false">开启保活</button>
                    </div>
                    <div class="rita-option">
                        <div class="rita-option-line">
                            <label for="rita-tt-android-keepalive-mode">保活方式</label>
                            <select id="rita-tt-android-keepalive-mode" aria-describedby="rita-tt-android-keepalive-mode-help">
                                <option value="wav">WAV 循环</option>
                                <option value="web-audio">Web Audio</option>
                                <option value="webrtc">本地 WebRTC</option>
                            </select>
                        </div>
                        <p id="rita-tt-android-keepalive-mode-help" class="st-keepalive-help"></p>
                        <p class="rita-footnote">持续开启会耗电，安卓省电时仍可能中断。</p>
                    </div>
                    <div class="rita-option">
                        <div class="rita-option-line">
                            <label for="rita-tt-keepalive-trigger">运行时机</label>
                            <select id="rita-tt-keepalive-trigger" aria-describedby="rita-tt-keepalive-trigger-help">
                                <option value="always">常驻</option>
                                <option value="generation">仅生成时</option>
                            </select>
                        </div>
                        <p id="rita-tt-keepalive-trigger-help" class="st-keepalive-help">仅生成时跟随 TT 聊天，结束后 20 秒回到待命。</p>
                    </div>
                    <div class="rita-option">
                        <label class="rita-option-line rita-switch-row">
                            <span>后台流式刷新</span>
                            <input id="rita-tt-stream-refresh" type="checkbox" aria-describedby="rita-tt-stream-refresh-help">
                        </label>
                        <p id="rita-tt-stream-refresh-help" class="st-keepalive-help">切到后台时，尽快处理已收到的文字。页面被系统挂起后，刷新也会停。</p>
                    </div>
                    <div class="rita-option">
                        <strong>上次后台诊断</strong>
                        <p id="rita-tt-keepalive-diagnostics" class="st-keepalive-help">暂无记录。开启保活后切到后台即可记录。</p>
                    </div>
                    <details id="rita-version-notes" class="rita-option">
                        <summary>版本更新说明</summary>
                        <p class="st-keepalive-help"><strong>1.5.1</strong>　适配 TT iOS 的 WAV 加载和前台音频恢复。Web Audio 恢复卡住时可点页面重试，多轮生成可复用已解码的音频。</p>
                        <p class="st-keepalive-help"><strong>1.5.0</strong>　新增仅生成时保活、上次后台诊断和音频中断后的短重试。</p>
                    </details>
                </div>
            </div>
        </div>`;
    settings.appendChild(panel);

    const floatingButton = document.createElement('button');
    floatingButton.id = 'rita-tt-android-keepalive-float';
    floatingButton.type = 'button';
    floatingButton.setAttribute('aria-label', '后台保活');
    floatingButton.setAttribute('aria-pressed', 'false');
    const floatingIcon = document.createElement('i');
    floatingIcon.className = 'fa-solid fa-volume-xmark';
    floatingIcon.setAttribute('aria-hidden', 'true');
    floatingButton.appendChild(floatingIcon);
    document.body.appendChild(floatingButton);

    const button = panel.querySelector('#rita-tt-android-keepalive-toggle');
    const status = panel.querySelector('#rita-tt-android-keepalive-status');
    const mode = panel.querySelector('#rita-tt-android-keepalive-mode');
    const trigger = panel.querySelector('#rita-tt-keepalive-trigger');
    const diagnostic = panel.querySelector('#rita-tt-keepalive-diagnostics');
    const streamRefresh = panel.querySelector('#rita-tt-stream-refresh');
    const streamHelp = panel.querySelector('#rita-tt-stream-refresh-help');
    let undoStreamRefresh = null;
    let playback = null;
    let pending = null;
    let waitingForGesture = false;
    let wavBlob = null;
    let decodedAudio = null;
    let clockTimer;
    let retryTimer;
    let generationObserver;
    let generationActive = false;
    let idleTimer;
    let idleDeadline = 0;
    const standbyMessage = '待命，开始生成时自动保活。';
    const diagnosticKey = `${panelId}-diagnostics`;
    let background = null;
    let probeTimer;
    let lastBackground = null;

    function readSettings(key) {
        try {
            return JSON.parse(localStorage.getItem(key));
        } catch {
            return null;
        }
    }

    const saved = readSettings(panelId) || {};
    if (['web-audio', 'webrtc'].includes(saved.mode)) mode.value = saved.mode;
    trigger.disabled = !window.__TAURITAVERN__;
    if (trigger.disabled) {
        panel.querySelector('#rita-tt-keepalive-trigger-help').textContent = '仅生成时适用于 TauriTavern 聊天。';
    } else if (saved.trigger === 'generation') {
        trigger.value = 'generation';
    }
    const modeHelp = panel.querySelector('#rita-tt-android-keepalive-mode-help');
    modeHelp.textContent = modeDetails[mode.value];
    streamRefresh.checked = saved.streamRefresh === true;
    let autoEnabled = typeof saved.autoEnabled === 'boolean' ? saved.autoEnabled : saved.wasEnabled !== false;

    function saveSettings() {
        try {
            localStorage.setItem(panelId, JSON.stringify({
                mode: mode.value, autoEnabled, trigger: trigger.value, streamRefresh: streamRefresh.checked,
            }));
        } catch {
            // The current page can still play audio without saving preferences.
        }
    }

    function saveDiagnostic() {
        try {
            localStorage.setItem(diagnosticKey, JSON.stringify(lastBackground));
        } catch {
            // The current page can still display the record.
        }
    }

    function showDiagnostic() {
        const report = lastBackground;
        if (!Number.isFinite(report?.hiddenAt) || typeof report.status !== 'string') return;

        const time = new Date(report.hiddenAt).toLocaleString();
        const duration = report.returnedAt
            ? `后台 ${Math.max(0, Math.round((report.returnedAt - report.hiddenAt) / 1000))} 秒`
            : '未记录返回';
        const sample = Number.isFinite(report.delay) ? ` · 探针延迟 ${(report.delay / 1000).toFixed(1)} 秒` : '';
        const retry = report.retry ? ` · 音频短重试${report.retry}` : '';
        diagnostic.textContent = `${time} · ${report.mode} · ${duration} · 最后状态 ${report.status}${sample}${retry}`;
    }

    function scheduleProbe() {
        if (!background || !playback || probeTimer !== undefined || background.delay !== undefined) return;
        const report = background;
        const expected = performance.now() + 15000;
        probeTimer = setTimeout(() => {
            probeTimer = undefined;
            if (report !== background || !document.hidden) return;
            report.delay = Math.max(0, Math.round(performance.now() - expected));
            saveDiagnostic();
        }, 15000);
    }

    function clearBackgroundTimers() {
        clearTimeout(probeTimer);
        clearTimeout(retryTimer);
        probeTimer = undefined;
        retryTimer = undefined;
    }

    // Adapted with the author's permission from z7371982-ui's Four Tavern Companion.
    // TT 2.5.0 / 2.5.1: tauri/main/services/ai/generation-stream.js, scheduleFlush.
    function enableStreamRefresh() {
        const callbackShape = /^(?:\(\)\s*=>\s*\{\s*flushTimer\s*=\s*null\s*;\s*flushFrames\(\)\s*;?\s*\})$/;
        const streamModule = /\/tauri\/main\/services\/ai\/generation-stream\.js:\d+/;
        const previousSchedule = window.setTimeout;
        const previousCancel = window.clearTimeout;
        const pendingFlushes = new Map();
        let enabled = true;

        function promote(handle, run) {
            queueMicrotask(() => {
                if (!enabled || !document.hidden || window.__TT_KEEPALIVE_TIMER_PATCH__
                    || !pendingFlushes.has(handle)) return;
                previousCancel.call(window, handle);
                run();
            });
        }

        function schedule(callback, delay, ...args) {
            if (!enabled || delay !== 10 || typeof callback !== 'function'
                || window.__TT_KEEPALIVE_TIMER_PATCH__
                || !callbackShape.test(Function.prototype.toString.call(callback))
                || !streamModule.test(new Error().stack ?? '')) {
                return previousSchedule.apply(window, arguments);
            }
            const run = () => {
                if (pendingFlushes.delete(handle)) callback.apply(window, args);
            };
            const handle = previousSchedule.call(window, run, delay);
            pendingFlushes.set(handle, run);
            if (document.hidden) promote(handle, run);
            return handle;
        }

        function cancel(handle) {
            if (typeof handle === 'number' || typeof handle === 'string') pendingFlushes.delete(Number(handle));
            return previousCancel.apply(window, arguments);
        }

        function onVisibilityChange() {
            if (document.hidden) {
                for (const [handle, run] of pendingFlushes) promote(handle, run);
            }
        }

        window.setTimeout = schedule;
        window.clearTimeout = cancel;
        document.addEventListener('visibilitychange', onVisibilityChange);

        return () => {
            enabled = false;
            document.removeEventListener('visibilitychange', onVisibilityChange);
            // Already scheduled frames keep their original timer when the switch turns off.
            if (window.setTimeout === schedule) window.setTimeout = previousSchedule;
            if (window.clearTimeout === cancel) window.clearTimeout = previousCancel;
        };
    }

    function updateStreamRefresh() {
        const conflict = Boolean(window.__TT_KEEPALIVE_TIMER_PATCH__);
        streamRefresh.disabled = !window.__TAURITAVERN__ || conflict;
        if (streamRefresh.disabled) {
            streamRefresh.checked = false;
            streamHelp.textContent = conflict ? '当前无法启用流式刷新，保活功能不受影响。' : '后台流式刷新适用于 TauriTavern。';
        }
        if (streamRefresh.checked && !undoStreamRefresh) undoStreamRefresh = enableStreamRefresh();
        else if (!streamRefresh.checked && undoStreamRefresh) {
            undoStreamRefresh();
            undoStreamRefresh = null;
        }
    }

    function setState(message, playing = false) {
        const enabled = playback !== null || (autoEnabled && trigger.value === 'generation');
        if (mode.disabled !== (playback !== null)) mode.disabled = playback !== null;
        if (button.getAttribute('aria-pressed') !== String(enabled)) {
            button.textContent = enabled ? '关闭保活' : '开启保活';
            button.setAttribute('aria-pressed', String(enabled));
            floatingButton.setAttribute('aria-pressed', String(enabled));
            floatingIcon.classList.toggle('fa-volume-high', enabled);
            floatingIcon.classList.toggle('fa-volume-xmark', !enabled);
        }
        floatingButton.classList.toggle('st-keepalive-on', playing);
        if (status.textContent !== message) {
            status.textContent = message;
            if (background) {
                background.status = message;
                saveDiagnostic();
                scheduleProbe();
            }
        }
        status.classList.toggle('st-keepalive-on', playing);
    }

    function setWaitingForGesture(waiting) {
        if (waitingForGesture === waiting) return;
        waitingForGesture = waiting;
        if (waiting) document.addEventListener('click', retryOnGesture);
        else document.removeEventListener('click', retryOnGesture);
    }

    function retryOnGesture(event) {
        if (!event.isTrusted) return;
        if (idleDeadline && Date.now() >= idleDeadline) finishIdle();
        if (waitingForGesture) start();
    }

    function stop(message = '未开启', waitForGesture = false) {
        const previous = playback;
        playback = null;
        clearTimeout(pending?.timer);
        clearTimeout(clockTimer);
        pending = null;
        setWaitingForGesture(waitForGesture);
        clearBackgroundTimers();
        previous?.dispose();
        setState(message);
    }

    function waitForAutoplay() {
        const message = trigger.value === 'generation'
            ? '等待自动播放，请点一下页面。'
            : '等待自动播放，请点一下页面或保活按钮。';
        stop(message, true);
    }

    function syncPlayback(current) {
        if (playback !== current) return;

        const playing = current.isPlaying();
        if (playing) current.hasPlayed = true;
        setState(playing ? '音频播放中' : '音频已暂停，回到酒馆时会尝试恢复。', playing);
        if (!playing) scheduleAudioRetry(current);
    }

    function scheduleAudioRetry(current) {
        if (!document.hidden || !current.hasPlayed || pending || retryTimer !== undefined) return;
        if (!background) onVisibilityChange();
        if (!background || background.retry) return;

        retryTimer = setTimeout(() => {
            retryTimer = undefined;
            if (playback !== current || !document.hidden || !background || current.isPlaying() || pending) return;
            background.retry = '已尝试';
            void play(false, true);
        }, 500);
    }

    async function fetchWav(signal) {
        const response = await fetch(audioUrl, { signal });
        if (!response.ok) throw new Error('Keepalive audio could not be loaded');
        return response.arrayBuffer();
    }

    function createWavPlayback() {
        const element = document.createElement('audio');
        element.loop = true;
        element.preload = 'auto';
        if (!ios) element.src = audioUrl.href;
        element.hidden = true;
        const loading = ios ? new AbortController() : null;
        let blobUrl;

        const current = {
            isPlaying: () => !element.paused,
            async play() {
                if (loading && !blobUrl) {
                    // WKWebView may request media ranges that TT extension assets do not serve.
                    if (!wavBlob) {
                        const bytes = await fetchWav(loading.signal);
                        if (loading.signal.aborted) return;
                        wavBlob = new Blob([bytes], { type: 'audio/wav' });
                    }
                    blobUrl = URL.createObjectURL(wavBlob);
                    element.src = blobUrl;
                }
                await element.play();
            },
            dispose() {
                loading?.abort();
                element.pause();
                element.removeAttribute('src');
                element.load();
                if (blobUrl) URL.revokeObjectURL(blobUrl);
                element.remove();
            },
        };

        element.addEventListener('pause', () => syncPlayback(current));
        element.addEventListener('playing', () => syncPlayback(current));
        element.addEventListener('error', () => {
            if (playback === current) stop('音频加载失败，请重试。');
        });
        document.body.appendChild(element);
        return current;
    }

    function createWebAudioPlayback() {
        const context = new AudioContext();
        const loading = new AbortController();
        let source = null;

        const current = {
            isPlaying: () => source !== null && context.state === 'running',
            checkClock() {
                if (!current.isPlaying() || document.hidden) return;
                clearTimeout(clockTimer);
                const position = context.currentTime;
                clockTimer = setTimeout(() => {
                    if (playback === current && !document.hidden && current.isPlaying()
                        && context.currentTime === position) waitForAutoplay();
                }, 750);
            },
            async play(onContextResumed) {
                // Request resume in the original click before loading any assets.
                await context.resume();
                if (loading.signal.aborted) return;
                if (context.state !== 'running') throw new DOMException('Audio context is still suspended', 'NotAllowedError');
                onContextResumed?.();
                if (source) return;

                let buffer = decodedAudio;
                if (buffer?.sampleRate !== context.sampleRate) {
                    const bytes = await fetchWav(loading.signal);
                    if (loading.signal.aborted) return;
                    buffer = await context.decodeAudioData(bytes);
                    if (loading.signal.aborted) return;
                    decodedAudio = buffer;
                }

                const loop = context.createBufferSource();
                loop.buffer = buffer;
                loop.loop = true;
                loop.connect(context.destination);
                loop.start();
                source = loop;
            },
            dispose() {
                loading.abort();
                if (source) {
                    source.stop();
                    source.disconnect();
                }
                if (context.state !== 'closed') void context.close().catch(() => {});
            },
        };

        context.addEventListener('statechange', () => {
            if (playback === current && context.state !== 'running') clearTimeout(clockTimer);
            if (source) syncPlayback(current);
        });
        return current;
    }

    async function play(automatic = false, retry = false) {
        const current = playback;
        if (!current || pending || current.isPlaying()) return;

        const attempt = { retry, timer: undefined };
        pending = attempt;
        setState(retry ? '正在恢复音频…' : '正在启动音频…');
        // WebKit can leave resume pending after an interruption.
        const webAudio = mode.value === 'web-audio';
        attempt.timer = !retry && webAudio ? setTimeout(() => {
            if (pending !== attempt) return;
            if (current.isPlaying()) {
                pending = null;
                syncPlayback(current);
                return;
            }
            waitForAutoplay();
        }, 1500) : undefined;
        try {
            await current.play(() => clearTimeout(attempt.timer));
            if (pending !== attempt) return;
            if (retry && background && current.isPlaying()) {
                background.retry = '成功';
                saveDiagnostic();
            }
            syncPlayback(current);
        } catch (error) {
            if (pending !== attempt) return;
            if (retry) {
                if (background) {
                    background.retry = '未恢复';
                    saveDiagnostic();
                }
                syncPlayback(current);
            } else if ((automatic || webAudio || ios) && error.name === 'NotAllowedError') {
                waitForAutoplay();
            } else {
                stop(error.name === 'NotAllowedError' ? '请再次点击开启保活。' : '音频播放失败，请重试。');
            }
        } finally {
            clearTimeout(attempt.timer);
            if (pending === attempt) pending = null;
        }
    }

    function startWebRtcMode() {
        if (typeof RTCPeerConnection !== 'function') {
            setState('当前环境不支持本地 WebRTC，请选择音频模式。');
            return;
        }

        let session = null;
        const current = {
            dispose: closeConnection,
            resume() {
                if (session?.peers.some(peer => peer.connectionState === 'disconnected')) closeConnection();
                if (!session) void connect();
            },
        };

        function closeConnection() {
            const previous = session;
            session = null;
            if (!previous) return;
            clearTimeout(previous.timeout);
            if (previous.updatePulse) document.removeEventListener('visibilitychange', previous.updatePulse);
            clearInterval(previous.pulse);
            for (const peer of previous.peers) peer.close();
        }

        async function connect() {
            if (playback !== current || session) return;
            const attempt = { peers: [], timeout: undefined };
            session = attempt;
            function failed() {
                if (session !== attempt) return;
                closeConnection();
                setState('WebRTC 已断开，回到酒馆时会尝试重连。');
            }
            try {
                setState('正在建立本地 WebRTC…');
                const makePeer = () => {
                    const peer = new RTCPeerConnection({ iceServers: [] });
                    attempt.peers.push(peer);
                    return peer;
                };
                const sender = makePeer();
                const receiver = makePeer();
                // Keep ICE negotiation within this page; neither peer sends chat data.
                const relayCandidates = (from, to) => {
                    const queue = [];
                    from.onicecandidate = ({ candidate }) => {
                        if (!candidate || session !== attempt) return;
                        if (to.remoteDescription) void to.addIceCandidate(candidate).catch(failed);
                        else queue.push(candidate);
                    };
                    return () => Promise.all(queue.splice(0).map(candidate => to.addIceCandidate(candidate)));
                };
                const forward = relayCandidates(sender, receiver);
                const reverse = relayCandidates(receiver, sender);
                const channel = sender.createDataChannel('rita-keepalive', { ordered: false, maxRetransmits: 0 });
                receiver.ondatachannel = ({ channel: incoming }) => { attempt.incoming = incoming; };
                channel.onopen = () => {
                    if (session !== attempt) return;
                    const pulse = () => {
                        try {
                            if (channel.readyState === 'open') channel.send('1');
                        } catch {
                            failed();
                        }
                    };
                    clearTimeout(attempt.timeout);
                    attempt.updatePulse = () => {
                        if (document.hidden) {
                            attempt.pulse ??= setInterval(pulse, 15000);
                        } else if (attempt.pulse !== undefined) {
                            clearInterval(attempt.pulse);
                            attempt.pulse = undefined;
                        }
                    };
                    document.addEventListener('visibilitychange', attempt.updatePulse);
                    attempt.updatePulse();
                    setState('本地 WebRTC 已连接', true);
                };
                channel.onclose = failed;
                channel.onerror = failed;
                for (const peer of attempt.peers) {
                    peer.onconnectionstatechange = () => {
                        if (peer.connectionState === 'failed') failed();
                    };
                }
                attempt.timeout = setTimeout(failed, 5000);
                await sender.setLocalDescription(await sender.createOffer());
                await receiver.setRemoteDescription(sender.localDescription);
                await forward();
                await receiver.setLocalDescription(await receiver.createAnswer());
                await sender.setRemoteDescription(receiver.localDescription);
                await reverse();
            } catch {
                failed();
            }
        }

        playback = current;
        current.resume();
    }

    function start(automatic = false) {
        setWaitingForGesture(false);

        if (mode.value === 'webrtc') {
            startWebRtcMode();
            return;
        }

        if (mode.value === 'web-audio') {
            if (typeof AudioContext !== 'function') {
                setState('当前 WebView 不支持 Web Audio，请选择 WAV 循环。');
                return;
            }
            try {
                playback = createWebAudioPlayback();
            } catch {
                setState('Web Audio 无法启动，请重试或选择 WAV 循环。');
                return;
            }
        } else {
            playback = createWavPlayback();
        }

        void play(automatic);
    }

    function toggle() {
        if (idleDeadline && Date.now() >= idleDeadline) finishIdle();
        autoEnabled = button.getAttribute('aria-pressed') !== 'true';
        saveSettings();
        updateActivation(false);
    }

    function clearIdleTimer() {
        clearTimeout(idleTimer);
        idleTimer = undefined;
        idleDeadline = 0;
    }

    function finishIdle() {
        clearIdleTimer();
        if (!generationActive && document.body.dataset.generating !== 'true') stop(standbyMessage);
    }

    function syncGeneration(automatic = true) {
        const active = document.body.dataset.generating === 'true';
        if (active) {
            clearIdleTimer();
            if (!playback && !waitingForGesture) start(automatic);
        } else if (generationActive) {
            idleDeadline = Date.now() + 20000;
            idleTimer = setTimeout(finishIdle, 20000);
        } else if (!idleDeadline) {
            stop(standbyMessage);
        }
        generationActive = active;
    }

    function updateActivation(automatic = true) {
        if (autoEnabled && trigger.value === 'generation') {
            if (!generationObserver) {
                // TT 2.5.1 sets this on committed chat generation and clears it on teardown.
                generationObserver = new MutationObserver(() => syncGeneration());
                generationObserver.observe(document.body, { attributeFilter: ['data-generating'] });
            }
            syncGeneration(automatic);
        } else {
            generationObserver?.disconnect();
            generationObserver = undefined;
            generationActive = false;
            clearIdleTimer();
            if (!autoEnabled) {
                wavBlob = null;
                decodedAudio = null;
                stop();
            } else if (!playback) start(automatic);
        }
    }

    function onVisibilityChange() {
        if (document.hidden) {
            clearTimeout(clockTimer);
            if (!autoEnabled || background) return;
            background = lastBackground = {
                hiddenAt: Date.now(), mode: mode.selectedOptions[0].textContent, status: status.textContent,
            };
            saveDiagnostic();
            scheduleProbe();
        } else {
            resumeOnReturn();
        }
    }

    function resumeOnReturn() {
        if (document.visibilityState !== 'visible') return;
        const returned = Boolean(background);
        if (background) {
            background.returnedAt = Date.now();
            background = null;
            clearBackgroundTimers();
            saveDiagnostic();
            showDiagnostic();
        }
        if (idleDeadline && Date.now() >= idleDeadline) finishIdle();
        // An unresolved background resume must not block a foreground resume.
        if (pending?.retry) pending = null;
        if (mode.value === 'webrtc') playback?.resume();
        else {
            const current = playback;
            const resumed = play(true);
            if (ios && returned && current?.checkClock) {
                void resumed.then(() => {
                    if (playback === current) current.checkClock();
                });
            }
        }
    }

    mode.addEventListener('change', () => {
        if (mode.value !== 'wav') wavBlob = null;
        if (mode.value !== 'web-audio') decodedAudio = null;
        modeHelp.textContent = modeDetails[mode.value];
        saveSettings();
        if (!waitingForGesture) {
            if (autoEnabled && trigger.value === 'generation') syncGeneration(false);
            else setState('未开启');
        }
    });
    trigger.addEventListener('change', () => {
        saveSettings();
        updateActivation();
    });
    streamRefresh.addEventListener('change', () => {
        updateStreamRefresh();
        saveSettings();
    });
    updateStreamRefresh();
    button.addEventListener('click', toggle);
    floatingButton.addEventListener('click', toggle);
    document.addEventListener('visibilitychange', onVisibilityChange);
    document.addEventListener('resume', resumeOnReturn);
    window.addEventListener('pageshow', resumeOnReturn);
    window.addEventListener('focus', resumeOnReturn);
    window.addEventListener('pagehide', (event) => {
        if (event.persisted) return;
        background = null;
        generationObserver?.disconnect();
        clearIdleTimer();
        stop();
    });
    lastBackground = readSettings(diagnosticKey);
    showDiagnostic();
    updateActivation();
    if (document.hidden) onVisibilityChange();
})();
