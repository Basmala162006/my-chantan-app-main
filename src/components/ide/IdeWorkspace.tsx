import { useEffect, useRef, useState } from "react"
import { Activity, AlertCircle, ArrowDownToLine, ArrowUpFromLine, Braces, Check, ChevronDown, CircleHelp, CirclePlay, FileCode2, FilePlus2, FileText, Folder, FolderPlus, Gauge, HardDrive, Keyboard, Lightbulb, Monitor, MoreHorizontal, PanelBottom, PanelLeftClose, Plug, Radio, RefreshCw, Save, Search, Settings2, ShieldCheck, Sun, Terminal, Trash2, Unplug, Upload, X } from "lucide-react"
import { CodeEditor } from "@/components/ide/CodeEditor"
import { useIdeWorkspace } from "@/lib/ide-workspace"

type Panel = "Console" | "Problems" | "Serial Monitor"
type Modal = "new" | "save-as" | "settings" | null
type BridgePort = { address: string; protocol?: string; boardName?: string; fqbn?: string }

type SerialPortLike = {
  readable: ReadableStream<Uint8Array> | null
  writable: WritableStream<Uint8Array> | null
  open: (options: { baudRate: number }) => Promise<void>
  close: () => Promise<void>
}

const BRIDGE_URL = "http://127.0.0.1:4310"

