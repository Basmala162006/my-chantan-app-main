import http from "node:http"
import fs from "node:fs/promises"
import path from "node:path"
import os from "node:os"
import { execFile } from "node:child_process"
import { promisify } from "node:util"

const execFileAsync = promisify(execFile)
const PORT = 4310

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
}

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, { "Content-Type": "application/json", ...corsHeaders })
  res.end(JSON.stringify(payload))
}

async function readJsonBody(req) {
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  const raw = Buffer.concat(chunks).toString("utf8")
  return raw ? JSON.parse(raw) : {}
}

function parseCompilerProblems(text) {
  const problems = []
  const regex = /([^\r\n:]+):(\d+):\d+:\s*(error|warning|note):\s*(.+)/gi
  let match
  while ((match = regex.exec(text))) {
    const kindRaw = match[3].toLowerCase()
    problems.push({
      file: path.basename(match[1].trim()),
      line: Number(match[2]),
      kind: kindRaw === "warning" ? "warning" : kindRaw === "note" ? "info" : "error",
      message: match[4].trim(),
    })
  }
  return problems
}

async function writeSketchTemp(files) {
  const baseDir = await fs.mkdtemp(path.join(os.tmpdir(), "solderline-"))
  const sketchDir = path.join(baseDir, "sketch")
  await fs.mkdir(sketchDir, { recursive: true })

  const safeFiles = Array.isArray(files) && files.length ? files : []
  let mainFile = path.join(sketchDir, "sketch.ino")
  let wroteMainSketch = false

  for (const file of safeFiles) {
    const cleanName = path.basename(String(file?.name ?? "sketch.ino"))
    const isSketch = cleanName.toLowerCase().endsWith(".ino")
    const targetName = isSketch && !wroteMainSketch ? "sketch.ino" : cleanName
    const fullPath = path.join(sketchDir, targetName)
    await fs.writeFile(fullPath, String(file?.content ?? ""), "utf8")
    if (isSketch && !wroteMainSketch) {
      mainFile = fullPath
      wroteMainSketch = true
    }
  }

  return { baseDir, sketchDir, mainFile }
}

async function runArduinoCli(args) {
  try {
    const { stdout, stderr } = await execFileAsync("arduino-cli", args, {
      timeout: 120_000,
      maxBuffer: 10 * 1024 * 1024,
    })
    return { ok: true, output: `${stdout}\n${stderr}`.trim() }
  } catch (err) {
    const stdout = err?.stdout ?? ""
    const stderr = err?.stderr ?? err?.message ?? "arduino-cli failed"
    return { ok: false, output: `${stdout}\n${stderr}`.trim() }
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://127.0.0.1:${PORT}`)

  if (req.method === "OPTIONS") {
    res.writeHead(204, corsHeaders)
    res.end()
    return
  }

  if (req.method === "GET" && url.pathname === "/api/health") {
    const cli = await runArduinoCli(["version"])
    return sendJson(res, 200, { ok: true, cliReady: cli.ok, cliVersion: cli.output })
  }

  if (req.method === "GET" && url.pathname === "/api/ports") {
    const cli = await runArduinoCli(["board", "list", "--format", "json"])
    if (!cli.ok) {
      return sendJson(res, 500, { ok: false, ports: [], error: cli.output })
    }
    try {
      const parsed = JSON.parse(cli.output)
      const detected = Array.isArray(parsed?.detected_ports) ? parsed.detected_ports : []
      const ports = detected
        .map(item => {
          const address = item?.port?.address ?? ""
          const protocol = item?.port?.protocol ?? ""
          const boardName = item?.matching_boards?.[0]?.name ?? ""
          const fqbn = item?.matching_boards?.[0]?.fqbn ?? ""
          return { address, protocol, boardName, fqbn }
        })
        .filter(p => p.address)
      return sendJson(res, 200, { ok: true, ports })
    } catch (err) {
      return sendJson(res, 500, { ok: false, ports: [], error: err?.message ?? "Failed to parse ports" })
    }
  }

  if (req.method === "POST" && url.pathname === "/api/compile") {
    let temp = null
    try {
      const { files, fqbn = "arduino:avr:uno" } = await readJsonBody(req)
      temp = await writeSketchTemp(files)
      const result = await runArduinoCli(["compile", "--fqbn", fqbn, temp.sketchDir])
      const problems = result.ok ? [] : parseCompilerProblems(result.output)
      return sendJson(res, 200, {
        ok: result.ok,
        output: result.output,
        problems,
      })
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: err?.message ?? "Compile error", problems: [] })
    } finally {
      if (temp?.baseDir) await fs.rm(temp.baseDir, { recursive: true, force: true }).catch(() => {})
    }
  }

  if (req.method === "POST" && url.pathname === "/api/upload") {
    let temp = null
    try {
      const { files, fqbn = "arduino:avr:uno", port } = await readJsonBody(req)
      if (!port || /simulator|no physical/i.test(port)) {
        return sendJson(res, 400, { ok: false, error: "Select a physical serial port (e.g. COM3) before uploading." })
      }
      temp = await writeSketchTemp(files)
      const result = await runArduinoCli(["upload", "-p", port, "--fqbn", fqbn, temp.sketchDir])
      return sendJson(res, result.ok ? 200 : 400, {
        ok: result.ok,
        output: result.output,
        error: result.ok ? undefined : result.output,
      })
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: err?.message ?? "Upload error" })
    } finally {
      if (temp?.baseDir) await fs.rm(temp.baseDir, { recursive: true, force: true }).catch(() => {})
    }
  }

  sendJson(res, 404, { ok: false, error: "Not found" })
})

server.listen(PORT, "127.0.0.1", () => {
  console.log(`Solderline bridge listening on http://127.0.0.1:${PORT}`)
})