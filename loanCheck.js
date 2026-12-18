// Paytm "Pay Loan EMI" page: checks a list of loan numbers one by one and saves what the page shows for each.
// The list and the results live in chrome.storage.local ("loanCheck"); the popup starts/stops the run and shows the results.
// Nothing is ever paid: the "Proceed to Pay" / "Pay EMI" buttons are not touched.
(() => {
    if (window.__loanCheckLoaded) {
        return;
    }
    window.__loanCheckLoaded = true;

    const KEY = "loanCheck";
    const PAGE_ID = Math.random().toString(36).slice(2);
    const STALE_MS = 60000;      // a run whose page stopped reporting for this long can be taken over (page reloaded)
    const LOOKUP_TIMEOUT = 15000; // how long to wait for the details of one loan number
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    let running = false;

    const readState = () => new Promise((resolve) => {
        chrome.storage.local.get(KEY, (result) => resolve(chrome.runtime.lastError ? null : (result[KEY] || null)));
    });
    const writeState = (state) => new Promise((resolve) => {
        chrome.storage.local.set({ [KEY]: state }, () => resolve());
    });

    // ---- reading the page (class names on this site are generated, so everything is found by its text) ----
    const clean = (text) => String(text || "").replace(/\s+/g, " ").trim();

    function inputByLabel(text) {
        for (const label of document.querySelectorAll("label")) {
            if (clean(label.textContent).toLowerCase() === text.toLowerCase()) {
                const input = label.parentElement && label.parentElement.querySelector("input");
                if (input) {
                    return input;
                }
            }
        }
        return null;
    }

    // React-controlled input: set the value through the native setter, then tell the page it changed
    function setValue(input, value) {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
        input.focus();
        setter.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new Event("change", { bubbles: true }));
    }

    // the "EMI Details" box: label/value pairs such as Consumer Name -> Syeda Naaz Fatima
    function readDetails() {
        const nameLabel = Array.from(document.querySelectorAll("div, span, p"))
            .find((el) => el.children.length === 0 && clean(el.textContent).toLowerCase() === "consumer name");
        if (!nameLabel || !nameLabel.parentElement || !nameLabel.parentElement.parentElement) {
            return null;
        }
        const box = nameLabel.parentElement.parentElement;
        const pairs = [];
        for (const row of [box, ...box.querySelectorAll("*")]) {
            const kids = Array.from(row.children);
            if (kids.length === 2 && kids.every((kid) => kid.children.length === 0 && clean(kid.textContent))) {
                pairs.push([clean(kids[0].textContent), clean(kids[1].textContent)]);
            }
        }
        const name = (pairs.find(([label]) => label.toLowerCase() === "consumer name") || [])[1] || "";
        return name ? { name, pairs } : null;
    }

    // a message shown under the loan number box (the normal hint "Enter 14-16 digits Loan Number" is not an error)
    function readMessage(loanInput) {
        const item = loanInput.closest("li");
        if (!item) {
            return "";
        }
        const label = loanInput.parentElement && loanInput.parentElement.querySelector("label");
        let text = clean(item.textContent);
        if (label) {
            text = clean(text.replace(clean(label.textContent), ""));
        }
        text = clean(text.replace(loanInput.value, ""));
        return /^enter \d+-\d+ digits/i.test(text) ? "" : text;
    }

    async function lookUp(loan) {
        const input = inputByLabel("Loan Number");
        if (!input) {
            throw new Error("Loan Number box not found on this page");
        }
        // empty the box first so the details of the previous loan are gone before the new ones are read
        setValue(input, "");
        for (let i = 0; i < 8 && readDetails(); i++) {
            await sleep(400);
        }
        await sleep(300);
        setValue(input, loan);
        let last = "";
        let stable = 0;
        const started = Date.now();
        while (Date.now() - started < LOOKUP_TIMEOUT) {
            await sleep(400);
            const details = readDetails();
            const amountBox = inputByLabel("Amount");
            const amount = amountBox ? clean(amountBox.value) : "";
            if (details) {
                const signature = JSON.stringify([details.name, amount]);
                stable = signature === last ? stable + 1 : 0; // wait until the page stops changing
                last = signature;
                if (stable >= 1) {
                    return { ok: true, name: details.name, amount, pairs: details.pairs };
                }
            } else {
                const message = readMessage(input);
                if (message && Date.now() - started > 1500) {
                    return { ok: false, note: message };
                }
            }
        }
        return { ok: false, note: "No details came back (timed out)" };
    }

    // ---- small progress badge on the page ----
    let badge = null;
    function showBadge(text, stoppable) {
        if (!badge) {
            badge = document.createElement("div");
            badge.style.cssText = "position:fixed;right:16px;bottom:16px;z-index:2147483647;background:#1E2443;color:#fff;font:600 13px/1.3 Arial,sans-serif;padding:10px 14px;border-radius:10px;box-shadow:0 4px 14px rgba(0,0,0,.35);display:flex;gap:10px;align-items:center";
            const label = document.createElement("span");
            label.id = "contentJS-loanBadgeText";
            const stop = document.createElement("button");
            stop.textContent = "Stop";
            stop.style.cssText = "border:none;border-radius:6px;background:#fff;color:#1E2443;font:600 12px Arial;padding:4px 10px;cursor:pointer";
            stop.addEventListener("click", async () => {
                const state = await readState();
                if (state && state.status === "running") {
                    await writeState({ ...state, status: "stopped", message: "Stopped" });
                }
            });
            badge.append(label, stop);
            document.body.append(badge);
        }
        badge.firstChild.textContent = text;
        badge.lastChild.hidden = !stoppable;
    }
    function hideBadge() {
        if (badge) {
            badge.remove();
            badge = null;
        }
    }

    // ---- the run ----
    async function waitForForm() {
        for (let i = 0; i < 50; i++) { // up to ~20 s for the page to draw the form
            if (inputByLabel("Loan Number")) {
                return true;
            }
            await sleep(400);
        }
        return false;
    }

    async function run() {
        if (running || !location.pathname.includes("loan-emi-payment")) {
            return;
        }
        let state = await readState();
        if (!state || state.status !== "running") {
            return;
        }
        if (state.owner && state.owner !== PAGE_ID && Date.now() - (state.beat || 0) < STALE_MS) {
            return; // another tab is already running it
        }
        running = true;
        try {
            await writeState({ ...state, owner: PAGE_ID, beat: Date.now() });
            if (!(await waitForForm())) {
                state = await readState();
                await writeState({ ...state, status: "stopped", message: "The loan form was not found on the Paytm page. Open Paytm > Loan EMI and sign in, then start again." });
                return;
            }
            const lender = inputByLabel("Lender");
            if (lender && !/bajaj/i.test(lender.value)) {
                state = await readState();
                await writeState({ ...state, status: "stopped", message: `Lender on the page is "${lender.value}". Select Bajaj Finance first, then start again.` });
                return;
            }
            for (;;) {
                state = await readState();
                if (!state || state.status !== "running" || state.owner !== PAGE_ID) {
                    break;
                }
                const index = state.items.findIndex((item) => item.status === "pending");
                if (index < 0) {
                    await writeState({ ...state, status: "done", message: "Finished" });
                    break;
                }
                const done = state.items.filter((item) => item.status !== "pending").length;
                showBadge(`Loan check ${done + 1} of ${state.items.length}`, true);
                let result;
                try {
                    result = await lookUp(state.items[index].loan);
                } catch (error) {
                    result = { ok: false, note: error.message };
                }
                state = await readState(); // read again: the list may have been stopped or cleared meanwhile
                if (!state || state.status !== "running" || state.owner !== PAGE_ID) {
                    break;
                }
                const item = state.items[index];
                if (item && item.status === "pending") {
                    state.items[index] = result.ok
                        ? { ...item, status: "ok", name: result.name, amount: result.amount, details: result.pairs.filter(([label]) => label.toLowerCase() !== "consumer name"), checkedAt: new Date().toISOString() }
                        : { ...item, status: "error", note: result.note, checkedAt: new Date().toISOString() };
                }
                state.beat = Date.now();
                await writeState(state);
                await sleep(1500 + Math.random() * 1000); // not too fast
            }
        } finally {
            running = false;
            hideBadge();
        }
    }

    // the popup starts a run by saving status "running"; a page that loads (or is already open) in the middle of one continues it
    chrome.storage.onChanged.addListener((changes, area) => {
        if (area === "local" && changes[KEY] && chrome.runtime.id && document.visibilityState === "visible") {
            const next = changes[KEY].newValue;
            if (next && next.status === "running" && !next.owner) {
                run();
            }
        }
    });
    run();
    // a run left behind by a closed or reloaded tab is picked up again
    setInterval(async () => {
        if (!chrome.runtime.id || running || document.visibilityState !== "visible") {
            return;
        }
        const state = await readState();
        if (state && state.status === "running" && Date.now() - (state.beat || 0) > STALE_MS) {
            run();
        }
    }, 5000);
})();
