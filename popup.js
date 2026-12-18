"use strict";

// Entries are kept in chrome.storage.local under "fosDetails" as
//   { "NAME": { finOneCode: "646180", addedAt: 1730000000000 }, ... }
// (storage does not keep key order, so rows are sorted by addedAt; older entries come first)
const STORAGE_KEY = "fosDetails";

const ICONS = {
    edit: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M11 2.5l2.5 2.5L5 13.5 1.8 14.2 2.5 11z"/></svg>',
    save: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 8.5l3.5 3.5L13 4.5"/></svg>',
    cancel: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M3.5 3.5l9 9M12.5 3.5l-9 9"/></svg>',
    up: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 10l4.5-4.5 4.5 4.5"/></svg>',
    down: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 6l4.5 4.5L12.5 6"/></svg>',
    insert: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M8 3v10M3 8h10"/></svg>',
    delete: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 4.5h11M6 4.5V2.8h4v1.7M4 4.5l.7 9h6.6l.7-9M6.7 7v4.5M9.3 7v4.5"/></svg>',
};

const rows = document.getElementById("rows");
const emptyNote = document.getElementById("empty");
const form = document.getElementById("addForm");
const finOneInput = document.getElementById("finOneInput");
const nameInput = document.getElementById("nameInput");
const message = document.getElementById("message");

let editingName = null;

async function readEntries() {
    const result = await chrome.storage.local.get(STORAGE_KEY);
    return result[STORAGE_KEY] ?? {};
}

function writeEntries(entries) {
    return chrome.storage.local.set({ [STORAGE_KEY]: entries });
}

function showMessage(text) {
    message.textContent = text;
}

// returns an error text, or null when the values are fine
function validate(finOne, name) {
    if (!/^\d+$/.test(finOne)) {
        return "Finone must be a number";
    }
    if (!name) {
        return "Enter a name";
    }
    return null;
}

function iconButton(kind, label, name) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `icon ${kind}`;
    button.dataset.action = kind;
    button.dataset.name = name;
    button.title = label;
    button.setAttribute("aria-label", `${label} ${name}`);
    button.innerHTML = ICONS[kind];
    return button;
}

function textCell(value) {
    const cell = document.createElement("td");
    cell.textContent = value ?? "";
    return cell;
}

function inputCell(className, value) {
    const cell = document.createElement("td");
    const input = document.createElement("input");
    input.className = className;
    input.value = value ?? "";
    cell.append(input);
    return cell;
}

async function render() {
    const entries = await readEntries();
    const names = Object.keys(entries).sort((x, y) => (entries[x].addedAt ?? 0) - (entries[y].addedAt ?? 0) || x.localeCompare(y));
    rows.replaceChildren();
    names.forEach((name, index) => {
        const row = document.createElement("tr");
        const serial = textCell(index + 1);
        serial.className = "sno";
        const actions = document.createElement("td");
        actions.className = "actions";
        if (name === editingName) {
            row.className = "editing";
            row.append(serial, inputCell("edit-finone", entries[name].finOneCode), inputCell("edit-name", name));
            actions.append(iconButton("save", "Save", name), iconButton("cancel", "Cancel", name), iconButton("delete", "Delete", name));
        } else {
            row.append(serial, textCell(entries[name].finOneCode), textCell(name));
            actions.append(iconButton("edit", "Edit", name));
        }
        row.append(actions);
        rows.append(row);
    });
    emptyNote.hidden = names.length > 0;
    const firstInput = rows.querySelector("input.edit-finone");
    if (firstInput) {
        firstInput.focus();
    }
}

async function addEntry(event) {
    event.preventDefault();
    const finOne = finOneInput.value.trim();
    const name = nameInput.value.trim();
    const problem = validate(finOne, name);
    if (problem) {
        showMessage(problem);
        (name && !/^\d+$/.test(finOne) ? finOneInput : nameInput).focus();
        return;
    }
    const entries = await readEntries();
    if (name in entries) {
        showMessage("This name is already in the table");
        nameInput.focus();
        return;
    }
    entries[name] = { finOneCode: finOne, addedAt: Date.now() };
    await writeEntries(entries);
    form.reset();
    showMessage("");
    finOneInput.focus();
    render();
}

