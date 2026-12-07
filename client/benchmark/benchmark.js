
const Benchmark = (() => {

    const MESSAGE_COUNT = 100;
    const RUN_COUNT = 3;

    let results = [];
    let running = false;


    async function run(protocol, recipient, onProgress = null) {

        if (running) {
            throw new Error("A benchmark is already running.");
        }

        if (!recipient) {
            throw new Error("Enter a recipient username.");
        }

        if (protocol !== "A" && protocol !== "B") {
            throw new Error("Invalid protocol.");
        }

        running = true;

        try {

            for (let runNumber = 1; runNumber <= RUN_COUNT; runNumber++) {

                for (let messageNumber = 1;
                     messageNumber <= MESSAGE_COUNT;
                     messageNumber++) {

                    const body =
                        `BENCHMARK-${protocol}-RUN-${runNumber}-MSG-${messageNumber}`;

                    const row = {
                        protocol: protocol,
                        run: runNumber,
                        message_number: messageNumber,
                        rtt_ms: "",
                        payload_bytes: "",
                        status: "failed"
                    };

                    try {

                        const start = performance.now();

                        let measurement;

                        if (protocol === "A") {
                            measurement = await WSClient.sendBenchmark(
                                recipient,
                                body
                            );
                        } else {
                            measurement = await SSEClient.sendBenchmark(
                                recipient,
                                body
                            );
                        }

                        const end = performance.now();

                        row.rtt_ms = Number(
                            (end - start).toFixed(3)
                        );

                        row.payload_bytes = new TextEncoder().encode(
                            JSON.stringify(measurement.message)
                        ).length;

                        row.status = "success";

                    } catch (error) {

                        console.error(
                            `Benchmark ${protocol}, run ${runNumber}, message ${messageNumber} failed:`,
                            error
                        );

                        row.status = "failed";
                    }

                    results.push(row);

                    if (onProgress) {
                        onProgress({
                            protocol: protocol,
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


    function getResults() {
        return results;
    }


    function getSummary() {

        const protocols = ["A", "B"];

        return protocols.map(protocol => {

            const successful = results.filter(
                row =>
                    row.protocol === protocol &&
                    row.status === "success"
            );

            if (successful.length === 0) {
                return {
                    protocol,
                    messages: 0,
                    average_rtt_ms: "-",
                    average_payload_bytes: "-"
                };
            }

            const averageRTT =
                successful.reduce(
                    (sum, row) => sum + Number(row.rtt_ms),
                    0
                ) / successful.length;

            const averageBytes =
                successful.reduce(
                    (sum, row) => sum + Number(row.payload_bytes),
                    0
                ) / successful.length;

            return {
                protocol,
                messages: successful.length,
                average_rtt_ms: Number(averageRTT.toFixed(3)),
                average_payload_bytes: Number(
                    averageBytes.toFixed(2)
                )
            };

        });
    }


    function downloadCSV() {

        if (results.length === 0) {
            alert("No benchmark results to download.");
            return;
        }

        const headers = [
            "protocol",
            "run",
            "message_number",
            "rtt_ms",
            "payload_bytes",
            "status"
        ];

        const rows = results.map(row =>
            headers.map(header => row[header]).join(",")
        );

        const csv = [
            headers.join(","),
            ...rows
        ].join("\n");

        const blob = new Blob(
            [csv],
            { type: "text/csv;charset=utf-8;" }
        );

        const url = URL.createObjectURL(blob);

        const link = document.createElement("a");

        link.href = url;
        link.download = "benchmark_results.csv";

        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);

        URL.revokeObjectURL(url);
    }


    function createUI() {

        if (document.getElementById("benchmark-panel")) {
            return;
        }

        const panel = document.createElement("section");

        panel.id = "benchmark-panel";

        panel.style.cssText = `
            margin: 20px;
            padding: 20px;
            border: 1px solid #ccc;
            border-radius: 10px;
            max-width: 600px;
        `;

        panel.innerHTML = `
            <h2>Protocol Benchmark (M2.6)</h2>

            <label for="benchmark-protocol">
                Protocol:
            </label>

            <select id="benchmark-protocol">
                <option value="A">Protocol A - WebSocket</option>
                <option value="B">Protocol B - SSE</option>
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

            <button id="benchmark-start">
                Start Benchmark (3 × 100)
            </button>

            <button id="benchmark-download">
                Download CSV
            </button>

            <button id="benchmark-clear">
                Clear Results
            </button>

            <p id="benchmark-progress">
                Ready.
            </p>

            <h3>Summary</h3>

            <div id="benchmark-summary">
                No results yet.
            </div>
        `;

        document.body.appendChild(panel);


        const startButton =
            document.getElementById("benchmark-start");

        const downloadButton =
            document.getElementById("benchmark-download");

        const clearButton =
            document.getElementById("benchmark-clear");

        const progress =
            document.getElementById("benchmark-progress");

        const summary =
            document.getElementById("benchmark-summary");


        startButton.onclick = async () => {

            if (running) {
                return;
            }

            const protocol =
                document.getElementById("benchmark-protocol").value;

            const recipient =
                document.getElementById("benchmark-recipient").value.trim();

            startButton.disabled = true;

            progress.textContent = "Benchmark starting...";

            try {

                await run(protocol, recipient, info => {

                    progress.textContent =
                        `Protocol ${info.protocol} | ` +
                        `Run ${info.run}/${info.totalRuns} | ` +
                        `Message ${info.message}/${info.totalMessages}`;
                });

                progress.textContent =
                    `Protocol ${protocol} benchmark completed.`;

                updateSummary();

            } catch (error) {

                progress.textContent =
                    "Error: " + error.message;

                console.error(error);

            } finally {

                startButton.disabled = false;
            }
        };


        downloadButton.onclick = downloadCSV;


        clearButton.onclick = () => {

            if (running) {
                alert("Wait for the benchmark to finish first.");
                return;
            }

            results = [];

            progress.textContent = "Results cleared.";

            updateSummary();
        };


        function updateSummary() {

            const data = getSummary();

            summary.innerHTML = `
                <table border="1" cellpadding="6">
                    <tr>
                        <th>Protocol</th>
                        <th>Successful Messages</th>
                        <th>Average RTT (ms)</th>
                        <th>Average JSON Bytes</th>
                    </tr>

                    ${data.map(row => `
                        <tr>
                            <td>${row.protocol}</td>
                            <td>${row.messages}</td>
                            <td>${row.average_rtt_ms}</td>
                            <td>${row.average_payload_bytes}</td>
                        </tr>
                    `).join("")}
                </table>
            `;
        }
    }


    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", createUI);
    } else {
        createUI();
    }


    return {
        run,
        getResults,
        getSummary,
        downloadCSV
    };

})();
