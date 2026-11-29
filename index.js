(() => {
    const panelId = 'rita-tt-android-keepalive';
    const audioUrl = new URL('./keepalive.wav', import.meta.url);
    const settings = document.getElementById('extensions_settings2')
        || document.getElementById('extensions_settings');
    if (!settings || document.getElementById(panelId)) return;

    const panel = document.createElement('div');
    panel.id = panelId;
    panel.className = 'extension_container';
    panel.innerHTML = `
        <div class="inline-drawer">
            <div class="inline-drawer-toggle inline-drawer-header">
                <b>Rita 后台保活 · TT 安卓</b>
                <div class="inline-drawer-icon fa-solid fa-circle-chevron-down"></div>
            </div>
            <div class="inline-drawer-content">
                <p class="st-keepalive-help">音频模式在回到酒馆时尝试恢复。WebRTC 仅在生成时启动，无需配套 App。</p>
                <p class="st-keepalive-help">
                    <label for="rita-tt-android-keepalive-mode">保活方式</label>
                    <select id="rita-tt-android-keepalive-mode">
                        <option value="wav">WAV 循环（默认）</option>
                        <option value="web-audio">Web Audio（实验）</option>
                        <option value="webrtc">本地 WebRTC（仅生成时）</option>
                    </select>
                </p>
                <button id="rita-tt-android-keepalive-toggle" class="menu_button" type="button" aria-pressed="false">开启保活</button>
                <span id="rita-tt-android-keepalive-status" class="st-keepalive-status" role="status">未开启</span>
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
    let autoEnabled = typeof saved.autoEnabled === 'boolean' ? saved.autoEnabled : saved.wasEnabled !== false;

    function saveSettings() {
        try {
            localStorage.setItem(panelId, JSON.stringify({ mode: mode.value, autoEnabled }));
        } catch {
            // The current page can still play audio without saving preferences.
        }
    }

    function setState(message, playing = false) {
        const enabled = playback !== null;
        mode.disabled = enabled;
        button.textContent = enabled ? '关闭保活' : '开启保活';
        button.setAttribute('aria-pressed', String(enabled));
        floatingButton.setAttribute('aria-pressed', String(enabled));
        floatingButton.classList.toggle('st-keepalive-on', playing);
        floatingIcon.classList.toggle('fa-volume-high', enabled);
        floatingIcon.classList.toggle('fa-volume-xmark', !enabled);
        status.textContent = message;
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
                const resume = context.resume().then(onContextResumed);
                if (source) {
                    await resume;
                    return;
                }

                const decode = fetch(audioUrl, { signal: loading.signal })
                    .then(response => {
                        if (!response.ok) throw new Error('Keepalive audio could not be loaded');
                        return response.arrayBuffer();
                    })
                    .then(bytes => context.decodeAudioData(bytes));
                const [, buffer] = await Promise.all([resume, decode]);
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
        const { eventSource, event_types: events } = globalThis.SillyTavern?.getContext?.() ?? {};
        if (typeof RTCPeerConnection !== 'function' || !eventSource?.on || !eventSource?.removeListener
            || !events?.GENERATION_STARTED || !events?.GENERATION_ENDED || !events?.GENERATION_STOPPED) {
            setState('当前环境不支持本地 WebRTC 保活，请选择音频模式。');
            return;
        }

        let session = null;
        const current = {
            dispose() {
                for (const [event, handler] of listeners) eventSource.removeListener(event, handler);
                closeConnection();
            },
        };

        function closeConnection() {
            const previous = session;
            session = null;
            if (!previous) return;
            clearTimeout(previous.timeout);
            clearInterval(previous.pulse);
            for (const peer of previous.peers) peer.close();
        }

        function end() {
            closeConnection();
            if (playback === current) setState('已开启，等待生成。');
        }

        async function startGeneration(_type, _options, dryRun) {
            if (dryRun || playback !== current || session) return;
            const attempt = { peers: [], timeout: undefined };
            session = attempt;
            function failed() {
                if (session !== attempt) return;
                closeConnection();
                setState('WebRTC 未连通，下次生成再试。');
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
                    attempt.pulse = setInterval(pulse, 15000);
                    setState('本地 WebRTC 已连接（生成中）', true);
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

        const listeners = [
            [events.GENERATION_STARTED, (...args) => { void startGeneration(...args); }],
            [events.GENERATION_ENDED, end],
            [events.GENERATION_STOPPED, end],
        ];
        playback = current;
        for (const [event, handler] of listeners) eventSource.on(event, handler);
        setState('已开启，等待生成。');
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
        if (mode.value !== 'webrtc' && document.visibilityState === 'visible') void play();
    }

    mode.addEventListener('change', () => {
        saveSettings();
        if (!waitingForGesture) setState('未开启');
    });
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
