// Search page: remember every mobile number that is searched and list them
// on the right side of the page ("5 mins ago"). Click a number to search it
// again, click the cross to delete it.
// Saved in chrome.storage.local under "searchedNumbers" as
//   { "9876543210": { firstSearchedAt, lastSearchedAt, count }, ... }
//
// Account aggregator password = last 4 digits of the searched number + year of birth ("32102002").
// The year of birth is read from the customer page that opens after the search. It is kept only for the
// browser session (chrome.storage.session, gone when the browser closes), never in long-term storage:
//   "lastSearchedNumber": "9876543210"
//   "searchPasswords": { "9876543210": { last4, year, password }, ... }
// Everything read from a customer page is checked against the application id (AID): the first customer page
// that opens after a search fixes the AID of that number; after that only pages with the same AID are used,
// so another customer's name / date of birth can never be saved under the wrong number.
//   "searchBinding": { number: "9876543210", aid: null | "A177513758", tab: "<id of the tab that searched>", at: <time> }
// The AID is fixed only by a customer page that is open in the tab where the search was made (other tabs that
// already show some customer are ignored), is on screen, and opens within 2 minutes of the search.
// The customer name (shown at the top of the customer pages) is kept in long-term storage, in the same list:
//   "searchedNumbers": { "9876543210": { ..., name: "NTBCUSTOMER", aid: "A102077124" }, ... }
// (aid = application id, shown under the name in the header of the customer pages)
(function () {
    const STORAGE_KEY = "searchedNumbers";
    const SEARCH_PAGE = "/searchmain";
    const NUMBER_INPUT = 'input.mobile-input[data-id="mobileNumber"]';
    const SEARCH_BUTTON = "button.proceedBtn";
    const PANEL_ID = "contentJS-searchedNumbers";
    const LAST_KEY = "lastSearchedNumber";
    const PASSWORD_KEY = "searchPasswords";
    const BINDING_KEY = "searchBinding";
    const TAB_KEY = "contentJS-searchTab"; // in the page's own sessionStorage: belongs to this browser tab only
    const BIND_WINDOW_MS = 120000; // the customer page must open within 2 minutes of the search
    const NAME_ELEMENT = "p.customerName";
    const DOB_INPUT = 'input[data-id="dob"]';
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

    // chrome.storage.session; the background script opens it to content scripts. Never throws.
    async function sessionGet(key) {
        try {
            return (await chrome.storage.session.get(key))[key];
        } catch (error) {
            return undefined;
        }
    }
    async function sessionSet(values) {
        try {
            await chrome.storage.session.set(values);
        } catch (error) {
            // session storage not available yet: the password is simply not saved
        }
    }

    const onSearchPage = () => location.pathname.toLowerCase().includes(SEARCH_PAGE);

    // ---------- saving ----------
    function readNumber(button) {
        const root = button.getRootNode ? button.getRootNode() : document;
        const input = root.querySelector(NUMBER_INPUT) || document.querySelector(NUMBER_INPUT);
        const number = input ? String(input.value).trim() : "";
        return /^\d{10}$/.test(number) ? number : null;
    }

    function updateSaved(change) {
        chrome.storage.local.get(STORAGE_KEY, (result) => {
            if (chrome.runtime.lastError) {
                return;
            }
            const saved = result[STORAGE_KEY] || {};
            change(saved);
            chrome.storage.local.set({ [STORAGE_KEY]: saved });
        });
    }

    async function startPassword(number) {
        // a new search of this number: its password is built again from the customer page that opens next
        const passwords = (await sessionGet(PASSWORD_KEY)) || {};
        delete passwords[number];
        // the name is read again from the customer page that opens after this search
        let tab = null;
        try {
            tab = crypto.randomUUID();
            sessionStorage.setItem(TAB_KEY, tab);
        } catch (error) {
            tab = null; // no tab storage: the time window below is then the only check
        }
        await sessionSet({ [LAST_KEY]: number, [PASSWORD_KEY]: passwords, [BINDING_KEY]: { number, aid: null, tab, at: Date.now() } });
    }

    async function removePassword(number) {
        const passwords = (await sessionGet(PASSWORD_KEY)) || {};
        delete passwords[number];
        await sessionSet({ [PASSWORD_KEY]: passwords });
    }

    // customer name shown in the header of the customer pages ("NTBCUSTOMER")
    // The customer header that is on screen. The site can keep the header of an earlier page in the document
    // (hidden), so the first match is not always the current customer.
    function visibleHeader() {
        return Array.from(document.querySelectorAll(NAME_ELEMENT)).find((element) => {
            const box = element.getBoundingClientRect();
            return box.width > 0 && box.height > 0 && getComputedStyle(element).visibility !== "hidden";
        }) || null;
    }

    function readCustomerName() {
        const element = visibleHeader();
        const name = element ? element.textContent.replace(/\s+/g, " ").trim() : "";
        return name || null;
    }

    // application id ("A177513758") shown under the customer name
    function readAid() {
        const element = visibleHeader();
        const text = element && element.parentElement ? element.parentElement.querySelector("p.blackText") : null;
        const aid = text ? text.textContent.trim() : "";
        return /^A\d{5,}$/.test(aid) ? aid : null;
    }

    // The first customer page after a search fixes the AID (and name) of the searched number.
    // Later pages count only when their AID is the same one.
    async function updateCustomer() {
        const aid = readAid();
        if (!aid) {
            return;
        }
        const binding = await sessionGet(BINDING_KEY);
        if (!binding || binding.aid) {
            return; // nothing searched yet, or the AID is already fixed for this search
        }
        // only the tab that made the search, while it is on screen, shortly after the search
        let ownTab = null;
        try {
            ownTab = sessionStorage.getItem(TAB_KEY);
        } catch (error) {
            ownTab = null;
        }
        if (document.visibilityState !== "visible" || Date.now() - binding.at > BIND_WINDOW_MS || (binding.tab && binding.tab !== ownTab)) {
            return;
        }
        const name = readCustomerName();
        await sessionSet({ [BINDING_KEY]: { ...binding, aid } });
        updateSaved((saved) => {
            if (saved[binding.number]) {
                saved[binding.number].aid = aid;
                if (name) {
                    saved[binding.number].name = name;
                }
            }
        });
    }

    // A customer opened as "NTB..." (new to bank) gets a real name later. When a customer page is on screen and its
    // AID belongs to a saved number whose saved name contains "ntb", the saved name is compared with the page's name
    // and replaced if it changed. Names without "ntb" are never touched here.
    const NTB_NAME = /ntb/i;
    function refreshNtbName() {
        if (document.visibilityState !== "visible") {
            return;
        }
        const aid = readAid();
        const name = aid ? readCustomerName() : null;
        if (!aid || !name) {
            return;
        }
        chrome.storage.local.get(STORAGE_KEY, (result) => {
            if (chrome.runtime.lastError) {
                return;
            }
            const saved = result[STORAGE_KEY] || {};
            const isStale = (entry) => entry && entry.aid === aid && NTB_NAME.test(entry.name || "") && entry.name !== name;
            if (!Object.values(saved).some(isStale)) {
                return; // nothing to change: no write, so no storage events
            }
            for (const number of Object.keys(saved)) {
                if (isStale(saved[number])) {
                    saved[number].name = name;
                }
            }
            chrome.storage.local.set({ [STORAGE_KEY]: saved });
        });
    }

    // year of birth shown on the customer page ("2002-07-15" from the date field, or "15/07/2002")
    function readBirthYear() {
        const input = document.querySelector(DOB_INPUT);
        const match = input && String(input.value).match(/(?:^|\D)((?:19|20)\d{2})(?:\D|$)/);
        return match ? match[1] : null;
    }

    async function updatePassword() {
        const year = readBirthYear();
        if (!year) {
            return;
        }
        const binding = await sessionGet(BINDING_KEY);
        // only for the customer whose AID was fixed for the searched number
        if (!binding || !binding.aid || readAid() !== binding.aid) {
            return;
        }
        const number = binding.number;
        const passwords = (await sessionGet(PASSWORD_KEY)) || {};
        if (passwords[number]) {
            return;
        }
        const last4 = number.slice(-4);
        passwords[number] = { last4, year, password: last4 + year, aid: binding.aid };
        await sessionSet({ [PASSWORD_KEY]: passwords });
    }

    function saveNumber(number) {
        startPassword(number);
        const now = new Date().toISOString();
        updateSaved((saved) => {
            const entry = saved[number];
            saved[number] = entry
                ? { ...entry, lastSearchedAt: now, count: entry.count + 1 }
                : { firstSearchedAt: now, lastSearchedAt: now, count: 1 };
        });
    }

    function deleteNumber(number) {
        removePassword(number);
        updateSaved((saved) => {
            delete saved[number];
        });
    }

    document.addEventListener("click", (event) => {
        if (!onSearchPage()) {
            return;
        }
        const button = event.composedPath().find((el) => el.matches && el.matches(SEARCH_BUTTON));
        if (!button) {
            return;
        }
        const number = readNumber(button);
        if (number) {
            saveNumber(number);
        }
    }, true);

    // ---------- searching a saved number again ----------
    async function findNumberInput() {
        let input = document.querySelector(NUMBER_INPUT);
        if (input) {
            return input;
        }
        // the page is in Card Number mode: switch back to Mobile Number
        const modeButton = Array.from(document.querySelectorAll("button.button-active, button.button-inactive"))
            .find((button) => /mobile number/i.test(button.textContent));
        if (!modeButton) {
            return null;
        }
        modeButton.click();
        for (let tries = 0; tries < 20 && !input; tries++) {
            await sleep(100);
            input = document.querySelector(NUMBER_INPUT);
        }
        return input;
    }

    async function searchNumber(number) {
        const input = await findNumberInput();
        if (!input) {
            return;
        }
        // set the value the way a user typing would, so the page's own code notices it
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, number);
        input.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
        input.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
        await sleep(100);
        const searchButton = document.querySelector(SEARCH_BUTTON);
        if (searchButton) {
            searchButton.click();
        }
    }

    // ---------- panel on the right side of the page ----------
    const PANEL_CSS = `
        :host { all: initial; }
        :host-context(html.contentJS-notFullScreen) { display: none !important; }
        .panel {
            position: fixed; top: 120px; right: 10px; width: 25vw; min-width: 260px; max-height: 85vh;
            display: flex; flex-direction: column; box-sizing: border-box;
            background: #ffffff; border: 1px solid var(--lwc-brandNavigationBarBackgroundColor, #1E2443); border-radius: 8px;
            box-shadow: 0 2px 10px rgba(0, 0, 0, 0.2);
            font-family: Rubik, Arial, sans-serif; font-size: 14px; color: #222; z-index: 1000;
        }
        .title .titleText { flex: 1; min-width: 0; }
        .searchToggle, .dateToggle {
            flex: none; display: flex; align-items: center; justify-content: center; width: 26px; height: 26px; padding: 0;
            border: none; border-radius: 50%; background: transparent; color: #fff; cursor: pointer;
        }
        .searchToggle:hover, .searchToggle.on, .dateToggle:hover, .dateToggle.on { background: rgba(255, 255, 255, 0.22); }
        .searchToggle svg, .dateToggle svg { width: 15px; height: 15px; }
        .dateBar { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; padding: 8px 12px; border-bottom: 1px solid #e5e5e5; }
        .dateBar[hidden] { display: none; }
        .dateBar select, .dateBar input {
            height: 28px; box-sizing: border-box; padding: 0 6px; border: 1px solid #c9c9c9; border-radius: 6px;
            font: inherit; font-size: 12px; color: #222; background: #fff; outline: none;
        }
        .dateBar select:focus, .dateBar input:focus { border-color: #085C97; box-shadow: 0 0 0 2px #e6f1f9; }
        .dateBar label { display: flex; align-items: center; gap: 4px; font-size: 12px; color: #555; }
        .dateBar label[hidden] { display: none; }
        .dateBar .clear {
            margin-left: auto; border: none; background: none; color: #085C97; font: inherit; font-size: 12px;
            font-weight: 600; text-decoration: underline; cursor: pointer;
        }
        .searchBar { padding: 8px 12px; border-bottom: 1px solid #e5e5e5; }
        .searchBar[hidden] { display: none; }
        .searchBar input {
            width: 100%; box-sizing: border-box; height: 30px; padding: 0 10px; border: 1px solid #c9c9c9; border-radius: 6px;
            font: inherit; font-size: 13px; color: #222; outline: none;
        }
        .searchBar input:focus { border-color: #085C97; box-shadow: 0 0 0 2px #e6f1f9; }
        .title { display: flex; align-items: center; gap: 8px; padding: 8px 12px; background: var(--lwc-brandNavigationBarBackgroundColor, #1E2443); color: #fff; font-weight: 600; border-radius: 7px 7px 0 0; }
        ul { list-style: none; margin: 0; padding: 0; overflow-y: auto; }
        li { display: flex; align-items: center; gap: 8px; padding: 6px 12px; border-bottom: 1px solid #e5e5e5; }
        li:last-child { border-bottom: none; }
        .number {
            flex: none; padding: 0; border: none; background: none; cursor: pointer;
            font: inherit; font-weight: 600; letter-spacing: 0.3px; color: #085C97;
        }
        .number:hover { text-decoration: underline; }
        .password {
            flex: none; padding: 0 6px; border: 1px dashed #085C97; border-radius: 8px; background: #fff;
            color: #085C97; font: inherit; font-size: 11px; letter-spacing: 0.5px; cursor: pointer;
        }
        .password:hover { background: #e6f1f9; }
        .name {
            flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
            color: #333; font-size: 12px;
        }
        .count { padding: 0 5px; border-radius: 8px; background: #e6f1f9; color: #085C97; font-size: 11px; }
        .time { margin-left: auto; color: #666; font-size: 12px; white-space: nowrap; }
        .delete {
            flex: none; display: flex; align-items: center; justify-content: center;
            width: 22px; height: 22px; padding: 0; border: none; border-radius: 50%;
            background: none; color: #999; cursor: pointer;
        }
        .delete:hover { background: #fde8e8; color: #c62828; }
        .delete svg { width: 12px; height: 12px; }
        .empty { padding: 10px 12px; color: #666; }
        li.more { justify-content: center; }
        .more button {
            border: none; background: none; color: #085C97; font: inherit; font-weight: 600;
            text-decoration: underline; cursor: pointer;
        }
    `;
    const SEARCH_ICON = '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="8.5" cy="8.5" r="5.5" stroke="currentColor" stroke-width="2" fill="none"/><path d="M13 13l5 5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
    const CALENDAR_ICON = '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="3" y="4.5" width="14" height="12.5" rx="2" stroke="currentColor" stroke-width="1.8" fill="none"/><path d="M3 8.5h14M7 2.5v3M13 2.5v3" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" fill="none"/></svg>';
    const CROSS_ICON = '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2 2l8 8M10 2l-8 8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" fill="none"/></svg>';

    let host = null;
    let list = null;
    let title = null;
    let current = {};
    let titleText = null;
    let searchToggle = null;
    let searchBar = null;
    let searchInput = null;
    let dateToggle = null;
    let dateBar = null;
    let dateMode = "single"; // "single" day or a "range" of days
    let dateFrom = ""; // yyyy-mm-dd, as given by the date inputs (the day itself in single mode)
    let dateTo = "";
    let query = ""; // text typed in the panel's search box: filters every saved customer, not only the shown 20
    // only the newest 20 rows are drawn (faster); "Show more" adds 20. The details card and the suggestion still use every saved number
    const PAGE_SIZE = 20;
    let shown = PAGE_SIZE;
    let detailsHost = null;
    let detailsTitle = null;
    let detailsCard = null;
    let detailsProbe = null;
    let detailsBody = null;
    let passwords = {};

    function timeAgo(iso) {
        const seconds = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
        if (Number.isNaN(seconds)) {
            return "";
        }
        if (seconds < 60) {
            return "just now";
        }
        const plural = (value, unit) => `${value} ${unit}${value === 1 ? "" : "s"} ago`;
        const minutes = Math.floor(seconds / 60);
        if (minutes < 60) {
            return plural(minutes, "min");
        }
        const hours = Math.floor(minutes / 60);
        if (hours < 24) {
            return plural(hours, "hour");
        }
        return plural(Math.floor(hours / 24), "day");
    }

    const fullTime = (iso) => new Date(iso).toLocaleString("en-GB", {
        day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false,
    });

    async function copyPassword(button) {
        try {
            await navigator.clipboard.writeText(button.dataset.password);
            const text = button.textContent;
            button.textContent = "copied";
            setTimeout(() => { button.textContent = text; }, 1200);
        } catch (error) {
            // clipboard blocked on this page: the password stays visible to type
        }
    }

    // the dark bar of the page header (the menu with Home, Search, Opportunity ...): the panel title is put
    // on the same line with the same height, so both look like one bar
    function findHeaderBar(colour) {
        const candidates = document.querySelectorAll(".cHeaderWrapper *, .cHeader *");
        // several nested elements can carry the colour: the tallest one is the whole bar
        let best = null;
        for (const element of candidates) {
            const rect = element.getBoundingClientRect();
            if (rect.width > window.innerWidth * 0.5 && rect.height >= 30 && rect.height <= 120 && rect.top < 150
                && getComputedStyle(element).backgroundColor === colour && (!best || rect.height > best.rect.height)) {
                best = { rect, style: getComputedStyle(element) };
            }
        }
        return best;
    }

    function alignTitleWithHeader(titleElement) {
        if (!titleElement) {
            return;
        }
        const bar = findHeaderBar(getComputedStyle(titleElement).backgroundColor);
        if (!bar) {
            return;
        }
        titleElement.parentElement.style.top = `${bar.rect.top - 1}px`; // minus the 1px panel border
        titleElement.style.boxSizing = "border-box";
        titleElement.style.minHeight = `${bar.rect.height}px`;
        titleElement.style.display = "flex";
        titleElement.style.alignItems = "center";
        titleElement.style.fontFamily = bar.style.fontFamily;
        titleElement.style.fontSize = bar.style.fontSize;
    }

    // the details card starts right below the header bar
    function placeDetailsBelowHeader() {
        if (!detailsCard || !detailsProbe) {
            return;
        }
        const bar = findHeaderBar(getComputedStyle(detailsProbe).backgroundColor);
        detailsCard.style.top = `${bar ? Math.round(bar.rect.bottom) + 12 : 120}px`;
    }

    function alignWithHeader() {
        alignTitleWithHeader(title);
        placeDetailsBelowHeader();
    }

    function mountPanel() {
        host = document.createElement("div");
        host.id = PANEL_ID;
        const root = host.attachShadow({ mode: "open" });
        const style = document.createElement("style");
        style.textContent = PANEL_CSS;
        const panel = document.createElement("div");
        panel.className = "panel";
        title = document.createElement("div");
        title.className = "title";
        titleText = document.createElement("span");
        titleText.className = "titleText";
        searchToggle = document.createElement("button");
        searchToggle.type = "button";
        searchToggle.className = "searchToggle";
        searchToggle.title = "Search customers";
        searchToggle.setAttribute("aria-label", "Search customers");
        searchToggle.innerHTML = SEARCH_ICON;
        searchToggle.addEventListener("click", () => setSearchOpen(searchBar.hidden));
        dateToggle = document.createElement("button");
        dateToggle.type = "button";
        dateToggle.className = "dateToggle";
        dateToggle.title = "Filter by date";
        dateToggle.setAttribute("aria-label", "Filter by date");
        dateToggle.innerHTML = CALENDAR_ICON;
        dateToggle.addEventListener("click", () => setDateOpen(dateBar.hidden));
        title.append(titleText, searchToggle, dateToggle);
        dateBar = buildDateBar();
        searchBar = document.createElement("div");
        searchBar.className = "searchBar";
        searchBar.hidden = true;
        searchInput = document.createElement("input");
        searchInput.type = "text";
        searchInput.placeholder = "Search name, number or application ID";
        searchInput.setAttribute("aria-label", "Search customers");
        searchInput.autocomplete = "off";
        searchInput.addEventListener("input", () => {
            query = searchInput.value.trim().toLowerCase();
            shown = PAGE_SIZE;
            render(current);
        });
        searchInput.addEventListener("keydown", (event) => {
            event.stopPropagation(); // the page has its own key shortcuts
            if (event.key === "Escape") {
                setSearchOpen(false);
            }
        });
        searchBar.append(searchInput);
        list = document.createElement("ul");
        list.addEventListener("click", (event) => {
            const target = event.target.closest("button");
            if (!target) {
                return;
            }
            if (target.classList.contains("password")) {
                copyPassword(target);
            } else if (target.classList.contains("number")) {
                searchNumber(target.dataset.number);
            } else if (target.classList.contains("delete")) {
                deleteNumber(target.dataset.number);
            }
        });
        panel.append(title, searchBar, dateBar, list);
        root.append(style, panel);
        document.body.append(host);
        alignWithHeader();
    }

    function buildDateBar() {
        const bar = document.createElement("div");
        bar.className = "dateBar";
        bar.hidden = true;
        const mode = document.createElement("select");
        mode.setAttribute("aria-label", "Date filter type");
        mode.add(new Option("Single day", "single"));
        mode.add(new Option("Date range", "range"));
        const makeInput = (text) => {
            const label = document.createElement("label");
            const input = document.createElement("input");
            input.type = "date";
            input.setAttribute("aria-label", text);
            label.append(text, input);
            return { label, input };
        };
        const from = makeInput("From");
        const to = makeInput("To");
        const clear = document.createElement("button");
        clear.type = "button";
        clear.className = "clear";
        clear.textContent = "Clear";
        const apply = () => {
            dateMode = mode.value;
            to.label.hidden = dateMode === "single";
            from.label.firstChild.nodeValue = dateMode === "single" ? "Day" : "From";
            dateFrom = from.input.value;
            dateTo = dateMode === "range" ? to.input.value : "";
            // a range typed the wrong way round still works
            if (dateMode === "range" && dateFrom && dateTo && dateFrom > dateTo) {
                [dateFrom, dateTo] = [dateTo, dateFrom];
            }
            shown = PAGE_SIZE;
            render(current);
        };
        mode.addEventListener("change", apply);
        from.input.addEventListener("change", apply);
        to.input.addEventListener("change", apply);
        clear.addEventListener("click", () => {
            from.input.value = "";
            to.input.value = "";
            apply();
        });
        bar.addEventListener("keydown", (event) => {
            event.stopPropagation();
            if (event.key === "Escape") {
                setDateOpen(false);
            }
        });
        bar.append(mode, from.label, to.label, clear);
        bar.reset = () => {
            mode.value = "single";
            from.input.value = "";
            to.input.value = "";
            apply();
        };
        apply();
        return bar;
    }

    function setDateOpen(open) {
        dateBar.hidden = !open;
        dateToggle.classList.toggle("on", open);
        if (!open) {
            dateBar.reset(); // closing the bar removes the date filter
        }
    }

    // local calendar day (yyyy-mm-dd) of a saved time
    function dayOf(iso) {
        const date = new Date(iso);
        if (Number.isNaN(date.getTime())) {
            return "";
        }
        return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((part, i) => String(part).padStart(i ? 2 : 4, "0")).join("-");
    }

    // a number matches a date filter when it was searched on a chosen day: the first or the last time it was searched
    function matchesDate(entry) {
        if (!dateFrom && !dateTo) {
            return true;
        }
        const from = dateFrom || "0000-00-00";
        const to = dateMode === "single" ? dateFrom : (dateTo || "9999-99-99");
        return [entry.firstSearchedAt, entry.lastSearchedAt].some((time) => {
            const day = dayOf(time);
            return day && day >= from && day <= to;
        });
    }

    function setSearchOpen(open) {
        searchBar.hidden = !open;
        searchToggle.classList.toggle("on", open);
        if (open) {
            searchInput.focus();
        } else {
            searchInput.value = "";
            query = "";
            shown = PAGE_SIZE;
            render(current);
        }
    }

    function unmountPanel() {
        if (host) {
            host.remove();
            query = "";
            dateMode = "single";
            dateFrom = dateTo = "";
            host = list = title = titleText = searchToggle = searchBar = searchInput = dateToggle = dateBar = null;
        }
    }

    function render(saved) {
        current = saved || {};
        if (!host || !list) {
            return;
        }
        const all = Object.entries(current)
            .sort((a, b) => String(b[1].lastSearchedAt).localeCompare(String(a[1].lastSearchedAt)));
        // a search looks through every saved customer (newest first), then the rows are paged like the normal list
        const filtering = Boolean(query || dateFrom || dateTo);
        const entries = filtering
            ? all.filter(([number, entry]) => matchesDate(entry)
                && (!query || `${entry.name || ""} ${number} ${entry.aid || ""}`.toLowerCase().includes(query)))
            : all;
        titleText.textContent = filtering ? `Searched numbers (${entries.length} of ${all.length})` : `Searched numbers (${all.length})`;
        alignWithHeader();
        list.replaceChildren();
        if (entries.length === 0) {
            const empty = document.createElement("li");
            empty.className = "empty";
            empty.textContent = filtering ? "No customer matches" : "No numbers searched yet";
            list.append(empty);
            return;
        }
        for (const [number, entry] of entries.slice(0, shown)) {
            const item = document.createElement("li");

            const numberButton = document.createElement("button");
            numberButton.className = "number";
            numberButton.type = "button";
            numberButton.dataset.number = number;
            numberButton.textContent = number;
            numberButton.title = "Search this number";
            item.append(numberButton);

            if (entry.name) {
                const name = document.createElement("span");
                name.className = "name";
                name.textContent = entry.name;
                name.title = entry.aid ? `${entry.name} (${entry.aid})` : entry.name;
                item.append(name);
            }

            if (entry.count > 1) {
                const count = document.createElement("span");
                count.className = "count";
                count.textContent = `x${entry.count}`;
                item.append(count);
            }

            const saved = passwords[number];
            if (saved) {
                const password = document.createElement("button");
                password.className = "password";
                password.type = "button";
                password.dataset.password = saved.password;
                password.textContent = saved.password;
                password.title = `Account aggregator password (last 4 digits ${saved.last4} + birth year ${saved.year}). Click to copy`;
                item.append(password);
            }

            const time = document.createElement("span");
            time.className = "time";
            time.textContent = timeAgo(entry.lastSearchedAt);
            time.title = `Last searched: ${fullTime(entry.lastSearchedAt)}\nFirst searched: ${fullTime(entry.firstSearchedAt)}`;
            item.append(time);

            const deleteButton = document.createElement("button");
            deleteButton.className = "delete";
            deleteButton.type = "button";
            deleteButton.dataset.number = number;
            deleteButton.title = "Delete";
            deleteButton.setAttribute("aria-label", `Delete ${number}`);
            deleteButton.innerHTML = CROSS_ICON;
            item.append(deleteButton);

            list.append(item);
        }
        if (entries.length > shown) {
            const more = document.createElement("li");
            more.className = "more";
            const button = document.createElement("button");
            button.type = "button";
            button.textContent = `Show more (${Math.min(PAGE_SIZE, entries.length - shown)} of ${entries.length - shown} remaining)`;
            button.addEventListener("click", () => {
                shown += PAGE_SIZE;
                render(current);
            });
            more.append(button);
            list.append(more);
        }
    }

    function refresh() {
        chrome.storage.local.get(STORAGE_KEY, async (result) => {
            if (!chrome.runtime.lastError) {
                passwords = (await sessionGet(PASSWORD_KEY)) || {};
                render(result[STORAGE_KEY]);
            }
        });
    }

    // the site is a single-page app: show the panel only while the search page is open
    function syncPanel() {
        if (!chrome.runtime.id) {
            clearInterval(panelTimer);
            clearInterval(agoTimer);
            clearInterval(dobTimer);
            hideGhost();
            unmountPanel();
            return;
        }
        if (onSearchPage() && document.body) {
            if (!host || !host.isConnected) {
                mountPanel();
                refresh();
            } else {
                alignWithHeader(); // the page header may be drawn after the panel
            }
        } else {
            unmountPanel();
        }
    }

    // ---------- suggestion while typing a number ----------
    // A faded copy of the rest of a saved number is drawn over the input. Tab or the right arrow accepts it.
    const GHOST_ID = "contentJS-numberGhost";
    let ghost = null;
    let suggestion = "";

    function suggestFor(typed) {
        if (!/^\d{1,9}$/.test(typed)) {
            return "";
        }
        const match = Object.entries(current)
            .filter(([number]) => number.startsWith(typed) && number !== typed)
            .sort((a, b) => String(b[1].lastSearchedAt).localeCompare(String(a[1].lastSearchedAt)))[0];
        return match ? match[0] : "";
    }

    // ---------- details of the number being typed, on the left side of the page ----------
    const DETAILS_CSS = `
        :host { all: initial; }
        :host-context(html.contentJS-notFullScreen) { display: none !important; }
        .card {
            position: fixed; top: 120px; left: 24px; width: 25vw; min-width: 260px; box-sizing: border-box;
            background: #ffffff; border: 1px solid #d5d5d5; border-radius: 8px;
            box-shadow: 0 2px 10px rgba(0, 0, 0, 0.2);
            font-family: Rubik, Arial, sans-serif; font-size: 14px; color: #222; z-index: 1000;
        }
        .title { padding: 10px 12px; background: none; color: #222; font-weight: 600; border-bottom: 1px solid #e5e5e5; }
        dl { margin: 0; padding: 4px 12px 8px; }
        .row { display: flex; gap: 8px; padding: 6px 0; border-bottom: 1px solid #e5e5e5; }
        .row:last-child { border-bottom: none; }
        dt { flex: none; width: 110px; color: #666; font-size: 12px; padding-top: 1px; }
        dd { flex: 1; min-width: 0; margin: 0; font-weight: 600; overflow-wrap: anywhere; }
        dd small { display: block; color: #666; font-weight: 400; font-size: 12px; }
        .missing { color: #999; font-weight: 400; }
    `;

    function showDetails(number) {
        const entry = current[number];
        if (!entry || !document.body) {
            hideDetails();
            return;
        }
        if (!detailsHost || !detailsHost.isConnected) {
            detailsHost = document.createElement("div");
            detailsHost.id = "contentJS-numberDetails";
            const root = detailsHost.attachShadow({ mode: "open" });
            const style = document.createElement("style");
            style.textContent = DETAILS_CSS;
            const card = document.createElement("div");
            card.className = "card";
            detailsTitle = document.createElement("div");
            detailsTitle.className = "title";
            detailsTitle.textContent = "Number details";
            detailsBody = document.createElement("dl");
            // never shown: only used to read the header's colour, to find the header bar on the page
            detailsProbe = document.createElement("i");
            detailsProbe.style.cssText = "display:none;background:var(--lwc-brandNavigationBarBackgroundColor, #1E2443)";
            card.append(detailsTitle, detailsBody, detailsProbe);
            detailsCard = card;
            root.append(style, card);
            document.body.append(detailsHost);
        }
        const rows = [
            ["Name", entry.name || null],
            ["Application ID", entry.aid || null],
            ["Mobile number", number],
            ["First searched", [fullTime(entry.firstSearchedAt), timeAgo(entry.firstSearchedAt)]],
            ["Last searched", [fullTime(entry.lastSearchedAt), timeAgo(entry.lastSearchedAt)]],
            ["Times searched", String(entry.count)],
        ];
        detailsBody.replaceChildren();
        for (const [label, value] of rows) {
            const row = document.createElement("div");
            row.className = "row";
            const term = document.createElement("dt");
            term.textContent = label;
            const detail = document.createElement("dd");
            if (value === null) {
                detail.className = "missing";
                detail.textContent = "Not saved";
            } else if (Array.isArray(value)) {
                detail.textContent = value[0];
                const ago = document.createElement("small");
                ago.textContent = value[1];
                detail.append(ago);
            } else {
                detail.textContent = value;
            }
            row.append(term, detail);
            detailsBody.append(row);
        }
        placeDetailsBelowHeader();
    }

    function hideDetails() {
        if (detailsHost) {
            detailsHost.remove();
            detailsHost = detailsTitle = detailsBody = detailsCard = detailsProbe = null;
        }
    }

    function hideGhost() {
        suggestion = "";
        if (ghost) {
            ghost.remove();
            ghost = null;
        }
        hideDetails();
    }

    function updateGhost(input) {
        if (!onSearchPage() || !input || !input.isConnected || document.activeElement !== input && !input.matches(":focus-within")) {
            hideGhost();
            return;
        }
        const typedNumber = String(input.value).trim();
        suggestion = suggestFor(typedNumber);
        // details of the suggested number, or of the typed number when it is a saved one
        const shown = suggestion || (current[typedNumber] ? typedNumber : "");
        if (shown) {
            showDetails(shown);
        } else {
            hideDetails();
        }
        if (!suggestion) {
            if (ghost) {
                ghost.remove();
                ghost = null;
            }
            return;
        }
        const rect = input.getBoundingClientRect();
        const style = getComputedStyle(input);
        if (!ghost) {
            ghost = document.createElement("div");
            ghost.id = GHOST_ID;
            ghost.setAttribute("aria-hidden", "true");
            document.body.append(ghost);
        }
        const typed = String(input.value).trim();
        const border = parseFloat(style.borderTopWidth) + parseFloat(style.borderBottomWidth);
        // same box, font and text alignment as the input, so the typed part (hidden) sits exactly under the real text
        Object.assign(ghost.style, {
            position: "fixed", pointerEvents: "none", zIndex: "2147483000", whiteSpace: "pre", overflow: "hidden",
            display: "block", boxSizing: "border-box", margin: "0",
            left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px`,
            lineHeight: `${rect.height - border}px`,
            paddingLeft: `${parseFloat(style.paddingLeft) + parseFloat(style.borderLeftWidth)}px`,
            paddingRight: `${parseFloat(style.paddingRight) + parseFloat(style.borderRightWidth)}px`,
            textAlign: style.textAlign, font: style.font, letterSpacing: style.letterSpacing, color: style.color,
        });
        ghost.style.lineHeight = `${rect.height - border}px`;
        ghost.replaceChildren();
        const hidden = document.createElement("span");
        hidden.textContent = typed;
        Object.assign(hidden.style, { visibility: "hidden", position: "relative", display: "inline-block" });
        // the rest of the number is drawn right after the typed digits
        const faded = document.createElement("span");
        faded.textContent = suggestion.slice(typed.length);
        Object.assign(faded.style, { visibility: "visible", position: "absolute", left: "100%", top: "0", opacity: "0.35" });
        hidden.append(faded);
        ghost.append(hidden);
    }

    function numberInputOf(event) {
        return event.composedPath().find((el) => el.matches && el.matches(NUMBER_INPUT));
    }

    function acceptSuggestion(input) {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, suggestion);
        input.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
        input.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
        if (ghost) {
            ghost.remove();
            ghost = null;
        }
        suggestion = "";
    }

    document.addEventListener("input", (event) => {
        const input = numberInputOf(event);
        if (input) {
            updateGhost(input);
        }
    }, true);
    document.addEventListener("focusin", (event) => {
        const input = numberInputOf(event);
        if (input) {
            updateGhost(input);
        }
    }, true);
    document.addEventListener("focusout", (event) => {
        if (numberInputOf(event)) {
            hideGhost();
        }
    }, true);
    document.addEventListener("keydown", (event) => {
        const input = numberInputOf(event);
        if (!input || !suggestion) {
            return;
        }
        const atEnd = input.selectionStart === input.value.length && input.selectionEnd === input.value.length;
        if ((event.key === "Tab" && !event.shiftKey) || (event.key === "ArrowRight" && atEnd)) {
            event.preventDefault();
            event.stopPropagation();
            acceptSuggestion(input);
        } else if (event.key === "Escape" || event.key === "Enter") {
            hideGhost();
        }
    }, true);
    window.addEventListener("resize", hideGhost);
    window.addEventListener("scroll", hideGhost, true);

    chrome.storage.onChanged.addListener((changes, area) => {
        if (area === "local" && changes[STORAGE_KEY]) {
            render(changes[STORAGE_KEY].newValue);
        } else if (area === "session" && changes[PASSWORD_KEY]) {
            passwords = changes[PASSWORD_KEY].newValue || {};
            render(current);
        }
    });
    const panelTimer = setInterval(syncPanel, 1000);
    // keep "5 mins ago" fresh
    const agoTimer = setInterval(() => render(current), 20000);
    window.addEventListener("resize", alignWithHeader);
    // the customer page fills in the date of birth a moment after it opens
    let reading = false;
    const dobTimer = setInterval(async () => {
        if (reading) {
            return;
        }
        reading = true;
        try {
            await updateCustomer(); // first: fixes the AID
            await updatePassword(); // then: only for that AID
            refreshNtbName();
        } finally {
            reading = false;
        }
    }, 1500);
    syncPanel();
})();
