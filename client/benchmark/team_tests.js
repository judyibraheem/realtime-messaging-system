/* team_tests.js - one-button measurements for the report metrics.
 *
 *   6.1 Protocol A vs B         6.2 Encrypted vs unencrypted
 *   6.3 Scalability             6.4 Near vs far from the router
 *
 * The tests use their own accounts (bench...), created the first time, so they
 * need no second phone and put no messages in real conversations.
 * Results stay in localStorage until cleared, so near and far can be run minutes apart.
 */
const TeamTests = (() => {
    const RUNS = 3;
    const MESSAGES = 100;
    const CLIENT_COUNTS = [1, 5, 10, 20];
    const MESSAGES_PER_CLIENT = 50;      // same as bench/load.py
    const WARM_UP = 5;                   // sent first, not counted
    const ACK_TIMEOUT = 5000;
    const MAX_FAILS_IN_A_ROW = 5;
    const RESULTS_KEY = "team_test_results";
    const ACCOUNTS_KEY = "team_test_accounts";
    const PASSPHRASE = "benchmark-passphrase";

    const encoder = new TextEncoder();
    const bytes = text => encoder.encode(text).length;
    const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
    const round = value => Number(value.toFixed(2));
    const mean = list => list.reduce((sum, value) => sum + value, 0) / list.length;

    // Each finished run is one row: { test, setting, run, rtt, ... }.
    let results = load(RESULTS_KEY, []);
    let running = false;

    function load(key, fallback) {
        try {
            return JSON.parse(localStorage.getItem(key)) ?? fallback;
        } catch (error) {
            return fallback;
        }
    }

    function save(key, value) {
        try {
            localStorage.setItem(key, JSON.stringify(value));
        } catch (error) {
            console.warn("Could not save test data:", error);
        }
    }


    // =========================
    // TEST ACCOUNTS
    // =========================

    function randomText(length) {
        const letters = "abcdefghijklmnopqrstuvwxyz0123456789";
        const random = crypto.getRandomValues(new Uint8Array(length));
        return Array.from(random, n => letters[n % letters.length]).join("");
    }

    // The chat leaves these accounts out of the contact list.
    function isTestAccount(username) {
        return /^bench[a-z0-9]{5}\d{2}$/.test(username);
    }

    async function post(url, data) {
        const response = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(data)
        });
        return { status: response.status, data: await response.json() };
    }

    // Log in test account number `index`, registering it the first time.
    // The prefix is random per device, so two phones can test at once.
    async function account(index) {
        let saved = load(ACCOUNTS_KEY, null);
        if (!saved) {
            saved = { prefix: "bench" + randomText(5), password: randomText(16) };
            save(ACCOUNTS_KEY, saved);
        }
        const username = saved.prefix + String(index).padStart(2, "0");
        const login = { username, password: saved.password };

        let answer = await post("/api/login", login);
        if (answer.status === 401) {
            await post("/api/register", login);
            answer = await post("/api/login", login);
        }
        if (answer.status !== 200) {
            throw new Error("Could not log in the test account " + username);
        }
        return { username, token: answer.data.token };
    }

    const twoAccounts = async () => [await account(0), await account(1)];


    // =========================
    // TEST CONNECTIONS
    // =========================
    // Both give { username, send(msg) -> time to the ACK in ms, close() }.

    function connectA({ username, token }) {
        const scheme = location.protocol === "https:" ? "wss://" : "ws://";
        const socket = new WebSocket(
            scheme + location.host + "/ws?token=" + encodeURIComponent(token)
        );
        const waiting = new Map();

        function failAll(reason) {
            waiting.forEach(wait => wait.reject(new Error(reason)));
            waiting.clear();
        }

        socket.onmessage = event => {
            const frame = JSON.parse(event.data);
            if (frame.type === "ACK") {
                waiting.get(frame.id)?.resolve();
                waiting.delete(frame.id);
            } else if (frame.type === "ERROR") {
                waiting.get(frame.ref_id)?.reject(new Error(frame.reason));
                waiting.delete(frame.ref_id);
            }
        };

        const connection = {
            username,
            send(msg) {
                return new Promise((resolve, reject) => {
                    const start = performance.now();
                    const timer = setTimeout(() => {
                        waiting.delete(msg.id);
                        reject(new Error("no ACK after 5 seconds"));
                    }, ACK_TIMEOUT);
                    waiting.set(msg.id, {
                        resolve() {
                            clearTimeout(timer);
                            resolve(performance.now() - start);
                        },
                        reject(error) {
                            clearTimeout(timer);
                            reject(error);
                        }
                    });
                    if (socket.readyState === WebSocket.OPEN) {
                        socket.send(JSON.stringify(msg));
                    } else {
                        failAll("connection lost");
                    }
                });
            },
            close() {
                socket.close();
            }
        };

        return new Promise((resolve, reject) => {
            socket.onopen = () => resolve(connection);
            socket.onclose = () => {
                failAll("connection lost");
                reject(new Error("Could not open the WebSocket."));
            };
        });
    }

    function connectB({ username, token }) {
        // The server accepts a POST only while the sender's stream is open.
        const stream = new EventSource(
            "/api/stream?token=" + encodeURIComponent(token)
        );
        const connection = {
            username,
            async send(msg) {
                const abort = new AbortController();
                const timer = setTimeout(() => abort.abort(), ACK_TIMEOUT);
                const start = performance.now();
                try {
                    const response = await fetch("/api/messages", {
                        method: "POST",
                        headers: {
                            "Content-Type": "application/json",
                            "Authorization": "Bearer " + token
                        },
                        body: JSON.stringify(msg),
                        signal: abort.signal
                    });
                    const ack = await response.json();
                    if (ack.type !== "ACK" || ack.id !== msg.id) {
                        throw new Error(ack.reason || "invalid ACK");
                    }
                    return performance.now() - start;
                } finally {
                    clearTimeout(timer);
                }
            },
            close() {
                stream.close();
            }
        };
        return new Promise((resolve, reject) => {
            stream.onopen = () => resolve(connection);
            stream.onerror = () => {
                stream.close();
                reject(new Error("Could not open the SSE stream."));
            };
        });
    }

    // A client frame header is 2 bytes + 4 mask bytes, and grows with the length.
    function frameHeaderBytes(length) {
        return length < 126 ? 6 : length < 65536 ? 8 : 14;
    }

    // The browser hides its automatic request headers from the page, so the
    // server counts them on a request shaped like a real message POST.
    async function postHeaderBytes(token, msg) {
        const response = await fetch("/api/request-size", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Authorization": "Bearer " + token
            },
            body: JSON.stringify(msg)
        });
        if (!response.ok) {
            throw new Error("Restart the server to load the new tests.");
        }
        return (await response.json()).header_bytes;
    }


    // =========================
    // MEASURING ONE RUN
    // =========================

    // Send `count` messages one after another and time each one.
    // makeMessage(i) gives { msg, encryptMs? }.
    async function measure(connection, count, makeMessage, onMessage) {
        const run = { rtt: [], payload: [], encrypt: [], sent: 0, failed: 0 };
        let failsInARow = 0;
        for (let i = 1; i <= count; i++) {
            const { msg, encryptMs } = makeMessage(i);
            run.sent++;
            try {
                run.rtt.push(await connection.send(msg));
                run.payload.push(bytes(JSON.stringify(msg)));
                if (encryptMs !== undefined) run.encrypt.push(encryptMs);
                failsInARow = 0;
            } catch (error) {
                run.failed++;
                if (++failsInARow === MAX_FAILS_IN_A_ROW) {
                    throw new Error(
                        "Stopped after " + MAX_FAILS_IN_A_ROW +
                        " failed messages in a row (" + error.message + ")."
                    );
                }
            }
            onMessage();
        }
        return run;
    }

    function plainMessage(to) {
        return i => {
            const msg = Protocol.makeMsg(to, "BENCHMARK-MSG-" + i);
            msg.benchmark = true;
            return { msg };
        };
    }

    function encryptedMessage(to) {
        return i => {
            const start = performance.now();
            const secret = Crypto.encrypt("BENCHMARK-MSG-" + i, PASSPHRASE);
            const encryptMs = performance.now() - start;
            const msg = Protocol.makeMsg(to, secret.body, true, secret.nonce);
            msg.benchmark = true;
            return { msg, encryptMs };
        };
    }

    // Turn a measured run into the row we keep.
    function makeRow(test, setting, runNumber, run, extra = {}) {
        if (!run.rtt.length) throw new Error("No message was acknowledged.");
        return {
            test, setting, run: runNumber,
            rtt: round(mean(run.rtt)),
            min: round(Math.min(...run.rtt)),
            max: round(Math.max(...run.rtt)),
            payload: Math.round(mean(run.payload)),
            encrypt: run.encrypt.length
                ? Number(mean(run.encrypt).toFixed(3)) : null,
            sent: run.sent,
            failed: run.failed,
            ...extra
        };
    }

    // Open one sender and an online receiver, measure one run, close both.
    async function oneRun(connect, accounts, makeMessage, onMessage) {
        const receiver = await connectA(accounts[1]);
        let sender;
        try {
            sender = await connect(accounts[0]);
            await sleep(300);            // let the connect traffic settle
            const build = makeMessage(receiver.username);
            for (let i = 0; i < WARM_UP; i++) await sender.send(build(0).msg);
            return await measure(sender, MESSAGES, build, onMessage);
        } finally {
            sender?.close();
            receiver.close();
            await sleep(300);
        }
    }


    // =========================
    // THE FOUR TESTS
    // =========================

    async function runProtocols(step) {
        const accounts = await twoAccounts();
        const rows = [];
        // A and B take turns, so a change in the Wi-Fi affects both equally.
        for (let run = 1; run <= RUNS; run++) {
            for (const name of ["A", "B"]) {
                const measured = await oneRun(
                    name === "A" ? connectA : connectB,
                    accounts, plainMessage,
                    () => step(`Protocol ${name}, run ${run} of ${RUNS}`)
                );
                const payload = Math.round(mean(measured.payload));
                const header = name === "A"
                    ? frameHeaderBytes(payload)
                    : await postHeaderBytes(
                        accounts[0].token,
                        plainMessage(accounts[1].username)(1).msg
                    );
                rows.push(makeRow("protocols", name, run, measured, {
                    wire: payload + header
                }));
            }
        }
        return rows;
    }

    async function runEncryption(step) {
        if (typeof nacl === "undefined") {
            throw new Error(
                "The encryption library did not load. Connect to the internet and reload."
            );
        }
        const accounts = await twoAccounts();
        const rows = [];
        for (let run = 1; run <= RUNS; run++) {
            for (const name of ["Unencrypted", "Encrypted"]) {
                const measured = await oneRun(
                    connectA, accounts,
                    name === "Encrypted" ? encryptedMessage : plainMessage,
                    () => step(`${name}, run ${run} of ${RUNS}`)
                );
                rows.push(makeRow("encryption", name, run, measured));
            }
        }
        return rows;
    }

    async function runScalability(step) {
        const accounts = [];
        for (let i = 0; i < Math.max(...CLIENT_COUNTS); i++) {
            step(`Logging in test account ${i + 1}`, 0);
            accounts.push(await account(i));
        }
        const rows = [];
        for (const count of CLIENT_COUNTS) {
            for (let run = 1; run <= RUNS; run++) {
                const clients = [];
                try {
                    for (const one of accounts.slice(0, count)) {
                        clients.push(await connectA(one));
                    }
                    await sleep(300);
                    const start = performance.now();
                    const parts = await Promise.all(clients.map(client => {
                        // Each message goes to a random other client.
                        const others = clients.filter(c => c !== client);
                        const targets = others.length ? others : [client];
                        return measure(
                            client, MESSAGES_PER_CLIENT,
                            i => plainMessage(targets[
                                Math.floor(Math.random() * targets.length)
                            ].username)(i),
                            () => step(
                                `${count} client${count > 1 ? "s" : ""}, run ${run} of ${RUNS}`
                            )
                        );
                    }));
                    const seconds = (performance.now() - start) / 1000;
                    const all = {
                        rtt: parts.flatMap(p => p.rtt),
                        payload: parts.flatMap(p => p.payload),
                        encrypt: [],
                        sent: parts.reduce((sum, p) => sum + p.sent, 0),
                        failed: parts.reduce((sum, p) => sum + p.failed, 0)
                    };
                    rows.push(makeRow("scalability", String(count), run, all, {
                        perSecond: round(all.rtt.length / seconds)
                    }));
                } finally {
                    clients.forEach(client => client.close());
                    await sleep(700);    // let the server clean up
                }
            }
        }
        return rows;
    }

    async function runDistance(step, { position, distance, bars }) {
        const accounts = await twoAccounts();
        const rows = [];
        for (let run = 1; run <= RUNS; run++) {
            const measured = await oneRun(
                connectA, accounts, plainMessage,
                () => step(`${position}, run ${run} of ${RUNS}`)
            );
            rows.push(makeRow("distance", position, run, measured, { distance, bars }));
        }
        return rows;
    }

    // `columns` and `cells` give the report's own table, one line per setting.
    const TESTS = {
        protocols: {
            label: "Protocol A vs B",
            hint: "Run it on a phone. Keep the screen on until it is done.",
            total: RUNS * MESSAGES * 2,
            settings: ["A", "B"],
            run: runProtocols,
            columns: ["Protocol", "Avg RTT (ms)", "Min / max RTT (ms)", "Bytes on the wire per message"],
            cells: (name, s) => [
                name === "A" ? "A: WebSocket" : "B: POST + SSE",
                s.rtt, s.min + " / " + s.max, s.wire
            ]
        },
        encryption: {
            label: "Encrypted vs unencrypted",
            hint: "Run it on a phone. Keep the screen on until it is done.",
            total: RUNS * MESSAGES * 2,
            settings: ["Unencrypted", "Encrypted"],
            run: runEncryption,
            columns: ["Mode", "Avg RTT (ms)", "Payload bytes", "Avg encrypt time (ms)"],
            cells: (name, s) => [name, s.rtt, s.payload, s.encrypt ?? "–"]
        },
        scalability: {
            label: "Scalability (1 to 20)",
            hint: "Run it on the laptop that runs the server. It can take a few minutes; keep this tab in front.",
            total: RUNS * MESSAGES_PER_CLIENT * CLIENT_COUNTS.reduce((a, b) => a + b, 0),
            settings: CLIENT_COUNTS.map(String),
            run: runScalability,
            columns: ["Connected clients", "Avg RTT (ms)", "Messages / second"],
            cells: (name, s) => [name, s.rtt, s.perSecond]
        },
        distance: {
            label: "Near vs far",
            hint: "Run it twice on the same phone: once next to the router, once in another room.",
            total: RUNS * MESSAGES,
            settings: ["Near", "Far"],
            run: runDistance,
            columns: ["Position", "Distance / walls", "Signal bars", "Avg RTT (ms)", "Max RTT (ms)"],
            cells: (name, s) => [name, s.distance || "–", s.bars || "–", s.rtt, s.max]
        }
    };

    // Average the runs of one setting into one line (null when not run yet).
    function summarize(test, setting) {
        const rows = results.filter(r => r.test === test && r.setting === setting);
        if (!rows.length) return null;
        const avg = field => rows[0][field] == null
            ? null : round(mean(rows.map(r => r[field])));
        return {
            rtt: avg("rtt"),
            min: Math.min(...rows.map(r => r.min)),
            max: Math.max(...rows.map(r => r.max)),
            payload: avg("payload"),
            wire: avg("wire"),
            encrypt: rows[0].encrypt == null
                ? null : Number(mean(rows.map(r => r.encrypt)).toFixed(3)),
            perSecond: avg("perSecond"),
            distance: rows[0].distance,
            bars: rows[0].bars,
            failed: rows.reduce((sum, r) => sum + r.failed, 0)
        };
    }


    // =========================
    // CSV (the team's agreed format; latency = round trip / 2)
    // =========================

    function toCSV(test) {
        const quote = value => '"' + String(value ?? "").replace(/"/g, '""') + '"';
        const lines = results.filter(r => r.test === test).map(r => {
            const notes = [
                `rtt_ms=${r.rtt}`, `min_rtt_ms=${r.min}`, `max_rtt_ms=${r.max}`,
                `acked=${r.sent - r.failed}/${r.sent}`
            ];
            if (r.wire != null) notes.push(`payload_bytes=${r.payload}`);
            if (r.encrypt != null) notes.push(`encrypt_ms=${r.encrypt}`);
            if (r.perSecond != null) notes.push(`msgs_per_s=${r.perSecond}`);
            if (r.distance) notes.push(`distance=${r.distance}`);
            if (r.bars) notes.push(`bars=${r.bars}`);
            return [
                r.run,
                test === "scalability" ? r.setting + " clients" : r.setting,
                round(r.rtt / 2), r.wire ?? r.payload, notes.join("; ")
            ].map(quote).join(",");
        });
        return ["run,setting,latency_ms,bytes,notes", ...lines].join("\n");
    }


    // =========================
    // USER INTERFACE
    // =========================

    function createUI() {
        const panel = document.createElement("details");
        panel.id = "team-tests";
        panel.innerHTML = `
            <summary>Report Tests</summary>
            <label for="team-test">Test:</label>
            <select id="team-test">
                ${Object.entries(TESTS).map(([key, test]) =>
                    `<option value="${key}">${test.label}</option>`).join("")}
            </select>
            <p id="team-test-hint"></p>
            <div id="team-test-distance" hidden>
                <label for="team-test-position">Where is the phone now?</label>
                <select id="team-test-position">
                    <option value="Near">Near the router</option>
                    <option value="Far">Far from the router</option>
                </select>
                <label for="team-test-metres">Distance and walls:</label>
                <input id="team-test-metres" type="text" maxlength="40"
                       placeholder="Example: 8 m / 2 walls">
                <label for="team-test-bars">Wi-Fi signal bars:</label>
                <input id="team-test-bars" type="text" maxlength="20"
                       placeholder="Example: 2 of 4">
            </div>
            <button id="team-test-start" type="button">Start Test</button>
            <button id="team-test-download" type="button">Download CSV</button>
            <button id="team-test-clear" type="button">Clear Results</button>
            <p id="team-test-progress" role="status">Ready.</p>
            <progress id="team-test-bar" aria-label="Test progress"
                      value="0" max="1" style="width:100%"></progress>
            <h3>Results for the Report</h3>
            <div id="team-test-results"></div>
        `;
        document.getElementById("benchmark-settings").prepend(panel);

        const el = id => document.getElementById("team-test" + id);
        const picker = el("");
        const progress = el("-progress");
        const bar = el("-bar");

        function showResults() {
            const key = picker.value;
            const test = TESTS[key];
            const box = el("-results");
            const lines = test.settings
                .map(name => [name, summarize(key, name)])
                .filter(([, summary]) => summary);
            if (!lines.length) {
                box.textContent = "No results yet.";
                return;
            }
            const table = document.createElement("table");
            table.border = "1";
            table.cellPadding = "6";
            const head = table.insertRow();
            test.columns.forEach(text => {
                const th = document.createElement("th");
                th.textContent = text;
                head.append(th);
            });
            lines.forEach(([name, summary]) => {
                const row = table.insertRow();
                test.cells(name, summary).forEach(text => {
                    row.insertCell().textContent = text ?? "–";
                });
            });
            box.replaceChildren(table);
            const failed = lines.reduce((sum, [, s]) => sum + s.failed, 0);
            if (failed) {
                const note = document.createElement("p");
                note.textContent = `${failed} messages got no answer and are not in the averages.`;
                box.append(note);
            }
        }

        function showTest() {
            el("-hint").textContent = TESTS[picker.value].hint;
            el("-distance").hidden = picker.value !== "distance";
            progress.textContent = "Ready.";
            bar.value = 0;
            showResults();
        }

        function doneText(key) {
            if (key === "distance" && !summarize(key, "Far")) {
                return "Near is done. Now go far, choose Far and start again.";
            }
            if (key === "distance" && !summarize(key, "Near")) {
                return "Far is done. Now go near, choose Near and start again.";
            }
            return "Done. Copy the table below into the report.";
        }

        async function startTest() {
            if (running) return;
            const key = picker.value;
            const test = TESTS[key];
            const options = {
                position: el("-position").value,
                distance: el("-metres").value.trim(),
                bars: el("-bars").value.trim()
            };
            const controls = panel.querySelectorAll("button, select, input");
            running = true;
            controls.forEach(control => { control.disabled = true; });
            bar.max = test.total;
            bar.value = 0;
            progress.textContent = "Getting the test accounts ready...";
            let done = 0;
            try {
                const rows = await test.run((text, count = 1) => {
                    done += count;
                    bar.value = done;
                    progress.textContent = text;
                }, options);
                // Replace the older results of what was just measured.
                const measured = new Set(rows.map(row => row.setting));
                results = results.filter(
                    row => row.test !== key || !measured.has(row.setting)
                ).concat(rows);
                save(RESULTS_KEY, results);
                progress.textContent = doneText(key);
            } catch (error) {
                progress.textContent = "Error: " + error.message;
                console.error(error);
            } finally {
                running = false;
                controls.forEach(control => { control.disabled = false; });
                showResults();
            }
        }

        function downloadCSV() {
            const key = picker.value;
            if (!results.some(row => row.test === key)) {
                alert("No results to download.");
                return;
            }
            const link = document.createElement("a");
            link.href = URL.createObjectURL(
                new Blob([toCSV(key)], { type: "text/csv;charset=utf-8;" })
            );
            link.download = `results_${key}.csv`;
            document.body.append(link);
            link.click();
            link.remove();
            setTimeout(() => URL.revokeObjectURL(link.href), 1000);
        }

        function clearResults() {
            results = results.filter(row => row.test !== picker.value);
            save(RESULTS_KEY, results);
            showTest();
            progress.textContent = "Results cleared.";
        }

        picker.onchange = showTest;
        el("-start").onclick = startTest;
        el("-download").onclick = downloadCSV;
        el("-clear").onclick = clearResults;
        showTest();
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", createUI);
    } else {
        createUI();
    }

    return { isTestAccount, toCSV, summarize };
})();
