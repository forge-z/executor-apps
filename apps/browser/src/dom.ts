import { parseHTML } from "linkedom";
import { MAX_ELEMENTS } from "./limits.js";

export type DomElement = {
  tagName: string;
  textContent: string;
  getAttribute(name: string): string | null;
  hasAttribute(name: string): boolean;
  closest(selector: string): DomElement | null;
  remove(): void;
  childNodes: ArrayLike<DomNode>;
  querySelectorAll(selector: string): ArrayLike<DomElement>;
};
export type DomNode = {
  nodeType: number;
  nodeName: string;
  textContent: string;
  childNodes?: ArrayLike<DomNode>;
  getAttribute?(name: string): string | null;
};
export type ExtractedElement = {
  index: number;
  controlId?: string;
  role: string;
  name: string;
  href?: string;
  inputType?: string;
  disabled?: boolean;
  readonly?: boolean;
  region?: string;
  tag: string;
  type: string;
  element: DomElement;
};
export type ParsedPage = {
  document: {
    title: string;
    body?: DomElement;
    querySelector(selector: string): DomElement | null;
    querySelectorAll(selector: string): ArrayLike<DomElement>;
  };
  elements: ExtractedElement[];
  controlIds: Map<DomElement, string>;
  title: string;
  baseUrl: string;
  pageUrl: string;
};

const interactiveSelector = [
  "a[href]", "form", "input", "textarea", "select", "button",
  "h1", "h2", "h3", "h4", "h5", "h6", "p", "li", "blockquote", "pre",
].join(",");
const textInputTypes = new Set(["", "text", "search", "email", "url", "tel", "number"]);
const ignoredContentSelector = "script,style,noscript,template,svg,nav,header,footer,aside";
const regionSelector = "nav,aside,footer,header,main,article,form";

/** Closest landmark ancestor, so a caller can ignore menu and footer noise. */
function regionOf(element: DomElement): string | undefined {
  const owner = element.closest(regionSelector);
  return owner === null ? undefined : owner.tagName.toLowerCase();
}

export function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/gu, " ").trim();
}

function attribute(element: DomElement, name: string): string {
  return element.getAttribute(name) ?? "";
}

function inputType(element: DomElement): string {
  return attribute(element, "type").toLowerCase();
}

function isHidden(element: DomElement): boolean {
  // An ancestor can hide a whole section, so the element's own attributes are not enough.
  return element.closest("[hidden]") !== null || element.closest('[aria-hidden="true"]') !== null;
}

function resolveAgainst(raw: string, baseUrl: string): string {
  try {
    return new URL(raw, baseUrl).href;
  } catch {
    return raw;
  }
}

function documentBase(document: ParsedPage["document"], pageUrl: string): string {
  const base = document.querySelector("base[href]");
  const raw = base?.getAttribute("href")?.trim();
  if (!raw) return pageUrl;
  try {
    const resolved = new URL(raw, pageUrl);
    return resolved.protocol === "http:" || resolved.protocol === "https:" ? resolved.href : pageUrl;
  } catch {
    return pageUrl;
  }
}


function textWithoutControls(element: DomElement): string {
  const walk = (node: DomNode): string => {
    if (node.nodeType === 3) return node.textContent;
    if (node.nodeType !== 1) return "";
    const tag = node.nodeName.toLowerCase();
    if (["input", "textarea", "select", "button"].includes(tag)) return "";
    return Array.from(node.childNodes ?? []).map(walk).join(" ");
  };
  return normalizeWhitespace(Array.from(element.childNodes).map(walk).join(" "));
}

function labelText(document: ParsedPage["document"], element: DomElement): string {
  const id = attribute(element, "id");
  if (id) {
    for (const label of Array.from(document.querySelectorAll("label[for]"))) {
      if (attribute(label, "for") === id) return textWithoutControls(label);
    }
  }
  const wrapping = element.closest("label");
  return wrapping ? textWithoutControls(wrapping) : "";
}

function controlName(document: ParsedPage["document"], element: DomElement, type: string): string {
  const labelled = labelText(document, element);
  const aria = attribute(element, "aria-label").trim();
  const alt = attribute(element, "alt").trim();
  const title = attribute(element, "title").trim();
  const placeholder = attribute(element, "placeholder").trim();
  const value = type === "submit" || type === "button" || type === "reset" ? attribute(element, "value").trim() : "";
  const name = attribute(element, "name").trim();
  return labelled || aria || alt || title || placeholder || value || name || type || "control";
}