async function saveEdit(oldName) {
    const row = rows.querySelector("tr.editing");
    const finOne = row.querySelector("input.edit-finone").value.trim();
    const name = row.querySelector("input.edit-name").value.trim();
    const problem = validate(finOne, name);
    if (problem) {
        showMessage(problem);
        return;
    }
    const entries = await readEntries();
    if (name !== oldName && name in entries) {
        showMessage("This name is already in the table");
        return;
    }
    const updated = { ...entries[oldName], finOneCode: finOne };
    delete entries[oldName];
    entries[name] = updated;
    await writeEntries(entries);
    editingName = null;
    showMessage("");
    render();
}

async function deleteEntry(name) {
    if (!confirm(`Delete ${name}?`)) {
        return;
    }
    const entries = await readEntries();
    delete entries[name];
    await writeEntries(entries);
    editingName = null;
    showMessage("");
    render();
}

function handleRowClick(event) {
    const button = event.target.closest("button[data-action]");
    if (!button) {
        return;
    }
    const name = button.dataset.name;
    switch (button.dataset.action) {
        case "edit":
            editingName = name;
            showMessage("");
            render();
            break;
        case "cancel":
            editingName = null;
            showMessage("");
            render();
            break;
        case "save":
            saveEdit(name);
            break;
        case "delete":
            deleteEntry(name);
            break;
    }
}

function handleRowKey(event) {
    if (!editingName || !event.target.matches("input")) {
        return;
    }
    if (event.key === "Enter") {
        event.preventDefault();
        saveEdit(editingName);
    } else if (event.key === "Escape") {
        editingName = null;
        showMessage("");
        render();
    }
}

// ---------- pages ----------
const tabs = document.querySelectorAll(".tab");

function showPage(name) {
    tabs.forEach((tab) => tab.classList.toggle("active", tab.dataset.page === name));
    document.getElementById("page-home").hidden = name !== "home";
    document.getElementById("page-search").hidden = name !== "search";
    document.getElementById("page-menu").hidden = name !== "menu";
    document.getElementById("page-reports").hidden = name !== "reports";
    document.getElementById("page-loans").hidden = name !== "loans";
}

tabs.forEach((tab) => tab.addEventListener("click", () => showPage(tab.dataset.page)));

// ---------- search data page ----------
const SEARCHED_KEY = "searchedNumbers";
const searchRows = document.getElementById("searchRows");
const searchEmpty = document.getElementById("searchEmpty");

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
    return hours < 24 ? plural(hours, "hour") : plural(Math.floor(hours / 24), "day");
}

let searchPasswords = {};

// only the newest 20 rows are drawn (keeps the popup fast); "Show more" adds 20 at a time
const SEARCH_PAGE = 20;
let searchLimit = SEARCH_PAGE;
let searchedCache = {};

function renderSearched(saved) {
    searchedCache = saved ?? {};
    const entries = Object.entries(searchedCache)
        .sort((x, y) => String(y[1].lastSearchedAt).localeCompare(String(x[1].lastSearchedAt)));
    searchRows.replaceChildren();
    entries.slice(0, searchLimit).forEach(([number, entry], index) => {
        const row = document.createElement("tr");
        const serial = textCell(index + 1);
        serial.className = "sno";
        const count = textCell(entry.count);
        count.className = "count";
        const time = textCell(timeAgo(entry.lastSearchedAt));
        time.title = new Date(entry.lastSearchedAt).toLocaleString();
        const actions = document.createElement("td");
        actions.className = "actions";
        actions.append(iconButton("delete", "Delete", number));
        const password = textCell(searchPasswords[number] ? searchPasswords[number].password : "-");
        password.title = "Last 4 digits of the number + year of birth. Kept only until the browser is closed";
        row.append(serial, textCell(number), textCell(entry.name ?? "-"), textCell(entry.aid ?? "-"), count, password, time, actions);
        searchRows.append(row);
    });
    searchEmpty.hidden = entries.length > 0;
    const hidden = entries.length - searchLimit;
    document.getElementById("searchMore").hidden = hidden <= 0;
    document.getElementById("searchMoreButton").textContent = `Show more (${Math.min(SEARCH_PAGE, hidden)} of ${hidden} remaining)`;
}

async function loadSearched() {
    searchPasswords = (await chrome.storage.session.get("searchPasswords")).searchPasswords ?? {};
    const result = await chrome.storage.local.get(SEARCHED_KEY);
    renderSearched(result[SEARCHED_KEY]);
}

