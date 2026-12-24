// Public entry point. The release contains no password or plaintext plugin module.
const release = {"version":"1.10.0","salt":"ZMvSENjTVdpMoqCH2vP+kA==","hash":"Fuq9/QaPqsHM5E4ouph4JuMLyefgy4mjkrDuoRztPE4="};
const utf8 = new TextEncoder();
const subtle = globalThis.crypto?.subtle;
const panelId = 'rita-tt-android-keepalive';
const accessEntry = {namespace:'rita-sillytavern-background-audio', key:'unlock'};
let ttStore;
function unbase64(value) {
    if (Uint8Array.fromBase64) return Uint8Array.fromBase64(value);
    const raw = atob(value);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    return bytes;
}

// Only persist a non-exportable AES decrypt key in this origin's IndexedDB.
function deviceKey(operation, key) {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open('rita-local-unlock', 1);
        let expired = false;
        let tx;
        const timer = setTimeout(() => {
            expired = true;
            try { tx?.abort(); } catch { /* Transaction already ended. */ }
            reject();
        }, 3500);
        const fail = () => { clearTimeout(timer); expired = true; reject(); };
        request.onblocked = request.onerror = fail;
        request.onupgradeneeded = () => request.result.createObjectStore('access');
        request.onsuccess = () => {
            const db = request.result;
            if (expired) return db.close();
            try {
                tx = db.transaction('access', operation === 'get' ? 'readonly' : 'readwrite');
                const store = tx.objectStore('access');
                const result = operation === 'put'
                    ? store.put({key, salt:release.salt}, 'current')
                    : store[operation]('current');
                tx.oncomplete = () => { clearTimeout(timer); resolve(result.result); };
                tx.onabort = fail;
            } catch {
                fail();
            } finally {
                db.close();
            }
        };
    });
}

async function derive(password) {
    const material = await subtle.importKey('raw', utf8.encode(password), 'PBKDF2', false, ['deriveKey']);
    return subtle.deriveKey({
        name:'PBKDF2', salt:unbase64(release.salt), iterations:600000, hash:'SHA-256',
    }, material, {name:'AES-GCM', length:256}, false, ['decrypt']);
}

class InvalidKey extends Error {}
class PackageError extends Error {}

async function decrypt(key, part, kind) {
    try {
        return await subtle.decrypt({
            name:'AES-GCM', iv:part.subarray(0,12),
            additionalData:utf8.encode('rita-keepalive/' + kind + '/v2/' + release.version),
        }, key, part.subarray(12));
    } catch (error) {
        if (error.name === 'OperationError') throw new InvalidKey();
        throw error;
    }
}

async function importAccess(bytes) {
    try {
        if (bytes.length !== 32) throw new InvalidKey();
        return await subtle.importKey('raw',bytes,'AES-GCM',false,['decrypt']);
    } finally {
        bytes.fill(0);
    }
}

async function readSyncKey() {
    await (window.__TAURITAVERN__?.ready ?? window.__TAURITAVERN_MAIN_READY__);
    const store = window.__TAURITAVERN__?.api?.extension?.store;
    if (!store?.tryGetJson || !store.setJson) return;
    ttStore = store;
    const {found,value} = await store.tryGetJson(accessEntry);
    if (!found || value?.locked === true) return;
    if (value?.v !== 1 || value.salt !== release.salt || typeof value.access !== 'string'
        || !/^[A-Za-z0-9+/]{43}=$/.test(value.access)) throw new InvalidKey();
    return importAccess(unbase64(value.access));
}

// A remembered 1.6 key can open this envelope without exporting the password key.
async function saveSyncKey(key, wrapped) {
    const raw = new Uint8Array(await decrypt(key,wrapped,'key'));
    try {
        const value = {v:1,salt:release.salt,access:btoa(String.fromCharCode(...raw))};
        await ttStore.setJson({...accessEntry,value});
    } finally {
        raw.fill(0);
    }
}

async function loadModule(key, synced = false) {
    let packet;
    try {
        const url = new URL('./rita.package.json', import.meta.url);
        url.searchParams.set('v', release.version);
        const response = await fetch(url, {cache:'no-store', redirect:'error'});
        if (!response.ok) throw new PackageError();
        packet = unbase64((await response.json()).payload);
        const hash = new Uint8Array(await subtle.digest('SHA-256', packet));
        if (btoa(String.fromCharCode(...hash)) !== release.hash) throw new PackageError();
    } catch {
        throw new PackageError();
    }
    const wrapped = packet.slice(0,60);
    const access = synced ? key : await importAccess(new Uint8Array(await decrypt(key,wrapped,'key')));
    const bytes = await decrypt(access,packet.subarray(60),'module');
    const url = URL.createObjectURL(new Blob([bytes], {type:'text/javascript'}));
    try {
        return {module:await import(url),wrapped};
    } finally {
        URL.revokeObjectURL(url);
    }
}

