import { isAbsolute, join, posix, relative, resolve, sep } from "node:path";
import { Service } from "@deepseek-ai/cordis";
import { execFile } from "node:child_process";
import { readFile, readdir, realpath, stat, writeFile } from "node:fs/promises";
import { promisify } from "node:util";
import { existsSync, readdirSync, realpathSync, watch } from "node:fs";
//#region lib/types/annotations.js
/**
* Structured inline collaboration & review annotations stored as standard
* Mermaid `%% @review` and `%% @reply` trailer comments inside `.arch/*.mmd`.
*
* Canonical single-line format:
*   %% @review id=r1 author=ai:architect kind=proposal status=open targets=CleanupProtocol | 把保存与删除清理合并成共性协议，请复核
*   %% @reply to=r1 author=ai:verifier | 保存空角色时源码仍会扫描孤儿，与图上语义有偏差
*   %% @reply to=r1 author=human | 以图为准，让实现者改代码别再空目标扫描
*
* Rules:
* - 100% standard Mermaid comments (`%% ...`), ignored by every Mermaid renderer.
* - Zero non-`.mmd` sidecar files under `.arch/`.
* - Mutations ONLY touch `%% @review` / `%% @reply` lines and never alter the Mermaid diagram body.
* @module dsh-harness-arch-model-bundle/annotations
*/
const REVIEW_LINE_RE = /^\s*%%\s*@review\b(.*)$/i;
const REPLY_LINE_RE = /^\s*%%\s*@reply\b(.*)$/i;
function normalizeKind(raw) {
	switch ((raw ?? "").trim().toLowerCase()) {
		case "proposal":
		case "intent":
		case "rationale":
		case "tradeoff":
		case "decision":
		case "change":
		case "design-intent": return "proposal";
		case "impl":
		case "todo":
		case "pending-impl":
		case "implement":
		case "code-todo":
		case "handoff": return "impl";
		case "drift":
		case "mismatch":
		case "bug":
		case "code-drift":
		case "blocker":
		case "impl-blocker": return "drift";
		case "commonality":
		case "duplicate":
		case "duplication":
		case "reuse":
		case "abstract": return "commonality";
		case "question":
		case "note":
		case "ask": return "question";
		default: return "design";
	}
}
function normalizeStatus(raw) {
	const value = (raw ?? "").trim().toLowerCase();
	if (value === "resolved" || value === "done" || value === "closed") return "resolved";
	return "open";
}
function sanitizeToken(raw) {
	return raw.replace(/[\r\n\t|]/g, " ").replace(/\s+/g, " ").trim();
}
function sanitizeTargets(rawTargets) {
	const seen = /* @__PURE__ */ new Set();
	const cleaned = [];
	for (const item of rawTargets) {
		const token = item.trim().replace(/^@+/, "").replace(/[\r\n|,]/g, "").trim();
		if (token.length === 0) continue;
		if (token.toLowerCase() === "diagram") return ["diagram"];
		if (!seen.has(token)) {
			seen.add(token);
			cleaned.push(token);
		}
	}
	return cleaned.length > 0 ? cleaned : ["diagram"];
}
function sanitizeAuthor(raw) {
	const cleaned = (raw ?? "human").trim().replace(/[\s|=,\r\n\t\x00-\x1f]/g, "").slice(0, 64);
	return cleaned.length > 0 ? cleaned : "human";
}
function sanitizeId(raw) {
	if (raw === void 0) return void 0;
	const cleaned = raw.trim().replace(/[^A-Za-z0-9_-]/g, "");
	return cleaned.length > 0 ? cleaned : void 0;
}
function sanitizeMessage(raw) {
	return raw.replace(/\r?\n+/g, " ").replace(/\s+/g, " ").trim();
}
/**
* Returns true if a single line is a `%% @review` or `%% @reply` comment line.
*/
function isAnnotationCommentLine(lineText) {
	return REVIEW_LINE_RE.test(lineText) || REPLY_LINE_RE.test(lineText);
}
/**
* Strip `%% @review` and `%% @reply` trailer comment lines from a Mermaid source
* so Git body diffs compare only real architecture diagram content.
*/
function stripAnnotationLines(mermaid) {
	if (!mermaid.includes("@review") && !mermaid.includes("@reply")) return mermaid.replace(/[ \t]*(\r?\n)*$/, "");
	const kept = mermaid.split(/\r?\n/).filter((line) => !isAnnotationCommentLine(line));
	let end = kept.length;
	while (end > 0 && kept[end - 1].trim() === "") end -= 1;
	return kept.slice(0, end).join("\n");
}
/**
* Parse a single `%% @review ...` line. Returns `null` if the line is not a review annotation.
*/
function parseAnnotationLine(lineText, lineNumber) {
	const match = REVIEW_LINE_RE.exec(lineText);
	if (match === null) return null;
	const body = (match[1] ?? "").trim();
	if (body.length === 0) return null;
	const pipeIdx = body.indexOf("|");
	const metaPart = pipeIdx >= 0 ? body.slice(0, pipeIdx).trim() : body;
	const rawMessage = pipeIdx >= 0 ? body.slice(pipeIdx + 1).trim() : "";
	const fields = /* @__PURE__ */ new Map();
	const bareTokens = [];
	for (const token of metaPart.split(/\s+/).filter(Boolean)) {
		const eqIdx = token.indexOf("=");
		if (eqIdx > 0) {
			const key = token.slice(0, eqIdx).trim().toLowerCase();
			const val = token.slice(eqIdx + 1).trim();
			if (key.length > 0) fields.set(key, val);
		} else bareTokens.push(token);
	}
	const targets = sanitizeTargets((fields.get("targets") ?? fields.get("target") ?? fields.get("nodes") ?? fields.get("node") ?? bareTokens.find((t) => t.startsWith("@")) ?? "diagram").split(","));
	return {
		id: sanitizeId(fields.get("id")) ?? `line-${lineNumber}`,
		author: sanitizeAuthor(fields.get("author") ?? "ai"),
		kind: normalizeKind(fields.get("kind") ?? fields.get("type")),
		status: normalizeStatus(fields.get("status")),
		targets,
		message: sanitizeMessage(rawMessage.length > 0 ? rawMessage : bareTokens.filter((t) => !t.startsWith("@")).join(" ")),
		replies: [],
		line: lineNumber
	};
}
/**
* Parse a single `%% @reply to=<id> author=<author> | <message>` line.
*/
function parseReplyLine(lineText, lineNumber) {
	const match = REPLY_LINE_RE.exec(lineText);
	if (match === null) return null;
	const body = (match[1] ?? "").trim();
	if (body.length === 0) return null;
	const pipeIdx = body.indexOf("|");
	const metaPart = pipeIdx >= 0 ? body.slice(0, pipeIdx).trim() : body;
	const rawMessage = pipeIdx >= 0 ? body.slice(pipeIdx + 1).trim() : "";
	const fields = /* @__PURE__ */ new Map();
	const bareTokens = [];
	for (const token of metaPart.split(/\s+/).filter(Boolean)) {
		const eqIdx = token.indexOf("=");
		if (eqIdx > 0) {
			const key = token.slice(0, eqIdx).trim().toLowerCase();
			const val = token.slice(eqIdx + 1).trim();
			if (key.length > 0) fields.set(key, val);
		} else bareTokens.push(token);
	}
	const to = sanitizeId(fields.get("to") ?? fields.get("id") ?? fields.get("parent") ?? bareTokens[0]);
	if (to === void 0) return null;
	const author = sanitizeAuthor(fields.get("author") ?? "human");
	const message = sanitizeMessage(rawMessage.length > 0 ? rawMessage : bareTokens.slice(1).join(" "));
	if (message.length === 0) return null;
	return {
		to,
		author,
		message,
		line: lineNumber
	};
}
/**
* Parse all `%% @review` annotations (with threaded `%% @reply` children) from a `.mmd` source string.
*/
function parseAnnotations(mermaid) {
	if (!mermaid.includes("@review")) return [];
	const lines = mermaid.split(/\r?\n/);
	const annotations = [];
	const byId = /* @__PURE__ */ new Map();
	for (let i = 0; i < lines.length; i += 1) {
		const lineText = lines[i];
		const parsed = parseAnnotationLine(lineText, i + 1);
		if (parsed !== null) {
			const entry = {
				...parsed,
				replies: []
			};
			annotations.push(entry);
			byId.set(entry.id, entry);
			continue;
		}
		const reply = parseReplyLine(lineText, i + 1);
		if (reply !== null) {
			const parent = byId.get(reply.to);
			if (parent !== void 0) parent.replies.push({
				author: reply.author,
				message: reply.message,
				line: reply.line
			});
		}
	}
	return annotations;
}
/**
* Fast count of `status=open` review annotations in a `.mmd` file.
*/
function countOpenAnnotations(mermaid) {
	if (!mermaid.includes("@review")) return 0;
	let open = 0;
	const lines = mermaid.split(/\r?\n/);
	for (let i = 0; i < lines.length; i += 1) {
		const parsed = parseAnnotationLine(lines[i], i + 1);
		if (parsed !== null && parsed.status === "open") open += 1;
	}
	return open;
}
/**
* Serialize one annotation into a canonical `%% @review` single-line Mermaid comment.
*/
function formatAnnotationLine(annotation) {
	return `%% @review id=${sanitizeId(annotation.id) ?? "r1"} author=${sanitizeAuthor(annotation.author)} kind=${normalizeKind(annotation.kind)} status=${normalizeStatus(annotation.status)} targets=${sanitizeTargets(annotation.targets).join(",")} | ${sanitizeToken(annotation.message)}`;
}
/**
* Serialize one reply into a canonical `%% @reply` single-line Mermaid comment.
*/
function formatReplyLine(reply) {
	return `%% @reply to=${sanitizeId(reply.to) ?? "r1"} author=${sanitizeAuthor(reply.author)} | ${sanitizeToken(reply.message)}`;
}
function nextAnnotationId(existing, preferred) {
	const used = new Set(existing.map((a) => a.id));
	const cleanPreferred = sanitizeId(preferred);
	if (cleanPreferred !== void 0 && !used.has(cleanPreferred)) return cleanPreferred;
	let maxNum = 0;
	for (const item of existing) {
		const m = /^r(\d+)$/i.exec(item.id);
		if (m !== null) {
			const n = Number(m[1]);
			if (Number.isFinite(n) && n > maxNum) maxNum = n;
		}
	}
	let candidate = maxNum + 1;
	while (used.has(`r${candidate}`)) candidate += 1;
	return `r${candidate}`;
}
function detectEol(content) {
	return content.includes("\r\n") ? "\r\n" : "\n";
}
/**
* Append a new `%% @review` annotation at the end of a `.mmd` source string without touching the diagram body.
*/
function appendAnnotationToMermaid(mermaid, input) {
	const message = sanitizeMessage(input.message);
	if (message.length === 0) throw new Error("Annotation message must not be empty.");
	const existing = parseAnnotations(mermaid);
	const id = nextAnnotationId(existing, input.id);
	const author = sanitizeAuthor(input.author ?? "human");
	const kind = normalizeKind(input.kind);
	const targets = sanitizeTargets(input.targets);
	const lineText = formatAnnotationLine({
		id,
		author,
		kind,
		status: "open",
		targets,
		message
	});
	const eol = detectEol(mermaid);
	const trimmedEnd = mermaid.replace(/[ \t]*(\r?\n)*$/, "");
	const lastNonEmptyLine = trimmedEnd.split(/\r?\n/).at(-1) ?? "";
	const hadAnnotationsAtEnd = existing.length > 0 && isAnnotationCommentLine(lastNonEmptyLine);
	let updated;
	if (trimmedEnd.length === 0) updated = `${lineText}${eol}`;
	else if (hadAnnotationsAtEnd) updated = `${trimmedEnd}${eol}${lineText}${eol}`;
	else updated = `${trimmedEnd}${eol}${eol}${lineText}${eol}`;
	const created = parseAnnotations(updated).find((a) => a.id === id) ?? {
		id,
		author,
		kind,
		status: "open",
		targets,
		message,
		replies: [],
		line: updated.split(/\r?\n/).length - 1
	};
	return {
		mermaid: updated,
		annotation: created
	};
}
/**
* Append a threaded `%% @reply` right after the target `%% @review` (and any existing replies to it).
*/
function appendReplyToMermaid(mermaid, annotationId, input) {
	const message = sanitizeMessage(input.message);
	if (message.length === 0) throw new Error("Reply message must not be empty.");
	const eol = detectEol(mermaid);
	const hadTrailingNewline = /\r?\n$/.test(mermaid);
	const rawLines = mermaid.split(/\r?\n/);
	const lines = hadTrailingNewline && rawLines.at(-1) === "" ? rawLines.slice(0, -1) : rawLines;
	let reviewIdx = -1;
	let insertAfterIdx = -1;
	for (let i = 0; i < lines.length; i += 1) {
		const ann = parseAnnotationLine(lines[i], i + 1);
		if (ann !== null && ann.id === annotationId) {
			reviewIdx = i;
			insertAfterIdx = i;
			continue;
		}
		if (reviewIdx >= 0) {
			const reply = parseReplyLine(lines[i], i + 1);
			if (reply !== null && reply.to === annotationId) insertAfterIdx = i;
		}
	}
	if (reviewIdx < 0) return {
		mermaid,
		found: false
	};
	const replyLine = formatReplyLine({
		to: annotationId,
		author: sanitizeAuthor(input.author ?? "human"),
		message
	});
	lines.splice(insertAfterIdx + 1, 0, replyLine);
	return {
		mermaid: `${lines.join(eol)}${eol}`,
		found: true
	};
}
/**
* Update the `status` (`open` | `resolved`) of a single `%% @review` line in-place.
*/
function setAnnotationStatusInMermaid(mermaid, annotationId, status) {
	const eol = detectEol(mermaid);
	const lines = mermaid.split(/\r?\n/);
	let found = false;
	for (let i = 0; i < lines.length; i += 1) {
		const parsed = parseAnnotationLine(lines[i], i + 1);
		if (parsed !== null && parsed.id === annotationId) {
			lines[i] = formatAnnotationLine({
				...parsed,
				status: normalizeStatus(status)
			});
			found = true;
			break;
		}
	}
	if (!found) return {
		mermaid,
		found: false
	};
	return {
		mermaid: lines.join(eol),
		found: true
	};
}
function cleanTrailingWhitespaceAfterRemoval(lines, eol) {
	let end = lines.length;
	while (end > 0 && lines[end - 1].trim() === "") end -= 1;
	const kept = lines.slice(0, end);
	return kept.length === 0 ? "" : `${kept.join(eol)}${eol}`;
}
/**
* Delete a single `%% @review` annotation line and all its threaded `%% @reply` lines.
*/
function deleteAnnotationFromMermaid(mermaid, annotationId) {
	const eol = detectEol(mermaid);
	const lines = mermaid.split(/\r?\n/);
	const kept = [];
	let found = false;
	for (let i = 0; i < lines.length; i += 1) {
		const lineText = lines[i];
		const parsed = parseAnnotationLine(lineText, i + 1);
		if (parsed !== null && parsed.id === annotationId) {
			found = true;
			continue;
		}
		const reply = parseReplyLine(lineText, i + 1);
		if (reply !== null && reply.to === annotationId) continue;
		kept.push(lineText);
	}
	if (!found) return {
		mermaid,
		found: false
	};
	return {
		mermaid: cleanTrailingWhitespaceAfterRemoval(kept, eol),
		found: true
	};
}
/**
* Remove all `status=resolved` `%% @review` lines and their threaded `%% @reply` lines.
*/
function clearResolvedAnnotationsFromMermaid(mermaid) {
	const eol = detectEol(mermaid);
	const lines = mermaid.split(/\r?\n/);
	const resolvedIds = /* @__PURE__ */ new Set();
	for (let i = 0; i < lines.length; i += 1) {
		const parsed = parseAnnotationLine(lines[i], i + 1);
		if (parsed !== null && parsed.status === "resolved") resolvedIds.add(parsed.id);
	}
	if (resolvedIds.size === 0) return {
		mermaid,
		removedCount: 0
	};
	const kept = [];
	for (let i = 0; i < lines.length; i += 1) {
		const lineText = lines[i];
		const parsed = parseAnnotationLine(lineText, i + 1);
		if (parsed !== null && resolvedIds.has(parsed.id)) continue;
		const reply = parseReplyLine(lineText, i + 1);
		if (reply !== null && resolvedIds.has(reply.to)) continue;
		kept.push(lineText);
	}
	return {
		mermaid: cleanTrailingWhitespaceAfterRemoval(kept, eol),
		removedCount: resolvedIds.size
	};
}
//#endregion
//#region lib/types/git-diff.js
/**
* Git-driven architecture diff engine for `.arch/*.mmd`.
*
* Computes:
* 1. File-level git status (`added` | `modified`) under `.arch/` against `HEAD`
*    (strictly comparing Mermaid diagram body with `%% @review`/`%% @reply` stripped,
*    so leaving review comments never falsely marks an unchanged diagram as modified!).
* 2. Structural Mermaid entity diff (`added` / `modified` with before→after labels / `removed`)
*    across `flowchart`, `classDiagram`, `stateDiagram-v2`, and `sequenceDiagram`.
* 3. Lightweight unified line diff for the UI's `Diff` view mode.
*
* Zero external dependencies; degrades silently when the workspace is not a Git repository.
* @module dsh-harness-arch-model-bundle/git-diff
*/
const execFileAsync = promisify(execFile);
function toPosixPath(p) {
	return sep === "\\" ? p.split(sep).join("/") : p;
}
async function runGit(cwd, args, timeoutMs = 4e3) {
	try {
		const { stdout } = await execFileAsync("git", [...args], {
			cwd,
			timeout: timeoutMs,
			maxBuffer: 4194304,
			env: {
				...process.env,
				LC_ALL: "C"
			}
		});
		return stdout;
	} catch {
		return null;
	}
}
async function resolveArchGitContext(archRoot) {
	const resolvedArchRoot = resolve(archRoot);
	let canonicalArchRoot = resolvedArchRoot;
	try {
		canonicalArchRoot = await realpath(resolvedArchRoot);
	} catch {}
	const topOut = await runGit(canonicalArchRoot, ["rev-parse", "--show-toplevel"]);
	if (topOut === null) return {
		available: false,
		repoRoot: null,
		archGitPrefix: null
	};
	let repoRoot = resolve(topOut.trim());
	try {
		repoRoot = await realpath(repoRoot);
	} catch {}
	const rel = toPosixPath(relative(repoRoot, canonicalArchRoot));
	if (rel.startsWith("..")) return {
		available: false,
		repoRoot: null,
		archGitPrefix: null
	};
	return {
		available: true,
		repoRoot,
		archGitPrefix: rel === "" ? "." : rel
	};
}
/**
* Read a `.mmd` file's content at `HEAD` (returns `null` if untracked, newly added, or not in Git).
*/
async function readHeadDiagram(gitCtx, relativePath) {
	if (!gitCtx.available || gitCtx.repoRoot === null || gitCtx.archGitPrefix === null) return null;
	const gitPath = gitCtx.archGitPrefix === "." ? relativePath : `${gitCtx.archGitPrefix}/${relativePath}`;
	return await runGit(gitCtx.repoRoot, ["show", `HEAD:${gitPath}`]);
}
/**
* Discover `.arch/`-relative `.mmd` files that are untracked (`added`) or dirty vs `HEAD` (`modified`).
* Returns raw porcelain status before comment-stripping reconciliation.
*/
async function listRawGitChangedDiagrams(gitCtx) {
	const result = /* @__PURE__ */ new Map();
	if (!gitCtx.available || gitCtx.repoRoot === null || gitCtx.archGitPrefix === null) return result;
	const out = await runGit(gitCtx.repoRoot, [
		"status",
		"--porcelain=v1",
		"-uall",
		"--untracked-files=all",
		"--",
		gitCtx.archGitPrefix
	]);
	if (out === null || out.trim().length === 0) return result;
	const prefix = gitCtx.archGitPrefix === "." ? "" : `${gitCtx.archGitPrefix}/`;
	for (const rawLine of out.split(/\r?\n/)) {
		if (rawLine.length < 4) continue;
		const xy = rawLine.slice(0, 2);
		let filePath = rawLine.slice(3).trim();
		const arrowIdx = filePath.indexOf(" -> ");
		if (arrowIdx >= 0) filePath = filePath.slice(arrowIdx + 4).trim();
		if (filePath.startsWith("\"") && filePath.endsWith("\"")) filePath = filePath.slice(1, -1);
		const posix = toPosixPath(filePath);
		if (!posix.toLowerCase().endsWith(".mmd")) continue;
		if (prefix.length > 0 && !posix.startsWith(prefix)) continue;
		const archRel = prefix.length > 0 ? posix.slice(prefix.length) : posix;
		if (archRel.length === 0) continue;
		if (xy === "??" || xy[0] === "A") result.set(archRel, "added");
		else if (xy.includes("D") && !xy.includes("A") && !xy.includes("M")) continue;
		else result.set(archRel, "modified");
	}
	return result;
}
function cleanMermaidLabel(raw) {
	return raw.replace(/<br\s*\/?>/gi, " ").replace(/^["'`]+|["'`]+$/g, "").replace(/\s+/g, " ").trim();
}
function detectDiagramFamily(stripped) {
	for (const line of stripped.split(/\r?\n/)) {
		const trimmed = line.trim();
		if (trimmed.length === 0 || trimmed.startsWith("%%")) continue;
		if (/^(?:flowchart|graph)\b/i.test(trimmed)) return "flowchart";
		if (/^classDiagram\b/i.test(trimmed)) return "class";
		if (/^stateDiagram(?:-v2)?\b/i.test(trimmed)) return "state";
		if (/^sequenceDiagram\b/i.test(trimmed)) return "sequence";
		if (/^erDiagram\b/i.test(trimmed)) return "er";
		return "other";
	}
	return "other";
}
function upsertEntity(map, id, label, signature) {
	const cleanId = id.trim();
	if (cleanId.length === 0) return;
	const cleanLbl = cleanMermaidLabel(label) || cleanId;
	const sig = (signature ?? cleanLbl).trim();
	const isBareRef = cleanLbl === cleanId && signature === void 0;
	const existing = map.get(cleanId);
	if (existing === void 0) {
		map.set(cleanId, {
			id: cleanId,
			label: cleanLbl,
			signature: sig
		});
		return;
	}
	if (isBareRef) return;
	if (existing.label === existing.id && cleanLbl !== cleanId) map.set(cleanId, {
		id: cleanId,
		label: cleanLbl,
		signature: sig
	});
	else if (sig.length > existing.signature.length) map.set(cleanId, {
		id: cleanId,
		label: cleanLbl,
		signature: sig
	});
}
const FLOWCHART_KEYWORDS = /* @__PURE__ */ new Set([
	"flowchart",
	"graph",
	"subgraph",
	"end",
	"direction",
	"style",
	"classDef",
	"class",
	"click",
	"linkStyle"
]);
function extractFlowchartNodeDefs(line, map) {
	for (const re of [
		/\b([A-Za-z_][A-Za-z0-9_-]*)\s*\[\(([^)]*)\)\]/g,
		/\b([A-Za-z_][A-Za-z0-9_-]*)\s*\(\[([^\]]*)\]\)/g,
		/\b([A-Za-z_][A-Za-z0-9_-]*)\s*\(\(([^)]*)\)\)/g,
		/\b([A-Za-z_][A-Za-z0-9_-]*)\s*\[\[([^\]]*)\]\]/g,
		/\b([A-Za-z_][A-Za-z0-9_-]*)\s*\{\{([^}]*)\}\}/g,
		/\b([A-Za-z_][A-Za-z0-9_-]*)\s*\[\/([^/\]]*)\/\]/g,
		/\b([A-Za-z_][A-Za-z0-9_-]*)\s*\[([^\]]*)\]/g,
		/\b([A-Za-z_][A-Za-z0-9_-]*)\s*\{([^}]*)\}/g,
		/\b([A-Za-z_][A-Za-z0-9_-]*)\s*\(([^)]*)\)/g
	]) {
		let m;
		while ((m = re.exec(line)) !== null) {
			const id = m[1];
			if (FLOWCHART_KEYWORDS.has(id)) continue;
			upsertEntity(map, id, m[2] ?? id);
		}
	}
}
function extractFlowchartEntities(stripped) {
	const map = /* @__PURE__ */ new Map();
	for (const rawLine of stripped.split(/\r?\n/)) {
		const line = rawLine.trim();
		if (line.length === 0 || line.startsWith("%%")) continue;
		if (/^(?:flowchart|graph|direction|style|classDef|class|click|linkStyle|end)\b/i.test(line)) continue;
		const sub = /^subgraph\s+([A-Za-z_][A-Za-z0-9_-]*)(?:\s*\[([^\]]*)\]|\s+"([^"]*)")?/i.exec(line);
		if (sub !== null) {
			const subId = sub[1];
			const subLabel = sub[2] ?? sub[3] ?? subId;
			upsertEntity(map, subId, subLabel, `subgraph:${cleanMermaidLabel(subLabel)}`);
			continue;
		}
		extractFlowchartNodeDefs(line, map);
		const edgeParts = line.split(/\s*(?:<-->|-->|-.->|==>|---|-\.-)\s*(?:\|[^|]*\|\s*)?/);
		if (edgeParts.length >= 2) for (const part of edgeParts) {
			const bare = /^([A-Za-z_][A-Za-z0-9_-]*)\b/.exec(part.trim());
			if (bare !== null && !FLOWCHART_KEYWORDS.has(bare[1])) upsertEntity(map, bare[1], bare[1]);
		}
	}
	return map;
}
function extractClassEntities(stripped) {
	const map = /* @__PURE__ */ new Map();
	const lines = stripped.split(/\r?\n/);
	let activeClass = null;
	for (const rawLine of lines) {
		const line = rawLine.trim();
		if (line.length === 0 || line.startsWith("%%")) continue;
		if (activeClass !== null) {
			if (line === "}") {
				const bodyText = activeClass.body.join(" ; ");
				upsertEntity(map, activeClass.id, activeClass.id, bodyText.length > 0 ? `${activeClass.id} { ${bodyText} }` : activeClass.id);
				activeClass = null;
			} else activeClass.body.push(line);
			continue;
		}
		const blockStart = /^class\s+([A-Za-z_][A-Za-z0-9_-]*)(?:\s*~[^~]*~)?(?:\s+"([^"]*)")?\s*\{/.exec(line);
		if (blockStart !== null) {
			activeClass = {
				id: blockStart[1],
				body: []
			};
			if (line.endsWith("}")) {
				upsertEntity(map, activeClass.id, blockStart[2] ?? activeClass.id, activeClass.id);
				activeClass = null;
			}
			continue;
		}
		const single = /^class\s+([A-Za-z_][A-Za-z0-9_-]*)(?:\s+"([^"]*)")?/.exec(line);
		if (single !== null) {
			upsertEntity(map, single[1], single[2] ?? single[1]);
			continue;
		}
		const memberLine = /^([A-Za-z_][A-Za-z0-9_-]*)\s*:\s*(.+)$/.exec(line);
		if (memberLine !== null) {
			const prev = map.get(memberLine[1]);
			const sig = prev ? `${prev.signature} ; ${memberLine[2]}` : `${memberLine[1]} : ${memberLine[2]}`;
			upsertEntity(map, memberLine[1], prev?.label ?? memberLine[1], sig);
		}
	}
	return map;
}
function extractStateEntities(stripped) {
	const map = /* @__PURE__ */ new Map();
	for (const rawLine of stripped.split(/\r?\n/)) {
		const line = rawLine.trim();
		if (line.length === 0 || line.startsWith("%%")) continue;
		if (/^(?:stateDiagram(?:-v2)?|direction|note|end\s+note|\}|style|classDef|class)\b/i.test(line)) continue;
		const aliasState = /^state\s+"([^"]+)"\s+as\s+([A-Za-z_][A-Za-z0-9_-]*)/.exec(line);
		if (aliasState !== null) {
			upsertEntity(map, aliasState[2], aliasState[1]);
			continue;
		}
		const composite = /^state\s+([A-Za-z_][A-Za-z0-9_-]*)\s*\{/.exec(line);
		if (composite !== null) {
			upsertEntity(map, composite[1], composite[1]);
			continue;
		}
		const desc = /^([A-Za-z_][A-Za-z0-9_-]*)\s*:\s*(.+)$/.exec(line);
		if (desc !== null) {
			upsertEntity(map, desc[1], desc[2]);
			continue;
		}
		const trans = /^(\[\*\]|[A-Za-z_][A-Za-z0-9_-]*)\s*-->\s*(\[\*\]|[A-Za-z_][A-Za-z0-9_-]*)/.exec(line);
		if (trans !== null) {
			if (trans[1] !== "[*]") upsertEntity(map, trans[1], trans[1]);
			if (trans[2] !== "[*]") upsertEntity(map, trans[2], trans[2]);
		}
	}
	return map;
}
function extractSequenceEntities(stripped) {
	const map = /* @__PURE__ */ new Map();
	let stepIdx = 0;
	for (const rawLine of stripped.split(/\r?\n/)) {
		const line = rawLine.trim();
		if (line.length === 0 || line.startsWith("%%")) continue;
		if (/^(?:sequenceDiagram|autonumber|activate|deactivate|Note|alt|else|opt|loop|par|and|critical|option|break|rect|end)\b/i.test(line)) continue;
		const part = /^(?:participant|actor)\s+([A-Za-z_][A-Za-z0-9_-]*)(?:\s+as\s+(.+))?$/i.exec(line);
		if (part !== null) {
			upsertEntity(map, part[1], part[2] ?? part[1]);
			continue;
		}
		const msg = /^([A-Za-z_][A-Za-z0-9_-]*)\s*(?:->>|-->>|->|-->|-x|--x|-\)|--\))\s*[+-]?([A-Za-z_][A-Za-z0-9_-]*)\s*:\s*(.*)$/.exec(line);
		if (msg !== null) {
			stepIdx += 1;
			upsertEntity(map, msg[1], msg[1]);
			upsertEntity(map, msg[2], msg[2]);
			const stepText = cleanMermaidLabel(msg[3] ?? "");
			upsertEntity(map, `#${stepIdx}`, stepText || `#${stepIdx}`, `${msg[1]}->${msg[2]}:${stepText}`);
		}
	}
	return map;
}
function extractErEntities(stripped) {
	const map = /* @__PURE__ */ new Map();
	const lines = stripped.split(/\r?\n/);
	let activeEntity = null;
	for (const rawLine of lines) {
		const line = rawLine.trim();
		if (line.length === 0 || line.startsWith("%%")) continue;
		if (/^(?:erDiagram|direction)\b/i.test(line)) continue;
		if (activeEntity !== null) {
			if (line === "}") {
				const body = activeEntity.fields.join(" ; ");
				upsertEntity(map, activeEntity.id, activeEntity.id, body.length > 0 ? `${activeEntity.id} { ${body} }` : activeEntity.id);
				activeEntity = null;
			} else activeEntity.fields.push(line.replace(/\s+/g, " "));
			continue;
		}
		const blockStart = /^([A-Za-z_][A-Za-z0-9_-]*)\s*\{$/.exec(line);
		if (blockStart !== null) {
			activeEntity = {
				id: blockStart[1],
				fields: []
			};
			continue;
		}
		const rel = /^([A-Za-z_][A-Za-z0-9_-]*)\s+[|}o][|o-]--[|o-][|{o]\s+([A-Za-z_][A-Za-z0-9_-]*)\s*:/.exec(line);
		if (rel !== null) {
			upsertEntity(map, rel[1], rel[1]);
			upsertEntity(map, rel[2], rel[2]);
		}
	}
	return map;
}
function extractMermaidEntities(mermaid) {
	const stripped = stripAnnotationLines(mermaid);
	switch (detectDiagramFamily(stripped)) {
		case "flowchart": return extractFlowchartEntities(stripped);
		case "class": return extractClassEntities(stripped);
		case "state": return extractStateEntities(stripped);
		case "sequence": return extractSequenceEntities(stripped);
		case "er": return extractErEntities(stripped);
		default: return /* @__PURE__ */ new Map();
	}
}
function computeLineDiff(baseText, currentText) {
	const a = baseText.length === 0 ? [] : baseText.split(/\r?\n/);
	const b = currentText.length === 0 ? [] : currentText.split(/\r?\n/);
	if (a.length * b.length > 36e4) return {
		lines: [...a.map((text, idx) => ({
			type: "del",
			text,
			oldLine: idx + 1
		})), ...b.map((text, idx) => ({
			type: "add",
			text,
			newLine: idx + 1
		}))],
		addedLines: b.length,
		removedLines: a.length
	};
	const m = a.length;
	const n = b.length;
	const dp = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
	for (let i = m - 1; i >= 0; i -= 1) {
		const row = dp[i];
		const nextRow = dp[i + 1];
		for (let j = n - 1; j >= 0; j -= 1) if (a[i] === b[j]) row[j] = nextRow[j + 1] + 1;
		else {
			const down = nextRow[j];
			const right = row[j + 1];
			row[j] = down >= right ? down : right;
		}
	}
	const lines = [];
	let i = 0;
	let j = 0;
	let addedLines = 0;
	let removedLines = 0;
	while (i < m && j < n) if (a[i] === b[j]) {
		lines.push({
			type: "context",
			text: a[i],
			oldLine: i + 1,
			newLine: j + 1
		});
		i += 1;
		j += 1;
	} else if (dp[i + 1][j] >= dp[i][j + 1]) {
		lines.push({
			type: "del",
			text: a[i],
			oldLine: i + 1
		});
		removedLines += 1;
		i += 1;
	} else {
		lines.push({
			type: "add",
			text: b[j],
			newLine: j + 1
		});
		addedLines += 1;
		j += 1;
	}
	while (i < m) {
		lines.push({
			type: "del",
			text: a[i],
			oldLine: i + 1
		});
		removedLines += 1;
		i += 1;
	}
	while (j < n) {
		lines.push({
			type: "add",
			text: b[j],
			newLine: j + 1
		});
		addedLines += 1;
		j += 1;
	}
	return {
		lines,
		addedLines,
		removedLines
	};
}
/**
* Compute structural + line-level diff between `baseMermaid` (e.g. `HEAD`, or `null` for brand-new files)
* and `currentMermaid`, ignoring `%% @review` / `%% @reply` comments.
*/
function computeDiagramDiff(baseMermaid, currentMermaid, baseRef = "HEAD") {
	const currentBody = stripAnnotationLines(currentMermaid);
	if (baseMermaid === null) {
		const currentEntities = extractMermaidEntities(currentBody);
		return {
			fileStatus: "added",
			baseRef,
			nodes: Array.from(currentEntities.values()).map((entity) => ({
				id: entity.id,
				status: "added",
				afterLabel: entity.label
			})),
			removedNodes: [],
			...computeLineDiff("", currentBody)
		};
	}
	const baseBody = stripAnnotationLines(baseMermaid);
	if (baseBody === currentBody) return {
		fileStatus: "unchanged",
		baseRef,
		nodes: [],
		removedNodes: [],
		lines: [],
		addedLines: 0,
		removedLines: 0
	};
	const baseEntities = extractMermaidEntities(baseBody);
	const currentEntities = extractMermaidEntities(currentBody);
	const nodes = [];
	const removedNodes = [];
	for (const [id, cur] of currentEntities) {
		const prev = baseEntities.get(id);
		if (prev === void 0) nodes.push({
			id,
			status: "added",
			afterLabel: cur.label
		});
		else if (prev.signature !== cur.signature || prev.label !== cur.label) nodes.push({
			id,
			status: "modified",
			beforeLabel: prev.label,
			afterLabel: cur.label
		});
	}
	for (const [id, prev] of baseEntities) if (!currentEntities.has(id)) removedNodes.push({
		id,
		label: prev.label
	});
	return {
		fileStatus: "modified",
		baseRef,
		nodes,
		removedNodes,
		...computeLineDiff(baseBody, currentBody)
	};
}
//#endregion
//#region lib/types/types.js
/**
* Domain model for project architecture modeling (`.arch/`).
* Mirrors `.arch/arch-model/domain.mmd`.
* @module dsh-harness-arch-model-bundle/types
*/
const ARCH_DIR_NAME = ".arch";
var ArchPathError = class extends Error {
	code = "ARCH_PATH_INVALID";
	constructor(message) {
		super(message);
		this.name = "ArchPathError";
	}
};
var ArchNotFoundError = class extends Error {
	code = "ARCH_NOT_FOUND";
	constructor(message) {
		super(message);
		this.name = "ArchNotFoundError";
	}
};
var ArchAmbiguityError = class extends Error {
	code = "ARCH_AMBIGUOUS";
	candidates;
	constructor(message, candidates) {
		super(message);
		this.name = "ArchAmbiguityError";
		this.candidates = candidates;
	}
};
/**
* Infer logical diagram kind from its `.arch/`-relative filename.
* Directories carry structure; filename expresses the view slice.
*/
function inferDiagramKind(relativePath) {
	const base = relativePath.split("/").pop()?.toLowerCase() ?? "";
	const stem = base.endsWith(".mmd") ? base.slice(0, -4) : base;
	if (stem === "context" || stem === "overview" || stem.startsWith("context-") || stem.startsWith("overview-")) return "OVERVIEW";
	if (stem === "domain" || stem.startsWith("domain-")) return "DOMAIN";
	if (stem === "class" || stem.startsWith("class-")) return "CLASS";
	if (stem === "dto" || stem.startsWith("dto-") || stem === "schema" || stem.startsWith("schema-") || stem === "er" || stem.startsWith("er-") || stem === "data" || stem.startsWith("data-")) return "DATA";
	if (stem === "flow" || stem.startsWith("flow-")) return "FLOW";
	if (stem === "seq" || stem === "sequence" || stem.startsWith("seq-") || stem.startsWith("sequence-")) return "SEQUENCE";
	if (stem === "state" || stem.startsWith("state-")) return "STATE";
	return "OTHER";
}
//#endregion
//#region lib/types/store.js
/**
* Filesystem store for `.arch/` Mermaid diagrams with strict path containment,
* workspace auto-discovery, and live filesystem watching.
* Mirrors `ArchModelStore`, `ArchLocator` and `ArchLocation` in `.arch/arch-model/class.mmd` / `domain.mmd`.
* @module dsh-harness-arch-model-bundle/store
*/
/** Common heavy directories skipped while searching for nested `.arch/` roots. */
const DISCOVERY_IGNORED_DIRS = /* @__PURE__ */ new Set(["node_modules", ".git"]);
async function isDirectory(path) {
	try {
		return (await stat(path)).isDirectory();
	} catch {
		return false;
	}
}
/**
* Normalize and validate a caller-supplied path relative to `.arch/`.
* Rejects absolute paths, path traversal (`..`), NUL bytes, and non-`.mmd` files.
*/
function normalizeArchRelativePath(rawPath) {
	const trimmed = rawPath.trim();
	if (trimmed.length === 0) throw new ArchPathError("Diagram path must not be empty.");
	if (trimmed.includes("\0")) throw new ArchPathError("Diagram path must not contain NUL bytes.");
	let normalized = trimmed.replaceAll("\\", "/");
	if (normalized.startsWith("./")) normalized = normalized.slice(2);
	if (normalized === ".arch" || normalized.startsWith(`.arch/`)) normalized = normalized.slice(6);
	if (normalized.startsWith("/") || isAbsolute(trimmed) || /^[A-Za-z]:\//.test(normalized)) throw new ArchPathError(`Diagram path must be relative to ${ARCH_DIR_NAME}/: ${JSON.stringify(rawPath)}`);
	const segments = normalized.split("/").filter((s) => s.length > 0);
	if (segments.length === 0 || segments.some((s) => s === "." || s === "..")) throw new ArchPathError(`Diagram path escapes ${ARCH_DIR_NAME}/: ${JSON.stringify(rawPath)}`);
	const clean = posix.join(...segments);
	if (!clean.toLowerCase().endsWith(".mmd")) throw new ArchPathError(`Only .mmd diagram files under ${ARCH_DIR_NAME}/ can be read: ${JSON.stringify(rawPath)}`);
	return clean;
}
function isInsideRoot(rootPath, targetPath) {
	const rel = relative(rootPath, targetPath);
	return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}
function isMissingError(err) {
	const code = err instanceof Error && "code" in err ? err.code : void 0;
	return code === "ENOENT" || code === "ENOTDIR";
}
var FsArchLocator = class {
	async locate(workspaceRoot) {
		const root = resolve(workspaceRoot);
		const defaultRoot = join(root, ARCH_DIR_NAME);
		if (await isDirectory(defaultRoot)) return {
			state: "FOUND",
			archRoot: defaultRoot,
			candidates: [defaultRoot]
		};
		let frontier = [root];
		while (frontier.length > 0) {
			const candidates = [];
			const next = [];
			for (const dir of frontier) {
				let entries;
				try {
					entries = await readdir(dir, { withFileTypes: true });
				} catch {
					continue;
				}
				for (const entry of entries) {
					const abs = join(dir, entry.name);
					if (entry.name === ".arch") {
						if (await isDirectory(abs)) candidates.push(abs);
						continue;
					}
					if (!entry.isDirectory()) continue;
					if (DISCOVERY_IGNORED_DIRS.has(entry.name)) continue;
					next.push(abs);
				}
			}
			if (candidates.length > 0) {
				candidates.sort((a, b) => a.localeCompare(b));
				if (candidates.length === 1) return {
					state: "FOUND",
					archRoot: candidates[0],
					candidates
				};
				return {
					state: "AMBIGUOUS",
					archRoot: null,
					candidates
				};
			}
			frontier = next;
		}
		return {
			state: "ABSENT",
			archRoot: defaultRoot,
			candidates: []
		};
	}
};
var FsArchModelStore = class {
	debounceMs;
	constructor(options) {
		this.debounceMs = options?.debounceMs ?? 80;
	}
	async listFiles(rootDir) {
		const root = resolve(rootDir);
		let rootReal;
		try {
			if (!(await stat(root)).isDirectory()) return [];
			rootReal = await realpath(root);
		} catch (err) {
			if (isMissingError(err)) return [];
			throw err;
		}
		const files = [];
		const walk = async (dirAbs, relPrefix) => {
			let entries;
			try {
				entries = await readdir(dirAbs, { withFileTypes: true });
			} catch (err) {
				if (isMissingError(err)) return;
				throw err;
			}
			for (const entry of entries) {
				if (entry.name.startsWith(".")) continue;
				const childAbs = join(dirAbs, entry.name);
				const childRel = relPrefix === "" ? entry.name : `${relPrefix}/${entry.name}`;
				if (entry.isDirectory()) await walk(childAbs, childRel);
				else if (entry.isFile() && entry.name.toLowerCase().endsWith(".mmd")) files.push(childRel);
				else if (entry.isSymbolicLink()) try {
					const targetReal = await realpath(childAbs);
					if (!isInsideRoot(rootReal, targetReal)) continue;
					const targetInfo = await stat(targetReal);
					if (targetInfo.isDirectory()) await walk(childAbs, childRel);
					else if (targetInfo.isFile() && entry.name.toLowerCase().endsWith(".mmd")) files.push(childRel);
				} catch {}
			}
		};
		await walk(root, "");
		files.sort((a, b) => a.localeCompare(b));
		return files;
	}
	async resolveExistingFileRealPath(rootDir, relativePath) {
		const root = resolve(rootDir);
		const cleanRel = normalizeArchRelativePath(relativePath);
		const targetAbs = resolve(root, ...cleanRel.split("/"));
		if (!isInsideRoot(root, targetAbs)) throw new ArchPathError(`Diagram path escapes ${ARCH_DIR_NAME}/: ${JSON.stringify(relativePath)}`);
		let rootReal;
		try {
			rootReal = await realpath(root);
		} catch (err) {
			if (isMissingError(err)) throw new ArchNotFoundError(`Diagram not found (no ${ARCH_DIR_NAME}/ directory in workspace): ${cleanRel}`);
			throw err;
		}
		let targetReal;
		try {
			targetReal = await realpath(targetAbs);
		} catch (err) {
			if (isMissingError(err)) throw new ArchNotFoundError(`Diagram not found under ${ARCH_DIR_NAME}/: ${cleanRel}`);
			throw err;
		}
		if (!isInsideRoot(rootReal, targetReal)) throw new ArchPathError(`Diagram symlink target escapes ${ARCH_DIR_NAME}/: ${cleanRel}`);
		try {
			if (!(await stat(targetReal)).isFile()) throw new ArchNotFoundError(`Diagram path is not a file: ${cleanRel}`);
			return targetReal;
		} catch (err) {
			if (err instanceof ArchNotFoundError) throw err;
			if (isMissingError(err)) throw new ArchNotFoundError(`Diagram not found under ${ARCH_DIR_NAME}/: ${cleanRel}`);
			throw err;
		}
	}
	async read(rootDir, relativePath) {
		const targetReal = await this.resolveExistingFileRealPath(rootDir, relativePath);
		try {
			return await readFile(targetReal, "utf8");
		} catch (err) {
			if (isMissingError(err)) throw new ArchNotFoundError(`Diagram not found under ${ARCH_DIR_NAME}/: ${relativePath}`);
			throw err;
		}
	}
	async writeExisting(rootDir, relativePath, content) {
		const targetReal = await this.resolveExistingFileRealPath(rootDir, relativePath);
		await writeFile(targetReal, content, "utf8");
	}
	watch(workspaceRoot, onChange) {
		const root = resolve(workspaceRoot);
		let closed = false;
		let timer;
		let workspaceWatcher;
		const fallbackWatchers = /* @__PURE__ */ new Map();
		const retryTimers = /* @__PURE__ */ new Set();
		const retryDelayMs = Math.max(25, this.debounceMs);
		const scheduleEmit = () => {
			if (closed) return;
			if (timer !== void 0) clearTimeout(timer);
			timer = setTimeout(() => {
				timer = void 0;
				if (!closed) onChange();
			}, this.debounceMs);
		};
		const scheduleWatcherRetry = (retry) => {
			if (closed) return;
			const retryTimer = setTimeout(() => {
				retryTimers.delete(retryTimer);
				if (!closed) retry();
			}, retryDelayMs);
			retryTimers.add(retryTimer);
		};
		const isRelevantArchPath = (filename) => {
			if (filename === null || filename === void 0) return true;
			return String(filename).replaceAll("\\", "/").split("/").includes(ARCH_DIR_NAME);
		};
		const attachFallbackDir = (dir, retryOnFailure = false) => {
			if (closed || fallbackWatchers.has(dir) || !existsSync(dir)) return;
			try {
				const watcher = watch(dir, (_event, filename) => {
					const name = filename === null || filename === void 0 ? "" : String(filename);
					if (dir === root || name === ".arch" || isRelevantArchPath(filename)) scheduleEmit();
					if (name === ".arch") attachDiscoveredArchDirs();
				});
				watcher.on("error", () => {
					if (closed) return;
					if (fallbackWatchers.get(dir) === watcher) fallbackWatchers.delete(dir);
					try {
						watcher.close();
					} catch {}
					scheduleWatcherRetry(() => {
						if (closed || fallbackWatchers.has(dir) || !existsSync(dir)) return;
						if (dir === root) {
							attachFallbackDir(root, true);
							attachDiscoveredArchDirs();
						} else attachArchTree(dir, true);
					});
				});
				fallbackWatchers.set(dir, watcher);
			} catch {
				if (retryOnFailure && !closed && existsSync(dir)) scheduleWatcherRetry(() => {
					if (closed || fallbackWatchers.has(dir) || !existsSync(dir)) return;
					attachFallbackDir(dir, true);
				});
			}
		};
		const attachArchTree = (archRoot, retryOnFailure = false) => {
			const pending = [archRoot];
			while (pending.length > 0) {
				const dir = pending.pop();
				attachFallbackDir(dir, retryOnFailure);
				let entries;
				try {
					entries = readdirSync(dir, { withFileTypes: true });
				} catch {
					continue;
				}
				for (const entry of entries) if (entry.isDirectory() && !entry.name.startsWith(".")) pending.push(join(dir, entry.name));
			}
		};
		const attachDiscoveredArchDirs = () => {
			const pending = [root];
			while (pending.length > 0) {
				const dir = pending.pop();
				let entries;
				try {
					entries = readdirSync(dir, { withFileTypes: true });
				} catch {
					continue;
				}
				for (const entry of entries) {
					if (!entry.isDirectory()) continue;
					const abs = join(dir, entry.name);
					if (entry.name === ".arch") attachArchTree(abs);
					else if (!DISCOVERY_IGNORED_DIRS.has(entry.name)) pending.push(abs);
				}
			}
		};
		const attachWorkspaceWatcher = () => {
			if (closed || workspaceWatcher !== void 0 || !existsSync(root)) return;
			let rootTarget = root;
			try {
				rootTarget = realpathSync(root);
			} catch {}
			try {
				const watcher = watch(rootTarget, { recursive: true }, (_event, filename) => {
					if (isRelevantArchPath(filename)) scheduleEmit();
				});
				workspaceWatcher = watcher;
				watcher.on("error", () => {
					if (closed) return;
					if (workspaceWatcher === watcher) workspaceWatcher = void 0;
					try {
						watcher.close();
					} catch {}
					scheduleWatcherRetry(() => {
						if (closed || workspaceWatcher !== void 0) return;
						attachWorkspaceWatcher();
					});
				});
			} catch {
				attachFallbackDir(root);
				attachDiscoveredArchDirs();
			}
		};
		if (existsSync(root)) attachWorkspaceWatcher();
		return () => {
			closed = true;
			if (timer !== void 0) {
				clearTimeout(timer);
				timer = void 0;
			}
			for (const retryTimer of retryTimers) clearTimeout(retryTimer);
			retryTimers.clear();
			if (workspaceWatcher !== void 0) {
				try {
					workspaceWatcher.close();
				} catch {}
				workspaceWatcher = void 0;
			}
			for (const watcher of fallbackWatchers.values()) try {
				watcher.close();
			} catch {}
			fallbackWatchers.clear();
		};
	}
};
//#endregion
//#region lib/types/service.js
/**
* Core application service for project architecture modeling (`.arch/`).
* Mirrors `ArchModelService` and `ArchLocator` in `.arch/arch-model/class.mmd` & `.arch/arch-model/domain.mmd`.
* @module dsh-harness-arch-model-bundle/service
*/
/**
* Build a deterministic, directory-first sorted `TreeNode[]` hierarchy from a
* flat list of `.arch/`-relative POSIX `.mmd` paths.
*/
function buildArchTreeNodes(relativeFiles, openCounts, gitStatuses) {
	const root = {
		name: "",
		path: "",
		dirs: /* @__PURE__ */ new Map(),
		files: []
	};
	for (const relPath of relativeFiles) {
		const parts = relPath.split("/").filter(Boolean);
		if (parts.length === 0) continue;
		let cursor = root;
		for (let i = 0; i < parts.length - 1; i += 1) {
			const segment = parts[i];
			const nextPath = cursor.path === "" ? segment : `${cursor.path}/${segment}`;
			let child = cursor.dirs.get(segment);
			if (child === void 0) {
				child = {
					name: segment,
					path: nextPath,
					dirs: /* @__PURE__ */ new Map(),
					files: []
				};
				cursor.dirs.set(segment, child);
			}
			cursor = child;
		}
		const fileName = parts[parts.length - 1];
		const open = openCounts?.get(relPath) ?? 0;
		const gitStatus = gitStatuses?.get(relPath);
		cursor.files.push({
			name: fileName,
			path: relPath,
			type: "DIAGRAM",
			kind: inferDiagramKind(relPath),
			...open > 0 ? { openAnnotations: open } : {},
			...gitStatus !== void 0 ? { gitStatus } : {},
			children: []
		});
	}
	const freeze = (dir) => {
		const dirNodes = Array.from(dir.dirs.values()).sort((a, b) => a.name.localeCompare(b.name)).map((sub) => {
			const children = freeze(sub);
			const totalOpen = children.reduce((sum, item) => sum + (item.openAnnotations ?? 0), 0);
			const totalChanged = children.reduce((sum, item) => sum + (item.type === "DIR" ? item.changedCount ?? 0 : item.gitStatus !== void 0 ? 1 : 0), 0);
			return {
				name: sub.name,
				path: sub.path,
				type: "DIR",
				...totalOpen > 0 ? { openAnnotations: totalOpen } : {},
				...totalChanged > 0 ? { changedCount: totalChanged } : {},
				children
			};
		});
		const fileNodes = [...dir.files].sort((a, b) => a.name.localeCompare(b.name));
		return [...dirNodes, ...fileNodes];
	};
	return freeze(root);
}
function ambiguityError(location) {
	return new ArchAmbiguityError(`Multiple ${ARCH_DIR_NAME}/ directories found at the same shallowest depth: ${location.candidates.join(", ")}. Keep a single ${ARCH_DIR_NAME}/ in the workspace or remove the duplicates.`, location.candidates);
}
/**
* Shared modeling-root resolution for diagram reads, annotation writebacks and
* tree reads. Path syntax is validated before locating the root; ambiguity and
* missing roots are classified here once while tree reads keep their empty-tree
* outcome for an absent root.
*/
var DiagramRootResolver = class {
	locator;
	constructor(locator) {
		this.locator = locator;
	}
	async locate(workspaceRoot) {
		return await this.locator.locate(workspaceRoot);
	}
	async resolveTreeRoot(workspaceRoot) {
		const location = await this.locate(workspaceRoot);
		if (location.state === "AMBIGUOUS") throw ambiguityError(location);
		return {
			rootDir: location.archRoot ?? join(resolve(workspaceRoot), ".arch"),
			location
		};
	}
	async resolveExisting(workspaceRoot, relativePath) {
		const cleanPath = normalizeArchRelativePath(relativePath);
		const location = await this.locate(workspaceRoot);
		if (location.state === "AMBIGUOUS") throw ambiguityError(location);
		if (location.state === "ABSENT" || location.archRoot === null) throw new ArchNotFoundError(`Diagram not found (no ${ARCH_DIR_NAME}/ directory in workspace): ${cleanPath}`);
		return {
			archRoot: location.archRoot,
			cleanPath
		};
	}
};
function applyAnnotationLedgerMutation(current, mutation) {
	switch (mutation.operation) {
		case "add": {
			const { mermaid } = appendAnnotationToMermaid(current, mutation.input);
			return {
				mermaid,
				changed: mermaid !== current
			};
		}
		case "reply": {
			const { mermaid, found } = appendReplyToMermaid(current, mutation.annotationId, mutation.input);
			return {
				mermaid,
				changed: found && mermaid !== current
			};
		}
		case "set-status": {
			const { mermaid, found } = setAnnotationStatusInMermaid(current, mutation.annotationId, mutation.status);
			return {
				mermaid,
				changed: found && mermaid !== current
			};
		}
		case "delete": {
			const { mermaid, found } = deleteAnnotationFromMermaid(current, mutation.annotationId);
			return {
				mermaid,
				changed: found && mermaid !== current
			};
		}
		case "clear-resolved": {
			const { mermaid, removedCount } = clearResolvedAnnotationsFromMermaid(current);
			return {
				mermaid,
				changed: removedCount > 0 && mermaid !== current
			};
		}
	}
}
/**
* Unified annotation writeback pipeline shared by all five annotation
* operations. It resolves the existing diagram root once, reads the current
* diagram, applies the ledger diff for the operation, overwrites the existing
* file only when the content changed, and builds the latest diagram result.
*/
var AnnotationMutationPipeline = class {
	store;
	rootResolver;
	buildDiagram;
	constructor(store, rootResolver, buildDiagram) {
		this.store = store;
		this.rootResolver = rootResolver;
		this.buildDiagram = buildDiagram;
	}
	async apply(workspaceRoot, relativePath, mutation) {
		const { archRoot, cleanPath } = await this.rootResolver.resolveExisting(workspaceRoot, relativePath);
		const { mermaid, changed } = applyAnnotationLedgerMutation(await this.store.read(archRoot, cleanPath), mutation);
		if (changed) await this.store.writeExisting(archRoot, cleanPath, mermaid);
		return await this.buildDiagram(archRoot, cleanPath, mermaid);
	}
};
var ArchModelService = class extends Service {
	store;
	locator;
	rootResolver;
	annotationPipeline;
	watchers = /* @__PURE__ */ new Map();
	constructor(ctx, options) {
		super(ctx, "archModel");
		this.store = (options?.storeFactory ?? (() => new FsArchModelStore()))();
		this.locator = (options?.locatorFactory ?? (() => new FsArchLocator()))();
		this.rootResolver = new DiagramRootResolver(this.locator);
		this.annotationPipeline = new AnnotationMutationPipeline(this.store, this.rootResolver, (archRoot, cleanPath, mermaid) => this.buildDiagramWithDiff(archRoot, cleanPath, mermaid));
	}
	[Service.init]() {
		this.ctx.effect(() => () => {
			for (const entry of this.watchers.values()) entry.stopWatch();
			this.watchers.clear();
		});
	}
	/**
	* Read the full `.arch/` directory tree for a workspace, using its auto-discovered target root.
	* When no `.arch/` exists yet, returns an empty tree rooted at the workspace-root `.arch/`.
	*/
	async getTree(workspaceRoot) {
		const { rootDir, location } = await this.rootResolver.resolveTreeRoot(workspaceRoot);
		if (location.state === "ABSENT") return {
			rootDir,
			nodes: []
		};
		const [files, gitCtx] = await Promise.all([this.store.listFiles(rootDir), resolveArchGitContext(rootDir)]);
		const rawGitStatuses = gitCtx.available ? await listRawGitChangedDiagrams(gitCtx) : /* @__PURE__ */ new Map();
		const openCounts = /* @__PURE__ */ new Map();
		const verifiedGitStatuses = /* @__PURE__ */ new Map();
		await Promise.all(files.map(async (relPath) => {
			try {
				const content = await this.store.read(rootDir, relPath);
				const count = countOpenAnnotations(content);
				if (count > 0) openCounts.set(relPath, count);
				const rawStatus = rawGitStatuses.get(relPath);
				if (rawStatus === "added") verifiedGitStatuses.set(relPath, "added");
				else if (rawStatus === "modified") {
					const headContent = await readHeadDiagram(gitCtx, relPath);
					if (headContent === null) verifiedGitStatuses.set(relPath, "added");
					else if (stripAnnotationLines(headContent) !== stripAnnotationLines(content)) verifiedGitStatuses.set(relPath, "modified");
				}
			} catch {}
		}));
		const changedCount = verifiedGitStatuses.size;
		return {
			rootDir,
			nodes: buildArchTreeNodes(files, openCounts, verifiedGitStatuses),
			...gitCtx.available ? { gitAvailable: true } : {},
			...changedCount > 0 ? { changedCount } : {}
		};
	}
	async buildDiagramWithDiff(archRoot, cleanPath, mermaid) {
		let diff;
		const gitCtx = await resolveArchGitContext(archRoot);
		if (gitCtx.available) {
			const rawStatus = (await listRawGitChangedDiagrams(gitCtx)).get(cleanPath);
			if (rawStatus !== void 0) {
				const computed = computeDiagramDiff(rawStatus === "added" ? null : await readHeadDiagram(gitCtx, cleanPath), mermaid, "HEAD");
				if (computed.fileStatus !== "unchanged") diff = computed;
			}
		}
		return {
			path: cleanPath,
			kind: inferDiagramKind(cleanPath),
			mermaid,
			annotations: parseAnnotations(mermaid),
			...diff !== void 0 ? { diff } : {}
		};
	}
	/**
	* Read one `.mmd` diagram under the auto-discovered `.arch/` with strict containment checks.
	*/
	async readDiagram(workspaceRoot, relativePath) {
		const { archRoot, cleanPath } = await this.rootResolver.resolveExisting(workspaceRoot, relativePath);
		const mermaid = await this.store.read(archRoot, cleanPath);
		return await this.buildDiagramWithDiff(archRoot, cleanPath, mermaid);
	}
	/** Append one `%% @review` annotation line to an existing `.mmd` diagram without altering diagram body. */
	async addAnnotation(workspaceRoot, relativePath, input) {
		return await this.annotationPipeline.apply(workspaceRoot, relativePath, {
			operation: "add",
			input
		});
	}
	/** Append a threaded `%% @reply` line under an existing `%% @review` annotation. */
	async replyAnnotation(workspaceRoot, relativePath, annotationId, input) {
		return await this.annotationPipeline.apply(workspaceRoot, relativePath, {
			operation: "reply",
			annotationId,
			input
		});
	}
	/** Update `status` (`open` | `resolved`) on a single `%% @review` line in-place. */
	async setAnnotationStatus(workspaceRoot, relativePath, annotationId, status) {
		return await this.annotationPipeline.apply(workspaceRoot, relativePath, {
			operation: "set-status",
			annotationId,
			status
		});
	}
	/** Delete one `%% @review` annotation line (and all its replies) from an existing `.mmd` diagram. */
	async deleteAnnotation(workspaceRoot, relativePath, annotationId) {
		return await this.annotationPipeline.apply(workspaceRoot, relativePath, {
			operation: "delete",
			annotationId
		});
	}
	/** Remove all `status=resolved` `%% @review` lines (and their replies) from an existing `.mmd` diagram. */
	async clearResolvedAnnotations(workspaceRoot, relativePath) {
		return await this.annotationPipeline.apply(workspaceRoot, relativePath, { operation: "clear-resolved" });
	}
	/**
	* Subscribe to real-time `.arch/` filesystem changes for a workspace.
	* Multiple subscribers on the same workspace share a single underlying watcher.
	*/
	subscribe(workspaceRoot, listener) {
		const key = resolve(workspaceRoot);
		let entry = this.watchers.get(key);
		if (entry === void 0) {
			const listeners = /* @__PURE__ */ new Set();
			const notify = (location) => {
				const event = {
					rootDir: location.archRoot ?? join(key, ".arch"),
					reason: "changed",
					timestamp: Date.now()
				};
				for (const cb of [...listeners]) try {
					cb(event);
				} catch {}
			};
			entry = {
				listeners,
				stopWatch: this.store.watch(key, () => {
					this.locator.locate(key).then((location) => notify(location)).catch(() => notify({
						state: "ABSENT",
						archRoot: join(key, ARCH_DIR_NAME),
						candidates: []
					}));
				})
			};
			this.watchers.set(key, entry);
		}
		entry.listeners.add(listener);
		let active = true;
		return () => {
			if (!active) return;
			active = false;
			const current = this.watchers.get(key);
			if (current === void 0) return;
			current.listeners.delete(listener);
			if (current.listeners.size === 0) {
				current.stopWatch();
				this.watchers.delete(key);
			}
		};
	}
};
/**
* Resolve the workspace root directory for a live or persisted DSH Session,
* matching official `workspaceFiles` resolution order.
*/
async function resolveSessionWorkspaceRoot(ctx, sessionId, signal) {
	const sid = sessionId;
	const live = ctx.get("sessions")?.get(sid);
	if (live !== void 0) {
		const wd = ctx.get("workingDirectory");
		if (wd !== void 0) return wd.get(live);
		const sandbox = ctx.get("sandboxPolicy");
		if (sandbox !== void 0) return sandbox.resolve({ session: live }).workspaceRoot;
		return live.header.cwd;
	}
	const stored = await ctx.get("sessionPersistence")?.stat(sid, signal === void 0 ? void 0 : { signal });
	if (stored !== void 0) {
		const cached = ctx.get("sessionProjections")?.getProjectionsFromCache(stored.header, ["workingDirectory"])?.values.workingDirectory;
		if (typeof cached === "string" && cached.length > 0) return cached;
		if (typeof stored.header.cwd === "string" && stored.header.cwd.length > 0) return stored.header.cwd;
	}
	return ctx.get("sandboxPolicy")?.workspaceRoot ?? ctx.get("workingDirectory")?.defaultDirectory;
}
//#endregion
//#region lib/types/index.js
/**
* Host entry for `dsh-harness-arch-model-bundle`: mounts `ctx.archModel`.
* @module dsh-harness-arch-model-bundle
*/
const name = "arch-model";
function apply(ctx) {
	ctx.plugin(ArchModelService);
}
//#endregion
export { ARCH_DIR_NAME, AnnotationMutationPipeline, ArchAmbiguityError, ArchModelService, ArchNotFoundError, ArchPathError, DiagramRootResolver, FsArchLocator, FsArchModelStore, appendAnnotationToMermaid, appendReplyToMermaid, apply, buildArchTreeNodes, clearResolvedAnnotationsFromMermaid, computeDiagramDiff, computeLineDiff, countOpenAnnotations, deleteAnnotationFromMermaid, extractMermaidEntities, formatAnnotationLine, formatReplyLine, inferDiagramKind, isAnnotationCommentLine, listRawGitChangedDiagrams, name, normalizeArchRelativePath, parseAnnotationLine, parseAnnotations, parseReplyLine, readHeadDiagram, resolveArchGitContext, resolveSessionWorkspaceRoot, setAnnotationStatusInMermaid, stripAnnotationLines };