async function deleteSearched(event) {
    const button = event.target.closest("button[data-action='delete']");
    if (!button) {
        return;
    }
    const result = await chrome.storage.local.get(SEARCHED_KEY);
    const saved = result[SEARCHED_KEY] ?? {};
    delete saved[button.dataset.name];
    const passwords = (await chrome.storage.session.get("searchPasswords")).searchPasswords ?? {};
    delete passwords[button.dataset.name];
    await chrome.storage.session.set({ searchPasswords: passwords });
    await chrome.storage.local.set({ [SEARCHED_KEY]: saved });
}

// ---------- menu list page ----------
// stored under "menuList" as [{ name, group }]; the order in the array is the order of the buttons on the page
const MENU_KEY = "menuList";
const menuRows = document.getElementById("menuRows");
const menuEmpty = document.getElementById("menuEmpty");
const menuForm = document.getElementById("menuForm");
const menuNameInput = document.getElementById("menuNameInput");
const menuGroupInput = document.getElementById("menuGroupInput");
const menuMessage = document.getElementById("menuMessage");
const menuHint = document.getElementById("menuHint");
let editingMenu = null; // index in the stored list
let insertAfter = null; // index in the stored list: the next added item goes right below it

function groupSelect(selected) {
    const select = document.createElement("select");
    for (const [key, label] of Object.entries(MENU_GROUPS)) {
        select.add(new Option(label, key, false, key === selected));
    }
    return select;
}

async function readMenu() {
    const result = await chrome.storage.local.get(MENU_KEY);
    return Array.isArray(result[MENU_KEY]) ? result[MENU_KEY] : DEFAULT_MENU_LIST.map((item) => ({ ...item }));
}

function writeMenu(list) {
    return chrome.storage.local.set({ [MENU_KEY]: list });
}

async function renderMenu() {
    const list = await readMenu();
    const order = Object.keys(MENU_GROUPS);
    // grouped by page/side, the saved order is kept inside each group
    const items = list.map((item, index) => ({ ...item, index }))
        .sort((x, y) => order.indexOf(x.group) - order.indexOf(y.group) || x.index - y.index);
    menuRows.replaceChildren();
    items.forEach((item, position) => {
        const row = document.createElement("tr");
        const serial = textCell(position + 1);
        serial.className = "sno";
        const actions = document.createElement("td");
        actions.className = "actions menu";
        const key = String(item.index);
        if (item.index === editingMenu) {
            row.className = "editing";
            const groupCell = document.createElement("td");
            groupCell.append(groupSelect(item.group));
            row.append(serial, inputCell("edit-menu-name", item.name), groupCell);
            actions.append(iconButton("save", "Save", key), iconButton("cancel", "Cancel", key), iconButton("delete", "Delete", key));
        } else {
            row.append(serial, textCell(item.name), textCell(MENU_GROUPS[item.group] ?? item.group));
            const sameGroup = items.filter((other) => other.group === item.group);
            const up = iconButton("up", "Move up", key);
            const down = iconButton("down", "Move down", key);
            up.disabled = sameGroup[0] === item;
            down.disabled = sameGroup[sameGroup.length - 1] === item;
            actions.append(up, down, iconButton("insert", "Add below", key), iconButton("edit", "Edit", key), iconButton("delete", "Delete", key));
            if (item.index === insertAfter) {
                row.className = "inserting";
            }
        }
        row.append(actions);
        menuRows.append(row);
    });
    menuEmpty.hidden = items.length > 0;
    const firstInput = menuRows.querySelector("input.edit-menu-name");
    if (firstInput) {
        firstInput.focus();
    }
}

// "Add below": the next item is placed right under the chosen row and uses its list
function setInsertAfter(index, list) {
    insertAfter = index;
    const active = index !== null && Boolean(list && list[index]);
    menuForm.classList.toggle("inserting", active);
    menuGroupInput.disabled = active;
    menuHint.hidden = !active;
    if (active) {
        menuGroupInput.value = list[index].group;
        document.getElementById("menuHintText").textContent = `New item goes below "${list[index].name}".`;
    } else {
        insertAfter = null;
    }
}

