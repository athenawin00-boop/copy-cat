// Auto Copy — AI 답변 출력이 끝나면 전문을 클립보드에 복사한다.
// 입력창 오른쪽 버튼 하나로 켜고 끈다.

const MODULE = 'auto_copy';
const VERSION = '0.1.0';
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

async function onMessageReceived(id, type) {
    if (!settings().enabled) return;
    if (type === 'first_message') return;
    const msg = ctx().chat?.[id];
    if (!msg || msg.is_user || msg.is_system) return;
    const text = String(msg.mes ?? '');
    if (!text.trim()) return;

    if (await copyNow(text)) return;

    // 브라우저가 막은 경우: 화면으로 돌아오면 다시 시도하고, 눌러서 복사할 알림도 띄운다
    pending = text;
    toastr.warning('브라우저가 자동 복사를 막았어요. 여기를 누르면 복사돼요.', 'Auto Copy', {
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
    if (!s.enabled) pending = null;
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
    window.addEventListener('focus', retryPending);
    document.addEventListener('visibilitychange', retryPending);
    globalThis.AutoCopy = { VERSION, settings, toggle, get pending() { return pending; } };
});
