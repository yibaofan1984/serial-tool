(function () {
  const config = window.SERIAL_ASSISTANT_CONFIG || {};

  const elements = {
    appTitle: document.querySelector("#appTitle"),
    siteInfo: document.querySelector("#siteInfo"),
    siteLink: document.querySelector("#siteLink"),
    browserNotice: document.querySelector("#browserNotice"),
    themeToggleButton: document.querySelector("#themeToggleButton"),
    baudRateSelect: document.querySelector("#baudRateSelect"),
    dataBitsSelect: document.querySelector("#dataBitsSelect"),
    paritySelect: document.querySelector("#paritySelect"),
    stopBitsSelect: document.querySelector("#stopBitsSelect"),
    flowControlSelect: document.querySelector("#flowControlSelect"),
    connectButton: document.querySelector("#connectButton"),
    disconnectButton: document.querySelector("#disconnectButton"),
    sendButton: document.querySelector("#sendButton"),
    receiveOutput: document.querySelector("#receiveOutput"),
    sendInput: document.querySelector("#sendInput"),
    connectionState: document.querySelector("#connectionState"),
    receiveHexCheckbox: document.querySelector("#receiveHexCheckbox"),
    timestampCheckbox: document.querySelector("#timestampCheckbox"),
    autoScrollCheckbox: document.querySelector("#autoScrollCheckbox"),
    sendHexCheckbox: document.querySelector("#sendHexCheckbox"),
    appendNewlineCheckbox: document.querySelector("#appendNewlineCheckbox"),
    repeatSendCheckbox: document.querySelector("#repeatSendCheckbox"),
    repeatIntervalInput: document.querySelector("#repeatIntervalInput"),
    clearReceiveButton: document.querySelector("#clearReceiveButton"),
    copyReceiveButton: document.querySelector("#copyReceiveButton"),
    downloadLogButton: document.querySelector("#downloadLogButton"),
    byteCounter: document.querySelector("#byteCounter"),
    presetList: document.querySelector("#presetList"),
    addPresetButton: document.querySelector("#addPresetButton"),
    presetTemplate: document.querySelector("#presetTemplate")
  };

  let serialPort = null;
  let reader = null;
  let writer = null;
  let keepReading = false;
  let repeatTimer = null;
  let rxBytes = 0;
  let txBytes = 0;
  let receiveTextCache = "";
  let pendingRxChunks = [];
  let pendingRxTimer = null;
  let activeLogGroup = null;

  const textDecoder = new TextDecoder();
  const textEncoder = new TextEncoder();
  const RX_MERGE_DELAY_MS = Number(config.rxMergeDelayMs || 800);

  const defaultPresets = [
    { name: "AT", value: "AT\\r\\n" },
    { name: "复位", value: "AT+RST\\r\\n" },
    { name: "查询", value: "AT+GMR\\r\\n" }
  ];

  function initializePage() {
    const productName = config.productName || "网页串口助手";
    const siteUrl = config.siteUrl || location.href;
    document.title = productName;
    elements.appTitle.textContent = productName;
    elements.siteInfo.textContent = siteUrl;
    elements.siteLink.href = siteUrl;
    elements.baudRateSelect.value = String(config.defaultBaudRate || 115200);
    elements.sendInput.value = config.defaultSendText || "";
    document.body.classList.toggle("dark", localStorage.getItem("serial-theme") === "dark");
    renderPresets(loadPresets());
    updateByteCounter();
    updateSerialSupportState();
  }

  function updateSerialSupportState() {
    const supportMessage = getSerialSupportMessage();
    elements.browserNotice.textContent = supportMessage.text;
    elements.browserNotice.classList.toggle("error", !supportMessage.available);

    if (supportMessage.available) return;

    appendReceiveLine(supportMessage.text, "system");
    elements.connectButton.disabled = true;
  }

  function getSerialSupportMessage() {
    if (!window.isSecureContext) {
      return {
        available: false,
        text: "当前页面不是安全上下文，Web Serial API 不可用。请通过 GitHub Pages 的 HTTPS 地址访问，或本地使用 http://localhost 调试。"
      };
    }

    if (!("serial" in navigator)) {
      return {
        available: false,
        text: "当前浏览器不支持 Web Serial API。请使用 Chrome 或 Edge 桌面浏览器，并通过 HTTPS 页面连接本机串口。"
      };
    }

    return {
      available: true,
      text: "请使用 Chrome 或 Edge 桌面浏览器，并通过 HTTPS 页面连接本机串口。"
    };
  }

  function getSerialOptions() {
    return {
      baudRate: Number(elements.baudRateSelect.value),
      dataBits: Number(elements.dataBitsSelect.value),
      parity: elements.paritySelect.value,
      stopBits: Number(elements.stopBitsSelect.value),
      flowControl: elements.flowControlSelect.value
    };
  }

  async function connectSerialPort() {
    if (!("serial" in navigator)) return;

    try {
      serialPort = await navigator.serial.requestPort();
      await serialPort.open(getSerialOptions());
      writer = serialPort.writable.getWriter();
      keepReading = true;
      setConnectedState(true);
      appendReceiveLine("串口已连接。", "system");
      readSerialLoop();
    } catch (error) {
      appendReceiveLine(`连接失败：${error.message}`, "error");
      await disconnectSerialPort();
    }
  }

  async function readSerialLoop() {
    while (serialPort && serialPort.readable && keepReading) {
      reader = serialPort.readable.getReader();
      try {
        while (keepReading) {
          // 串口接收是异步流，循环读取可避免阻塞页面主线程。
          const { value, done } = await reader.read();
          if (done) break;
          if (value) {
            rxBytes += value.byteLength;
            appendReceivedBytes(value);
            updateByteCounter();
          }
        }
      } catch (error) {
        appendReceiveLine(`接收异常：${error.message}`, "error");
      } finally {
        reader.releaseLock();
        reader = null;
      }
    }
  }

  async function disconnectSerialPort() {
    keepReading = false;
    stopRepeatSend();
    flushPendingReceiveBytes();

    try {
      if (reader) {
        await reader.cancel();
      }
    } catch (error) {
      appendReceiveLine(`停止读取异常：${error.message}`, "error");
    }

    try {
      if (writer) {
        writer.releaseLock();
        writer = null;
      }
      if (serialPort) {
        await serialPort.close();
      }
    } catch (error) {
      appendReceiveLine(`断开异常：${error.message}`, "error");
    } finally {
      serialPort = null;
      setConnectedState(false);
      appendReceiveLine("串口已断开。", "system");
    }
  }

  function setConnectedState(isConnected) {
    elements.connectButton.disabled = isConnected;
    elements.disconnectButton.disabled = !isConnected;
    elements.sendButton.disabled = !isConnected;
    elements.connectionState.textContent = isConnected ? "已连接" : "未连接";
    elements.connectionState.classList.toggle("connected", isConnected);
  }

  function appendReceivedBytes(bytes) {
    pendingRxChunks.push(new Uint8Array(bytes));
    if (pendingRxTimer) {
      window.clearTimeout(pendingRxTimer);
    }

    // Web Serial 的 read() 可能把同一帧拆成多个小分片，这里短暂合并后再显示，避免 R1 被显示成 R 和 1 两行。
    pendingRxTimer = window.setTimeout(flushPendingReceiveBytes, RX_MERGE_DELAY_MS);
  }

  function flushPendingReceiveBytes() {
    if (!pendingRxChunks.length) return;

    if (pendingRxTimer) {
      window.clearTimeout(pendingRxTimer);
      pendingRxTimer = null;
    }

    const totalLength = pendingRxChunks.reduce((total, chunk) => total + chunk.byteLength, 0);
    const mergedBytes = new Uint8Array(totalLength);
    let writeOffset = 0;
    pendingRxChunks.forEach((chunk) => {
      mergedBytes.set(chunk, writeOffset);
      writeOffset += chunk.byteLength;
    });
    pendingRxChunks = [];

    const displayText = elements.receiveHexCheckbox.checked ? bytesToHex(mergedBytes) : textDecoder.decode(mergedBytes, { stream: true });
    appendReceiveLine(displayText, "rx");
  }

  function appendReceiveLine(text, type) {
    const now = new Date();
    const timePrefix = elements.timestampCheckbox.checked ? `[${now.toLocaleTimeString()}] ` : "";
    const directionPrefix = type === "rx" ? "RX " : type === "tx" ? "TX " : "";
    const line = `${timePrefix}${directionPrefix}${text}\n`;
    receiveTextCache += line;
    appendLogLineToOutput(line.trimEnd(), type);

    if (elements.autoScrollCheckbox.checked) {
      elements.receiveOutput.scrollTop = elements.receiveOutput.scrollHeight;
    }
  }

  function appendLogLineToOutput(lineText, type) {
    if (type === "tx" || !activeLogGroup) {
      activeLogGroup = document.createElement("div");
      activeLogGroup.className = `log-group ${type}`;
      elements.receiveOutput.appendChild(activeLogGroup);
    }

    const lineElement = document.createElement("div");
    lineElement.className = `log-line ${type}`;
    lineElement.textContent = lineText;
    activeLogGroup.appendChild(lineElement);

    if (type === "system" || type === "error") {
      activeLogGroup = null;
    }
  }

  async function sendCurrentInput() {
    if (!writer) return;

    try {
      flushPendingReceiveBytes();
      const bytes = buildSendBytes(elements.sendInput.value);
      if (!bytes.length) return;
      // 写入串口前先完成 HEX/文本转换，避免设备收到半截错误命令。
      await writer.write(bytes);
      txBytes += bytes.byteLength;
      appendReceiveLine(elements.sendHexCheckbox.checked ? bytesToHex(bytes) : textDecoder.decode(bytes), "tx");
      updateByteCounter();
    } catch (error) {
      appendReceiveLine(`发送失败：${error.message}`, "error");
      stopRepeatSend();
    }
  }

  function buildSendBytes(inputText) {
    if (elements.sendHexCheckbox.checked) {
      return hexToBytes(inputText);
    }

    const finalText = elements.appendNewlineCheckbox.checked ? `${inputText}\r\n` : inputText;
    return textEncoder.encode(finalText);
  }

  function bytesToHex(bytes) {
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0").toUpperCase()).join(" ");
  }

  function hexToBytes(hexText) {
    const normalized = hexText.replace(/0x/gi, "").replace(/[^0-9a-fA-F]/g, "");
    if (normalized.length % 2 !== 0) {
      throw new Error("HEX 字符数量必须为偶数");
    }

    const bytes = new Uint8Array(normalized.length / 2);
    for (let index = 0; index < normalized.length; index += 2) {
      bytes[index / 2] = Number.parseInt(normalized.slice(index, index + 2), 16);
    }
    return bytes;
  }

  function updateByteCounter() {
    elements.byteCounter.textContent = `RX ${rxBytes} B / TX ${txBytes} B`;
  }

  function toggleRepeatSend() {
    if (elements.repeatSendCheckbox.checked) {
      const interval = Math.max(Number(elements.repeatIntervalInput.value) || 1000, 20);
      repeatTimer = window.setInterval(sendCurrentInput, interval);
      return;
    }
    stopRepeatSend();
  }

  function stopRepeatSend() {
    if (repeatTimer) {
      window.clearInterval(repeatTimer);
      repeatTimer = null;
    }
    elements.repeatSendCheckbox.checked = false;
  }

  function loadPresets() {
    try {
      return JSON.parse(localStorage.getItem("serial-presets")) || defaultPresets;
    } catch {
      return defaultPresets;
    }
  }

  function savePresets() {
    const presets = Array.from(elements.presetList.querySelectorAll(".preset-item")).map((item) => ({
      name: item.querySelector(".preset-name").value,
      value: item.querySelector(".preset-value").value
    }));
    localStorage.setItem("serial-presets", JSON.stringify(presets));
  }

  function renderPresets(presets) {
    elements.presetList.innerHTML = "";
    presets.forEach((preset) => addPresetItem(preset));
  }

  function addPresetItem(preset = { name: "命令", value: "" }) {
    const fragment = elements.presetTemplate.content.cloneNode(true);
    const item = fragment.querySelector(".preset-item");
    const nameInput = item.querySelector(".preset-name");
    const valueInput = item.querySelector(".preset-value");
    const sendButton = item.querySelector(".preset-send");
    const deleteButton = item.querySelector(".preset-delete");

    nameInput.value = preset.name;
    valueInput.value = preset.value;
    nameInput.addEventListener("input", savePresets);
    valueInput.addEventListener("input", savePresets);
    sendButton.addEventListener("click", () => {
      elements.sendInput.value = valueInput.value.replaceAll("\\r", "\r").replaceAll("\\n", "\n");
      sendCurrentInput();
    });
    deleteButton.addEventListener("click", () => {
      item.remove();
      savePresets();
    });

    elements.presetList.appendChild(fragment);
    savePresets();
  }

  function downloadReceiveLog() {
    const blob = new Blob([receiveTextCache], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `serial-log-${new Date().toISOString().replace(/[:.]/g, "-")}.txt`;
    link.click();
    URL.revokeObjectURL(url);
  }

  function bindEvents() {
    elements.connectButton.addEventListener("click", connectSerialPort);
    elements.disconnectButton.addEventListener("click", disconnectSerialPort);
    elements.sendButton.addEventListener("click", sendCurrentInput);
    elements.clearReceiveButton.addEventListener("click", () => {
      flushPendingReceiveBytes();
      elements.receiveOutput.textContent = "";
      activeLogGroup = null;
      receiveTextCache = "";
      rxBytes = 0;
      txBytes = 0;
      updateByteCounter();
    });
    elements.copyReceiveButton.addEventListener("click", () => {
      flushPendingReceiveBytes();
      navigator.clipboard.writeText(receiveTextCache);
    });
    elements.downloadLogButton.addEventListener("click", () => {
      flushPendingReceiveBytes();
      downloadReceiveLog();
    });
    elements.repeatSendCheckbox.addEventListener("change", toggleRepeatSend);
    elements.repeatIntervalInput.addEventListener("change", () => {
      if (repeatTimer) {
        stopRepeatSend();
        elements.repeatSendCheckbox.checked = true;
        toggleRepeatSend();
      }
    });
    elements.addPresetButton.addEventListener("click", () => addPresetItem());
    elements.themeToggleButton.addEventListener("click", () => {
      document.body.classList.toggle("dark");
      localStorage.setItem("serial-theme", document.body.classList.contains("dark") ? "dark" : "light");
    });
    window.addEventListener("beforeunload", () => {
      if (serialPort) disconnectSerialPort();
    });
  }

  initializePage();
  bindEvents();
})();