async function addMenuItem(event) {
    event.preventDefault();
    const name = menuNameInput.value.trim();
    if (!name) {
        menuMessage.textContent = "Enter a menu name";
        menuNameInput.focus();
        return;
    }
    const list = await readMenu();
    const group = insertAfter !== null && list[insertAfter] ? list[insertAfter].group : menuGroupInput.value;
    if (list.some((item) => item.group === group && item.name.toLowerCase() === name.toLowerCase())) {
        menuMessage.textContent = "This menu is already in that list";
        menuNameInput.focus();
        return;
    }
    if (insertAfter !== null && list[insertAfter]) {
        list.splice(insertAfter + 1, 0, { name, group });
    } else {
        list.push({ name, group });
    }
    await writeMenu(list);
    menuForm.reset();
    setInsertAfter(null, list);
    menuMessage.textContent = "";
    menuNameInput.focus();
    renderMenu();
}

async function saveMenuEdit(index) {
    const row = menuRows.querySelector("tr.editing");
    const name = row.querySelector("input.edit-menu-name").value.trim();
    const group = row.querySelector("select").value;
    if (!name) {
        menuMessage.textContent = "Enter a menu name";
        return;
    }
    const list = await readMenu();
    if (list.some((item, i) => i !== index && item.group === group && item.name.toLowerCase() === name.toLowerCase())) {
        menuMessage.textContent = "This menu is already in that list";
        return;
    }
    list[index] = { name, group };
    await writeMenu(list);
    editingMenu = null;
    menuMessage.textContent = "";
    renderMenu();
}

async function deleteMenuItem(index) {
    const list = await readMenu();
    if (!confirm(`Delete ${list[index].name}?`)) {
        return;
    }
    list.splice(index, 1);
    await writeMenu(list);
    setInsertAfter(null);
    editingMenu = null;
    menuMessage.textContent = "";
    renderMenu();
}

// swap an item with the neighbour above / below it inside the same list
async function moveMenuItem(index, step) {
    const list = await readMenu();
    const neighbours = list.map((item, i) => ({ item, i })).filter((entry) => entry.item.group === list[index].group);
    const position = neighbours.findIndex((entry) => entry.i === index);
    const other = neighbours[position + step];
    if (!other) {
        return;
    }
    [list[index], list[other.i]] = [list[other.i], list[index]];
    await writeMenu(list);
    setInsertAfter(null);
    editingMenu = null;
    renderMenu();
}

async function startInsert(index) {
    const list = await readMenu();
    editingMenu = null;
    setInsertAfter(index, list);
    menuMessage.textContent = "";
    renderMenu();
    menuNameInput.focus();
}

function handleMenuClick(event) {
    const button = event.target.closest("button[data-action]");
    if (!button) {
        return;
    }
    const index = Number(button.dataset.name);
    switch (button.dataset.action) {
        case "edit":
            editingMenu = index;
            setInsertAfter(null);
            menuMessage.textContent = "";
            renderMenu();
            break;
        case "cancel":
            editingMenu = null;
            menuMessage.textContent = "";
            renderMenu();
            break;
        case "save":
            saveMenuEdit(index);
            break;
        case "delete":
            deleteMenuItem(index);
            break;
        case "up":
            moveMenuItem(index, -1);
            break;
        case "down":
            moveMenuItem(index, 1);
            break;
        case "insert":
            startInsert(index);
            break;
    }
}

function handleMenuKey(event) {
    if (editingMenu === null || !event.target.matches("input")) {
        return;
    }
    if (event.key === "Enter") {
        event.preventDefault();
        saveMenuEdit(editingMenu);
    } else if (event.key === "Escape") {
        editingMenu = null;
        menuMessage.textContent = "";
        renderMenu();
    }
}

// ---------- reports page ----------
// stored under "reportTypes" as [{ url, type }]
const REPORT_KEY = "reportTypes";
const reportRows = document.getElementById("reportRows");
const reportEmpty = document.getElementById("reportEmpty");
const reportForm = document.getElementById("reportForm");
const reportUrlInput = document.getElementById("reportUrlInput");
const reportTypeInput = document.getElementById("reportTypeInput");
const reportMessage = document.getElementById("reportMessage");
let editingReport = null;

function typeSelect(selected) {
    const select = document.createElement("select");
    for (const [key, label] of Object.entries(REPORT_TYPES)) {
        select.add(new Option(label, key, false, key === selected));
    }
    return select;
}

async function readReports() {
    const result = await chrome.storage.local.get(REPORT_KEY);
    return Array.isArray(result[REPORT_KEY]) ? result[REPORT_KEY] : DEFAULT_REPORT_TYPES.map((item) => ({ ...item }));
}

function reportId(url) {
    const match = /\/report\/([A-Za-z0-9]{15,18})/.exec(url);
    return match ? match[1] : null;
}

