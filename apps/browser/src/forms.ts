import type { DomElement, ExtractedElement, ParsedPage } from "./dom.js";

export const UNCHECKED = "__executor_browser_unchecked_7f3f4ca9__";
const textInputTypes = new Set(["", "text", "search", "email", "url", "tel", "number"]);
const truthy = new Set(["on", "true", "1", "yes"]);
const falsy = new Set(["off", "false", "0", "no", ""]);

type Control = {
  element: DomElement;
  tag: string;
  type: string;
  name: string;
  controlId?: string;
  disabled: boolean;
  readonly: boolean;
};

function attr(element: DomElement, name: string): string {
  return element.getAttribute(name) ?? "";
}

function control(parsed: ParsedPage, element: DomElement): Control {
  const tag = element.tagName.toLowerCase();
  const type = tag === "input" ? (attr(element, "type").toLowerCase() || "text") : tag === "button" ? (attr(element, "type").toLowerCase() || "submit") : tag;
  return {
    element, tag, type,
    name: attr(element, "name"),
    controlId: parsed.controlIds.get(element),
    disabled: element.hasAttribute("disabled"),
    readonly: element.hasAttribute("readonly"),
  };
}

export function fillable(target: ExtractedElement): boolean {
  if (target.tag === "textarea" || target.tag === "select") return true;
  if (target.tag !== "input") return false;
  return textInputTypes.has(target.type) || target.type === "checkbox" || target.type === "radio";
}

export function fillValue(target: ExtractedElement, value: string):
  { ok: true; stored: string; shown: string } | { ok: false; status: "invalid_input" | "unsupported_action"; detail: string } {
  if (!fillable(target)) return { ok: false, status: "unsupported_action", detail: "control_is_not_fillable" };
  if (target.disabled || target.readonly) return { ok: false, status: "unsupported_action", detail: "control_is_disabled_or_readonly" };
  if (value.length > 4096) return { ok: false, status: "invalid_input", detail: "value_too_long" };
  if (target.tag === "select") {
    const values = Array.from(target.element.querySelectorAll("option")).map(option => option.hasAttribute("value") ? attr(option, "value") : option.textContent.trim());
    if (!values.includes(value)) return { ok: false, status: "invalid_input", detail: "select_value_not_present" };
    return { ok: true, stored: value, shown: value };
  }
  if (target.type === "checkbox") {
    const lowered = value.toLowerCase();
    if (truthy.has(lowered)) {
      const checkedValue = target.element.hasAttribute("value") ? attr(target.element, "value") : "on";
      return { ok: true, stored: checkedValue, shown: checkedValue };
    }
    if (falsy.has(lowered)) return { ok: true, stored: UNCHECKED, shown: "off" };
    return { ok: false, status: "invalid_input", detail: "checkbox_value_must_be_on_or_off" };
  }
  if (target.type === "radio") {
    const lowered = value.toLowerCase();
    if (!truthy.has(lowered)) return { ok: false, status: "unsupported_action", detail: "radio_cannot_be_unchecked" };
    const checkedValue = target.element.hasAttribute("value") ? attr(target.element, "value") : "on";
    return { ok: true, stored: checkedValue, shown: checkedValue };
  }
  return { ok: true, stored: value, shown: value };
}

function isSubmitTarget(item: Control): boolean {
  if (item.tag === "button") return item.type === "submit";
  return item.tag === "input" && item.type === "submit";
}

function effectiveValue(item: Control, states: ReadonlyMap<string, string>): string {
  if (item.controlId && states.has(item.controlId)) return states.get(item.controlId) ?? "";
  if (item.tag === "textarea") return item.element.textContent;
  if (item.tag === "select") {
    const options = Array.from(item.element.querySelectorAll("option"));
    const selected = options.find(option => option.hasAttribute("selected")) ?? options[0];
    return selected ? (selected.hasAttribute("value") ? attr(selected, "value") : selected.textContent.trim()) : "";
  }
  return attr(item.element, "value");
}

function effectivelyChecked(item: Control, states: ReadonlyMap<string, string>): boolean {
  if (item.controlId && states.has(item.controlId)) return states.get(item.controlId) !== UNCHECKED;
  return item.element.hasAttribute("checked");
}

