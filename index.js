// Auto Copy — AI 답변 출력이 끝나면 전문을 클립보드에 복사한다.
// 입력창 오른쪽 버튼 하나로 켜고 끈다.

const MODULE = 'auto_copy';
const VERSION = '0.1.1';
const DEFAULTS = { enabled: true };

const ctx = () => SillyTavern.getContext();

function settings() {
    const ext = ctx().extensionSettings;
    if (!ext[MODULE]) ext[MODULE] = {};
    const s = ext[MODULE];
    for (const k of Object.keys(DEFAULTS)) {
        if (s[k] === undefined) s[k] = DEFAULTS[k];
    }
    return s;
}

// 자동 복사가 막혔을 때(탭이 뒤에 있음, iOS 등) 다시 시도할 글
let pending = null;

function legacyCopy(text) {
    try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;font-size:16px;';
        document.body.appendChild(ta);
        const prev = document.activeElement;
        ta.select();
        ta.setSelectionRange(0, text.length);
        const ok = document.execCommand('copy');
        ta.remove();
        if (prev && typeof prev.focus === 'function') prev.focus({ preventScroll: true });
        return ok;
    } catch {
        return false;
    }
}

async function writeClipboard(text) {
    if (navigator.clipboard?.writeText) {
        try {
            await navigator.clipboard.writeText(text);
            return true;
        } catch { /* 아래 방법으로 */ }
    }
    return legacyCopy(text);
}

async function copyNow(text, { quiet = false } = {}) {
    const ok = await writeClipboard(text);
    if (ok) {
        pending = null;
        flash();
        if (!quiet) toastr.success('답변을 복사했어요', '', { timeOut: 1500 });
        return true;
    }
    return false;
}

// ── 미리 걸어 두기 ─────────────────────────────────────────────
// Safari 등은 "사용자가 누른 순간"에 시작한 복사만 허용한다.
// 그래서 전송·재생성·스와이프를 누르는 순간 복사를 시작해 두고(내용은 Promise),
// 답변이 완성되면 그 Promise에 글을 채워 넣는다.
let armed = null;
const ARM_TARGETS = '#send_but, #mes_continue, #option_regenerate, #option_continue, .swipe_right';

function disarm() {
    const a = armed;
    if (!a) return;
    armed = null;
    clearTimeout(a.timer);
    a.reject(new Error('autocopy: cancelled'));
}

function arm() {
    if (!settings().enabled) return;
    if (!window.ClipboardItem || !navigator.clipboard?.write) return;
    disarm();
    let resolve, reject;
    const data = new Promise((res, rej) => { resolve = res; reject = rej; });
    data.catch(() => { });
    const a = { resolve, reject, started: false, result: null, timer: 0 };
    try {
        a.result = navigator.clipboard.write([new ClipboardItem({ 'text/plain': data })]).then(() => true, () => false);
    } catch {
        return;
    }
    // 눌렀는데 생성이 시작되지 않으면(이미 있는 스와이프 넘기기 등) 취소
    a.timer = setTimeout(() => { if (armed === a && !a.started) disarm(); }, 4000);
    // 생성이 끝났다는 신호 없이 멈춘 경우를 대비한 상한(10분)
    setTimeout(() => { if (armed === a) disarm(); }, 600000);
    armed = a;
}

function onGesture(e) {
    if (e.type === 'keydown') {
        if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
        if (e.target?.id !== 'send_textarea') return;
    } else if (!e.target?.closest?.(ARM_TARGETS)) {
        return;
    }
    arm();
}

function onGenerationStarted(type, _opts, dryRun) {
    if (dryRun || type === 'quiet' || type === 'impersonate') return;
    if (armed) armed.started = true;
}

function onGenerationEnded() {
    // 답변 없이 끝난 경우(오류 등) 걸어 둔 복사를 정리
    const a = armed;
    if (a) setTimeout(() => { if (armed === a) disarm(); }, 1500);
}

async function onMessageReceived(id, type) {
    if (!settings().enabled) return;
    if (type === 'first_message') return;
    const msg = ctx().chat?.[id];
    if (!msg || msg.is_user || msg.is_system) return;
    const text = String(msg.mes ?? '');
    if (!text.trim()) return;

    // 1) 누를 때 걸어 둔 복사가 있으면 거기에 채운다
    if (armed) {
        const a = armed;
        armed = null;
        clearTimeout(a.timer);
        a.resolve(new Blob([text], { type: 'text/plain' }));
        if (await a.result) {
            pending = null;
            flash();
            toastr.success('답변을 복사했어요', '', { timeOut: 1500 });
            return;
        }
    }

    // 2) 바로 복사
    if (await copyNow(text)) return;

    // 3) 브라우저가 막은 경우: 화면으로 돌아오면 다시 시도하고, 눌러서 복사할 알림도 띄운다
    pending = text;
    const why = window.isSecureContext
        ? '브라우저가 자동 복사를 막았어요.'
        : 'http 주소로 접속 중이라 자동 복사가 안 돼요.';
    toastr.warning(`${why} 여기를 누르면 복사돼요.`, 'Auto Copy', {
        timeOut: 8000,
        extendedTimeOut: 4000,
        onclick: () => { if (pending) copyNow(pending); },
    });
}

function retryPending() {
    if (pending && settings().enabled && document.visibilityState === 'visible') {
        copyNow(pending);
    }
}

function flash() {
    const el = document.getElementById('autocopy_toggle');
    if (!el) return;
    el.classList.remove('autocopy-flash');
    void el.offsetWidth;
    el.classList.add('autocopy-flash');
}

function renderButton() {
    const el = document.getElementById('autocopy_toggle');
    if (!el) return;
    const on = settings().enabled;
    el.classList.toggle('autocopy-on', on);
    el.classList.toggle('fa-clipboard-check', on);
    el.classList.toggle('fa-clipboard', !on);
    el.title = `자동 복사: ${on ? '켜짐' : '꺼짐'} (누르면 ${on ? '끄기' : '켜기'}) · v${VERSION}`;
    el.setAttribute('aria-pressed', String(on));
}

function toggle() {
    const s = settings();
    s.enabled = !s.enabled;
    if (!s.enabled) { pending = null; disarm(); }
    ctx().saveSettingsDebounced();
    renderButton();
    toastr.info(`자동 복사 ${s.enabled ? '켜짐' : '꺼짐'}`, '', { timeOut: 1200 });
}

function addButton() {
    if (document.getElementById('autocopy_toggle')) return;
    const host = document.getElementById('rightSendForm');
    if (!host) return;
    const el = document.createElement('div');
    el.id = 'autocopy_toggle';
    el.className = 'fa-solid fa-clipboard interactable';
    el.tabIndex = 0;
    el.setAttribute('role', 'button');
    el.addEventListener('click', toggle);
    el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            e.stopPropagation();
            toggle();
        }
    });
    host.prepend(el);
    renderButton();
}

jQuery(async () => {
    const c = ctx();
    settings();
    addButton();
    c.eventSource.on(c.eventTypes.MESSAGE_RECEIVED, onMessageReceived);
    c.eventSource.on(c.eventTypes.GENERATION_STARTED, onGenerationStarted);
    c.eventSource.on(c.eventTypes.GENERATION_ENDED, onGenerationEnded);
    document.addEventListener('click', onGesture, true);
    document.addEventListener('keydown', onGesture, true);
    window.addEventListener('focus', retryPending);
    document.addEventListener('visibilitychange', retryPending);
    globalThis.AutoCopy = { VERSION, settings, toggle, arm, get pending() { return pending; }, get armed() { return !!armed; } };
});
