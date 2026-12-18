import { useMemo, useRef, useState } from "react"
import { Check, ChevronDown, ChevronUp, X } from "lucide-react"

type Props = {
  value: string
  onChange: (value: string) => void
  fileName: string
  fontSize: number
  findOpen: boolean
  onCloseFind: () => void
  onOpenFind?: () => void
  onCursorChange?: (line: number, col: number) => void
}

const keywords = new Set(
  "void int long short char bool byte float double const static unsigned String true false if else for while return break class struct enum using namespace include define pinMode digitalWrite digitalRead analogRead analogWrite delay millis Serial HIGH LOW INPUT OUTPUT INPUT_PULLUP".split(
    " "
  )
)

const tokenize = (line: string) => {
  const pattern =
    /(\/\/.*|#\s*\w+|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\b\d+(?:\.\d+)?\b|\b[A-Za-z_]\w*\b)/g
  const pieces = []
  let last = 0
  let match: RegExpExecArray | null
  while ((match = pattern.exec(line))) {
    if (match.index > last)
      pieces.push(<span key={`plain-${last}`}>{line.slice(last, match.index)}</span>)
    const token = match[0]
    const color = token.startsWith("//")
      ? "code-comment"
      : token.startsWith("#")
        ? "code-preprocessor"
        : token.startsWith('"') || token.startsWith("'")
          ? "code-string"
          : /^\d/.test(token)
            ? "code-number"
            : keywords.has(token)
              ? "code-keyword"
              : ["setup", "loop"].includes(token)
                ? "code-function"
                : "code-variable"
    pieces.push(
      <span className={color} key={`token-${match.index}`}>
        {token}
      </span>
    )
    last = pattern.lastIndex
    if (token.startsWith("//")) break
  }
  if (last < line.length) pieces.push(<span key={`tail-${last}`}>{line.slice(last)}</span>)
  return pieces.length ? pieces : " "
}

export function CodeEditor({
  value,
  onChange,
  fileName,
  fontSize,
  findOpen,
  onCloseFind,
  onOpenFind,
  onCursorChange,
}: Props) {
  const area = useRef<HTMLTextAreaElement>(null)
  const overlay = useRef<HTMLPreElement>(null)
  const gutter = useRef<HTMLDivElement>(null)
  const [query, setQuery] = useState("")
  const [replacement, setReplacement] = useState("")
  const [completionOpen, setCompletionOpen] = useState(false)
  const lines = useMemo(() => value.split("\n"), [value])
  const suggestions = [
    "pinMode(",
    "digitalWrite(",
    "digitalRead(",
    "analogRead(",
    "Serial.begin(",
    "Serial.println(",
    "delay(",
    "void setup()",
    "void loop()",
  ]

  const syncCursor = () => {
    const node = area.current
    if (!node || !onCursorChange) return
    const pos = node.selectionStart ?? 0
    const parts = value.slice(0, pos).split("\n")
    onCursorChange(parts.length, (parts[parts.length - 1]?.length ?? 0) + 1)
  }

  const insertText = (text: string) => {
    const node = area.current
    if (!node) return
    const start = node.selectionStart
    const end = node.selectionEnd
    const nextValue = value.slice(0, start) + text + value.slice(end)
    onChange(nextValue)
    requestAnimationFrame(() => {
      node.focus()
      const nextPos = start + text.length
      node.setSelectionRange(nextPos, nextPos)
      const parts = nextValue.slice(0, nextPos).split("\n")
      onCursorChange?.(parts.length, (parts[parts.length - 1]?.length ?? 0) + 1)
    })
  }

  const replaceAll = () => {
    if (query) onChange(value.split(query).join(replacement))
  }

  const onKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f") {
      event.preventDefault()
      if (!findOpen) {
        onOpenFind?.()
      }
      requestAnimationFrame(() => {
        const findInput = document.querySelector<HTMLInputElement>(
          '.find-bar input[placeholder="Find"]'
        )
        findInput?.focus()
        findInput?.select()
      })
    }
    if ((event.ctrlKey || event.metaKey) && event.code === "Space") {
      event.preventDefault()
      setCompletionOpen(v => !v)
    }
    if (event.key === "Tab") {
      event.preventDefault()
      insertText("  ")
    }
    if (event.key === "Enter") {
      event.preventDefault()
      const before = value.slice(0, event.currentTarget.selectionStart)
      const beforeLines = before.split("\n")
      const line = beforeLines[beforeLines.length - 1] ?? ""
      const indent = line.match(/^\s*/)?.[0] ?? ""
      insertText(`\n${indent}${/[{[(]\s*$/.test(line) ? "  " : ""}`)
    }
    if (event.key === "Escape") setCompletionOpen(false)
  }

  return (
    <div className="editor-shell">
      {findOpen && (
        <div className="find-bar">
          <div className="find-fields">
            <input
              aria-label="Find text"
              placeholder="Find"
              value={query}
              onChange={event => setQuery(event.target.value)}
              onKeyDown={event => event.key === "Enter" && area.current?.focus()}
            />
            <input
              aria-label="Replace with"
              placeholder="Replace"
              value={replacement}
              onChange={event => setReplacement(event.target.value)}
            />
            <button title="Replace all" onClick={replaceAll}>
              <Check size={14} />
            </button>
          </div>
          <span className="find-count">{query ? value.split(query).length - 1 : 0} matches</span>
          <button className="icon-button" title="Close find" onClick={onCloseFind}>
            <X size={15} />
          </button>
        </div>
      )}
      <div className="editor-area">
        <div ref={gutter} className="line-gutter" aria-hidden="true">
          {lines.map((_, index) => (
            <div key={index}>{index + 1}</div>
          ))}
        </div>
        <div className="code-stack" style={{ fontSize }}>
          <pre ref={overlay} className="syntax-layer" aria-hidden="true">
            {lines.map((line, index) => (
              <div key={index}>{tokenize(line)}</div>
            ))}
          </pre>
          <textarea
            ref={area}
            value={value}
            onChange={event => {
              onChange(event.target.value)
              requestAnimationFrame(syncCursor)
            }}
            onClick={syncCursor}
            onKeyUp={syncCursor}
            onKeyDown={onKeyDown}
            onScroll={event => {
              if (overlay.current) {
                overlay.current.scrollTop = event.currentTarget.scrollTop
                overlay.current.scrollLeft = event.currentTarget.scrollLeft
              }
              if (gutter.current) gutter.current.scrollTop = event.currentTarget.scrollTop
            }}
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
            autoCorrect="off"
            aria-label={`Code editor for ${fileName}`}
          />
        </div>
        {completionOpen && (
          <div className="completion-popover">
            <div className="completion-head">
              Suggestions <span>Ctrl + Space</span>
            </div>
            {suggestions.map(item => (
              <button
                key={item}
                onClick={() => {
                  insertText(item)
                  setCompletionOpen(false)
                }}
              >
                <code>{item}</code>
                <span>Arduino</span>
              </button>
            ))}
          </div>
        )}
        <div className="editor-minimap" aria-hidden="true">
          {lines.slice(0, 45).map((line, i) => (
            <span key={i} style={{ width: `${Math.max(8, Math.min(100, line.length * 2.7))}%` }} />
          ))}
        </div>
      </div>
      <div className="editor-foot">
        <span>Arduino C++</span>
        <span>UTF-8</span>
        <span>Spaces: 2</span>
        <span>{lines.length} lines</span>
        <button onClick={() => setCompletionOpen(v => !v)}>
          <ChevronDown size={12} /> Suggestions
        </button>
        <span className="foot-spacer" />
        {findOpen && (
          <button onClick={onCloseFind}>
            <ChevronUp size={12} /> Find
          </button>
        )}
      </div>
    </div>
  )
}