export function IdeWorkspace() {
  const ide = useIdeWorkspace()
  const [panel, setPanel] = useState<Panel>("Console")
  const [modal, setModal] = useState<Modal>(null)
  const [nameInput, setNameInput] = useState("")
  const [findOpen, setFindOpen] = useState(false)
  const [cursor, setCursor] = useState({ line: 1, col: 1 })
  const [fqbn, setFqbn] = useState("arduino:avr:uno")
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [rightRailOpen, setRightRailOpen] = useState(true)
  const [bottomOpen, setBottomOpen] = useState(true)
  const [bottomHeight, setBottomHeight] = useState(208)
  const resizeStart = useRef<{ y: number; height: number } | null>(null)
  const [dark, setDark] = useState(() => localStorage.getItem("solderline-theme") !== "light")
  const [fontSize, setFontSize] = useState(14)
  const [serialText, setSerialText] = useState("")
  const [baud, setBaud] = useState("9600")
  const [port, setPort] = useState("COM3")
  const [detectedPorts, setDetectedPorts] = useState<BridgePort[]>([])
  const [serialConnected, setSerialConnected] = useState(false)
  const [serialBusy, setSerialBusy] = useState(false)
  const serialPortRef = useRef<SerialPortLike | null>(null)
  const serialWriterRef = useRef<WritableStreamDefaultWriter<Uint8Array> | null>(null)
  const serialReaderRef = useRef<ReadableStreamDefaultReader<Uint8Array> | null>(null)
  const serialStopRef = useRef(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const active = ide.activeFile

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark)
    localStorage.setItem("solderline-theme", dark ? "dark" : "light")
  }, [dark])

  useEffect(() => {
    if (active) document.title = `${active.name} — Solderline IDE`
  }, [active])

  const refreshPorts = async (silent = false) => {
    try {
      const res = await fetch(`${BRIDGE_URL}/api/ports`)
      const data = await res.json()
      if (res.ok && Array.isArray(data.ports)) {
        setDetectedPorts(data.ports)
        const list = data.ports.map((p: BridgePort) => p.address).join(", ") || "none"
        if (!silent) ide.log("info", `Ports refreshed: ${list}`)
        if (data.ports.length && !data.ports.some((p: BridgePort) => p.address === port)) {
          setPort(data.ports[0].address)
        }
      } else if (!silent) {
        ide.log("error", `Ports API returned ${res.status}`)
      }
    } catch (err) {
      if (!silent) {
        ide.log("error", `Ports refresh failed: ${(err as Error)?.message ?? "network error"}`)
      }
    }
  }

  useEffect(() => {
    void refreshPorts(true)
  }, [])

  const disconnectSerial = async (silent = false) => {
    serialStopRef.current = true
    try {
      await serialReaderRef.current?.cancel().catch(() => {})
    } finally {
      serialReaderRef.current?.releaseLock?.()
      serialReaderRef.current = null
    }
    try {
      await serialWriterRef.current?.close().catch(() => {})
    } finally {
      serialWriterRef.current?.releaseLock?.()
      serialWriterRef.current = null
    }
    try {
      await serialPortRef.current?.close().catch(() => {})
    } finally {
      serialPortRef.current = null
      setSerialConnected(false)
      if (!silent) ide.log("info", "Web Serial disconnected")
    }
  }

  useEffect(() => {
    return () => {
      void disconnectSerial(true)
    }
  }, [])

  const connectSerial = async () => {
    const nav = navigator as Navigator & { serial?: { requestPort: () => Promise<SerialPortLike> } }
    if (!nav.serial) {
      ide.log("error", "Web Serial API is not supported in this browser (use Chrome/Edge on localhost)")
      return
    }
    if (serialConnected) {
      await disconnectSerial(false)
      return
    }
    setSerialBusy(true)
    try {
      const selectedPort = await nav.serial.requestPort()
      const rate = Number(baud) || 9600
      await selectedPort.open({ baudRate: rate })
      serialPortRef.current = selectedPort
      serialStopRef.current = false
      setSerialConnected(true)
      ide.log("success", `Web Serial connected at ${rate} baud`)

      if (selectedPort.writable) {
        serialWriterRef.current = selectedPort.writable.getWriter()
      }

      if (selectedPort.readable) {
        const reader = selectedPort.readable.getReader()
        serialReaderRef.current = reader
        const decoder = new TextDecoder()
        let buffer = ""

        void (async () => {
          try {
            while (!serialStopRef.current) {
              const { value, done } = await reader.read()
              if (done) break
              if (value) {
                buffer += decoder.decode(value, { stream: true })
                const lines = buffer.split(/\r?\n/)
                buffer = lines.pop() ?? ""
                lines.forEach(line => {
                  const clean = line.trimEnd()
                  if (clean) ide.log("serial", clean)
                })
              }
            }
          } catch (err) {
            if (!serialStopRef.current) {
              ide.log("error", `Serial read error: ${(err as Error)?.message ?? "unknown"}`)
            }
          } finally {
            reader.releaseLock()
            serialReaderRef.current = null
          }
        })()
      }
    } catch (err) {
      ide.log("error", `Serial connection failed: ${(err as Error)?.message ?? "cancelled"}`)
      await disconnectSerial(true)
    } finally {
      setSerialBusy(false)
    }
  }

  const startResize = (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault()
    resizeStart.current = { y: event.clientY, height: bottomHeight }
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  const moveResize = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!resizeStart.current) return
    const delta = resizeStart.current.y - event.clientY
    setBottomHeight(Math.max(120, Math.min(520, resizeStart.current.height + delta)))
  }
  const stopResize = () => {
    resizeStart.current = null
  }

  const saveFile = (fileName = active?.name ?? "sketch.ino") => {
    if (!active) return
    const blob = new Blob([active.content], { type: "text/plain;charset=utf-8" })
    const url = URL.createObjectURL(blob)
    const link = document.createElement("a")
    link.href = url
    link.download = fileName
    link.click()
    URL.revokeObjectURL(url)
    ide.markSaved()
    ide.log("success", `Saved ${fileName} to your device`)
  }

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f") {
        event.preventDefault()
        setFindOpen(true)
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        event.preventDefault()
        saveFile()
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  })

  const openSelectedFiles = (event: React.ChangeEvent<HTMLInputElement>) => {
    Array.from(event.target.files ?? []).forEach(file => {
      const reader = new FileReader()
      reader.onload = () => ide.openFile(file.name, String(reader.result ?? ""))
      reader.readAsText(file)
    })
    event.target.value = ""
  }

  const submitModal = () => {
    if (modal === "new") {
      if (ide.addFile(nameInput)) {
        setModal(null)
        setNameInput("")
      }
    }
    if (modal === "save-as") {
      if (nameInput.trim()) {
        saveFile(nameInput.trim())
        setModal(null)
        setNameInput("")
      }
    }
  }

  const sendSerial = async () => {
    const text = serialText.trim()
    if (!text) return
    if (serialConnected && serialWriterRef.current) {
      try {
        const encoder = new TextEncoder()
        await serialWriterRef.current.write(encoder.encode(`${text}\n`))
        ide.log("serial", `→ ${text}`)
        setSerialText("")
        return
      } catch (err) {
        ide.log("error", `Serial write failed: ${(err as Error)?.message ?? "unknown"}`)
      }
    }
    ide.log("serial", `→ (sim) ${text}`)
    setSerialText("")
  }

  const handleUpload = async () => {
    setPanel("Console")
    setBottomOpen(true)
    if (serialConnected) {
      await disconnectSerial(false)
    }
    await ide.uploadHardware(fqbn, port)
  }

  const statusLabel =
    ide.status === "building"
      ? "Compiling / Uploading…"
      : ide.status === "success"
        ? "Ready"
        : ide.status === "error"
          ? "Issues found"
          : "Ready"

  const portOptions = detectedPorts.length
    ? detectedPorts.map(p => p.address)
    : ["COM3", "COM4", "COM5"]

  return (
    <main className="ide-app">
      <input
        ref={fileInput}
        className="hidden"
        type="file"
        multiple
        accept=".ino,.cpp,.c,.h,.hpp,.txt,.md,.json,.yaml,.yml,.xml"
        onChange={openSelectedFiles}
      />
      <header className="ide-topbar">
        <button
          className="brand-lockup"
          onClick={() => setSidebarOpen(v => !v)}
          aria-label="Toggle file explorer"
        >
          <span className="brand-mark">
            <Braces size={17} />
          </span>
          <span>SOLDERLINE</span>
          <small>IDE</small>
        </button>
        <div className="topbar-divider" />
        <button className="project-menu">
          <Folder size={15} />
          <span>Bench Light</span>
          <ChevronDown size={13} />
        </button>
        <div className="topbar-spacer" />
        <div className="board-pill">
          <span className="pulse-dot" /> <span>{fqbn}</span>
          <ChevronDown size={13} />
        </div>
        <button className="icon-button topbar-icon" title="Settings" onClick={() => setModal("settings")}>
          <Settings2 size={17} />
        </button>
        <button
          className="icon-button topbar-icon"
          title="Help"
          onClick={() => ide.log("info", "Shortcuts: Ctrl/Cmd+S save · Ctrl/Cmd+F find · Ctrl+Space suggestions")}
        >
          <CircleHelp size={17} />
        </button>
      </header>

      <nav className="ide-toolbar" aria-label="IDE actions">
        <div className="tool-group">
          <button
            className="tool-button"
            onClick={() => {
              setNameInput("untitled.ino")
              setModal("new")
            }}
          >
            <FilePlus2 size={16} />
            <span>New</span>
          </button>
          <button className="tool-button" onClick={() => fileInput.current?.click()}>
            <FolderPlus size={16} />
            <span>Open</span>
          </button>
          <button className="tool-button" onClick={() => saveFile()}>
            <Save size={16} />
            <span>Save</span>
          </button>
          <button
            className="tool-button"
            onClick={() => {
              setNameInput(active?.name ?? "sketch.ino")
              setModal("save-as")
            }}
          >
            <ArrowDownToLine size={15} />
            <span>Save as</span>
          </button>
        </div>
        <div className="toolbar-rule" />
        <button
          className="compile-button"
          onClick={() => {
            setPanel("Console")
            setBottomOpen(true)
            void ide.compileHardware(fqbn)
          }}
          disabled={ide.status === "building"}
        >
          <ShieldCheck size={16} />
          <span>Verify</span>
        </button>
        <button
          className="compile-button"
          onClick={() => void handleUpload()}
          disabled={ide.status === "building"}
          title={`Upload to ${port}`}
        >
          <Upload size={16} />
          <span>Upload</span>
        </button>
        <button
          className="upload-button"
          onClick={() => {
            ide.run()
            setPanel("Serial Monitor")
            setBottomOpen(true)
          }}
        >
          <CirclePlay size={16} />
          <span>Run simulator</span>
          <ChevronDown size={13} />
        </button>
        <div className="topbar-spacer" />
        <button
          className={`tool-button ${panel === "Serial Monitor" ? "tool-selected" : ""}`}
          onClick={() => {
            setPanel("Serial Monitor")
            setBottomOpen(true)
          }}
        >
          <Radio size={16} />
          <span>Serial</span>
        </button>
        <button
          className="icon-button topbar-icon"
          title="Find and replace"
          onClick={() => setFindOpen(v => !v)}
        >
          <Search size={16} />
        </button>
        <button
          className="icon-button topbar-icon theme-switch"
          title={`Switch to ${dark ? "light" : "dark"} theme`}
          onClick={() => setDark(v => !v)}
        >
          {dark ? <Sun size={16} /> : <Activity size={16} />}
        </button>
      </nav>

      <div className="marquee-strip">
        <span>EMBEDDED WORKBENCH</span>
        <i /> <span>ARDUINO-CLI BRIDGE</span>
        <i /> <span>LOCALHOST:4310</span>
        <i /> <span>PORT: {port}</span>
        <i /> <span>EMBEDDED WORKBENCH</span>
        <i /> <span>ARDUINO-CLI BRIDGE</span>
        <i /> <span>LOCALHOST:4310</span>
        <i /> <span>PORT: {port}</span>
        <i />
      </div>

      <div className="ide-body">
        {sidebarOpen && (
          <aside className="explorer">
            <div className="pane-title">
              <span>Explorer</span>
              <div>
                <button
                  title="New file"
                  onClick={() => {
                    setNameInput("untitled.ino")
                    setModal("new")
                  }}
                >
                  <FilePlus2 size={15} />
                </button>
                <button title="Open files" onClick={() => fileInput.current?.click()}>
                  <FolderPlus size={15} />
                </button>
                <button title="Hide explorer" onClick={() => setSidebarOpen(false)}>
                  <PanelLeftClose size={15} />
                </button>
              </div>
            </div>
            <div className="project-heading">
              <ChevronDown size={13} />
              <Folder size={15} />
              <span>BENCH LIGHT</span>
              <MoreHorizontal size={16} />
            </div>
            <div className="file-list">
              {ide.files.map(file => (
                <div
                  key={file.id}
                  className={`file-row ${file.id === ide.activeId ? "file-active" : ""}`}
                >
                  <button onClick={() => ide.setActiveId(file.id)} className="file-select">
                    {file.name.endsWith(".ino") ? <FileCode2 size={15} /> : <FileText size={15} />}
                    <span>{file.name}</span>
                    {file.dirty && <b className="dirty-dot" />}
                  </button>
                  <button className="file-close" title="Close file" onClick={() => ide.closeFile(file.id)}>
                    <X size={13} />
                  </button>
                </div>
              ))}
            </div>
            <div className="explorer-bottom">
              <div className="explorer-label">
                <HardDrive size={14} /> LOCAL WORKSPACE
              </div>
              <p>Files stay in this browser until you save them to your device.</p>
              <button onClick={() => setModal("settings")}>
                <Settings2 size={14} /> Preferences
              </button>
            </div>
          </aside>
        )}

        <section className="editor-column">
          <div className="tab-strip">
            <div className="editor-tabs">
              {ide.files.map(file => (
                <button
                  key={file.id}
                  className={`editor-tab ${file.id === ide.activeId ? "tab-active" : ""}`}
                  onClick={() => ide.setActiveId(file.id)}
                >
                  {file.name.endsWith(".ino") ? <FileCode2 size={14} /> : <FileText size={14} />}
                  <span>{file.name}</span>
                  {file.dirty && <b className="dirty-dot" />}
                </button>
              ))}
            </div>
            <div className="tab-actions">
              <button
                title={sidebarOpen ? "Hide explorer" : "Show explorer"}
                onClick={() => setSidebarOpen(v => !v)}
              >
                <PanelLeftClose size={15} />
              </button>
              <button
                title={rightRailOpen ? "Hide right panel" : "Show right panel"}
                onClick={() => setRightRailOpen(v => !v)}
              >
                <PanelBottom size={15} />
              </button>
              <button
                title={bottomOpen ? "Hide terminal" : "Show terminal"}
                onClick={() => setBottomOpen(v => !v)}
              >
                <Terminal size={15} />
              </button>
              <button title="Find and replace" onClick={() => setFindOpen(v => !v)}>
                <Search size={15} />
              </button>
            </div>
          </div>
          <div className="breadcrumb">
            <span>Bench Light</span>
            <span className="crumb-slash">/</span>
            <FileCode2 size={13} />
            <span>{active?.name}</span>
            <span className="crumb-spacer" />
            <span className="language-chip">C++</span>
            <button onClick={() => setFindOpen(v => !v)}>
              <Keyboard size={13} /> Find
            </button>
          </div>
          {active && (
            <CodeEditor
              value={active.content}
              onChange={ide.updateContent}
              fileName={active.name}
              fontSize={fontSize}
              findOpen={findOpen}
              onCloseFind={() => setFindOpen(false)}
              onOpenFind={() => setFindOpen(true)}
              onCursorChange={(line, col) => setCursor({ line, col })}
            />
          )}
        </section>

        {rightRailOpen && (
          <aside className="right-rail">
            <div className="rail-card">
              <div className="rail-eyebrow">
                <span className="rail-indicator" /> BOARD PROFILE
              </div>
              <h3>Arduino Uno</h3>
              <p>ATmega328P · 16 MHz</p>
              <div className="rail-rule" />
              <div className="rail-meta">
                <span>Connection</span>
                <strong>
                  <span className="sim-dot" /> Bridge :4310
                </strong>
              </div>
              <div className="rail-meta">
                <span>Port</span>
                <strong>{port}</strong>
              </div>
              <div className="rail-meta">
                <span>Build target</span>
                <strong>{fqbn}</strong>
              </div>
              <button className="rail-config" onClick={() => setModal("settings")}>
                <Settings2 size={14} /> Configure board
              </button>
            </div>
            <div className="rail-note">
              <Lightbulb size={15} />
              <p>Verify & Upload use arduino-cli via localhost:4310. Run simulator stays local.</p>
            </div>
            <button className="rail-collapse" onClick={() => setRightRailOpen(false)}>
              <PanelLeftClose size={14} /> Hide panel
            </button>
          </aside>
        )}
      </div>

      {bottomOpen && (
        <>
          <div
            className="panel-resize-handle"
            role="separator"
            aria-label="Resize terminal panel"
            title="Drag to resize terminal"
            onPointerDown={startResize}
            onPointerMove={moveResize}
            onPointerUp={stopResize}
            onPointerCancel={stopResize}
          />
          <section className="bottom-panel" style={{ height: bottomHeight }}>
            <div className="bottom-tabs">
              {(["Console", "Problems", "Serial Monitor"] as Panel[]).map((tab, index) => (
                <button
                  key={tab}
                  className={`bottom-tab ${panel === tab ? "bottom-active" : ""}`}
                  onClick={() => setPanel(tab)}
                >
                  {index === 0 ? <Terminal size={14} /> : index === 1 ? <AlertCircle size={14} /> : <Radio size={14} />}
                  {tab}
                  {tab === "Problems" && ide.problems.length > 0 && (
                    <b className="problem-count">{ide.problems.length}</b>
                  )}
                </button>
              ))}
              <span className="bottom-spacer" />
              {panel === "Console" && (
                <button className="clear-button" onClick={ide.clearLogs}>
                  <Trash2 size={13} /> Clear
                </button>
              )}
              <button className="icon-button panel-close" title="Close panel" onClick={() => setBottomOpen(false)}>
                <X size={14} />
              </button>
            </div>
            {panel === "Console" && (
              <div className="console-content">
                {ide.logs.length ? (
                  ide.logs.map(entry => (
                    <div className={`console-line console-${entry.kind}`} key={entry.id}>
                      <span className="console-time">{entry.time}</span>
                      <span className="console-mark">
                        {entry.kind === "success" ? (
                          <Check size={13} />
                        ) : entry.kind === "error" ? (
                          <AlertCircle size={13} />
                        ) : entry.kind === "serial" ? (
                          <Radio size={13} />
                        ) : (
                          <span>›</span>
                        )}
                      </span>
                      <span>{entry.text}</span>
                    </div>
                  ))
                ) : (
                  <div className="console-empty">Console is clear. Verify your sketch to see results here.</div>
                )}
              </div>
            )}
            {panel === "Problems" && (
              <div className="problems-content">
                {ide.problems.length ? (
                  ide.problems.map((problem, index) => {
                    const problemFile = problem.file ?? "main.ino"
                    return (
                      <button
                        key={index}
                        className="problem-row"
                        onClick={() => {
                          const target = ide.files.find(f => f.name === problemFile || (problemFile === "sketch.ino" && f.name.endsWith(".ino")))
                          if (target) ide.setActiveId(target.id)
                          setCursor({ line: problem.line || 1, col: 1 })
                          ide.log("info", `Go to ${target?.name ?? problemFile}:${problem.line} — ${problem.message}`)
                        }}
                      >
                        <AlertCircle size={14} />
                        <span className="problem-kind">{problem.kind}</span>
                        <span>{problem.message}</span>
                        <small>
                          {problemFile}:{problem.line}
                        </small>
                      </button>
                    )
                  })
                ) : (
                  <div className="console-empty">
                    <Check size={15} /> No problems reported. Run Verify to check the active sketch.
                  </div>
                )}
              </div>
            )}
            {panel === "Serial Monitor" && (
              <div className="serial-layout">
                <div className="serial-feed">
                  {ide.logs
                    .filter(entry => entry.kind === "serial")
                    .map(entry => (
                      <div key={entry.id} className="serial-line">
                        <span>{entry.time}</span>
                        <code>{entry.text}</code>
                      </div>
                    ))}
                  {!ide.logs.some(entry => entry.kind === "serial") && (
                    <div className="console-empty">
                      Serial output will appear here when you connect Web Serial or run the simulator.
                    </div>
                  )}
                </div>
                <div className="serial-controls">
                  <button
                    type="button"
                    onClick={() => void connectSerial()}
                    disabled={serialBusy}
                    title={serialConnected ? "Disconnect Web Serial" : "Connect Web Serial"}
                  >
                    {serialConnected ? <Unplug size={14} /> : <Plug size={14} />}
                    {serialConnected ? "Disconnect" : "Connect"}
                  </button>
                  <button
                    type="button"
                    onClick={() => void refreshPorts(false)}
                    title="Refresh ports from bridge"
                  >
                    <RefreshCw size={14} />
                  </button>
                  <select aria-label="Communication port" value={port} onChange={event => setPort(event.target.value)}>
                    {portOptions.map(address => (
                      <option key={address} value={address}>
                        {address}
                      </option>
                    ))}
                  </select>
                  <select aria-label="Baud rate" value={baud} onChange={event => setBaud(event.target.value)}>
                    {["300", "1200", "2400", "4800", "9600", "19200", "38400", "57600", "115200"].map(rate => (
                      <option key={rate}>{rate}</option>
                    ))}
                  </select>
                  <span className="sim-mode">
                    <span className="sim-dot" /> {serialConnected ? "LIVE SERIAL" : /^COM\d+$/i.test(port) ? "PORT READY" : "SIMULATED"}
                  </span>
                  <input
                    aria-label="Serial message"
                    placeholder={serialConnected ? "Send a message to the board…" : "Send a message to the simulator…"}
                    value={serialText}
                    onChange={event => setSerialText(event.target.value)}
                    onKeyDown={event => event.key === "Enter" && void sendSerial()}
                  />
                  <button onClick={() => void sendSerial()}>
                    <ArrowUpFromLine size={14} /> Send
                  </button>
                </div>
              </div>
            )}
          </section>
        </>
      )}

      <footer className="ide-statusbar">
        <span className={`status-state status-${ide.status}`}>
          <i />
          {statusLabel}
        </span>
        <span>
          <Gauge size={12} /> {ide.status === "success" ? "Hardware checks passed" : "Bridge ready"}
        </span>
        <span className="status-spacer" />
        <span>
          Ln {cursor.line}, Col {cursor.col}
        </span>
        <span>{fqbn}</span>
        <span>UTF-8</span>
        <button onClick={() => setDark(v => !v)}>
          {dark ? <Monitor size={12} /> : <Sun size={12} />} {dark ? "Dark" : "Light"}
        </button>
      </footer>

      {modal && (
        <div className="modal-scrim" onMouseDown={event => event.target === event.currentTarget && setModal(null)}>
          <section className="ide-modal" role="dialog" aria-modal="true">
            <div className="modal-heading">
              <div>
                <span className="modal-icon">
                  {modal === "settings" ? <Settings2 size={17} /> : modal === "new" ? <FilePlus2 size={17} /> : <Save size={17} />}
                </span>
                <div>
                  <h2>{modal === "settings" ? "Preferences" : modal === "new" ? "Create a file" : "Save a copy"}</h2>
                  <p>
                    {modal === "settings"
                      ? "Tune your local coding workspace."
                      : "Choose a name for your source file."}
                  </p>
                </div>
              </div>
              <button className="icon-button" onClick={() => setModal(null)}>
                <X size={16} />
              </button>
            </div>
            {modal === "settings" ? (
              <div className="settings-content">
                <label className="setting-row">
                  <span>
                    <strong>Editor font size</strong>
                    <small>Adjust code readability</small>
                  </span>
                  <div>
                    <input
                      type="range"
                      min="12"
                      max="20"
                      value={fontSize}
                      onChange={event => setFontSize(Number(event.target.value))}
                    />
                    <b>{fontSize}px</b>
                  </div>
                </label>
                <label className="setting-row">
                  <span>
                    <strong>Board FQBN</strong>
                    <small>Target board for arduino-cli</small>
                  </span>
                  <select value={fqbn} onChange={event => setFqbn(event.target.value)}>
                    <option value="arduino:avr:uno">Arduino Uno</option>
                    <option value="arduino:avr:nano">Arduino Nano</option>
                    <option value="arduino:avr:mega">Arduino Mega</option>
                  </select>
                </label>
                <label className="setting-row">
                  <span>
                    <strong>Color theme</strong>
                    <small>Switch between dark and light</small>
                  </span>
                  <button className="setting-action" onClick={() => setDark(v => !v)}>
                    {dark ? <Sun size={15} /> : <Monitor size={15} />}
                    {dark ? "Use light" : "Use dark"}
                  </button>
                </label>
                <div className="settings-footnote">
                  <RefreshCw size={14} /> Your files are saved in this browser; use Save to download a copy.
                </div>
              </div>
            ) : (
              <div className="modal-form">
                <label htmlFor="file-name">File name</label>
                <input
                  id="file-name"
                  autoFocus
                  value={nameInput}
                  onChange={event => setNameInput(event.target.value)}
                  onKeyDown={event => event.key === "Enter" && submitModal()}
                  placeholder="example.ino"
                />
                <div className="modal-actions">
                  <button className="secondary-action" onClick={() => setModal(null)}>
                    Cancel
                  </button>
                  <button className="primary-action" onClick={submitModal}>
                    {modal === "new" ? "Create file" : "Save copy"}
                  </button>
                </div>
              </div>
            )}
          </section>
        </div>
      )}
    </main>
  )
}