function message(error, automatic) {
    if (error instanceof PackageError) return '加密包缺失或版本不符。请更新 Rita 后重试。';
    if (error instanceof InvalidKey) return automatic
        ? '本机记录已失效，请重新输入插件密码。'
        : '密码不正确，请检查大小写后重试。';
    return '无法启动 Rita。请重新打开酒馆，或检查 WebView 是否支持安全解锁。';
}

function start(content, {module,wrapped}, {localKey, synced = false, notice = ''}) {
    const style = document.createElement('style');
    style.textContent = module.css;
    const host = document.createElement('div');
    const access = document.createElement('div');
    access.className = 'rita-device';
    access.innerHTML = '<span aria-live="polite"></span><button type="button" id="rita-lock">忘记本机并锁定</button>';
    const label = access.querySelector('span');
    const summary = content.closest('.inline-drawer').querySelector('.rita-summary');
    const device = { access, label, summary };
    const lock = access.querySelector('button');
    label.textContent = notice || (localKey ? '已记住本机' : '仅本次解锁');
    if (!localKey) lock.textContent = '锁定插件';
    const sync = document.createElement('button');
    const hint = document.createElement('p');
    function showSynced() {
        synced = true;
        sync.remove();
        label.textContent = '已开启 TT 同步解锁';
        lock.textContent = '清除凭据并锁定';
        hint.textContent = '同步范围请选「扩展商店」。清除后，已保存的备份仍可解锁。';
    }
    if (ttStore && (synced || localKey)) {
        hint.className = 'rita-sync-note';
        sync.id = 'rita-enable-sync';
        sync.type = 'button';
        sync.textContent = '开启 TT 同步解锁';
        hint.textContent = '开启后，拿到含凭据备份的人也能使用 Rita。';
        access.append(sync,hint);
        if (synced) showSynced();
        else sync.addEventListener('click', () => device.confirm?.(sync, '开启 TT 同步解锁？',
            '含凭据的同步副本和备份可直接解锁 Rita。请只同步到可信设备和服务。', '开启同步', async () => {
            sync.disabled = lock.disabled = true;
            try {
                await saveSyncKey(localKey,wrapped);
                showSynced();
            } catch {
                label.textContent = '凭据未写入 TT，请重试。';
            } finally {
                sync.disabled = lock.disabled = false;
            }
        }));
    }
    const dispose = module.default(host, unbase64(module.audio), device);
    content.replaceChildren(style, host);
    summary.hidden = false;
    content.closest('.inline-drawer').querySelector('.rita-pending').hidden = true;
    lock.addEventListener('click', () => {
        const message = '锁定后，本页的保活、亮屏和提醒都会停止。' + (synced
            ? '本机和 TT 同步记录中的凭据将被清除。已经发出的备份和其他设备保存的本机授权仍然有效。'
            : localKey ? '这台设备下次需要重新解锁。' : '本次解锁会失效。');
        device.confirm?.(lock, lock.textContent + '？', message, '确认锁定', clearAndLock, true);
    });

    async function clearAndLock() {
        lock.disabled = sync.disabled = true;
        try {
            if (localKey) await deviceKey('delete');
            // An explicit empty entry propagates on incremental sync as well as mirror sync.
            if (synced) await ttStore.setJson({...accessEntry,value:{v:1,locked:true}});
        } catch {
            label.textContent = '未能清除全部凭据，请重试。';
            lock.disabled = sync.disabled = false;
            return;
        }
        dispose();
        showForm(content);
    }
}

