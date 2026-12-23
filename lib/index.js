import { Service } from "@deepseek-ai/cordis";
import { createHash } from "node:crypto";
import { lstat, mkdir, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, posix, relative, resolve, sep } from "node:path";
import yaml from "js-yaml";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { existsSync, readdirSync, realpathSync, watch } from "node:fs";
import { z } from "zod";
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
		case "accidental":
		case "bloat":
		case "overdesign":
		case "over-abstraction":
		case "shallow":
		case "wrapper":
		case "shuffling":
		case "complexity-shift": return "accidental";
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
const EVOLVE_DIR_NAME = ".evolve";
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
var ArchNoWorkspaceError = class extends Error {
	code = "ARCH_NO_WORKSPACE";
	constructor(message = "Unable to resolve workspace root for this session.") {
		super(message);
		this.name = "ArchNoWorkspaceError";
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
async function isRealDirectory$1(path) {
	try {
		const info = await lstat(path);
		return !info.isSymbolicLink() && info.isDirectory();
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
function isInsideRoot$1(rootPath, targetPath) {
	const rel = relative(rootPath, targetPath);
	return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}
function isMissingError$1(err) {
	const code = err instanceof Error && "code" in err ? err.code : void 0;
	return code === "ENOENT" || code === "ENOTDIR";
}
var FsArchLocator = class {
	async locate(workspaceRoot) {
		const root = resolve(workspaceRoot);
		const defaultRoot = join(root, ARCH_DIR_NAME);
		if (await isRealDirectory$1(defaultRoot)) return {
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
						if (await isRealDirectory$1(abs)) candidates.push(abs);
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
		try {
			const info = await lstat(root);
			if (info.isSymbolicLink() || !info.isDirectory()) return [];
		} catch (err) {
			if (isMissingError$1(err)) return [];
			throw err;
		}
		const files = [];
		const walk = async (dirAbs, relPrefix) => {
			let entries;
			try {
				entries = await readdir(dirAbs, { withFileTypes: true });
			} catch (err) {
				if (isMissingError$1(err)) return;
				throw err;
			}
			for (const entry of entries) {
				if (entry.name.startsWith(".")) continue;
				if (entry.isSymbolicLink()) continue;
				const childAbs = join(dirAbs, entry.name);
				const childRel = relPrefix === "" ? entry.name : `${relPrefix}/${entry.name}`;
				if (entry.isDirectory()) await walk(childAbs, childRel);
				else if (entry.isFile() && entry.name.toLowerCase().endsWith(".mmd")) files.push(childRel);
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
		if (!isInsideRoot$1(root, targetAbs)) throw new ArchPathError(`Diagram path escapes ${ARCH_DIR_NAME}/: ${JSON.stringify(relativePath)}`);
		try {
			const rootInfo = await lstat(root);
			if (rootInfo.isSymbolicLink() || !rootInfo.isDirectory()) throw new ArchNotFoundError(`Diagram not found (no ${ARCH_DIR_NAME}/ directory in workspace): ${cleanRel}`);
		} catch (err) {
			if (err instanceof ArchNotFoundError) throw err;
			if (isMissingError$1(err)) throw new ArchNotFoundError(`Diagram not found (no ${ARCH_DIR_NAME}/ directory in workspace): ${cleanRel}`);
			throw err;
		}
		const segments = cleanRel.split("/");
		let cursor = root;
		let finalInfo;
		for (let i = 0; i < segments.length; i += 1) {
			cursor = join(cursor, segments[i]);
			let info;
			try {
				info = await lstat(cursor);
			} catch (err) {
				if (isMissingError$1(err)) throw new ArchNotFoundError(`Diagram not found under ${ARCH_DIR_NAME}/: ${cleanRel}`);
				throw err;
			}
			if (info.isSymbolicLink()) throw new ArchNotFoundError(`Diagram path contains a symbolic link and is skipped: ${cleanRel}`);
			if (i < segments.length - 1 && !info.isDirectory()) throw new ArchNotFoundError(`Diagram path is not a file: ${cleanRel}`);
			finalInfo = info;
		}
		if (finalInfo === void 0 || !finalInfo.isFile()) throw new ArchNotFoundError(`Diagram path is not a file: ${cleanRel}`);
		return targetAbs;
	}
	async read(rootDir, relativePath) {
		const targetReal = await this.resolveExistingFileRealPath(rootDir, relativePath);
		try {
			return await readFile(targetReal, "utf8");
		} catch (err) {
			if (isMissingError$1(err)) throw new ArchNotFoundError(`Diagram not found under ${ARCH_DIR_NAME}/: ${relativePath}`);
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
		let workspaceGeneration = 0;
		let fallbackGeneration = 0;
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
			const generation = ++fallbackGeneration;
			try {
				let watcher;
				watcher = watch(dir, (event, filename) => {
					const current = fallbackWatchers.get(dir);
					if (closed || watcher === void 0 || current === void 0 || current.watcher !== watcher || current.generation !== generation) return;
					const normalized = filename === null || filename === void 0 ? null : String(filename).replaceAll("\\", "/");
					if (dir === root) {
						if (normalized === null || normalized.split("/").includes(".arch")) scheduleEmit();
						if (normalized === ".arch" || normalized !== null && normalized.split("/").includes(".arch")) attachDiscoveredArchDirs();
						return;
					}
					scheduleEmit();
					if (event === "rename") attachArchTree(dir);
				});
				watcher.on("error", () => {
					if (closed) return;
					const current = fallbackWatchers.get(dir);
					if (watcher === void 0 || current === void 0 || current.watcher !== watcher || current.generation !== generation) return;
					fallbackWatchers.delete(dir);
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
				fallbackWatchers.set(dir, {
					watcher,
					generation
				});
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
				for (const entry of entries) if (entry.isDirectory() && (!entry.name.startsWith(".") || entry.name === ".evolve")) pending.push(join(dir, entry.name));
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
			const generation = ++workspaceGeneration;
			try {
				let watcher;
				watcher = watch(rootTarget, { recursive: true }, (_event, filename) => {
					if (closed || watcher === void 0 || workspaceGeneration !== generation || workspaceWatcher !== watcher) return;
					if (isRelevantArchPath(filename)) scheduleEmit();
				});
				workspaceWatcher = watcher;
				watcher.on("error", () => {
					if (closed) return;
					if (watcher === void 0 || workspaceGeneration !== generation || workspaceWatcher !== watcher) return;
					workspaceWatcher = void 0;
					workspaceGeneration += 1;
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
			for (const entry of fallbackWatchers.values()) try {
				entry.watcher.close();
			} catch {}
			fallbackWatchers.clear();
		};
	}
};
//#endregion
//#region lib/types/proposal-overlay.js
/**
* Proposal sandbox and sparse overlay deep module.
*
* Owns candidate lookup/validation, sparse overlay reads, copy-on-write
* writes, deleted-diagram bookkeeping, single-contract proposal metadata and
* sandbox cleanup. Callers see effective diagrams/tree state and summaries;
* sandbox paths and sparse bookkeeping stay private.
*
* @module dsh-harness-arch-model-bundle/proposal-overlay
*/
const PROPOSAL_META_FILE = "proposal.yml";
const LIFECYCLE_RECORD_FILE = ".lifecycle.json";
const PROPOSAL_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const STRATEGIES = [
	"localize",
	"model-shift",
	"refine-and-shift"
];
const VERDICTS = [
	"pending",
	"keep",
	"cut",
	"discuss"
];
const STATUSES = ["draft", "approved"];
var ProposalMetadataError = class extends Error {
	code = "ARCH_PROPOSAL_METADATA_INVALID";
	constructor(message) {
		super(message);
		this.name = "ProposalMetadataError";
	}
};
function isMissingError(err) {
	const code = err instanceof Error && "code" in err ? err.code : void 0;
	return code === "ENOENT" || code === "ENOTDIR";
}
function isInsideRoot(rootPath, targetPath) {
	const rel = relative(rootPath, targetPath);
	return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}
function isPlainObject(raw) {
	return typeof raw === "object" && raw !== null && !Array.isArray(raw);
}
function hashDiagramBody(content) {
	return createHash("sha256").update(stripAnnotationLines(content)).digest("hex");
}
function countAddedNodes(diff) {
	return diff.nodes.filter((node) => node.status === "added").length;
}
/** Validate and normalize a proposal directory identifier under `.arch/.evolve/`. */
function normalizeProposalId(raw) {
	const clean = raw.trim();
	if (!PROPOSAL_ID_RE.test(clean) || clean === "." || clean === "..") throw new ArchPathError(`Invalid evolution proposal id: ${JSON.stringify(raw)}`);
	return clean;
}
function defaultMetadata(id) {
	return {
		title: id,
		status: "draft",
		strategy: "model-shift",
		scope: [],
		summary: "",
		complexity: {
			eliminatedAccidental: [],
			localizedEssential: [],
			newAbstractions: []
		},
		edgeDecisions: [],
		deletedDiagrams: []
	};
}
function metadataFailure(field, expected) {
	return new ProposalMetadataError(`Proposal metadata field "${field}" ${expected}.`);
}
function readOptionalString(raw, field, fallback = "") {
	if (raw === void 0 || raw === null) return fallback;
	if (typeof raw !== "string") throw metadataFailure(field, "must be a string");
	return raw.trim();
}
function readStrictStringList(raw, field) {
	if (raw === void 0 || raw === null) return [];
	if (!Array.isArray(raw)) throw metadataFailure(field, "must be a list of strings");
	return raw.map((item, index) => {
		if (typeof item !== "string") throw metadataFailure(`${field}[${index}]`, "must be a string");
		const value = item.trim();
		if (value.length === 0) throw metadataFailure(`${field}[${index}]`, "must not be empty");
		return value;
	});
}
function readOptionalEnum(raw, field, allowed, fallback) {
	if (raw === void 0 || raw === null) return fallback;
	if (typeof raw !== "string" || !allowed.includes(raw)) throw metadataFailure(field, `must be one of ${allowed.join(" | ")}`);
	return raw;
}
function parseEdgeDecisions(raw) {
	if (raw === void 0 || raw === null) return [];
	if (!Array.isArray(raw)) throw metadataFailure("edgeDecisions", "must be a list");
	const decisions = [];
	const seenIds = /* @__PURE__ */ new Set();
	raw.forEach((item, index) => {
		const prefix = `edgeDecisions[${index}]`;
		if (!isPlainObject(item)) throw metadataFailure(prefix, "must be an object");
		const idRaw = item.id;
		if (typeof idRaw !== "string" || idRaw.trim().length === 0) throw metadataFailure(`${prefix}.id`, "must be a non-empty string");
		const id = idRaw.trim();
		if (seenIds.has(id)) throw metadataFailure(`${prefix}.id`, `duplicates edge decision "${id}"`);
		seenIds.add(id);
		const diagramRaw = item.diagram;
		if (typeof diagramRaw !== "string" || diagramRaw.trim().length === 0) throw metadataFailure(`${prefix}.diagram`, "must be a non-empty .mmd path");
		const diagram = normalizeArchRelativePath(diagramRaw);
		if (!Array.isArray(item.targets)) throw metadataFailure(`${prefix}.targets`, "must be a list of strings");
		const targets = item.targets.map((target, targetIndex) => {
			if (typeof target !== "string") throw metadataFailure(`${prefix}.targets[${targetIndex}]`, "must be a string");
			const value = target.trim();
			if (value.length === 0) throw metadataFailure(`${prefix}.targets[${targetIndex}]`, "must not be empty");
			return value;
		});
		const ruleRaw = item.rule;
		const costRaw = item.cost;
		if (typeof ruleRaw !== "string" || ruleRaw.trim().length === 0) throw metadataFailure(`${prefix}.rule`, "must be a non-empty string");
		if (typeof costRaw !== "string" || costRaw.trim().length === 0) throw metadataFailure(`${prefix}.cost`, "must be a non-empty string");
		decisions.push({
			id,
			diagram,
			targets,
			rule: ruleRaw.trim(),
			cost: costRaw.trim(),
			verdict: readOptionalEnum(item.verdict, `${prefix}.verdict`, VERDICTS, "pending")
		});
	});
	return decisions;
}
function parseDeletedDiagrams(raw) {
	const values = readStrictStringList(raw, "deletedDiagrams");
	const out = [];
	const seen = /* @__PURE__ */ new Set();
	for (const value of values) {
		const clean = normalizeArchRelativePath(value);
		if (!seen.has(clean)) {
			seen.add(clean);
			out.push(clean);
		}
	}
	return out;
}
function parseProposalMetadata(id, raw) {
	if (raw === void 0 || raw === null) return defaultMetadata(id);
	if (!isPlainObject(raw)) throw new ProposalMetadataError("Proposal metadata must be a YAML mapping of contract fields.");
	const titleRaw = raw.title;
	let title;
	if (titleRaw === void 0 || titleRaw === null) title = id;
	else if (typeof titleRaw === "string" && titleRaw.trim().length > 0) title = titleRaw.trim();
	else throw metadataFailure("title", "must be a non-empty string");
	const complexityRaw = raw.complexity;
	if (complexityRaw !== void 0 && complexityRaw !== null && !isPlainObject(complexityRaw)) throw metadataFailure("complexity", "must be an object");
	const complexityObj = isPlainObject(complexityRaw) ? complexityRaw : {};
	return {
		title,
		status: readOptionalEnum(raw.status, "status", STATUSES, "draft"),
		strategy: readOptionalEnum(raw.strategy, "strategy", STRATEGIES, "model-shift"),
		scope: readStrictStringList(raw.scope, "scope"),
		summary: readOptionalString(raw.summary, "summary"),
		complexity: {
			eliminatedAccidental: readStrictStringList(complexityObj.eliminatedAccidental, "complexity.eliminatedAccidental"),
			localizedEssential: readStrictStringList(complexityObj.localizedEssential, "complexity.localizedEssential"),
			newAbstractions: readStrictStringList(complexityObj.newAbstractions, "complexity.newAbstractions")
		},
		edgeDecisions: parseEdgeDecisions(raw.edgeDecisions),
		deletedDiagrams: parseDeletedDiagrams(raw.deletedDiagrams)
	};
}
function resolveEvolveRoot(archRoot) {
	return join(resolve(archRoot), EVOLVE_DIR_NAME);
}
async function isRealDirectory(path) {
	try {
		const info = await lstat(path);
		return !info.isSymbolicLink() && info.isDirectory();
	} catch (err) {
		if (isMissingError(err)) return false;
		throw err;
	}
}
async function resolveExistingProposalDir(archRoot, rawProposalId) {
	const id = normalizeProposalId(rawProposalId);
	const evolveRoot = resolveEvolveRoot(archRoot);
	const dir = resolve(evolveRoot, id);
	if (!isInsideRoot(evolveRoot, dir)) throw new ArchPathError(`Evolution proposal escapes ${EVOLVE_DIR_NAME}/: ${id}`);
	if (!await isRealDirectory(archRoot) || !await isRealDirectory(evolveRoot)) throw new ArchNotFoundError(`Evolution proposal not found: ${id}`);
	try {
		const info = await lstat(dir);
		if (info.isSymbolicLink() || !info.isDirectory()) throw new ArchNotFoundError(`Evolution proposal not found: ${id}`);
		const [evolveReal, dirReal] = await Promise.all([realpath(evolveRoot), realpath(dir)]);
		if (!isInsideRoot(evolveReal, dirReal)) throw new ArchPathError(`Evolution proposal symlink escapes ${EVOLVE_DIR_NAME}/: ${id}`);
		return {
			id,
			dir: dirReal
		};
	} catch (err) {
		if (err instanceof ArchNotFoundError || err instanceof ArchPathError) throw err;
		if (isMissingError(err)) throw new ArchNotFoundError(`Evolution proposal not found: ${id}`);
		throw err;
	}
}
async function readMetadataFromDir(proposalDir, id) {
	let raw;
	try {
		raw = await readFile(join(proposalDir, PROPOSAL_META_FILE), "utf8");
	} catch (err) {
		if (isMissingError(err)) return defaultMetadata(id);
		throw err;
	}
	let loaded;
	try {
		loaded = yaml.load(raw);
	} catch {
		throw new ProposalMetadataError(`Invalid proposal metadata YAML in "${id}".`);
	}
	return parseProposalMetadata(id, loaded);
}
async function writeMetadata(proposalDir, meta, overrides = {}) {
	const edgeDecisions = overrides.edgeDecisions ?? meta.edgeDecisions;
	const nextObj = {
		title: meta.title,
		status: overrides.status ?? meta.status,
		strategy: meta.strategy,
		scope: [...meta.scope],
		summary: meta.summary,
		complexity: {
			eliminatedAccidental: [...meta.complexity.eliminatedAccidental],
			localizedEssential: [...meta.complexity.localizedEssential],
			newAbstractions: [...meta.complexity.newAbstractions]
		},
		edgeDecisions: edgeDecisions.map((decision) => ({
			id: decision.id,
			diagram: decision.diagram,
			targets: [...decision.targets],
			rule: decision.rule,
			cost: decision.cost,
			verdict: decision.verdict
		})),
		deletedDiagrams: [...meta.deletedDiagrams]
	};
	await writeFile(join(proposalDir, PROPOSAL_META_FILE), yaml.dump(nextObj, {
		lineWidth: 120,
		noRefs: true
	}), "utf8");
}
var FormalReadFailure = class extends Error {
	reason;
	constructor(reason) {
		super(reason instanceof Error ? reason.message : String(reason));
		this.reason = reason;
		this.name = "FormalReadFailure";
	}
};
async function ensureSandboxTarget(dir, cleanPath) {
	const targetAbs = resolve(dir, ...cleanPath.split("/"));
	if (!isInsideRoot(dir, targetAbs)) throw new ArchPathError(`Proposal diagram path escapes sandbox: ${cleanPath}`);
	const dirReal = await realpath(dir);
	let cursor = dir;
	const segments = cleanPath.split("/");
	for (let index = 0; index < segments.length; index += 1) {
		cursor = join(cursor, segments[index]);
		try {
			const info = await lstat(cursor);
			if (info.isSymbolicLink()) throw new ArchPathError(`Proposal diagram path must not contain symlinks: ${cleanPath}`);
			if (!isInsideRoot(dirReal, await realpath(cursor))) throw new ArchPathError(`Proposal diagram path escapes sandbox: ${cleanPath}`);
			if (index < segments.length - 1 && !info.isDirectory()) throw new ArchPathError(`Proposal diagram parent is not a directory: ${cleanPath}`);
		} catch (err) {
			if (isMissingError(err)) break;
			throw err;
		}
	}
	return targetAbs;
}
/**
* Candidate sandbox & sparse overlay deep module.
*/
var ProposalOverlay = class {
	store;
	reviewCount;
	constructor(store, reviewCount) {
		this.store = store;
		this.reviewCount = reviewCount;
	}
	/** Resolve the workspace root for a candidate lifecycle target. */
	async resolveWorkspaceRoot(target, signal) {
		return await this.store.resolveWorkspaceRoot(target, signal);
	}
	/** Resolve the modeling root for a candidate lifecycle target. */
	async resolveTreeRoot(workspaceRoot) {
		return await this.store.resolveTreeRoot(workspaceRoot);
	}
	/** Enumerate formal diagram files for candidate convergence checks. */
	async listFiles(rootDir) {
		return await this.store.listFiles(rootDir);
	}
	async readMetadata(archRoot, rawProposalId) {
		const { id, dir } = await resolveExistingProposalDir(archRoot, rawProposalId);
		return await readMetadataFromDir(dir, id);
	}
	async readLifecycleRecord(archRoot, rawProposalId) {
		const { dir } = await resolveExistingProposalDir(archRoot, rawProposalId);
		let raw;
		try {
			raw = await readFile(join(dir, LIFECYCLE_RECORD_FILE), "utf8");
		} catch (err) {
			if (isMissingError(err)) return void 0;
			throw err;
		}
		let parsed;
		try {
			parsed = JSON.parse(raw);
		} catch {
			return;
		}
		if (!isPlainObject(parsed)) return void 0;
		const phase = parsed.phase;
		if (phase !== "approved" && phase !== "converging") return void 0;
		const approvedFingerprint = typeof parsed.approvedFingerprint === "string" ? parsed.approvedFingerprint : void 0;
		return {
			phase,
			...approvedFingerprint !== void 0 ? { approvedFingerprint } : {}
		};
	}
	async writeLifecycleRecord(archRoot, rawProposalId, record) {
		const { dir } = await resolveExistingProposalDir(archRoot, rawProposalId);
		await writeFile(join(dir, LIFECYCLE_RECORD_FILE), JSON.stringify({
			phase: record.phase,
			...record.approvedFingerprint !== void 0 ? { approvedFingerprint: record.approvedFingerprint } : {}
		}), "utf8");
	}
	async listProposals(archRoot, baseFiles) {
		const evolveRoot = resolveEvolveRoot(archRoot);
		if (!await isRealDirectory(archRoot) || !await isRealDirectory(evolveRoot)) return [];
		let entries;
		try {
			entries = await readdir(evolveRoot, { withFileTypes: true });
		} catch (err) {
			if (isMissingError(err)) return [];
			throw err;
		}
		const candidateIds = entries.filter((entry) => entry.isDirectory() && !entry.name.startsWith(".") && PROPOSAL_ID_RE.test(entry.name)).map((entry) => entry.name).sort((a, b) => a.localeCompare(b));
		const summaries = [];
		for (const id of candidateIds) try {
			const snapshot = await this.computeSnapshot(archRoot, id, baseFiles);
			summaries.push(snapshot.summary);
		} catch (err) {
			if (err instanceof ArchNotFoundError) continue;
			if (err instanceof FormalReadFailure) throw err.reason;
			if (err instanceof ProposalMetadataError || err instanceof ArchPathError) throw err;
			continue;
		}
		return summaries;
	}
	async inspectSummary(archRoot, rawProposalId, baseFiles) {
		const effectiveBase = baseFiles ?? await this.store.listFiles(archRoot);
		try {
			return (await this.computeSnapshot(archRoot, rawProposalId, effectiveBase)).summary;
		} catch (err) {
			if (err instanceof FormalReadFailure) throw err.reason;
			throw err;
		}
	}
	async inspectConvergence(archRoot, rawProposalId, baseFiles) {
		const effectiveBase = baseFiles ?? await this.store.listFiles(archRoot);
		try {
			const snapshot = await this.computeSnapshot(archRoot, rawProposalId, effectiveBase);
			return {
				summary: snapshot.summary,
				fingerprint: snapshot.fingerprint
			};
		} catch (err) {
			if (err instanceof FormalReadFailure) throw err.reason;
			throw err;
		}
	}
	async readTreeState(archRoot, rawProposalId, baseFiles) {
		let resolved;
		try {
			resolved = await resolveExistingProposalDir(archRoot, rawProposalId);
		} catch (err) {
			if (err instanceof ArchPathError || err instanceof ArchNotFoundError) return {
				selected: "formal",
				candidateInvalid: true
			};
			return {
				selected: "formal",
				candidateCleared: true
			};
		}
		let meta;
		try {
			meta = await readMetadataFromDir(resolved.dir, resolved.id);
		} catch (err) {
			if (err instanceof ProposalMetadataError || err instanceof ArchPathError) throw err;
			return {
				selected: "formal",
				candidateCleared: true
			};
		}
		let proposalFiles;
		try {
			proposalFiles = await this.store.listFiles(resolved.dir);
		} catch (err) {
			if (isMissingError(err)) return {
				selected: "formal",
				candidateInvalid: true
			};
			return {
				selected: "formal",
				candidateCleared: true
			};
		}
		let snapshot;
		try {
			snapshot = await this.buildSnapshot(archRoot, resolved.id, resolved.dir, meta, proposalFiles, baseFiles);
		} catch (err) {
			if (err instanceof FormalReadFailure) throw err.reason;
			if (err instanceof ProposalMetadataError) throw err;
			if (err instanceof ArchPathError) return {
				selected: "formal",
				candidateInvalid: true
			};
			return {
				selected: "formal",
				candidateCleared: true
			};
		}
		return {
			selected: "candidate",
			proposalId: resolved.id,
			summary: snapshot.summary,
			files: snapshot.files,
			contents: snapshot.contents,
			statuses: snapshot.fileStatuses
		};
	}
	async readDiagram(archRoot, rawProposalId, relativePath) {
		const cleanPath = normalizeArchRelativePath(relativePath);
		let resolved;
		try {
			resolved = await resolveExistingProposalDir(archRoot, rawProposalId);
		} catch (err) {
			if (err instanceof ArchPathError || err instanceof ArchNotFoundError) return await this.fallbackFormalDiagram(archRoot, cleanPath, "candidateInvalid");
			return await this.fallbackFormalDiagram(archRoot, cleanPath, "candidateCleared");
		}
		let meta;
		try {
			meta = await readMetadataFromDir(resolved.dir, resolved.id);
		} catch (err) {
			if (err instanceof ProposalMetadataError || err instanceof ArchPathError) throw err;
			return await this.fallbackFormalDiagram(archRoot, cleanPath, "candidateCleared");
		}
		try {
			const candidate = await this.resolveCandidateDiagram(archRoot, resolved.id, resolved.dir, meta, cleanPath, "selection");
			return {
				selected: "candidate",
				proposalId: resolved.id,
				mermaid: candidate.mermaid,
				proposalStatus: candidate.proposalStatus,
				...candidate.diff !== void 0 ? { diff: candidate.diff } : {}
			};
		} catch (err) {
			if (err instanceof ProposalMetadataError) throw err;
			if (err instanceof ArchPathError) return await this.fallbackFormalDiagram(archRoot, cleanPath, "candidateInvalid");
			if (err instanceof ArchNotFoundError) {
				if (err.message.startsWith("Diagram not found in proposal")) throw err;
				return await this.fallbackFormalDiagram(archRoot, cleanPath, "candidateInvalid");
			}
			if (err instanceof FormalReadFailure) throw err.reason;
			return await this.fallbackFormalDiagram(archRoot, cleanPath, "candidateCleared");
		}
	}
	/**
	* Strict candidate read used by write paths: an invalid/missing candidate
	* fails instead of falling back to formal.
	*/
	async readCandidateDiagram(archRoot, rawProposalId, relativePath) {
		const cleanPath = normalizeArchRelativePath(relativePath);
		const { id, dir } = await resolveExistingProposalDir(archRoot, rawProposalId);
		const meta = await readMetadataFromDir(dir, id);
		return await this.resolveCandidateDiagram(archRoot, id, dir, meta, cleanPath, "strict");
	}
	async writeDiagram(archRoot, rawProposalId, relativePath, mermaid) {
		const cleanPath = normalizeArchRelativePath(relativePath);
		const { dir } = await resolveExistingProposalDir(archRoot, rawProposalId);
		const targetAbs = await ensureSandboxTarget(dir, cleanPath);
		await mkdir(dirname(targetAbs), { recursive: true });
		const dirReal = await realpath(dir);
		const parentReal = await realpath(dirname(targetAbs));
		if (parentReal !== dirReal && !isInsideRoot(dirReal, parentReal)) throw new ArchPathError(`Proposal diagram path escapes sandbox: ${cleanPath}`);
		await writeFile(targetAbs, mermaid, "utf8");
	}
	async setEdgeVerdict(archRoot, rawProposalId, edgeId, verdict, baseFiles) {
		const { id, dir } = await resolveExistingProposalDir(archRoot, rawProposalId);
		const meta = await readMetadataFromDir(dir, id);
		const cleanEdgeId = edgeId.trim();
		const index = meta.edgeDecisions.findIndex((decision) => decision.id === cleanEdgeId);
		if (index === -1) throw new ArchNotFoundError(`Edge decision "${cleanEdgeId}" not found in proposal "${id}".`);
		await writeMetadata(dir, meta, { edgeDecisions: meta.edgeDecisions.map((decision, decisionIndex) => decisionIndex === index ? {
			...decision,
			verdict
		} : decision) });
		return await this.inspectSummary(archRoot, id, baseFiles);
	}
	async updateStatus(archRoot, rawProposalId, status) {
		const { id, dir } = await resolveExistingProposalDir(archRoot, rawProposalId);
		await writeMetadata(dir, await readMetadataFromDir(dir, id), { status });
	}
	async cleanupSiblings(archRoot, keepProposalId) {
		const id = normalizeProposalId(keepProposalId);
		const evolveRoot = resolveEvolveRoot(archRoot);
		let entries;
		try {
			entries = await readdir(evolveRoot, { withFileTypes: true });
		} catch (err) {
			if (isMissingError(err)) return [];
			throw err;
		}
		const discarded = [];
		const failures = [];
		for (const entry of entries) {
			if (!entry.isDirectory() || entry.name.startsWith(".") || entry.name === id) continue;
			if (!PROPOSAL_ID_RE.test(entry.name)) continue;
			const siblingDir = resolve(evolveRoot, entry.name);
			if (!isInsideRoot(evolveRoot, siblingDir)) continue;
			try {
				await rm(siblingDir, {
					recursive: true,
					force: true
				});
				discarded.push(entry.name);
			} catch (err) {
				failures.push(err instanceof Error ? err : new Error(String(err)));
			}
		}
		if (failures.length > 0) throw /* @__PURE__ */ new Error(`Failed to clean ${failures.length} unchosen sibling proposal(s): ${failures.map((item) => item.message).join("; ")}`);
		discarded.sort((a, b) => a.localeCompare(b));
		return discarded;
	}
	async cleanupProposal(archRoot, rawProposalId) {
		const evolveRoot = resolveEvolveRoot(archRoot);
		if (rawProposalId === void 0 || rawProposalId.trim().length === 0) {
			await rm(evolveRoot, {
				recursive: true,
				force: true
			});
			return;
		}
		const { dir } = await resolveExistingProposalDir(archRoot, rawProposalId);
		await rm(dir, {
			recursive: true,
			force: true
		});
		let remaining;
		try {
			remaining = await readdir(evolveRoot);
		} catch (err) {
			if (isMissingError(err)) return;
			throw err;
		}
		if (remaining.filter((name) => !name.startsWith(".")).length === 0) await rm(evolveRoot, {
			recursive: true,
			force: true
		});
	}
	async fallbackFormalDiagram(archRoot, cleanPath, marker) {
		return {
			selected: "formal",
			mermaid: await this.store.read(archRoot, cleanPath),
			...marker === "candidateInvalid" ? { candidateInvalid: true } : { candidateCleared: true }
		};
	}
	async resolveCandidateDiagram(archRoot, id, dir, meta, cleanPath, mode) {
		let proposalContent = null;
		try {
			proposalContent = await this.store.read(dir, cleanPath);
		} catch (err) {
			if (!(err instanceof ArchNotFoundError)) throw err;
		}
		let baseContent = null;
		try {
			baseContent = await this.store.read(archRoot, cleanPath);
		} catch (err) {
			if (err instanceof ArchNotFoundError) baseContent = null;
			else if (mode === "selection") throw new FormalReadFailure(err);
			else throw err;
		}
		if (proposalContent !== null) {
			if (baseContent === null) {
				const diff = computeDiagramDiff(null, proposalContent, "current");
				return {
					mermaid: proposalContent,
					proposalStatus: "added",
					...diff.fileStatus === "unchanged" ? {} : { diff }
				};
			}
			const diff = computeDiagramDiff(baseContent, proposalContent, "current");
			const changed = diff.fileStatus !== "unchanged";
			return {
				mermaid: proposalContent,
				proposalStatus: changed ? "modified" : "unchanged",
				...changed ? { diff } : {}
			};
		}
		if (baseContent !== null) {
			const isDeleted = meta.deletedDiagrams.includes(cleanPath);
			return {
				mermaid: baseContent,
				proposalStatus: isDeleted ? "deleted" : "unchanged"
			};
		}
		throw new ArchNotFoundError(`Diagram not found in proposal ${id} or ${ARCH_DIR_NAME}/: ${cleanPath}`);
	}
	async computeSnapshot(archRoot, rawProposalId, baseFiles) {
		const { id, dir } = await resolveExistingProposalDir(archRoot, rawProposalId);
		const meta = await readMetadataFromDir(dir, id);
		const proposalFiles = await this.store.listFiles(dir);
		return await this.buildSnapshot(archRoot, id, dir, meta, proposalFiles, baseFiles);
	}
	async buildSnapshot(archRoot, id, dir, meta, proposalFiles, baseFiles) {
		const baseFileSet = new Set(baseFiles);
		const overlayFiles = new Set(proposalFiles);
		const deletedSet = /* @__PURE__ */ new Set();
		for (const relPath of meta.deletedDiagrams) if (baseFileSet.has(relPath) && !overlayFiles.has(relPath)) deletedSet.add(relPath);
		const effectiveFiles = Array.from(/* @__PURE__ */ new Set([...baseFiles, ...proposalFiles])).sort((a, b) => a.localeCompare(b));
		const contents = /* @__PURE__ */ new Map();
		const fileStatuses = /* @__PURE__ */ new Map();
		const addedDiagrams = [];
		const modifiedDiagrams = [];
		const formalTargets = /* @__PURE__ */ new Map();
		let addedNodes = 0;
		let removedNodes = 0;
		let openAnnotations = 0;
		await Promise.all(effectiveFiles.map(async (relPath) => {
			const fromProposal = overlayFiles.has(relPath);
			let content;
			if (fromProposal) content = await this.store.read(dir, relPath);
			else try {
				content = await this.store.read(archRoot, relPath);
			} catch (err) {
				if (err instanceof ArchNotFoundError) return;
				throw new FormalReadFailure(err);
			}
			contents.set(relPath, content);
			openAnnotations += this.reviewCount !== void 0 ? this.reviewCount.countOpen(content) : countOpenAnnotations(content);
			if (!fromProposal) {
				if (deletedSet.has(relPath)) {
					formalTargets.set(relPath, hashDiagramBody(content));
					removedNodes += computeDiagramDiff(content, "", "current").removedNodes.length;
				}
				return;
			}
			if (!baseFileSet.has(relPath)) {
				formalTargets.set(relPath, "<missing>");
				fileStatuses.set(relPath, "added");
				addedDiagrams.push(relPath);
				addedNodes += countAddedNodes(computeDiagramDiff(null, content, "current"));
				return;
			}
			let baseContent;
			try {
				baseContent = await this.store.read(archRoot, relPath);
			} catch (err) {
				if (err instanceof ArchNotFoundError) {
					formalTargets.set(relPath, "<missing>");
					fileStatuses.set(relPath, "added");
					addedDiagrams.push(relPath);
					addedNodes += countAddedNodes(computeDiagramDiff(null, content, "current"));
					return;
				}
				throw new FormalReadFailure(err);
			}
			formalTargets.set(relPath, hashDiagramBody(baseContent));
			if (stripAnnotationLines(baseContent).trimEnd() !== stripAnnotationLines(content).trimEnd()) {
				fileStatuses.set(relPath, "modified");
				modifiedDiagrams.push(relPath);
				const diff = computeDiagramDiff(baseContent, content, "current");
				addedNodes += countAddedNodes(diff);
				removedNodes += diff.removedNodes.length;
			}
		}));
		for (const relPath of deletedSet) fileStatuses.set(relPath, "deleted");
		addedDiagrams.sort((a, b) => a.localeCompare(b));
		modifiedDiagrams.sort((a, b) => a.localeCompare(b));
		const deletedDiagrams = Array.from(deletedSet).sort((a, b) => a.localeCompare(b));
		const fingerprint = createHash("sha256").update(JSON.stringify(Array.from(formalTargets.entries()).sort(([a], [b]) => a.localeCompare(b)))).digest("hex");
		return {
			id,
			summary: {
				id,
				title: meta.title,
				status: meta.status,
				strategy: meta.strategy,
				scope: meta.scope,
				summary: meta.summary,
				complexity: meta.complexity,
				edgeDecisions: meta.edgeDecisions,
				deletedDiagrams,
				modifiedDiagrams,
				addedDiagrams,
				openAnnotations,
				addedNodes,
				removedNodes
			},
			fingerprint,
			fileStatuses,
			files: effectiveFiles,
			contents
		};
	}
};
//#endregion
//#region lib/types/proposal-lifecycle.js
/**
* Proposal lifecycle deep module.
*
* Owns draft / approved / converging / archived / discarded state transitions
* and orchestrates adjudication, approval, archive and discard across the
* ProposalOverlay boundary. It never reads or writes formal diagrams directly.
*
* @module dsh-harness-arch-model-bundle/proposal-lifecycle
*/
var ProposalLifecycleError = class extends Error {
	code = "ARCH_PROPOSAL_LIFECYCLE_INVALID";
	constructor(message) {
		super(message);
		this.name = "ProposalLifecycleError";
	}
};
function remainingDiffCount(summary) {
	return summary.modifiedDiagrams.length + summary.addedDiagrams.length + summary.deletedDiagrams.length;
}
function summaryFingerprint(summary) {
	return JSON.stringify({
		modified: summary.modifiedDiagrams,
		added: summary.addedDiagrams,
		deleted: summary.deletedDiagrams,
		addedNodes: summary.addedNodes,
		removedNodes: summary.removedNodes,
		openAnnotations: summary.openAnnotations
	});
}
/**
* Lifecycle state machine and action orchestrator.
*/
var ProposalLifecycle = class {
	overlay;
	workspace;
	states = /* @__PURE__ */ new Map();
	approvedFingerprints = /* @__PURE__ */ new Map();
	constructor(overlay, workspace) {
		this.overlay = overlay;
		this.workspace = workspace;
	}
	key(archRoot, proposalId) {
		return `${resolve(archRoot)}::${proposalId}`;
	}
	workspacePort() {
		const port = this.workspace ?? this.overlay;
		if (typeof port.resolveWorkspaceRoot !== "function" || typeof port.resolveTreeRoot !== "function" || typeof port.listFiles !== "function") throw new Error("ProposalLifecycle requires a workspace resolver for target actions.");
		return port;
	}
	async resolveRequiredRoot(target, signal) {
		const port = this.workspacePort();
		const workspaceRoot = await port.resolveWorkspaceRoot(target, signal);
		if (workspaceRoot === void 0) throw new ArchNoWorkspaceError();
		const { rootDir, location } = await port.resolveTreeRoot(workspaceRoot);
		if (location.state === "ABSENT") throw new ArchNotFoundError(`No ${ARCH_DIR_NAME}/ directory found in workspace.`);
		return rootDir;
	}
	async resolveOptionalRoot(target, signal) {
		const port = this.workspacePort();
		const workspaceRoot = await port.resolveWorkspaceRoot(target, signal);
		if (workspaceRoot === void 0) return void 0;
		const { rootDir, location } = await port.resolveTreeRoot(workspaceRoot);
		if (location.state === "ABSENT") return void 0;
		return rootDir;
	}
	async resolveRequiredContext(target, signal) {
		const rootDir = await this.resolveRequiredRoot(target, signal);
		return {
			rootDir,
			baseFiles: await this.workspacePort().listFiles(rootDir)
		};
	}
	async setEdgeVerdict(target, proposalId, edgeId, verdict, baseOrSignal) {
		if (typeof target === "string") {
			const baseFiles = Array.isArray(baseOrSignal) ? baseOrSignal : await this.workspacePort().listFiles(target);
			return await this.setEdgeVerdictAtRoot(target, proposalId, edgeId, verdict, baseFiles);
		}
		const { rootDir, baseFiles } = await this.resolveRequiredContext(target, baseOrSignal);
		return await this.setEdgeVerdictAtRoot(rootDir, proposalId, edgeId, verdict, baseFiles);
	}
	async setEdgeVerdictAtRoot(archRoot, proposalId, edgeId, verdict, baseFiles) {
		const normalizedId = normalizeProposalId(proposalId);
		const state = await this.stateOf(archRoot, normalizedId, baseFiles);
		if (state !== "draft") throw new ProposalLifecycleError(`Cannot change edge verdict for proposal "${normalizedId}" in state "${state}".`);
		return await this.overlay.setEdgeVerdict(archRoot, normalizedId, edgeId, verdict, baseFiles);
	}
	async snapshotConvergence(archRoot, proposalId, baseFiles) {
		if (this.overlay.inspectConvergence !== void 0) return await this.overlay.inspectConvergence(archRoot, proposalId, baseFiles);
		const summary = await this.overlay.inspectSummary(archRoot, proposalId, baseFiles);
		return {
			summary,
			fingerprint: summaryFingerprint(summary)
		};
	}
	async readPersistedRecord(archRoot, proposalId) {
		if (this.overlay.readLifecycleRecord === void 0) return void 0;
		try {
			return await this.overlay.readLifecycleRecord(archRoot, proposalId);
		} catch {
			return;
		}
	}
	async persistRecord(archRoot, proposalId, record) {
		if (this.overlay.writeLifecycleRecord === void 0) return;
		try {
			await this.overlay.writeLifecycleRecord(archRoot, proposalId, record);
		} catch {}
	}
	/**
	* Inspect the lifecycle state without mutating the proposal. An approved
	* proposal becomes converging once formal target state changes from its
	* approved convergence baseline; that phase is persisted through the overlay.
	*/
	async stateOf(archRoot, proposalId, baseFiles) {
		const normalizedId = normalizeProposalId(proposalId);
		const stateKey = this.key(archRoot, normalizedId);
		const tracked = this.states.get(stateKey);
		if (tracked === "archived" || tracked === "discarded") return tracked;
		const persisted = await this.readPersistedRecord(archRoot, normalizedId);
		if (tracked === "converging" || persisted?.phase === "converging") {
			this.states.set(stateKey, "converging");
			return "converging";
		}
		let state = tracked;
		if (state === void 0) {
			state = (await this.overlay.readMetadata(archRoot, normalizedId)).status === "approved" ? "approved" : "draft";
			this.states.set(stateKey, state);
		}
		if (state !== "approved") return state;
		let snapshot;
		try {
			snapshot = await this.snapshotConvergence(archRoot, normalizedId, baseFiles);
		} catch {
			return "approved";
		}
		const baseline = persisted?.approvedFingerprint ?? this.approvedFingerprints.get(stateKey);
		if (baseline === void 0) {
			this.approvedFingerprints.set(stateKey, snapshot.fingerprint);
			await this.persistRecord(archRoot, normalizedId, {
				phase: "approved",
				approvedFingerprint: snapshot.fingerprint
			});
			return "approved";
		}
		if (snapshot.fingerprint !== baseline) {
			this.states.set(stateKey, "converging");
			await this.persistRecord(archRoot, normalizedId, {
				phase: "converging",
				approvedFingerprint: baseline
			});
			return "converging";
		}
		this.approvedFingerprints.set(stateKey, baseline);
		return "approved";
	}
	/** Approve a request target's proposal after resolving its modeling root and formal baseline. */
	async approveProposal(target, proposalId, signal) {
		const { rootDir, baseFiles } = await this.resolveRequiredContext(target, signal);
		return await this.approve(rootDir, proposalId, baseFiles);
	}
	/**
	* Discard a proposal through a request target. When no modeling root exists
	* this is a successful no-op; an approved proposal with zero convergence
	* diff takes the archive cleanup path, while unreadable metadata remains
	* explicitly cleanable through discard.
	*/
	async discardProposal(target, proposalId, signal) {
		const rootDir = await this.resolveOptionalRoot(target, signal);
		if (rootDir === void 0) return;
		if (proposalId === void 0 || proposalId.trim().length === 0) {
			await this.discard(rootDir, proposalId);
			return;
		}
		const baseFiles = await this.workspacePort().listFiles(rootDir);
		let shouldArchive = false;
		try {
			if ((await this.overlay.readMetadata(rootDir, proposalId)).status === "approved") shouldArchive = remainingDiffCount(await this.overlay.inspectSummary(rootDir, proposalId, baseFiles)) === 0;
		} catch {}
		if (shouldArchive) {
			await this.archive(rootDir, proposalId, baseFiles);
			return;
		}
		await this.discard(rootDir, proposalId);
	}
	/**
	* Draft → Approved. The approved status is written first; sibling cleanup
	* and remaining-diff recalculation are intentionally non-rollback steps.
	*/
	async approve(archRoot, proposalId, baseFiles) {
		const normalizedId = normalizeProposalId(proposalId);
		const stateKey = this.key(archRoot, normalizedId);
		const state = await this.stateOf(archRoot, normalizedId);
		if (state !== "draft") throw new ProposalLifecycleError(`Cannot approve proposal "${normalizedId}" from state "${state}".`);
		await this.overlay.updateStatus(archRoot, normalizedId, "approved");
		this.states.set(stateKey, "approved");
		const discardedSiblings = await this.overlay.cleanupSiblings(archRoot, normalizedId);
		const snapshot = await this.snapshotConvergence(archRoot, normalizedId, baseFiles);
		this.approvedFingerprints.set(stateKey, snapshot.fingerprint);
		await this.persistRecord(archRoot, normalizedId, {
			phase: "approved",
			approvedFingerprint: snapshot.fingerprint
		});
		const summary = snapshot.summary;
		return {
			proposalId: summary.id,
			title: summary.title,
			status: "approved",
			modifiedDiagrams: summary.modifiedDiagrams,
			addedDiagrams: summary.addedDiagrams,
			deletedDiagrams: summary.deletedDiagrams,
			discardedSiblings,
			edgeDecisions: summary.edgeDecisions
		};
	}
	/**
	* Approved/Converging → Converging → Archived. Remaining convergence diff
	* must be zero; a change from the approved formal baseline moves an approved
	* proposal into converging, and cleanup failure leaves it in converging and
	* preserves the candidate sandbox.
	*/
	async archive(archRoot, proposalId, baseFiles) {
		const normalizedId = normalizeProposalId(proposalId);
		const stateKey = this.key(archRoot, normalizedId);
		const tracked = this.states.get(stateKey);
		if (tracked === "archived" || tracked === "discarded") throw new ProposalLifecycleError(`Proposal "${normalizedId}" is already in terminal state "${tracked}".`);
		const persisted = await this.readPersistedRecord(archRoot, normalizedId);
		let state;
		if (tracked === "converging" || persisted?.phase === "converging") {
			state = "converging";
			this.states.set(stateKey, "converging");
		} else if (tracked === void 0) {
			state = (await this.overlay.readMetadata(archRoot, normalizedId)).status === "approved" ? "approved" : "draft";
			this.states.set(stateKey, state);
		} else state = tracked;
		if (state !== "approved" && state !== "converging") throw new ProposalLifecycleError(`Cannot archive proposal "${normalizedId}" from state "${state}".`);
		const snapshot = await this.snapshotConvergence(archRoot, normalizedId, baseFiles);
		if (state === "approved") {
			const baseline = persisted?.approvedFingerprint ?? this.approvedFingerprints.get(stateKey);
			if (baseline === void 0) {
				this.approvedFingerprints.set(stateKey, snapshot.fingerprint);
				await this.persistRecord(archRoot, normalizedId, {
					phase: "approved",
					approvedFingerprint: snapshot.fingerprint
				});
			} else if (snapshot.fingerprint !== baseline) {
				state = "converging";
				this.states.set(stateKey, "converging");
				await this.persistRecord(archRoot, normalizedId, {
					phase: "converging",
					approvedFingerprint: baseline
				});
			} else this.approvedFingerprints.set(stateKey, baseline);
		}
		const summary = snapshot.summary;
		if (remainingDiffCount(summary) > 0) throw new ProposalLifecycleError(`Cannot archive proposal "${normalizedId}" while ${remainingDiffCount(summary)} remaining convergence change(s) exist.`);
		if (state !== "converging") {
			const baseline = persisted?.approvedFingerprint ?? this.approvedFingerprints.get(stateKey);
			this.states.set(stateKey, "converging");
			await this.persistRecord(archRoot, normalizedId, {
				phase: "converging",
				...baseline !== void 0 ? { approvedFingerprint: baseline } : {}
			});
		}
		await this.overlay.cleanupProposal(archRoot, normalizedId);
		this.states.set(stateKey, "archived");
	}
	/**
	* Draft/Approved → Discarded. Cleanup failure preserves the candidate
	* sandbox and leaves the prior state untouched; terminal states reject.
	*/
	async discard(archRoot, rawProposalId) {
		if (rawProposalId === void 0 || rawProposalId.trim().length === 0) {
			await this.overlay.cleanupProposal(archRoot);
			const prefix = `${resolve(archRoot)}::`;
			for (const [stateKey, state] of this.states) {
				if (!stateKey.startsWith(prefix)) continue;
				if (state !== "archived" && state !== "discarded") this.states.set(stateKey, "discarded");
			}
			return;
		}
		const proposalId = normalizeProposalId(rawProposalId);
		const stateKey = this.key(archRoot, proposalId);
		const tracked = this.states.get(stateKey);
		if (tracked === "archived" || tracked === "discarded") throw new ProposalLifecycleError(`Proposal "${proposalId}" is already in terminal state "${tracked}".`);
		if (tracked === "converging") throw new ProposalLifecycleError(`Cannot discard proposal "${proposalId}" from state "converging".`);
		const persisted = await this.readPersistedRecord(archRoot, proposalId);
		if (persisted?.phase === "converging") throw new ProposalLifecycleError(`Cannot discard proposal "${proposalId}" from state "converging".`);
		if (tracked === void 0 || tracked === "approved") {
			let approved = tracked === "approved";
			if (tracked === void 0) try {
				approved = (await this.overlay.readMetadata(archRoot, proposalId)).status === "approved";
			} catch {}
			if (approved) {
				const baseline = persisted?.approvedFingerprint ?? this.approvedFingerprints.get(stateKey);
				if (baseline !== void 0) try {
					if ((await this.snapshotConvergence(archRoot, proposalId)).fingerprint !== baseline) throw new ProposalLifecycleError(`Cannot discard proposal "${proposalId}" from state "converging".`);
				} catch (err) {
					if (err instanceof ProposalLifecycleError) throw err;
				}
			}
		}
		await this.overlay.cleanupProposal(archRoot, proposalId);
		this.states.set(stateKey, "discarded");
	}
};
//#endregion
//#region lib/types/review-ledger.js
/**
* Review annotation ledger deep module.
*
* Owns annotation parsing, open-count reads and the five annotation writeback
* operations for both formal diagrams and candidate proposal overlays.
* Callers receive committed `Diagram` projections; annotation line codecs,
* author/target normalization and cascade rules stay inside this module.
*
* Mirrors `ReviewLedger` in `.arch/arch-model/impl/protocol/class-boundary.mmd`
* and the writeback flow in `.arch/arch-model/impl/seq-annotation-writeback.mmd`.
*
* @module dsh-harness-arch-model-bundle/review-ledger
*/
function applyReviewMutation(current, mutation) {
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
* Review annotation read/write ledger. It composes `WorkspaceStore` for formal
* diagrams and `ProposalOverlay` for strict candidate writeback.
*/
var ReviewLedger = class {
	store;
	overlay;
	constructor(store, overlay) {
		this.store = store;
		this.overlay = overlay ?? new ProposalOverlay(store, { countOpen: (mermaid) => this.countOpen(mermaid) });
	}
	countOpen(mermaid) {
		return countOpenAnnotations(mermaid);
	}
	readAnnotations(mermaid) {
		return parseAnnotations(mermaid);
	}
	async resolveWorkspaceRoot(target, signal) {
		if (typeof target === "string") return target;
		const workspaceRoot = await this.store.resolveWorkspaceRoot(target, signal);
		if (workspaceRoot === void 0) throw new ArchNoWorkspaceError();
		return workspaceRoot;
	}
	async buildFormalDiagram(archRoot, cleanPath, mermaid) {
		const diff = await this.store.diffDiagram(archRoot, cleanPath, mermaid);
		return {
			path: cleanPath,
			kind: inferDiagramKind(cleanPath),
			mermaid,
			annotations: this.readAnnotations(mermaid),
			...diff !== void 0 ? { diff } : {}
		};
	}
	/**
	* Execute one annotation writeback.
	*
	* Candidate writeback is strict: invalid or missing candidates fail without
	* falling back to formal. The first changing write creates the candidate
	* overlay file (copy-on-write); formal writeback only overwrites an existing
	* formal file. Unchanged sources are never written.
	*/
	async apply(target, relativePath, mutation, proposalId, signal) {
		const workspaceRoot = await this.resolveWorkspaceRoot(target, signal);
		const { archRoot, cleanPath } = await this.store.resolveExistingDiagram(workspaceRoot, relativePath);
		if (proposalId !== void 0 && proposalId.trim().length > 0) {
			const resolved = await this.overlay.readCandidateDiagram(archRoot, proposalId, cleanPath);
			const { mermaid, changed } = applyReviewMutation(resolved.mermaid, mutation);
			if (changed) await this.overlay.writeDiagram(archRoot, proposalId, cleanPath, mermaid);
			const refreshed = changed ? await this.overlay.readCandidateDiagram(archRoot, proposalId, cleanPath) : resolved;
			return {
				path: cleanPath,
				kind: inferDiagramKind(cleanPath),
				mermaid: refreshed.mermaid,
				annotations: this.readAnnotations(refreshed.mermaid),
				proposalId: proposalId.trim(),
				proposalStatus: refreshed.proposalStatus,
				...refreshed.diff !== void 0 ? { diff: refreshed.diff } : {}
			};
		}
		const { mermaid, changed } = applyReviewMutation(await this.store.read(archRoot, cleanPath), mutation);
		if (changed) await this.store.writeExisting(archRoot, cleanPath, mermaid);
		return await this.buildFormalDiagram(archRoot, cleanPath, mermaid);
	}
	async addAnnotation(target, relativePath, input, proposalId, signal) {
		return await this.apply(target, relativePath, {
			operation: "add",
			input
		}, proposalId, signal);
	}
	async replyAnnotation(target, relativePath, annotationId, input, proposalId, signal) {
		return await this.apply(target, relativePath, {
			operation: "reply",
			annotationId,
			input
		}, proposalId, signal);
	}
	async setAnnotationStatus(target, relativePath, annotationId, status, proposalId, signal) {
		return await this.apply(target, relativePath, {
			operation: "set-status",
			annotationId,
			status
		}, proposalId, signal);
	}
	async deleteAnnotation(target, relativePath, annotationId, proposalId, signal) {
		return await this.apply(target, relativePath, {
			operation: "delete",
			annotationId
		}, proposalId, signal);
	}
	async clearResolvedAnnotations(target, relativePath, proposalId, signal) {
		return await this.apply(target, relativePath, { operation: "clear-resolved" }, proposalId, signal);
	}
};
//#endregion
//#region lib/types/view-query.js
/**
* Read-only view query and projection deep module.
*
* Owns tree building, formal/candidate revision projection, annotation reads,
* baseline diff projection and candidate fallback flags. Callers receive the
* final `ArchTree` or `Diagram` DTOs and never see sparse overlay contents,
* tree bookkeeping or diff assembly internals.
*
* Mirrors `ViewQuery` in `.arch/arch-model/impl/protocol/class-boundary.mmd`
* and the query flow in `.arch/arch-model/impl/protocol/seq-query.mmd`.
*
* @module dsh-harness-arch-model-bundle/view-query
*/
/**
* Build a deterministic, directory-first sorted `TreeNode[]` hierarchy from a
* flat list of `.arch/`-relative POSIX `.mmd` paths.
*/
function buildArchTreeNodes(relativeFiles, openCounts, gitStatuses, proposalStatuses) {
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
		const proposalStatus = proposalStatuses?.get(relPath);
		cursor.files.push({
			name: fileName,
			path: relPath,
			type: "DIAGRAM",
			kind: inferDiagramKind(relPath),
			...open > 0 ? { openAnnotations: open } : {},
			...gitStatus !== void 0 ? { gitStatus } : {},
			...proposalStatus !== void 0 ? { proposalStatus } : {},
			children: []
		});
	}
	const freeze = (dir) => {
		const dirNodes = Array.from(dir.dirs.values()).sort((a, b) => a.name.localeCompare(b.name)).map((sub) => {
			const children = freeze(sub);
			const totalOpen = children.reduce((sum, item) => sum + (item.openAnnotations ?? 0), 0);
			const totalChanged = children.reduce((sum, item) => sum + (item.type === "DIR" ? item.changedCount ?? 0 : item.gitStatus !== void 0 || item.proposalStatus !== void 0 ? 1 : 0), 0);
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
/**
* View query deep module. It only reads formal diagrams, candidate overlays,
* review annotations and baseline diffs; it never writes diagrams or metadata.
*/
var ViewQuery = class {
	store;
	overlay;
	review;
	constructor(store, overlay = new ProposalOverlay(store), review) {
		this.store = store;
		this.overlay = overlay;
		this.review = review ?? new ReviewLedger(store, overlay);
	}
	async resolveWorkspaceRoot(target, signal) {
		if (typeof target === "string") return target;
		const workspaceRoot = await this.store.resolveWorkspaceRoot(target, signal);
		if (workspaceRoot === void 0) throw new ArchNoWorkspaceError();
		return workspaceRoot;
	}
	collectOpenCounts(contents) {
		const openCounts = /* @__PURE__ */ new Map();
		for (const [relPath, content] of contents) {
			const count = this.review.countOpen(content);
			if (count > 0) openCounts.set(relPath, count);
		}
		return openCounts;
	}
	async buildFormalDiagram(archRoot, cleanPath, mermaid) {
		const diff = await this.store.diffDiagram(archRoot, cleanPath, mermaid);
		return {
			path: cleanPath,
			kind: inferDiagramKind(cleanPath),
			mermaid,
			annotations: this.review.readAnnotations(mermaid),
			...diff !== void 0 ? { diff } : {}
		};
	}
	/**
	* Project the tree for the selected revision. A missing modeling root is an
	* empty non-error tree; root/path/read failures propagate to the boundary.
	*/
	async getTree(target, proposalId, signal) {
		const workspaceRoot = await this.resolveWorkspaceRoot(target, signal);
		const { rootDir, location } = await this.store.resolveTreeRoot(workspaceRoot);
		const rootMissing = location.state === "ABSENT";
		const files = rootMissing ? [] : await this.store.listFiles(rootDir);
		const proposals = await this.overlay.listProposals(rootDir, files);
		let fallbackFlags = {};
		let selectedProposalId;
		const normalizedProposalId = proposalId?.trim();
		if (normalizedProposalId !== void 0 && normalizedProposalId.length > 0) {
			const selection = await this.overlay.readTreeState(rootDir, normalizedProposalId, files);
			if (selection.selected === "candidate") {
				selectedProposalId = selection.proposalId ?? normalizedProposalId;
				if (rootMissing) return {
					rootDir,
					nodes: [],
					proposalId: selectedProposalId,
					...proposals.length > 0 ? { proposals } : {}
				};
				const openCounts = this.collectOpenCounts(selection.contents ?? /* @__PURE__ */ new Map());
				const baseline = await this.store.inspectTreeChanges(rootDir, /* @__PURE__ */ new Map());
				const statuses = selection.statuses ?? /* @__PURE__ */ new Map();
				return {
					rootDir,
					nodes: buildArchTreeNodes(selection.files ?? files, openCounts, void 0, statuses),
					...baseline.baselineAvailable ? { gitAvailable: true } : {},
					...statuses.size > 0 ? { changedCount: statuses.size } : {},
					proposalId: selectedProposalId,
					...proposals.length > 0 ? { proposals } : {}
				};
			}
			if (selection.candidateInvalid) fallbackFlags = { candidateInvalid: true };
			else if (selection.candidateCleared) fallbackFlags = { candidateCleared: true };
		}
		if (rootMissing) return {
			rootDir,
			nodes: [],
			...proposals.length > 0 ? { proposals } : {},
			...fallbackFlags
		};
		const contents = /* @__PURE__ */ new Map();
		await Promise.all(files.map(async (relPath) => {
			contents.set(relPath, await this.store.read(rootDir, relPath));
		}));
		const openCounts = this.collectOpenCounts(contents);
		const baseline = await this.store.inspectTreeChanges(rootDir, contents);
		const changedCount = baseline.statuses.size;
		return {
			rootDir,
			nodes: buildArchTreeNodes(files, openCounts, baseline.statuses),
			...baseline.baselineAvailable ? { gitAvailable: true } : {},
			...changedCount > 0 ? { changedCount } : {},
			...proposals.length > 0 ? { proposals } : {},
			...fallbackFlags
		};
	}
	/**
	* Project one effective diagram for the selected revision, including parsed
	* annotation threads, baseline/candidate diff and candidate fallback flags.
	*/
	async readDiagram(target, relativePath, proposalId, signal) {
		const workspaceRoot = await this.resolveWorkspaceRoot(target, signal);
		const { archRoot, cleanPath } = await this.store.resolveExistingDiagram(workspaceRoot, relativePath);
		if (proposalId !== void 0 && proposalId.trim().length > 0) {
			const selection = await this.overlay.readDiagram(archRoot, proposalId, cleanPath);
			if (selection.selected === "formal") return {
				...await this.buildFormalDiagram(archRoot, cleanPath, selection.mermaid),
				...selection.candidateInvalid ? { candidateInvalid: true } : {},
				...selection.candidateCleared ? { candidateCleared: true } : {}
			};
			return {
				path: cleanPath,
				kind: inferDiagramKind(cleanPath),
				mermaid: selection.mermaid,
				annotations: this.review.readAnnotations(selection.mermaid),
				proposalId: selection.proposalId,
				proposalStatus: selection.proposalStatus,
				...selection.diff !== void 0 ? { diff: selection.diff } : {}
			};
		}
		const mermaid = await this.store.read(archRoot, cleanPath);
		return await this.buildFormalDiagram(archRoot, cleanPath, mermaid);
	}
};
//#endregion
//#region lib/types/view-stream.js
/**
* Real-time view stream deep module.
*
* Binds one workspace target plus the active candidate selection to a shared
* `WorkspaceStore` watcher and pushes ready / changed / heartbeat / error
* frames through `ViewQuery`. Candidate fallback stays in the query/overlay
* chain: the stream only forwards the selected tree and its invalid/cleared
* markers. Re-selecting a candidate keeps the same shared watcher reference;
* closing or switching workspaces releases it.
*
* Mirrors `ViewStream` in `.arch/arch-model/impl/protocol/class-boundary.mmd`
* and the flow in `.arch/arch-model/impl/live/seq-stream.mmd`.
*
* @module dsh-harness-arch-model-bundle/view-stream
*/
const DEFAULT_HEARTBEAT_MS = 25e3;
function normalizeSelection(proposalId) {
	if (proposalId === void 0) return void 0;
	const trimmed = proposalId.trim();
	return trimmed.length > 0 ? trimmed : void 0;
}
function errorPayload(error) {
	if (error instanceof ArchAmbiguityError) return {
		code: "ambiguous",
		message: error.message
	};
	return {
		code: "read-failed",
		message: error instanceof Error ? error.message : String(error)
	};
}
/**
* Owns live selection channels over shared `WorkspaceStore` watchers.
* It delegates all query, candidate fallback and watcher-rebuild semantics.
*/
var ViewStream = class {
	store;
	query;
	constructor(store, query) {
		this.store = store;
		this.query = query;
	}
	/**
	* Resolve the target, acquire its shared watcher and push the initial frame.
	* Entry errors (no workspace/ambiguity) reject before a stream is returned;
	* query errors after subscription become error frames.
	*/
	async open(target, options) {
		const workspaceRoot = await this.store.resolveWorkspaceRoot(target, options.signal);
		if (workspaceRoot === void 0) throw new ArchNoWorkspaceError();
		if (options.signal?.aborted) return {
			rebind: async () => {},
			close: () => {}
		};
		let closed = false;
		let generation = 0;
		let proposalId = normalizeSelection(options.proposalId);
		const heartbeatMs = options.heartbeatMs ?? DEFAULT_HEARTBEAT_MS;
		let heartbeatTimer;
		let stopWatch;
		let awaitingReady = true;
		let pendingChange = false;
		let lastCandidateInvalid = false;
		let lastCandidateCleared = false;
		const emit = (frame) => {
			if (closed) return;
			try {
				options.onFrame(frame);
			} catch {}
		};
		const startHeartbeat = () => {
			if (closed || heartbeatTimer !== void 0) return;
			heartbeatTimer = setInterval(() => {
				emit({
					type: "heartbeat",
					proposalId: proposalId ?? null,
					tree: null,
					candidateInvalid: lastCandidateInvalid,
					candidateCleared: lastCandidateCleared,
					error: null,
					timestamp: Date.now()
				});
			}, heartbeatMs);
		};
		const pushSelection = async (type) => {
			const ticket = ++generation;
			try {
				const tree = await this.query.getTree({ workspaceRoot }, proposalId, options.signal);
				if (closed || ticket !== generation) return;
				lastCandidateInvalid = tree.candidateInvalid === true;
				lastCandidateCleared = tree.candidateCleared === true;
				emit({
					type,
					proposalId: proposalId ?? null,
					tree,
					candidateInvalid: lastCandidateInvalid,
					candidateCleared: lastCandidateCleared,
					error: null,
					timestamp: Date.now()
				});
				startHeartbeat();
			} catch (error) {
				if (closed || ticket !== generation) return;
				emit({
					type: "error",
					proposalId: proposalId ?? null,
					tree: null,
					candidateInvalid: lastCandidateInvalid,
					candidateCleared: lastCandidateCleared,
					error: errorPayload(error),
					timestamp: Date.now()
				});
			}
		};
		const close = () => {
			if (closed) return;
			closed = true;
			generation += 1;
			if (heartbeatTimer !== void 0) {
				clearInterval(heartbeatTimer);
				heartbeatTimer = void 0;
			}
			const release = stopWatch;
			stopWatch = void 0;
			release?.();
			options.signal?.removeEventListener("abort", close);
		};
		stopWatch = this.store.watch(workspaceRoot, () => {
			if (awaitingReady) {
				pendingChange = true;
				return;
			}
			pushSelection("changed");
		});
		options.signal?.addEventListener("abort", close, { once: true });
		await pushSelection("ready");
		awaitingReady = false;
		if (pendingChange && !closed) {
			pendingChange = false;
			pushSelection("changed");
		}
		if (closed) return {
			rebind: async () => {},
			close: () => {}
		};
		return {
			rebind: async (nextProposalId) => {
				if (closed) return;
				proposalId = normalizeSelection(nextProposalId);
				lastCandidateInvalid = false;
				lastCandidateCleared = false;
				awaitingReady = true;
				await pushSelection("ready");
				awaitingReady = false;
				if (pendingChange && !closed) {
					pendingChange = false;
					pushSelection("changed");
				}
			},
			close
		};
	}
};
//#endregion
//#region lib/types/workspace-store.js
/**
* Workspace storage deep module for project architecture modeling (`.arch/`).
* It owns workspace/session root resolution, modeling-root discovery, formal
* diagram path containment, formal read/overwrite, shared filesystem watching,
* and Git baseline comparison. Internal root/path/store/diff parts stay behind
* this narrow boundary.
* Mirrors `WorkspaceStore` in `.arch/arch-model/impl/protocol/class-boundary.mmd`.
* @module dsh-harness-arch-model-bundle/workspace-store
*/
function ambiguityError(location) {
	return new ArchAmbiguityError(`Multiple ${ARCH_DIR_NAME}/ directories found at the same shallowest depth: ${location.candidates.join(", ")}. Keep a single ${ARCH_DIR_NAME}/ in the workspace or remove the duplicates.`, location.candidates);
}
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
/**
* Single workspace storage boundary. Callers only see root resolution, formal
* diagram reads/overwrites, shared watch subscriptions and baseline diffs;
* root locator, path guard, formal filesystem store and Git diff internals stay
* private to this module.
*/
var WorkspaceStore = class {
	ctx;
	store;
	locator;
	watchers = /* @__PURE__ */ new Map();
	constructor(ctx, options) {
		this.ctx = ctx;
		this.store = (options?.storeFactory ?? (() => new FsArchModelStore()))();
		this.locator = (options?.locatorFactory ?? (() => new FsArchLocator()))();
	}
	/** Resolve target workspace or session to its unique workspace root. */
	async resolveWorkspaceRoot(target, signal) {
		if (target.workspaceRoot !== void 0 && target.workspaceRoot.length > 0) return target.workspaceRoot;
		if (target.sessionId !== void 0 && target.sessionId.length > 0 && this.ctx !== void 0) return await resolveSessionWorkspaceRoot(this.ctx, target.sessionId, signal);
	}
	/** Resolve the tree root; absent roots fall back to the default workspace `.arch/`. */
	async resolveTreeRoot(workspaceRoot) {
		const location = await this.locator.locate(workspaceRoot);
		if (location.state === "AMBIGUOUS") throw ambiguityError(location);
		return {
			rootDir: location.archRoot ?? join(resolve(workspaceRoot), ".arch"),
			location
		};
	}
	/** Validate the caller path first, then resolve the existing modeling root. */
	async resolveExistingDiagram(workspaceRoot, relativePath) {
		const cleanPath = normalizeArchRelativePath(relativePath);
		const location = await this.locator.locate(workspaceRoot);
		if (location.state === "AMBIGUOUS") throw ambiguityError(location);
		if (location.state === "ABSENT" || location.archRoot === null) throw new ArchNotFoundError(`Diagram not found (no ${ARCH_DIR_NAME}/ directory in workspace): ${cleanPath}`);
		return {
			archRoot: location.archRoot,
			cleanPath
		};
	}
	async listFiles(rootDir) {
		return await this.store.listFiles(rootDir);
	}
	async read(rootDir, relativePath) {
		return await this.store.read(rootDir, relativePath);
	}
	async writeExisting(rootDir, relativePath, content) {
		await this.store.writeExisting(rootDir, relativePath, content);
	}
	/**
	* Subscribe to shared workspace changes. Multiple subscribers share one
	* underlying watcher; listener failures are isolated and removing the last
	* subscriber releases the watcher.
	*/
	watch(workspaceRoot, listener) {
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
	/** Compare current diagram contents with the Git HEAD baseline without counting review comment changes. */
	async inspectTreeChanges(rootDir, contents) {
		const gitCtx = await resolveArchGitContext(rootDir);
		if (!gitCtx.available) return {
			baselineAvailable: false,
			statuses: /* @__PURE__ */ new Map()
		};
		if (contents.size === 0) return {
			baselineAvailable: true,
			statuses: /* @__PURE__ */ new Map()
		};
		const rawGitStatuses = await listRawGitChangedDiagrams(gitCtx);
		const statuses = /* @__PURE__ */ new Map();
		await Promise.all([...contents.entries()].map(async ([relPath, content]) => {
			const rawStatus = rawGitStatuses.get(relPath);
			if (rawStatus === "added") statuses.set(relPath, "added");
			else if (rawStatus === "modified") {
				const headContent = await readHeadDiagram(gitCtx, relPath);
				if (headContent === null) statuses.set(relPath, "added");
				else if (stripAnnotationLines(headContent) !== stripAnnotationLines(content)) statuses.set(relPath, "modified");
			}
		}));
		return {
			baselineAvailable: true,
			statuses
		};
	}
	/** Compute one diagram's baseline diff; unavailable baseline or unchanged bodies produce no diff. */
	async diffDiagram(archRoot, cleanPath, mermaid) {
		const gitCtx = await resolveArchGitContext(archRoot);
		if (!gitCtx.available) return void 0;
		const rawStatus = (await listRawGitChangedDiagrams(gitCtx)).get(cleanPath);
		if (rawStatus === void 0) return void 0;
		const computed = computeDiagramDiff(rawStatus === "added" ? null : await readHeadDiagram(gitCtx, cleanPath), mermaid, "HEAD");
		return computed.fileStatus === "unchanged" ? void 0 : computed;
	}
	/** Release every shared watcher owned by this store. */
	dispose() {
		for (const entry of this.watchers.values()) entry.stopWatch();
		this.watchers.clear();
	}
};
//#endregion
//#region lib/types/service.js
/**
* Core application service for project architecture modeling (`.arch/`).
* Mirrors `ArchModelService` and `ArchLocator` in `.arch/arch-model/class.mmd` & `.arch/arch-model/domain.mmd`.
* @module dsh-harness-arch-model-bundle/service
*/
var ArchModelService = class extends Service {
	workspaceStore;
	proposalOverlay;
	proposalLifecycle;
	/** Read-only query/projection boundary shared with the wire adapter. */
	viewQuery;
	/** Review annotation ledger shared with the query and wire adapters. */
	reviewLedger;
	/** Live selection stream over the shared workspace watcher. */
	viewStream;
	constructor(ctx, options) {
		super(ctx, "archModel");
		this.workspaceStore = new WorkspaceStore(ctx, options);
		const reviewRef = {};
		this.proposalOverlay = new ProposalOverlay(this.workspaceStore, { countOpen: (mermaid) => {
			if (reviewRef.ledger === void 0) throw new Error("ReviewLedger is not initialized for proposal summaries.");
			return reviewRef.ledger.countOpen(mermaid);
		} });
		this.reviewLedger = new ReviewLedger(this.workspaceStore, this.proposalOverlay);
		reviewRef.ledger = this.reviewLedger;
		this.proposalLifecycle = new ProposalLifecycle(this.proposalOverlay);
		this.viewQuery = new ViewQuery(this.workspaceStore, this.proposalOverlay, this.reviewLedger);
		this.viewStream = new ViewStream(this.workspaceStore, this.viewQuery);
	}
	[Service.init]() {
		this.ctx.effect(() => () => {
			this.workspaceStore.dispose();
		});
	}
	/**
	* Read the full `.arch/` directory tree for a workspace, using its auto-discovered target root.
	* When `proposalId` is provided, overlays the sparse `.arch/.evolve/<proposalId>/` sandbox
	* onto current `.arch/` so the board can switch domains live between `现状 M` and `M*`.
	*/
	async getTree(target, proposalId, signal) {
		return await this.viewQuery.getTree(target, proposalId, signal);
	}
	/**
	* Read one `.mmd` diagram under the auto-discovered `.arch/` (or overlaid from an evolution proposal).
	*/
	async readDiagram(target, relativePath, proposalId, signal) {
		return await this.viewQuery.readDiagram(target, relativePath, proposalId, signal);
	}
	/** Append one `%% @review` annotation line to an existing `.mmd` diagram without altering diagram body. */
	async addAnnotation(target, relativePath, input, proposalId, signal) {
		return await this.reviewLedger.addAnnotation(target, relativePath, input, proposalId, signal);
	}
	/** Append a threaded `%% @reply` line under an existing `%% @review` annotation. */
	async replyAnnotation(target, relativePath, annotationId, input, proposalId, signal) {
		return await this.reviewLedger.replyAnnotation(target, relativePath, annotationId, input, proposalId, signal);
	}
	/** Update `status` (`open` | `resolved`) on a single `%% @review` line in-place. */
	async setAnnotationStatus(target, relativePath, annotationId, status, proposalId, signal) {
		return await this.reviewLedger.setAnnotationStatus(target, relativePath, annotationId, status, proposalId, signal);
	}
	/** Delete one `%% @review` annotation line (and all its replies) from an existing `.mmd` diagram. */
	async deleteAnnotation(target, relativePath, annotationId, proposalId, signal) {
		return await this.reviewLedger.deleteAnnotation(target, relativePath, annotationId, proposalId, signal);
	}
	/** Remove all `status=resolved` `%% @review` lines (and their replies) from an existing `.mmd` diagram. */
	async clearResolvedAnnotations(target, relativePath, proposalId, signal) {
		return await this.reviewLedger.clearResolvedAnnotations(target, relativePath, proposalId, signal);
	}
	/** Update a human `E_edge` adjudication verdict (`keep` | `cut` | `discuss` | `pending`) in `proposal.yml`. */
	async setEdgeVerdict(target, proposalId, edgeId, verdict, signal) {
		const normalizedTarget = typeof target === "string" ? { workspaceRoot: target } : target;
		return await this.proposalLifecycle.setEdgeVerdict(normalizedTarget, proposalId, edgeId, verdict, signal);
	}
	/**
	* Lock a candidate evolution proposal as the approved target (`status: 'approved'`)
	* without overwriting formal `.arch/` or deleting existing `%% @review` annotations.
	*/
	async approveProposal(target, proposalId, signal) {
		const normalizedTarget = typeof target === "string" ? { workspaceRoot: target } : target;
		return await this.proposalLifecycle.approveProposal(normalizedTarget, proposalId, signal);
	}
	/** Discard one candidate proposal, or clear the entire `.arch/.evolve/` sandbox when `proposalId` is omitted. */
	async discardProposal(target, proposalId, signal) {
		const normalizedTarget = typeof target === "string" ? { workspaceRoot: target } : target;
		await this.proposalLifecycle.discardProposal(normalizedTarget, proposalId, signal);
	}
	/** Resolve a target workspace or session to its unique workspace root. */
	async resolveWorkspaceRoot(target, signal) {
		return await this.workspaceStore.resolveWorkspaceRoot(target, signal);
	}
};
//#endregion
//#region lib/types/wire/schema.js
/**
* Wire channel constants and Zod schemas for `ArchModelWire`.
* @module dsh-harness-arch-model-bundle/wire/schema
*/
const workspaceTargetSchema = z.object({
	sessionId: z.string().min(1).optional(),
	workspaceRoot: z.string().min(1).optional()
}).refine((v) => v.sessionId !== void 0 || v.workspaceRoot !== void 0, { message: "Either sessionId or workspaceRoot is required." });
/** Request-level candidate selection; never part of the ReviewWritePayload DTO. */
const proposalSelectionSchema = z.object({ proposalId: z.string().min(1).max(64).optional() });
const targetSchema = workspaceTargetSchema.and(proposalSelectionSchema);
const getTreePayloadSchema = targetSchema;
const getDiagramPayloadSchema = targetSchema.and(z.object({ path: z.string().min(1) }));
const annotationKindSchema = z.enum([
	"proposal",
	"impl",
	"question",
	"design",
	"commonality",
	"accidental",
	"drift"
]);
const annotationStatusSchema = z.enum(["open", "resolved"]);
const edgeVerdictSchema = z.enum([
	"pending",
	"keep",
	"cut",
	"discuss"
]);
const addAnnotationPayloadSchema = targetSchema.and(z.object({
	path: z.string().min(1),
	author: z.string().min(1).max(64).optional(),
	kind: annotationKindSchema,
	targets: z.array(z.string().min(1).max(128)).min(1).max(32),
	message: z.string().min(1).max(2e3)
}));
const replyAnnotationPayloadSchema = targetSchema.and(z.object({
	path: z.string().min(1),
	id: z.string().min(1).max(64),
	author: z.string().min(1).max(64).optional(),
	message: z.string().min(1).max(2e3)
}));
const setAnnotationStatusPayloadSchema = targetSchema.and(z.object({
	path: z.string().min(1),
	id: z.string().min(1).max(64),
	status: annotationStatusSchema
}));
const deleteAnnotationPayloadSchema = targetSchema.and(z.object({
	path: z.string().min(1),
	id: z.string().min(1).max(64)
}));
const clearResolvedAnnotationsPayloadSchema = targetSchema.and(z.object({ path: z.string().min(1) }));
const setEdgeVerdictPayloadSchema = workspaceTargetSchema.and(z.object({
	proposalId: z.string().min(1).max(64),
	edgeId: z.string().min(1).max(64),
	verdict: edgeVerdictSchema
}));
const approveProposalPayloadSchema = workspaceTargetSchema.and(z.object({ proposalId: z.string().min(1).max(64) }));
const discardProposalPayloadSchema = targetSchema;
z.object({
	audioBase64: z.string().min(1),
	mimeType: z.string().min(1).max(128).optional(),
	language: z.string().min(1).max(32).optional(),
	prompt: z.string().max(1e3).optional(),
	providerMode: z.enum([
		"auto",
		"host",
		"custom"
	]).optional(),
	customEndpoint: z.string().max(1024).optional(),
	customApiKey: z.string().max(512).optional(),
	customModel: z.string().max(128).optional()
});
//#endregion
//#region lib/types/request-boundary.js
/**
* Protocol request boundary for arch-model RPC.
*
* Owns endpoint lookup, request payload validation, dispatch by operation type,
* and the single mapping from domain failures to boundary error responses.
* It does not resolve workspace roots, read/write diagrams, or approve proposals;
* those semantics belong to the downstream operation modules.
*
* @module dsh-harness-arch-model-bundle/request-boundary
*/
function defineEndpoint(schema, unexpectedFailure, execute) {
	return {
		schema,
		unexpectedFailure,
		execute: async (operations, data, signal, query, review, proposal) => await execute(operations, data, signal, query, review, proposal)
	};
}
function targetOf(data) {
	return {
		...data.sessionId !== void 0 ? { sessionId: data.sessionId } : {},
		...data.workspaceRoot !== void 0 ? { workspaceRoot: data.workspaceRoot } : {}
	};
}
const RPC_ENDPOINTS = /* @__PURE__ */ new Map([
	["getTree", defineEndpoint(getTreePayloadSchema, "read-failed", async (operations, data, signal, query) => await (query ?? operations).getTree(targetOf(data), data.proposalId, signal))],
	["getDiagram", defineEndpoint(getDiagramPayloadSchema, "read-failed", async (operations, data, signal, query) => await (query ?? operations).readDiagram(targetOf(data), data.path, data.proposalId, signal))],
	["addAnnotation", defineEndpoint(addAnnotationPayloadSchema, "bad-request", async (operations, data, signal, _query, review) => await (review ?? operations).addAnnotation(targetOf(data), data.path, {
		...data.author !== void 0 ? { author: data.author } : {},
		kind: data.kind,
		targets: data.targets,
		message: data.message
	}, data.proposalId, signal))],
	["replyAnnotation", defineEndpoint(replyAnnotationPayloadSchema, "bad-request", async (operations, data, signal, _query, review) => await (review ?? operations).replyAnnotation(targetOf(data), data.path, data.id, {
		...data.author !== void 0 ? { author: data.author } : {},
		message: data.message
	}, data.proposalId, signal))],
	["setAnnotationStatus", defineEndpoint(setAnnotationStatusPayloadSchema, "read-failed", async (operations, data, signal, _query, review) => await (review ?? operations).setAnnotationStatus(targetOf(data), data.path, data.id, data.status, data.proposalId, signal))],
	["deleteAnnotation", defineEndpoint(deleteAnnotationPayloadSchema, "read-failed", async (operations, data, signal, _query, review) => await (review ?? operations).deleteAnnotation(targetOf(data), data.path, data.id, data.proposalId, signal))],
	["clearResolvedAnnotations", defineEndpoint(clearResolvedAnnotationsPayloadSchema, "read-failed", async (operations, data, signal, _query, review) => await (review ?? operations).clearResolvedAnnotations(targetOf(data), data.path, data.proposalId, signal))],
	["setEdgeVerdict", defineEndpoint(setEdgeVerdictPayloadSchema, "bad-request", async (operations, data, signal, _query, _review, proposal) => await (proposal ?? operations).setEdgeVerdict(targetOf(data), data.proposalId, data.edgeId, data.verdict, signal))],
	["approveProposal", defineEndpoint(approveProposalPayloadSchema, "read-failed", async (operations, data, signal, _query, _review, proposal) => await (proposal ?? operations).approveProposal(targetOf(data), data.proposalId, signal))],
	["discardProposal", defineEndpoint(discardProposalPayloadSchema, "read-failed", async (operations, data, signal, _query, _review, proposal) => {
		await (proposal ?? operations).discardProposal(targetOf(data), data.proposalId, signal);
		return { discarded: true };
	})]
]);
function ok(value) {
	return {
		ok: true,
		value
	};
}
function fail(code, message, details = {}) {
	return {
		ok: false,
		error: {
			code,
			message,
			details: { ...details }
		}
	};
}
function messageOf(err) {
	return err instanceof Error ? err.message : String(err);
}
function isNamedError(err, Ctor, name) {
	return err instanceof Ctor || err instanceof Error && err.name === name;
}
function mapBoundaryFailure(err, unexpectedFailure) {
	if (isNamedError(err, ArchPathError, "ArchPathError")) return fail("invalid-path", err.message);
	if (isNamedError(err, ArchNotFoundError, "ArchNotFoundError")) return fail("not-found", err.message);
	if (isNamedError(err, ArchAmbiguityError, "ArchAmbiguityError")) {
		const candidates = err.candidates;
		return fail("ambiguous", err.message, candidates !== void 0 ? { candidates } : {});
	}
	if (isNamedError(err, ArchNoWorkspaceError, "ArchNoWorkspaceError")) return fail("no-workspace", err.message);
	if (unexpectedFailure === "bad-request") return fail("bad-request", messageOf(err));
	return fail("read-failed", messageOf(err));
}
/**
* Single RPC request boundary: endpoint/payload guard, operation dispatch, and
* unified boundary failure mapping. Workspace/root resolution stays downstream.
*/
var RequestBoundary = class {
	operations;
	query;
	review;
	proposal;
	constructor(operations, query, review, proposal) {
		this.operations = operations;
		this.query = query;
		this.review = review;
		this.proposal = proposal;
	}
	async dispatch(endpoint, payload, signal) {
		const spec = RPC_ENDPOINTS.get(endpoint);
		if (spec === void 0) return fail("not-found", `Unknown arch-model endpoint: ${endpoint}`);
		const parsed = spec.schema.safeParse(payload);
		if (!parsed.success) return fail("bad-request", parsed.error.issues.map((issue) => issue.message).join("; "));
		try {
			return ok(await spec.execute(this.operations, parsed.data, signal, this.query, this.review, this.proposal));
		} catch (err) {
			return mapBoundaryFailure(err, spec.unexpectedFailure);
		}
	}
};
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
export { ARCH_DIR_NAME, ArchAmbiguityError, ArchModelService, ArchNoWorkspaceError, ArchNotFoundError, ArchPathError, EVOLVE_DIR_NAME, ProposalLifecycle, ProposalLifecycleError, ProposalMetadataError, ProposalOverlay, RequestBoundary, ReviewLedger, ViewQuery, ViewStream, WorkspaceStore, apply, buildArchTreeNodes, inferDiagramKind, name, normalizeProposalId };