function elementName(document: ParsedPage["document"], element: DomElement, tag: string, type: string): string {
  const visible = tag === "input" || tag === "textarea" || tag === "select" || tag === "form" ? "" : normalizeWhitespace(element.textContent);
  const name = visible || controlName(document, element, type);
  return [...name].slice(0, 160).join("");
}

function roleFor(tag: string, type: string): string {
  if (tag === "a") return "link";
  if (tag === "textarea") return "textbox";
  if (tag === "select") return "combobox";
  if (tag === "form") return "form";
  if (tag === "button") return "button";
  if (tag === "input") {
    if (type === "checkbox") return "checkbox";
    if (type === "radio") return "radio";
    if (type === "submit" || type === "button" || type === "reset" || type === "image") return "button";
    return "textbox";
  }
  if (/^h[1-6]$/u.test(tag)) return "heading";
  return "text";
}

export function parsePage(html: string, pageUrl: string): ParsedPage {
  const parsed = parseHTML(html) as { document: ParsedPage["document"] };
  const document = parsed.document;
  const baseUrl = documentBase(document, pageUrl);
  const controlIds = new Map<DomElement, string>();
  let controlIndex = 0;
  for (const control of Array.from(document.querySelectorAll("input,textarea,select,button"))) {
    controlIds.set(control, `c${controlIndex++}`);
  }
  const elements: ExtractedElement[] = [];
  for (const element of Array.from(document.querySelectorAll(interactiveSelector))) {
    const tag = element.tagName.toLowerCase();
    const type = tag === "input" ? inputType(element) : tag === "button" ? (attribute(element, "type").toLowerCase() || "submit") : tag;
    if (tag === "input" && type === "hidden") continue;
    if (isHidden(element)) continue;
    const role = roleFor(tag, type);
    const rawHref = tag === "a" ? attribute(element, "href") : "";
    const extracted: ExtractedElement = {
      index: elements.length,
      controlId: controlIds.get(element),
      role,
      name: elementName(document, element, tag, type),
      region: regionOf(element),
      tag,
      type,
      element,
    };
    if (rawHref) extracted.href = resolveAgainst(rawHref, baseUrl);
    if (tag === "input") extracted.inputType = type || "text";
    if (element.hasAttribute("disabled")) extracted.disabled = true;
    if (element.hasAttribute("readonly")) extracted.readonly = true;
    elements.push(extracted);
  }
  return { document, elements, controlIds, title: normalizeWhitespace(document.title), baseUrl, pageUrl };
}

export function publicElements(parsed: ParsedPage, makeRef: (index: number) => string, cursor?: string) {
  let offset = 0;
  if (cursor !== undefined) {
    offset = Number(cursor);
    if (!Number.isSafeInteger(offset) || offset < 0 || String(offset) !== cursor) return;
  }
  const page = parsed.elements.slice(offset, offset + MAX_ELEMENTS).map(element => ({
    ref: makeRef(element.index),
    ...(element.controlId === undefined ? {} : { controlId: element.controlId }),
    role: element.role,
    name: element.name,
    ...(element.href === undefined ? {} : { href: element.href }),
    ...(element.inputType === undefined ? {} : { inputType: element.inputType }),
    ...(element.disabled === undefined ? {} : { disabled: element.disabled }),
    ...(element.readonly === undefined ? {} : { readonly: element.readonly }),
    ...(element.region === undefined ? {} : { region: element.region }),
  }));
  const end = offset + page.length;
  return {
    elements: page,
    truncated: parsed.elements.length > end,
    nextCursor: parsed.elements.length > end ? String(end) : null,
  };
}

function removeIgnored(document: ParsedPage["document"]): void {
  for (const element of Array.from(document.querySelectorAll(ignoredContentSelector))) element.remove();
}

function asArray<Node>(nodes: ArrayLike<Node> | undefined): Node[] {
  return nodes ? Array.from(nodes) : [];
}

