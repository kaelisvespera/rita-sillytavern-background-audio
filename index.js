(() => {
    const panelId = 'rita-tt-android-keepalive';
    const audioUrl = new URL('./keepalive.wav', import.meta.url);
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
                        <p class="rita-footnote">不生成时也会运行。持续开启会耗电，安卓省电时仍可能中断。</p>
                    </div>
                    <div class="rita-option">
                        <label class="rita-option-line rita-switch-row">
                            <span>后台流式刷新</span>
                            <input id="rita-tt-stream-refresh" type="checkbox" aria-describedby="rita-tt-stream-refresh-help">
                        </label>
                        <p id="rita-tt-stream-refresh-help" class="st-keepalive-help">切到后台时，尽快处理已收到的文字。页面被系统挂起后，刷新也会停。</p>
                    </div>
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
    const streamRefresh = panel.querySelector('#rita-tt-stream-refresh');
    const streamHelp = panel.querySelector('#rita-tt-stream-refresh-help');
    let undoStreamRefresh = null;
    let playback = null;
    let pending = null;
    let waitingForGesture = false;

    let saved = {};
    try {
        saved = JSON.parse(localStorage.getItem(panelId)) || {};
    } catch {
        // Storage can be unavailable in private or embedded contexts.
    }
    if (['web-audio', 'webrtc'].includes(saved.mode)) mode.value = saved.mode;
    const modeHelp = panel.querySelector('#rita-tt-android-keepalive-mode-help');
    modeHelp.textContent = modeDetails[mode.value];
    streamRefresh.checked = saved.streamRefresh === true;
    let autoEnabled = typeof saved.autoEnabled === 'boolean' ? saved.autoEnabled : saved.wasEnabled !== false;

    function saveSettings() {
        try {
            localStorage.setItem(panelId, JSON.stringify({ mode: mode.value, autoEnabled, streamRefresh: streamRefresh.checked }));
        } catch {
            // The current page can still play audio without saving preferences.
        }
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
        const enabled = playback !== null;
        if (mode.disabled !== enabled) {
            mode.disabled = enabled;
            button.textContent = enabled ? '关闭保活' : '开启保活';
            button.setAttribute('aria-pressed', String(enabled));
            floatingButton.setAttribute('aria-pressed', String(enabled));
            floatingIcon.classList.toggle('fa-volume-high', enabled);
            floatingIcon.classList.toggle('fa-volume-xmark', !enabled);
        }
        floatingButton.classList.toggle('st-keepalive-on', playing);
        if (status.textContent !== message) status.textContent = message;
        status.classList.toggle('st-keepalive-on', playing);
    }

    function stop(message = '未开启') {
        const previous = playback;
        playback = null;
        pending = null;
        waitingForGesture = false;
        previous?.dispose();
        setState(message);
    }

    function waitForGesture() {
        stop('等待自动播放，请点一下页面或保活按钮。');
        waitingForGesture = true;
    }

    function syncPlayback(current) {
        if (playback !== current) return;

        const playing = current.isPlaying();
        setState(playing ? '音频播放中' : '音频已暂停，回到酒馆时会尝试恢复。', playing);
    }

    function createWavPlayback() {
        const element = document.createElement('audio');
        element.loop = true;
        element.preload = 'auto';
        element.src = audioUrl.href;
        element.hidden = true;

        const current = {
            isPlaying: () => !element.paused,
            play: () => element.play(),
            dispose() {
                element.pause();
                element.removeAttribute('src');
                element.load();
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
            async play(onContextResumed) {
                // Request resume in the original click before loading any assets.
                await context.resume();
                onContextResumed?.();
                if (source || loading.signal.aborted) return;

                const response = await fetch(audioUrl, { signal: loading.signal });
                if (!response.ok) throw new Error('Keepalive audio could not be loaded');
                const bytes = await response.arrayBuffer();
                if (loading.signal.aborted) return;
                const buffer = await context.decodeAudioData(bytes);
                if (loading.signal.aborted) return;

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
            if (source) syncPlayback(current);
        });
        return current;
    }

    async function play(automatic = false) {
        const current = playback;
        if (!current || pending === current || current.isPlaying()) return;

        pending = current;
        setState('正在启动音频…');
        // When autoplay is blocked, AudioContext.resume() can stay pending.
        const timer = automatic && mode.value === 'web-audio' ? setTimeout(() => {
            if (playback !== current || current.isPlaying()) return;
            waitForGesture();
            if (navigator.userActivation?.isActive) start();
        }, 1500) : undefined;
        try {
            await current.play(() => clearTimeout(timer));
            syncPlayback(current);
        } catch (error) {
            if (playback === current) {
                if (automatic && error.name === 'NotAllowedError') waitForGesture();
                else stop(error.name === 'NotAllowedError' ? '请再次点击开启保活。' : '音频播放失败，请重试。');
            }
        } finally {
            clearTimeout(timer);
            if (pending === current) pending = null;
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
        waitingForGesture = false;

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
        autoEnabled = !playback;
        saveSettings();
        if (autoEnabled) start();
        else stop();
    }

    function resumeOnReturn() {
        if (document.visibilityState !== 'visible') return;
        if (mode.value === 'webrtc') playback?.resume();
        else void play();
    }

    mode.addEventListener('change', () => {
        modeHelp.textContent = modeDetails[mode.value];
        saveSettings();
        if (!waitingForGesture) setState('未开启');
    });
    streamRefresh.addEventListener('change', () => {
        updateStreamRefresh();
        saveSettings();
    });
    updateStreamRefresh();
    button.addEventListener('click', toggle);
    floatingButton.addEventListener('click', toggle);
    // The original toggle and the Umbrella slot handle their own clicks first.
    document.addEventListener('click', event => {
        if (waitingForGesture && event.isTrusted) start();
    });
    document.addEventListener('visibilitychange', resumeOnReturn);
    document.addEventListener('resume', resumeOnReturn);
    window.addEventListener('pageshow', resumeOnReturn);
    window.addEventListener('focus', resumeOnReturn);
    window.addEventListener('pagehide', (event) => {
        if (!event.persisted && playback) stop();
    });
    if (autoEnabled) start(true);
})();