function checkReportUrl(url, list, skip) {
    if (!/^https?:\/\//i.test(url) || !reportId(url)) {
        return "Enter the report page address (it contains /report/<id>)";
    }
    if (list.some((item, i) => i !== skip && reportId(item.url) === reportId(url))) {
        return "This report is already registered";
    }
    return null;
}

async function renderReports() {
    const list = await readReports();
    reportRows.replaceChildren();
    list.forEach((item, index) => {
        const row = document.createElement("tr");
        const serial = textCell(index + 1);
        serial.className = "sno";
        const actions = document.createElement("td");
        actions.className = "actions reports";
        const key = String(index);
        if (index === editingReport) {
            row.className = "editing";
            const typeCell = document.createElement("td");
            typeCell.append(typeSelect(item.type));
            row.append(serial, inputCell("edit-report-url", item.url), typeCell);
            actions.append(iconButton("save", "Save", key), iconButton("cancel", "Cancel", key));
        } else {
            const urlCell = textCell(item.url);
            urlCell.className = "url";
            row.append(serial, urlCell, textCell(REPORT_TYPES[item.type] ?? item.type));
            actions.append(iconButton("edit", "Edit", key), iconButton("delete", "Delete", key));
        }
        row.append(actions);
        reportRows.append(row);
    });
    reportEmpty.hidden = list.length > 0;
    reportRows.querySelector("input.edit-report-url")?.focus();
}

async function addReport(event) {
    event.preventDefault();
    const url = reportUrlInput.value.trim();
    const list = await readReports();
    const error = checkReportUrl(url, list, -1);
    if (error) {
        reportMessage.textContent = error;
        return;
    }
    list.push({ url, type: reportTypeInput.value });
    await chrome.storage.local.set({ [REPORT_KEY]: list });
    reportUrlInput.value = "";
    reportMessage.textContent = "";
    renderReports();
}

async function saveReport(index) {
    const row = reportRows.querySelector("tr.editing");
    const url = row.querySelector("input.edit-report-url").value.trim();
    const list = await readReports();
    const error = checkReportUrl(url, list, index);
    if (error) {
        reportMessage.textContent = error;
        return;
    }
    list[index] = { url, type: row.querySelector("select").value };
    await chrome.storage.local.set({ [REPORT_KEY]: list });
    editingReport = null;
    reportMessage.textContent = "";
    renderReports();
}

async function deleteReport(index) {
    const list = await readReports();
    if (!confirm(`Delete ${list[index].url}?`)) {
        return;
    }
    list.splice(index, 1);
    await chrome.storage.local.set({ [REPORT_KEY]: list });
    editingReport = null;
    reportMessage.textContent = "";
    renderReports();
}

reportRows.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-action]");
    if (!button) {
        return;
    }
    const index = Number(button.dataset.name);
    if (button.dataset.action === "edit") {
        editingReport = index;
        reportMessage.textContent = "";
        renderReports();
    } else if (button.dataset.action === "cancel") {
        editingReport = null;
        reportMessage.textContent = "";
        renderReports();
    } else if (button.dataset.action === "save") {
        saveReport(index);
    } else if (button.dataset.action === "delete") {
        deleteReport(index);
    }
});
reportRows.addEventListener("keydown", (event) => {
    if (editingReport !== null && event.target.matches("input")) {
        if (event.key === "Enter") {
            event.preventDefault();
            saveReport(editingReport);
        } else if (event.key === "Escape") {
            editingReport = null;
            renderReports();
        }
    }
});
reportForm.addEventListener("submit", addReport);
for (const [key, label] of Object.entries(REPORT_TYPES)) {
    reportTypeInput.add(new Option(label, key));
}
renderReports();

// ---------- loan check page ----------
// The run itself happens on the Paytm page (loanCheck.js); this page starts/stops it and shows what was saved.
const LOAN_KEY = "loanCheck";
const LOAN_FORMAT = /^[A-Z0-9]{14,16}$/;
const PAYTM_URL = "https://paytm.com/loan-emi-payment";
const loanInput = document.getElementById("loanInput");
const loanStart = document.getElementById("loanStart");
const loanStop = document.getElementById("loanStop");
const loanStatus = document.getElementById("loanStatus");
const loanRows = document.getElementById("loanRows");
const loanResultCard = document.getElementById("loanResultCard");
let loanState = null;