function selectValues(item: Control, states: ReadonlyMap<string, string>): string[] {
  if (item.controlId && states.has(item.controlId)) return [states.get(item.controlId) ?? ""];
  const options = Array.from(item.element.querySelectorAll("option"));
  const selected = options.filter(option => option.hasAttribute("selected"));
  const chosen = selected.length ? selected : options.slice(0, 1);
  return chosen.map(option => option.hasAttribute("value") ? attr(option, "value") : option.textContent.trim());
}

function resolve(raw: string, baseUrl: string): string {
  return new URL(raw, baseUrl).href;
}

export type PreparedSubmission =
  | { ok: true; method: "GET" | "POST"; url: string; body?: string; contentType?: string }
  | { ok: false; status: "javascript_required" | "unsupported_action" | "invalid_input"; detail: string };

export function prepareSubmission(
  parsed: ParsedPage,
  target: ExtractedElement,
  stateRows: readonly { control_id: string; value: string }[],
): PreparedSubmission {
  const states = new Map(stateRows.map(row => [row.control_id, row.value] as const));
  const targetControl = target.tag === "form" ? undefined : control(parsed, target.element);
  if (targetControl?.disabled) return { ok: false, status: "unsupported_action", detail: "submitter_is_disabled" };
  if (target.element.hasAttribute("onclick")) return { ok: false, status: "javascript_required", detail: "handler_requires_javascript" };

  let form: DomElement | null;
  let submitter: Control | undefined;
  if (target.tag === "form") {
    form = target.element;
  } else if (targetControl && isSubmitTarget(targetControl)) {
    form = target.element.closest("form");
    submitter = targetControl;
  } else if (targetControl && (target.tag === "button" || target.tag === "input")) {
    return { ok: false, status: "javascript_required", detail: "button_does_not_declare_form_submission" };
  } else {
    return { ok: false, status: "unsupported_action", detail: "ref_is_not_a_form_or_submitter" };
  }
  if (!form) return { ok: false, status: "javascript_required", detail: "submitter_has_no_form" };

  const enctype = (submitter ? attr(submitter.element, "formenctype") : "") || attr(form, "enctype") || "application/x-www-form-urlencoded";
  if (enctype.toLowerCase().startsWith("multipart/form-data")) {
    return { ok: false, status: "unsupported_action", detail: "multipart_forms_are_not_supported" };
  }
  if (enctype.toLowerCase() !== "application/x-www-form-urlencoded") {
    return { ok: false, status: "unsupported_action", detail: "form_encoding_is_not_supported" };
  }
  const methodText = ((submitter ? attr(submitter.element, "formmethod") : "") || attr(form, "method") || "get").toUpperCase();
  if (methodText !== "GET" && methodText !== "POST") return { ok: false, status: "unsupported_action", detail: "form_method_is_not_supported" };
  const method = methodText as "GET" | "POST";
  let action: URL;
  try {
    const rawAction = (submitter ? attr(submitter.element, "formaction") : "") || attr(form, "action");
    action = new URL(resolve(rawAction || parsed.pageUrl, parsed.baseUrl));
  } catch {
    return { ok: false, status: "invalid_input", detail: "form_action_is_invalid" };
  }

  const fields: [string, string][] = [];
  for (const element of Array.from(form.querySelectorAll("input,textarea,select,button"))) {
    const item = control(parsed, element);
    if (!item.name || item.disabled) continue;
    if (submitter && item.element === submitter.element) {
      fields.push([item.name, attr(item.element, "value")]);
      continue;
    }
    if (item.tag === "button") continue;
    if (item.tag === "input" && ["submit", "button", "reset", "image"].includes(item.type)) continue;
    if (item.type === "checkbox" || item.type === "radio") {
      if (effectivelyChecked(item, states)) fields.push([item.name, effectiveValue(item, states) || "on"]);
      continue;
    }
    if (item.tag === "select") {
      for (const value of selectValues(item, states)) fields.push([item.name, value]);
      continue;
    }
    fields.push([item.name, effectiveValue(item, states)]);
  }

  const encoded = new URLSearchParams();
  for (const [name, value] of fields) encoded.append(name, value);
  const body = encoded.toString();
  if (method === "GET") {
    action.search = body;
    return { ok: true, method, url: action.href };
  }
  return { ok: true, method, url: action.href, body, contentType: "application/x-www-form-urlencoded" };
}