function markdownEscape(value: string): string {
  return value.replace(/([\\`*_[\]])/gu, "\\$1");
}

function resolveLink(raw: string | null, baseUrl: string): string {
  if (!raw) return "";
  try {
    return new URL(raw, baseUrl).href;
  } catch {
    return raw;
  }
}

function inlineMarkdown(node: DomNode, baseUrl: string): string {
  if (node.nodeType === 3) return markdownEscape(node.textContent.replace(/\s+/gu, " "));
  if (node.nodeType !== 1) return "";
  const tag = node.nodeName.toLowerCase();
  if (["script", "style", "noscript", "template", "svg"].includes(tag)) return "";
  if (tag === "br") return "\n";
  const children = asArray(node.childNodes).map(child => inlineMarkdown(child, baseUrl)).join("");
  if (tag === "a") {
    const text = children.trim() || node.getAttribute?.("href") || "";
    const href = resolveLink(node.getAttribute?.("href") ?? null, baseUrl);
    return href ? `[${text}](${href})` : text;
  }
  return children;
}

function blockMarkdown(node: DomNode, baseUrl: string, depth = 0): string[] {
  if (node.nodeType === 3) {
    const text = normalizeWhitespace(inlineMarkdown(node, baseUrl));
    return text ? [text] : [];
  }
  if (node.nodeType !== 1) return [];
  const tag = node.nodeName.toLowerCase();
  if (["script", "style", "noscript", "template", "svg", "nav", "header", "footer", "aside"].includes(tag)) return [];
  if (/^h[1-6]$/u.test(tag)) {
    const level = Number(tag[1]);
    const text = normalizeWhitespace(asArray(node.childNodes).map(child => inlineMarkdown(child, baseUrl)).join(""));
    return text ? [`${"#".repeat(level)} ${text}`] : [];
  }
  if (tag === "p") {
    const text = normalizeWhitespace(asArray(node.childNodes).map(child => inlineMarkdown(child, baseUrl)).join(""));
    return text ? [text] : [];
  }
  if (tag === "pre") {
    const text = node.textContent.replace(/^\n/u, "").replace(/\n$/u, "");
    return text ? ["```\n" + text + "\n```"] : [];
  }
  if (tag === "blockquote") {
    const lines = asArray(node.childNodes).flatMap(child => blockMarkdown(child, baseUrl, depth)).join("\n\n").split("\n");
    return [lines.map(line => line ? "> " + line : ">").join("\n")];
  }
  if (tag === "ul" || tag === "ol") {
    const rows: string[] = [];
    let number = 1;
    for (const child of asArray(node.childNodes)) {
      if (child.nodeType !== 1 || child.nodeName.toLowerCase() !== "li") continue;
      const marker = tag === "ul" ? "-" : `${number}.`;
      number++;
      const parts = asArray(child.childNodes).flatMap(grandchild => blockMarkdown(grandchild, baseUrl, depth + 1));
      const text = parts.length ? parts.join("\n") : normalizeWhitespace(asArray(child.childNodes).map(grandchild => inlineMarkdown(grandchild, baseUrl)).join(""));
      if (text) rows.push(`${marker} ${text}`.replace(/\n/gu, `\n${tag === "ul" ? "  " : "   "}`));
    }
    return rows.length ? [rows.join("\n")] : [];
  }
  if (tag === "li") {
    const text = normalizeWhitespace(asArray(node.childNodes).map(child => inlineMarkdown(child, baseUrl)).join(""));
    return text ? [`- ${text}`] : [];
  }
  if (tag === "br") return [];
  return asArray(node.childNodes).flatMap(child => blockMarkdown(child, baseUrl, depth));
}

export type ReadMode = "article" | "markdown" | "text";

export function extractContent(html: string, pageUrl: string, mode: ReadMode): string {
  const parsed = parseHTML(html) as { document: ParsedPage["document"] };
  const document = parsed.document;
  const body = document.body;
  if (!body) return "";
  if (mode === "text") {
    for (const element of Array.from(document.querySelectorAll("script,style,noscript,template,svg"))) element.remove();
    return normalizeWhitespace(body.textContent);
  }
  removeIgnored(document);
  const main = document.querySelector("main") ?? document.querySelector("article") ?? body;
  if (mode === "article") return normalizeWhitespace(main.textContent);
  const baseUrl = documentBase(document, pageUrl);
  return blockMarkdown(main as unknown as DomNode, baseUrl).join("\n\n").replace(/[ \t]+\n/gu, "\n").trim();
}