function loanText(item) {
    return item.status === "ok" ? "Found" : item.status === "error" ? (item.note || "Error") : "Waiting";
}

function loanTable() {
    // header + one row per loan; "Other details" holds any extra label/value pairs the page showed
    const rows = [["Loan number", "Consumer name", "Amount", "Other details", "Status", "Checked at"]];
    for (const item of loanState.items) {
        rows.push([
            item.loan, item.name || "", item.amount || "",
            (item.details || []).map(([label, value]) => `${label}: ${value}`).join("; "),
            loanText(item), item.checkedAt ? new Date(item.checkedAt).toLocaleString() : "",
        ]);
    }
    return rows;
}

function renderLoans() {
    const items = loanState ? loanState.items : [];
    loanResultCard.hidden = items.length === 0;
    loanRows.replaceChildren();
    items.forEach((item, index) => {
        const row = document.createElement("tr");
        const serial = textCell(index + 1);
        serial.className = "sno";
        const status = textCell(loanText(item));
        status.className = item.status === "ok" ? "loanGood" : item.status === "error" ? "loanBad" : "";
        row.append(serial, textCell(item.loan), textCell(item.name || ""), textCell(item.amount || ""), status);
        loanRows.append(row);
    });
    const running = loanState && loanState.status === "running";
    const done = items.filter((item) => item.status !== "pending").length;
    loanStart.disabled = running;
    loanStop.disabled = !running;
    loanStatus.textContent = !loanState ? ""
        : running ? `Running ${done} / ${items.length}`
        : `${loanState.message || (loanState.status === "done" ? "Finished" : "")} (${done} / ${items.length})`;
}

async function startLoans() {
    const loans = Array.from(new Set(loanInput.value.toUpperCase().split(/[\s,;]+/).filter(Boolean)));
    if (loans.length === 0) {
        loanStatus.textContent = "Add at least one loan number";
        return;
    }
    const items = loans.map((loan) => LOAN_FORMAT.test(loan)
        ? { loan, status: "pending" }
        : { loan, status: "error", note: "Invalid loan number (14-16 letters/digits)" });
    await chrome.storage.local.set({ [LOAN_KEY]: { status: "running", owner: null, beat: 0, items } });
    // use the Paytm tab that is already open, otherwise open one; the page continues the run by itself
    const tabs = await chrome.tabs.query({ url: ["https://paytm.com/loan-emi-payment*", "https://www.paytm.com/loan-emi-payment*"] });
    if (tabs.length > 0) {
        await chrome.tabs.update(tabs[0].id, { active: true });
        await chrome.windows.update(tabs[0].windowId, { focused: true });
    } else {
        await chrome.tabs.create({ url: PAYTM_URL });
    }
}

async function stopLoans() {
    const result = await chrome.storage.local.get(LOAN_KEY);
    if (result[LOAN_KEY]) {
        await chrome.storage.local.set({ [LOAN_KEY]: { ...result[LOAN_KEY], status: "stopped", message: "Stopped" } });
    }
}

async function copyLoans() {
    const text = loanTable().map((row) => row.join("\t")).join("\n");
    await navigator.clipboard.writeText(text);
    document.getElementById("loanCopied").textContent = "Copied";
    setTimeout(() => { document.getElementById("loanCopied").textContent = ""; }, 2000);
}

function downloadLoans() {
    const save = () => {
        const sheet = XLSX.utils.aoa_to_sheet(loanTable());
        const workbook = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(workbook, sheet, "Loan check");
        const now = new Date();
        const day = [now.getDate(), now.getMonth() + 1, now.getFullYear()].map((part, i) => String(part).padStart(i < 2 ? 2 : 4, "0")).join("-");
        XLSX.writeFile(workbook, `Loan check ${day}.xlsx`);
    };
    if (typeof XLSX !== "undefined") {
        save();
        return;
    }
    const script = document.createElement("script"); // loaded only when needed: the library is large
    script.src = "xlsx.full.min.js";
    script.onload = save;
    document.head.append(script);
}

document.getElementById("loanStart").addEventListener("click", startLoans);
document.getElementById("loanStop").addEventListener("click", stopLoans);
document.getElementById("loanClear").addEventListener("click", async () => {
    await chrome.storage.local.remove(LOAN_KEY);
    loanState = null;
    renderLoans();
});
document.getElementById("loanCopy").addEventListener("click", copyLoans);
document.getElementById("loanDownload").addEventListener("click", downloadLoans);
chrome.storage.local.get(LOAN_KEY).then((result) => {
    loanState = result[LOAN_KEY] || null;
    renderLoans();
});
chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes[LOAN_KEY]) {
        loanState = changes[LOAN_KEY].newValue || null;
        renderLoans();
    }
});

