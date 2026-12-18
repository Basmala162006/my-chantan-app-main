import { useEffect, useMemo, useState } from "react"

export type IdeFile = { id: string; name: string; content: string; dirty: boolean }
export type IdeProblem = { kind: "error" | "warning" | "info"; line: number; message: string; file?: string }
export type IdeLog = { id: number; kind: "success" | "error" | "info" | "serial"; text: string; time: string }

const API_BASE = "http://localhost:4310"

const starterFiles: IdeFile[] = [
  {
    id: "main-ino",
    name: "main.ino",
    dirty: false,
    content: `// Solderline — bench light controller\nconst int ledPin = 13;\nconst int sensorPin = A0;\n\nvoid setup() {\n  pinMode(ledPin, OUTPUT);\n  Serial.begin(9600);\n  Serial.println("Bench light ready");\n}\n\nvoid loop() {\n  int level = analogRead(sensorPin);\n  digitalWrite(ledPin, level > 500 ? HIGH : LOW);\n  Serial.println(level);\n  delay(250);\n}\n`,
  },
  { id: "config-h", name: "config.h", dirty: false, content: `#pragma once\n\n#define DEVICE_NAME "Bench Light"\n#define SERIAL_BAUD 9600\n` },
]

const nowTime = () => new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })

export function useIdeWorkspace() {
  const [files, setFiles] = useState<IdeFile[]>(() => {
    try {
      const saved = localStorage.getItem("solderline-files")
      return saved ? (JSON.parse(saved) as IdeFile[]) : starterFiles
    } catch {
      return starterFiles
    }
  })
  const [activeId, setActiveId] = useState(() => localStorage.getItem("solderline-active") || "main-ino")
  const [logs, setLogs] = useState<IdeLog[]>([{ id: 1, kind: "info", text: "Workspace ready · simulator connected", time: nowTime() }])
  const [problems, setProblems] = useState<IdeProblem[]>([])
  const [status, setStatus] = useState<"ready" | "building" | "success" | "error">("ready")
  const activeFile = useMemo(() => files.find(file => file.id === activeId) ?? files[0], [files, activeId])

  useEffect(() => {
    localStorage.setItem("solderline-files", JSON.stringify(files))
  }, [files])
  useEffect(() => {
    if (activeFile) localStorage.setItem("solderline-active", activeFile.id)
  }, [activeFile])

  const log = (kind: IdeLog["kind"], text: string) =>
    setLogs(current => [...current.slice(-199), { id: Date.now() + Math.random(), kind, text, time: nowTime() }])

  const logMultiline = (kind: IdeLog["kind"], text: string) => {
    const lines = text
      .split(/\r?\n/)
      .map(line => line.trimEnd())
      .filter(Boolean)
    lines.forEach(line => log(kind, line))
  }

  const updateContent = (content: string) =>
    setFiles(current => current.map(file => (file.id === activeId ? { ...file, content, dirty: true } : file)))

  const addFile = (name: string) => {
    const cleanName = name.trim().replace(/[\\/:*?"<>|]/g, "")
    if (!cleanName) return false
    const existing = files.find(file => file.name.toLowerCase() === cleanName.toLowerCase())
    if (existing) {
      setActiveId(existing.id)
      return true
    }
    const file = { id: `${Date.now()}-${cleanName}`, name: cleanName, content: "", dirty: false }
    setFiles(current => [...current, file])
    setActiveId(file.id)
    log("info", `Created ${cleanName}`)
    return true
  }

  const openFile = (name: string, content: string) => {
    const existing = files.find(file => file.name.toLowerCase() === name.toLowerCase())
    if (existing) {
      setFiles(current => current.map(file => (file.id === existing.id ? { ...file, content, dirty: false } : file)))
      setActiveId(existing.id)
    } else {
      const file = { id: `${Date.now()}-${name}`, name, content, dirty: false }
      setFiles(current => [...current, file])
      setActiveId(file.id)
    }
    log("info", `Opened ${name}`)
  }

  const closeFile = (id: string) => {
    if (files.length < 2) return
    const next = files.filter(file => file.id !== id)
    setFiles(next)
    if (activeId === id) setActiveId(next[0].id)
  }

  const markSaved = () => setFiles(current => current.map(file => (file.id === activeId ? { ...file, dirty: false } : file)))
  const clearLogs = () => setLogs([])

  const analyze = (): IdeProblem[] => {
    const content = activeFile?.content ?? ""
    const result: IdeProblem[] = []
    const stack: { char: string; line: number }[] = []
    const lines = content.split("\n")
    lines.forEach((line, index) => {
      const code = line.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\/.*$/g, "")
      for (const char of code) {
        if ("([{ ".includes(char) && char !== " ") stack.push({ char, line: index + 1 })
        if (")] }".includes(char) && char !== " ") {
          const expected: Record<string, string> = { ")": "(", "]": "[", "}": "{" }
          const opened = stack.pop()
          if (!opened || opened.char !== expected[char]) {
            result.push({
              kind: "error",
              line: index + 1,
              message: `Unexpected “${char}” — check the matching bracket`,
              file: activeFile?.name ?? "main.ino",
            })
          }
        }
      }
    })
    stack.forEach(item =>
      result.push({
        kind: "error",
        line: item.line,
        message: `Unclosed “${item.char}”`,
        file: activeFile?.name ?? "main.ino",
      })
    )
    if (activeFile?.name.endsWith(".ino")) {
      if (!/\bvoid\s+setup\s*\(/.test(content)) {
        result.push({ kind: "error", line: 1, message: "Sketch is missing void setup()", file: activeFile.name })
      }
      if (!/\bvoid\s+loop\s*\(/.test(content)) {
        result.push({ kind: "error", line: 1, message: "Sketch is missing void loop()", file: activeFile.name })
      }
    }
    return result
  }

  const compile = () => {
    setStatus("building")
    setProblems([])
    const found = analyze()
    setTimeout(() => {
      setProblems(found)
      setStatus(found.some(issue => issue.kind === "error") ? "error" : "success")
      if (found.some(issue => issue.kind === "error")) {
        log("error", `Verification stopped · ${found.length} issue${found.length === 1 ? "" : "s"} found`)
        found.forEach(issue => log("error", `${issue.file ?? "main.ino"}:${issue.line}: ${issue.message}`))
      } else {
        log("success", `Verification complete · ${activeFile?.name ?? "sketch"} passed basic checks (hardware toolchain not connected)`)
      }
    }, 350)
  }

  const compileHardware = async (fqbn: string) => {
    setStatus("building")
    setProblems([])
    log("info", `Compiling with ${fqbn}...`)
    try {
      const res = await fetch(`${API_BASE}/api/compile`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ files, fqbn }),
      })
      const data = await res.json().catch(() => ({}))
      const parsedProblems: IdeProblem[] = Array.isArray(data.problems) ? data.problems : []
      setProblems(parsedProblems)
      if (res.ok && data.ok) {
        setStatus("success")
        logMultiline("success", data.output || "Compile succeeded")
        return true
      }
      setStatus("error")
      log("error", `Compile failed (${parsedProblems.length} issues)`)
      const rawOutput = String(data.output || data.error || "").trim()
      if (rawOutput) {
        logMultiline("error", rawOutput)
      } else {
        parsedProblems.forEach(p => log("error", `${p.file ?? "main.ino"}:${p.line} — ${p.message}`))
      }
      return false
    } catch {
      setStatus("error")
      log("error", "Cannot reach local bridge at http://localhost:4310 (run server/index.mjs)")
      return false
    }
  }

  const uploadHardware = async (fqbn: string, port: string) => {
    const ok = await compileHardware(fqbn)
    if (!ok) return
    setStatus("building")
    log("info", `Uploading to ${port}...`)
    try {
      const res = await fetch(`${API_BASE}/api/upload`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ files, fqbn, port }),
      })
      const data = await res.json().catch(() => ({}))
      if (res.ok && data.ok) {
        setStatus("success")
        logMultiline("success", data.output || "Upload succeeded")
      } else {
        setStatus("error")
        logMultiline("error", data.error || data.output || "Upload failed")
      }
    } catch {
      setStatus("error")
      log("error", "Upload request failed")
    }
  }

  const run = () => {
    const found = analyze()
    setProblems(found)
    if (found.some(issue => issue.kind === "error")) {
      setStatus("error")
      log("error", "Run cancelled · fix the listed errors first")
      return
    }
    setStatus("success")
    log("success", "Simulator started · no physical board or hardware upload is connected")
    log("serial", "Bench Light ready")
    if (/Serial\.println\(\s*level\s*\)/.test(activeFile?.content ?? "")) log("serial", "512\n508\n497\n")
    else log("serial", "Loop running · use the Serial Monitor to send a test message")
  }

  return {
    files,
    activeId,
    setActiveId,
    activeFile,
    logs,
    problems,
    status,
    log,
    updateContent,
    addFile,
    openFile,
    closeFile,
    markSaved,
    clearLogs,
    compile,
    compileHardware,
    uploadHardware,
    run,
    setProblems,
  }
}