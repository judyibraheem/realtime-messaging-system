
const Benchmark = (() => {

    const MESSAGE_COUNT = 100;
    const RUN_COUNT = 3;

    let results = [];
    let running = false;

    const encoder = new TextEncoder();


    // =========================
    // HELPER FUNCTIONS
    // =========================

    function byteLength(text) {
        return encoder.encode(text).length;
    }

    function round(value) {
        return Number(value.toFixed(3));
    }

    function average(rows, field) {

        const values = rows
            .map(row => row[field])
            .filter(value =>
                typeof value === "number" &&
                Number.isFinite(value)
            );

        if (values.length === 0) return "-";

        return round(
            values.reduce((sum, value) => sum + value, 0)
            / values.length
        );
    }


    // =========================
    // RUN BENCHMARK
    // =========================

    async function run(
        protocol,
        recipient,
        onProgress = null,
        encrypted = false,
        passphrase = ""
    ) {

        if (running) {
            throw new Error(
                "A benchmark is already running."
            );
        }

        if (!Protocol.validUsername(recipient)) {
            throw new Error(
                "Enter a valid recipient username."
            );
        }

        if (recipient === ChatView.currentUser) {
            throw new Error(
                "Choose another user as recipient."
            );
        }

        if (protocol !== "A" && protocol !== "B") {
            throw new Error("Invalid protocol.");
        }

        if (encrypted && !passphrase) {
            throw new Error(
                "Enter a benchmark passphrase."
            );
        }

        if (
            encrypted &&
            (
                typeof Crypto === "undefined" ||
                typeof Crypto.encrypt !== "function"
            )
        ) {
            throw new Error(
                "Encryption library is unavailable."
            );
        }

        // Check the selected protocol connection.

        if (
            protocol === "A" &&
            WSClient.socket?.readyState !== WebSocket.OPEN
        ) {
            throw new Error(
                "Log in using Protocol A first."
            );
        }

        if (
            protocol === "B" &&
            SSEClient.source?.readyState !== EventSource.OPEN
        ) {
            throw new Error(
                "Log in using Protocol B first."
            );
        }

        running = true;

        const mode = encrypted
            ? "encrypted"
            : "plaintext";

        const currentUser = ChatView.currentUser;

        try {

            for (
                let runNumber = 1;
                runNumber <= RUN_COUNT;
                runNumber++
            ) {

                for (
                    let messageNumber = 1;
                    messageNumber <= MESSAGE_COUNT;
                    messageNumber++
                ) {

                    if (
                        ChatView.currentUser !== currentUser
                    ) {
                        throw new Error(
                            "Benchmark stopped: session changed."
                        );
                    }

                    // Identical plaintext format for all modes.
                    // This makes the comparison fairer.

                    const body =
                        `BENCHMARK-RUN-${runNumber}` +
                        `-MSG-${messageNumber}`;

                    const row = {

                        protocol: protocol,

                        mode: mode,

                        run: runNumber,

                        message_number: messageNumber,

                        plaintext_bytes: byteLength(body),

                        ciphertext_bytes: "",

                        nonce_bytes: "",

                        body_bytes: "",

                        payload_bytes: "",

                        encryption_ms: "",

                        decryption_ms: "",

                        encryption_overhead_bytes: "",

                        encryption_overhead_percent: "",

                        rtt_ms: "",

                        total_time_ms: "",

                        status: "failed"
                    };

                    try {

                        const totalStart =
                            performance.now();

                        let outgoingBody = body;

                        let nonce = null;


                        // =========================
                        // ENCRYPTION MEASUREMENT
                        // =========================

                        if (encrypted) {

                            const encryptStart =
                                performance.now();

                            const encryptedMessage =
                                Crypto.encrypt(
                                    body,
                                    passphrase
                                );

                            const encryptEnd =
                                performance.now();

                            row.encryption_ms = round(
                                encryptEnd - encryptStart
                            );

                            outgoingBody =
                                encryptedMessage.body;

                            nonce =
                                encryptedMessage.nonce;

                            row.ciphertext_bytes =
                                byteLength(outgoingBody);

                            row.nonce_bytes =
                                byteLength(nonce);

                            row.encryption_overhead_bytes =
                                row.ciphertext_bytes +
                                row.nonce_bytes -
                                row.plaintext_bytes;

                            row.encryption_overhead_percent =
                                round(
                                    row.encryption_overhead_bytes
                                    / row.plaintext_bytes
                                    * 100
                                );
                        }

                        row.body_bytes =
                            byteLength(outgoingBody);


                        // =========================
                        // NETWORK RTT MEASUREMENT
                        // =========================

                        let measurement;

                        if (protocol === "A") {

                            measurement =
                                await WSClient.sendBenchmark(
                                    recipient,
                                    outgoingBody,
                                    encrypted,
                                    nonce
                                );

                        } else {

                            measurement =
                                await SSEClient.sendBenchmark(
                                    recipient,
                                    outgoingBody,
                                    encrypted,
                                    nonce
                                );
                        }

                        if (
                            !measurement.ack ||
                            measurement.ack.type !== "ACK" ||
                            measurement.ack.id !==
                                measurement.message.id
                        ) {
                            throw new Error(
                                "Invalid benchmark ACK."
                            );
                        }

                        row.rtt_ms = round(
                            measurement.rtt
                        );

                        row.payload_bytes = byteLength(
                            JSON.stringify(
                                measurement.message
                            )
                        );


                        // =========================
                        // DECRYPTION MEASUREMENT
                        // =========================

                        if (encrypted) {

                            const decryptStart =
                                performance.now();

                            const decrypted =
                                Crypto.decrypt(
                                    outgoingBody,
                                    nonce,
                                    passphrase
                                );

                            const decryptEnd =
                                performance.now();

                            row.decryption_ms = round(
                                decryptEnd - decryptStart
                            );

                            if (decrypted !== body) {
                                throw new Error(
                                    "Decryption verification failed."
                                );
                            }
                        }

                        row.total_time_ms = round(
                            performance.now() - totalStart
                        );

                        row.status = "success";

                    } catch (error) {

                        console.error(
                            `Benchmark ${protocol}, ` +
                            `${mode}, run ${runNumber}, ` +
                            `message ${messageNumber} failed:`,
                            error
                        );

                        row.status = "failed";
                    }

                    results.push(row);

                    if (typeof onProgress === "function") {

                        onProgress({

                            protocol: protocol,

                            mode: mode,

                            run: runNumber,

                            message: messageNumber,

                            totalMessages: MESSAGE_COUNT,

                            totalRuns: RUN_COUNT
                        });
                    }
                }
            }

            return results;

        } finally {

            running = false;
        }
    }


    // =========================
    // GET RAW RESULTS
    // =========================

    function getResults() {

        return results;
    }


    // =========================
    // PERFORMANCE SUMMARY
    // =========================

    function getSummary() {

        const configurations = [

            { protocol: "A", mode: "plaintext" },

            { protocol: "A", mode: "encrypted" },

            { protocol: "B", mode: "plaintext" },

            { protocol: "B", mode: "encrypted" }
        ];

        return configurations.map(config => {

            const matching = results.filter(row =>

                row.protocol === config.protocol &&
                row.mode === config.mode
            );

            const successful = matching.filter(row =>

                row.status === "success"
            );

            return {

                protocol: config.protocol,

                mode: config.mode,

                attempted: matching.length,

                messages: successful.length,

                failed:
                    matching.length - successful.length,

                success_rate:
                    matching.length > 0
                        ? round(
                            successful.length /
                            matching.length * 100
                        )
                        : "-",

                average_rtt_ms:
                    average(successful, "rtt_ms"),

                average_payload_bytes:
                    average(successful, "payload_bytes"),

                average_plaintext_bytes:
                    average(successful, "plaintext_bytes"),

                average_ciphertext_bytes:
                    average(successful, "ciphertext_bytes"),

                average_encryption_ms:
                    average(successful, "encryption_ms"),

                average_decryption_ms:
                    average(successful, "decryption_ms"),

                average_overhead_bytes:
                    average(
                        successful,
                        "encryption_overhead_bytes"
                    ),

                average_overhead_percent:
                    average(
                        successful,
                        "encryption_overhead_percent"
                    ),

                average_total_time_ms:
                    average(successful, "total_time_ms")
            };
        });
    }


    // =========================
    // ENCRYPTION COMPARISON
    // =========================

    function getComparison() {

        const summary = getSummary();

        return ["A", "B"].map(protocol => {

            const plain = summary.find(row =>
                row.protocol === protocol &&
                row.mode === "plaintext"
            );

            const encrypted = summary.find(row =>
                row.protocol === protocol &&
                row.mode === "encrypted"
            );

            if (!plain.messages || !encrypted.messages) {

                return {

                    protocol,

                    rtt_difference_ms: "-",

                    rtt_overhead_percent: "-",

                    payload_difference_bytes: "-",

                    payload_overhead_percent: "-"
                };
            }

            const rttDifference =
                encrypted.average_rtt_ms -
                plain.average_rtt_ms;

            const payloadDifference =
                encrypted.average_payload_bytes -
                plain.average_payload_bytes;

            return {

                protocol,

                rtt_difference_ms:
                    round(rttDifference),

                rtt_overhead_percent:
                    plain.average_rtt_ms > 0
                        ? round(
                            rttDifference /
                            plain.average_rtt_ms * 100
                        )
                        : "-",

                payload_difference_bytes:
                    round(payloadDifference),

                payload_overhead_percent:
                    plain.average_payload_bytes > 0
                        ? round(
                            payloadDifference /
                            plain.average_payload_bytes * 100
                        )
                        : "-"
            };
        });
    }


    // =========================
    // GENERIC CSV EXPORT
    // =========================

    function exportCSV(data, filename) {

        if (!data.length) {

            alert("No results to download.");

            return;
        }

        const headers = Object.keys(data[0]);

        function escapeCSV(value) {

            const text = String(value ?? "");

            return '"' +
                text.replace(/"/g, '""') +
                '"';
        }

        const rows = data.map(row =>

            headers.map(header =>

                escapeCSV(row[header])

            ).join(",")
        );

        const csv = [

            headers.join(","),

            ...rows

        ].join("\n");

        const blob = new Blob(

            [csv],

            {
                type: "text/csv;charset=utf-8;"
            }
        );

        const url =
            URL.createObjectURL(blob);

        const link =
            document.createElement("a");

        link.href = url;

        link.download = filename;

        document.body.appendChild(link);

        link.click();

        link.remove();

        setTimeout(() => {

            URL.revokeObjectURL(url);

        }, 1000);
    }


    // =========================
    // DOWNLOAD RESULTS
    // =========================

    function downloadCSV() {

        exportCSV(
            results,
            "benchmark_results.csv"
        );
    }

    function downloadSummaryCSV() {

        if (!results.length) {

            alert("No benchmark results.");

            return;
        }

        exportCSV(
            getSummary(),
            "benchmark_summary.csv"
        );
    }

    function downloadComparisonCSV() {

        if (!results.length) {

            alert("No benchmark results.");

            return;
        }

        exportCSV(
            getComparison(),
            "encryption_comparison.csv"
        );
    }


    // =========================
    // BENCHMARK USER INTERFACE
    // =========================

    function createUI() {

        if (
            document.getElementById("benchmark-panel")
        ) {
            return;
        }

        const panel =
            document.createElement("section");

        panel.id = "benchmark-panel";

        panel.style.cssText = `
            margin: 20px;
            padding: 20px;
            border: 1px solid #ccc;
            border-radius: 10px;
            max-width: 1000px;
            overflow-x: auto;
        `;

        panel.innerHTML = `

            <h2>
                Protocol and Encryption Benchmark
                (M2.6 / M1.7)
            </h2>

            <label for="benchmark-protocol">
                Protocol:
            </label>

            <select id="benchmark-protocol">

                <option value="A">
                    Protocol A - WebSocket
                </option>

                <option value="B">
                    Protocol B - HTTP/SSE
                </option>

            </select>

            <br><br>

            <label for="benchmark-recipient">
                Recipient username:
            </label>

            <input
                id="benchmark-recipient"
                type="text"
                placeholder="Enter username"
            >

            <br><br>

            <label for="benchmark-mode">
                Message mode:
            </label>

            <select id="benchmark-mode">

                <option value="plaintext">
                    Unencrypted
                </option>

                <option value="encrypted">
                    Encrypted
                </option>

            </select>

            <br><br>

            <div id="benchmark-passphrase-section" hidden>

                <label for="benchmark-passphrase">
                    Shared test passphrase:
                </label>

                <input
                    id="benchmark-passphrase"
                    type="password"
                    autocomplete="off"
                    placeholder="Enter test passphrase"
                >

                <br><br>

            </div>

            <button id="benchmark-start">
                Start Benchmark (3 × 100)
            </button>

            <button id="benchmark-download">
                Download Raw CSV
            </button>

            <button id="benchmark-summary-download">
                Download Summary CSV
            </button>

            <button id="benchmark-comparison-download">
                Download Comparison CSV
            </button>

            <button id="benchmark-clear">
                Clear Results
            </button>

            <p id="benchmark-progress">
                Ready.
            </p>

            <progress
                id="benchmark-progress-bar"
                value="0"
                max="300"
                style="width:100%"
            ></progress>

            <h3>Performance Summary</h3>

            <div id="benchmark-summary">
                No results yet.
            </div>

            <h3>Encryption Comparison</h3>

            <div id="benchmark-comparison">
                No comparison yet.
            </div>
        `;

        document.body.appendChild(panel);


        // =========================
        // UI ELEMENTS
        // =========================

        const protocolSelect =
            document.getElementById(
                "benchmark-protocol"
            );

        const recipientInput =
            document.getElementById(
                "benchmark-recipient"
            );

        const modeSelect =
            document.getElementById(
                "benchmark-mode"
            );

        const passphraseInput =
            document.getElementById(
                "benchmark-passphrase"
            );

        const passphraseSection =
            document.getElementById(
                "benchmark-passphrase-section"
            );

        const startButton =
            document.getElementById(
                "benchmark-start"
            );

        const downloadButton =
            document.getElementById(
                "benchmark-download"
            );

        const summaryDownload =
            document.getElementById(
                "benchmark-summary-download"
            );

        const comparisonDownload =
            document.getElementById(
                "benchmark-comparison-download"
            );

        const clearButton =
            document.getElementById(
                "benchmark-clear"
            );

        const progress =
            document.getElementById(
                "benchmark-progress"
            );

        const progressBar =
            document.getElementById(
                "benchmark-progress-bar"
            );

        const summary =
            document.getElementById(
                "benchmark-summary"
            );

        const comparison =
            document.getElementById(
                "benchmark-comparison"
            );


        // =========================
        // ENCRYPTION MODE SELECTOR
        // =========================

        modeSelect.onchange = () => {

            passphraseSection.hidden =
                modeSelect.value !== "encrypted";
        };


        // =========================
        // START BENCHMARK
        // =========================

        startButton.onclick = async () => {

            if (running) return;

            const protocol =
                protocolSelect.value;

            const recipient =
                recipientInput.value.trim();

            const encrypted =
                modeSelect.value === "encrypted";

            const passphrase =
                passphraseInput.value;

            startButton.disabled = true;

            clearButton.disabled = true;

            protocolSelect.disabled = true;

            recipientInput.disabled = true;

            modeSelect.disabled = true;

            passphraseInput.disabled = true;

            progressBar.value = 0;

            progress.textContent =
                "Benchmark starting...";

            try {

                await run(

                    protocol,

                    recipient,

                    info => {

                        progress.textContent =

                            `Protocol ${info.protocol} | ` +

                            `${info.mode} | ` +

                            `Run ${info.run}/${info.totalRuns} | ` +

                            `Message ${info.message}/${info.totalMessages}`;

                        progressBar.value =

                            (info.run - 1) *
                            MESSAGE_COUNT +
                            info.message;
                    },

                    encrypted,

                    passphrase
                );

                progress.textContent =
                    `Protocol ${protocol} ` +
                    `${encrypted ? "encrypted" : "plaintext"} ` +
                    `benchmark completed.`;

            } catch (error) {

                progress.textContent =
                    "Error: " + error.message;

                console.error(error);

            } finally {

                startButton.disabled = false;

                clearButton.disabled = false;

                protocolSelect.disabled = false;

                recipientInput.disabled = false;

                modeSelect.disabled = false;

                passphraseInput.disabled = false;

                passphraseInput.value = "";

                updateSummary();
            }
        };


        // =========================
        // DOWNLOAD BUTTONS
        // =========================

        downloadButton.onclick =
            downloadCSV;

        summaryDownload.onclick =
            downloadSummaryCSV;

        comparisonDownload.onclick =
            downloadComparisonCSV;


        // =========================
        // CLEAR RESULTS
        // =========================

        clearButton.onclick = () => {

            if (running) {

                alert(
                    "Wait for the benchmark to finish."
                );

                return;
            }

            results = [];

            progressBar.value = 0;

            progress.textContent =
                "Results cleared.";

            updateSummary();
        };


        // =========================
        // UPDATE SUMMARY TABLES
        // =========================

        function updateSummary() {

            const data = getSummary();

            summary.innerHTML = `

                <table border="1" cellpadding="6">

                    <tr>

                        <th>Protocol</th>

                        <th>Mode</th>

                        <th>Successful</th>

                        <th>Failed</th>

                        <th>RTT (ms)</th>

                        <th>JSON Bytes</th>

                        <th>Encrypt (ms)</th>

                        <th>Decrypt (ms)</th>

                        <th>Overhead (%)</th>

                    </tr>

                    ${data.map(row => `

                        <tr>

                            <td>${row.protocol}</td>

                            <td>${row.mode}</td>

                            <td>${row.messages}</td>

                            <td>${row.failed}</td>

                            <td>${row.average_rtt_ms}</td>

                            <td>${row.average_payload_bytes}</td>

                            <td>${row.average_encryption_ms}</td>

                            <td>${row.average_decryption_ms}</td>

                            <td>${row.average_overhead_percent}</td>

                        </tr>

                    `).join("")}

                </table>
            `;

            const comparisons = getComparison();

            comparison.innerHTML = `

                <table border="1" cellpadding="6">

                    <tr>

                        <th>Protocol</th>

                        <th>RTT Difference (ms)</th>

                        <th>RTT Overhead (%)</th>

                        <th>Extra JSON Bytes</th>

                        <th>JSON Overhead (%)</th>

                    </tr>

                    ${comparisons.map(row => `

                        <tr>

                            <td>${row.protocol}</td>

                            <td>${row.rtt_difference_ms}</td>

                            <td>${row.rtt_overhead_percent}</td>

                            <td>${row.payload_difference_bytes}</td>

                            <td>${row.payload_overhead_percent}</td>

                        </tr>

                    `).join("")}

                </table>
            `;
        }
    }


    // =========================
    // INITIALIZE BENCHMARK
    // =========================

    if (document.readyState === "loading") {

        document.addEventListener(
            "DOMContentLoaded",
            createUI
        );

    } else {

        createUI();
    }


    // =========================
    // PUBLIC INTERFACE
    // =========================

    return {

        run,

        getResults,

        getSummary,

        getComparison,

        downloadCSV,

        downloadSummaryCSV,

        downloadComparisonCSV
    };

})();