// ---------- extension & device info ----------
const ADMIN = "SOHAIL62786";

function fillInfo(listId, items) {
    const list = document.getElementById(listId);
    list.replaceChildren();
    for (const [label, value] of items) {
        const row = document.createElement("div");
        const term = document.createElement("dt");
        const detail = document.createElement("dd");
        term.textContent = label;
        detail.textContent = value;
        row.append(term, detail);
        list.append(row);
    }
}

function browserName() {
    const brand = (navigator.userAgentData?.brands ?? []).find((item) => /chrom/i.test(item.brand) && !/not/i.test(item.brand));
    const version = brand ? brand.version : (navigator.userAgent.match(/Chrome\/([\d.]+)/) || [])[1];
    return version ? `Chrome ${version}` : navigator.userAgent;
}

async function loadExtensionInfo() {
    const manifest = chrome.runtime.getManifest();
    const result = await chrome.storage.local.get("permissions");
    const updated = result.permissions?.lastExtensionRefreshed;
    fillInfo("extensionInfo", [
        ["Name", manifest.name],
        ["Version", manifest.version],
        ["Last updated", updated || "Not yet"],
        ["Admin", ADMIN],
    ]);
}

async function loadDeviceInfo() {
    const platform = await chrome.runtime.getPlatformInfo().catch(() => ({}));
    const connection = navigator.connection;
    const items = [
        ["IP address", "Loading..."],
        ["System", [platform.os, platform.arch].filter(Boolean).join(" / ") || navigator.platform],
        ["Browser", browserName()],
        ["Screen", `${screen.width} x ${screen.height}`],
        ["Language", navigator.language],
        ["Time zone", Intl.DateTimeFormat().resolvedOptions().timeZone],
        ["CPU cores", navigator.hardwareConcurrency ?? "-"],
        ["Memory", navigator.deviceMemory ? `${navigator.deviceMemory} GB` : "-"],
        ["Network", [navigator.onLine ? "Online" : "Offline", connection?.effectiveType].filter(Boolean).join(" / ")],
    ];
    fillInfo("deviceInfo", items);
    try {
        const response = await fetch("https://api.ipify.org?format=json", { signal: AbortSignal.timeout(5000) });
        items[0][1] = (await response.json()).ip;
    } catch (error) {
        items[0][1] = "Unavailable (offline)";
    }
    fillInfo("deviceInfo", items);
}

// ---------- daily self-update from GitHub ----------
const today = () => new Date().toISOString().split("T")[0];

async function runDailyUpdate() {
    const result = await chrome.storage.local.get("permissions");
    const permissions = result.permissions ?? {};
    if (permissions.lastExtensionRefreshed !== today()) {
        permissions.lastExtensionRefreshed = today();
        await chrome.storage.local.set({ permissions });
        alert("Extension will close now, you can open it again.");
        chrome.runtime.sendMessage({ to: "background.js", from: "popup", type: "downloadRepo" });
    }
}

form.addEventListener("submit", addEntry);
rows.addEventListener("click", handleRowClick);
rows.addEventListener("keydown", handleRowKey);
searchRows.addEventListener("click", deleteSearched);
document.getElementById("searchMoreButton").addEventListener("click", () => {
    searchLimit += SEARCH_PAGE;
    renderSearched(searchedCache);
});
menuForm.addEventListener("submit", addMenuItem);
document.getElementById("menuHintCancel").addEventListener("click", () => {
    setInsertAfter(null);
    renderMenu();
});
menuRows.addEventListener("click", handleMenuClick);
menuRows.addEventListener("keydown", handleMenuKey);
for (const [key, label] of Object.entries(MENU_GROUPS)) {
    menuGroupInput.add(new Option(label, key));
}
renderMenu();
chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes[SEARCHED_KEY]) {
        renderSearched(changes[SEARCHED_KEY].newValue);
    } else if (area === "session" && changes.searchPasswords) {
        loadSearched();
    }
});
setInterval(loadSearched, 30000);
render();
loadSearched();
loadExtensionInfo();
loadDeviceInfo();
runDailyUpdate();