function showForm(content, warning = '') {
    content.closest('.inline-drawer').querySelector('.rita-summary').hidden = true;
    content.closest('.inline-drawer').querySelector('.rita-pending').hidden = false;
    content.innerHTML = `
        <form class="rita-access" method="dialog" novalidate>
            <input type="text" hidden autocomplete="username" value="Rita后台保活" readonly>
            <div class="rita-intro">
                <svg class="rita-emblem" viewBox="0 0 44 44" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
                    <path d="M5 21v2m5-7v12m24-12v12m5-7v2M17 19v-4a5 5 0 0 1 10 0v4"/>
                    <rect x="14" y="19" width="16" height="14" rx="4"/><path d="M22 25v3"/>
                </svg>
                <div><strong>解锁 Rita</strong><p>输入插件密码后即可使用保活。</p></div>
            </div>
            <label for="rita-password">插件密码</label>
            <div class="rita-entry">
                <input type="password" id="rita-password" placeholder="输入密码" autocomplete="current-password"
                    required autocapitalize="none" autocorrect="off" spellcheck="false" enterkeyhint="go" aria-describedby="rita-error">
                <button type="button" class="rita-reveal" aria-label="显示密码" aria-pressed="false">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
                        <path d="M2 12s3.8-7 10-7 10 7 10 7-3.8 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>
                        <path class="rita-slash" d="M4 4l16 16"/>
                    </svg>
                </button>
            </div>
            <p id="rita-error" role="alert" aria-atomic="true"></p>
            <label class="rita-remember"><input type="checkbox" checked>记住本机，下次自动解锁</label>
            ${ttStore ? `<div class="rita-share">
                <label class="rita-remember"><input id="rita-sync" type="checkbox" checked aria-describedby="rita-sync-warning">随 TT 同步解锁</label>
                <p id="rita-sync-warning">拿到含凭据备份的人也能使用 Rita。</p>
            </div>` : ''}
            <button type="submit" class="rita-unlock">解锁 Rita</button>
        </form>`;
    const form = content.querySelector('form');
    const field = form.querySelector('#rita-password');
    const eye = form.querySelector('.rita-reveal');
    const remember = form.querySelector('[type=checkbox]');
    const sync = form.querySelector('#rita-sync');
    if (sync) remember.addEventListener('change', () => {
        sync.disabled = !remember.checked;
        if (!remember.checked) sync.checked = false;
    });
    const submit = form.querySelector('[type=submit]');
    const error = form.querySelector('#rita-error');
    error.textContent = warning;
    if (!subtle) {
        error.textContent = '当前环境不支持安全解锁。请使用新版 TT，或通过 HTTPS、localhost 打开酒馆。';
        field.disabled = eye.disabled = submit.disabled = remember.disabled = true;
        return;
    }
    function reveal(visible) {
        field.type = visible ? 'text' : 'password';
        eye.setAttribute('aria-pressed', String(visible));
        eye.setAttribute('aria-label', visible ? '隐藏密码' : '显示密码');
    }
    eye.addEventListener('click', () => reveal(field.type === 'password'));
    field.addEventListener('input', () => {
        error.textContent = '';
        field.removeAttribute('aria-invalid');
    });
    form.addEventListener('submit', async event => {
        event.preventDefault();
        if (submit.disabled) return;
        const password = field.value.trim();
        if (!password) {
            error.textContent = '请先输入插件密码。';
            field.setAttribute('aria-invalid','true');
            field.focus();
            return;
        }
        reveal(false);
        error.textContent = '';
        field.readOnly = eye.disabled = submit.disabled = remember.disabled = true;
        if (sync) sync.disabled = true;
        submit.textContent = '正在解锁…';
        try {
            const key = await derive(password);
            const loaded = await loadModule(key);
            if (!form.isConnected) return;
            field.value = '';
            const state = {};
            try {
                if (remember.checked) {
                    await deviceKey('put',key);
                    state.localKey = key;
                } else await deviceKey('delete');
            } catch {
                if (remember.checked) state.notice = '本机无法保存，下次需重新输入。';
            }
            if (remember.checked && sync?.checked) {
                try {
                    await saveSyncKey(key,loaded.wrapped);
                    state.synced = true;
                } catch {
                    state.notice = state.localKey ? '已记住本机，未能保存同步凭据。' : '无法保存凭据，仅本次解锁。';
                }
            }
            start(content,loaded,state);
        } catch (cause) {
            error.textContent = message(cause,false);
            field.readOnly = eye.disabled = submit.disabled = remember.disabled = false;
            if (sync) sync.disabled = !remember.checked;
            submit.textContent = '解锁 Rita';
            if (cause instanceof InvalidKey) {
                field.setAttribute('aria-invalid','true');
                field.focus();
                field.select();
            }
        }
    });
}

async function init() {
    const settings = document.getElementById('extensions_settings2') || document.getElementById('extensions_settings');
    if (!settings || document.getElementById(panelId)) return;
    const panel = document.createElement('div');
    panel.id = panelId;
    panel.className = 'extension_container';
    panel.innerHTML = `<div class="inline-drawer">
        <div class="inline-drawer-toggle inline-drawer-header">
            <b>Rita后台保活</b><span class="rita-summary" hidden></span><span class="rita-pending" hidden>待解锁</span>
            <div class="inline-drawer-icon fa-solid fa-circle-chevron-down"></div>
        </div>
        <div class="inline-drawer-content"><div class="rita-content">正在检查本机记录…</div></div>
    </div>`;
    settings.appendChild(panel);
    const content = panel.querySelector('.rita-content');
    if (!subtle) return showForm(content);
    let notice = '';
    const [saved, shared] = await Promise.all([
        deviceKey('get').catch(() => null),
        readSyncKey().catch(cause => {
            notice = cause instanceof InvalidKey ? '同步凭据已失效。' : '未能读取 TT 同步凭据。';
        }),
    ]);
    const localKey = saved?.salt === release.salt && saved.key?.extractable === false ? saved.key : null;
    if (shared) {
        try {
            return start(content,await loadModule(shared,true),{synced:true,localKey});
        } catch (cause) {
            if (!(cause instanceof InvalidKey)) return showForm(content,message(cause,true));
            notice = '同步凭据已失效。';
        }
    }
    if (localKey) {
        try {
            return start(content,await loadModule(localKey),{localKey,notice});
        } catch (cause) {
            return showForm(content,message(cause,true));
        }
    }
    showForm(content,notice);
}

void init();
