/**
 * Minimal Node-only DOM/event stubs for unit-testing app action handlers.
 * No jsdom/happy-dom dependency; pure fake elements with selector matching and event capture.
 */

function camelCaseData(name) {
  return name.slice('data-'.length).replace(/-([a-z])/g, (_match, letter) => letter.toUpperCase());
}

export class FakeClassList {
  constructor(element) {
    this.element = element;
    this.tokens = new Set();
  }

  add(...names) {
    for (const name of names) {
      if (name) this.tokens.add(String(name));
    }
  }

  remove(...names) {
    for (const name of names) this.tokens.delete(String(name));
  }

  contains(name) {
    return this.tokens.has(String(name));
  }

  toggle(name, force) {
    const token = String(name);
    if (force === undefined) {
      if (this.tokens.has(token)) {
        this.tokens.delete(token);
        return false;
      }
      this.tokens.add(token);
      return true;
    }
    if (force) {
      this.tokens.add(token);
      return true;
    }
    this.tokens.delete(token);
    return false;
  }

  toString() {
    return [...this.tokens].join(' ');
  }
}

function attributeValue(element, name) {
  if (name.startsWith('data-')) {
    const key = camelCaseData(name);
    if (element.dataset && Object.prototype.hasOwnProperty.call(element.dataset, key)) {
      return String(element.dataset[key]);
    }
    if (element.hasAttribute(name)) return element.getAttribute(name);
    return null;
  }
  if (name === 'id') return element.id || null;
  if (name === 'class') {
    const attr = element.getAttribute('class');
    return attr !== null ? attr : element.classList.toString();
  }
  if (name === 'type') return element.type || element.getAttribute('type');
  if (name === 'role') return element.role || element.getAttribute('role');
  if (name === 'value' && element.value !== undefined && element.value !== '') {
    return String(element.value);
  }
  return element.getAttribute(name);
}

function matchSimpleSelector(element, simple) {
  const rest = simple.trim();
  if (!rest) return false;
  let matchedTag = false;
  let expectTag = false;
  let expectId = false;
  let expectClass = false;
  let expectAttrName = false;
  let expectAttrValue = false;
  let attrName = '';
  let attrOperator = null;
  let attrQuote = '';
  let attrValue = '';
  let attrBracket = false;
  let inNot = false;
  let notDepth = 0;
  let notContent = '';

  for (let i = 0; i < rest.length; i += 1) {
    const ch = rest[i];
    if (!matchedTag && [' ', '>', '\t', '\n'].includes(ch)) continue;
    if (inNot) {
      if (ch === '(' && notContent.length === 0) continue;
      if (ch === '(') {
        notDepth += 1;
        notContent += ch;
        continue;
      }
      if (ch === ')') {
        if (notDepth === 0) {
          inNot = false;
          if (matchSimpleSelector(element, notContent)) return false;
          notContent = '';
          continue;
        }
        notDepth -= 1;
        notContent += ch;
        continue;
      }
      notContent += ch;
      continue;
    }
    if (expectAttrName) {
      if (ch === ']') {
        expectAttrName = false;
        expectAttrValue = false;
        attrBracket = false;
        if (!checkAttr(element, attrName, attrOperator, attrValue)) return false;
        attrName = '';
        attrOperator = null;
        attrValue = '';
        continue;
      }
      if (ch === '=' && !expectAttrValue) {
        expectAttrValue = true;
        attrOperator = attrName.endsWith('*') ? '*' : '=';
        if (attrOperator === '*') attrName = attrName.slice(0, -1);
        continue;
      }
      if (expectAttrValue) {
        if (ch === '"' || ch === "'") {
          if (!attrQuote) {
            attrQuote = ch;
            continue;
          }
          if (attrQuote === ch) {
            attrQuote = '';
            continue;
          }
        }
        attrValue += ch;
        continue;
      }
      attrName += ch;
      continue;
    }
    if (expectClass) {
      let className = '';
      while (i < rest.length && !['.', '#', '[', ':'].includes(rest[i])) {
        className += rest[i];
        i += 1;
      }
      i -= 1;
      expectClass = false;
      if (!element.classList.contains(className)) return false;
      continue;
    }
    if (expectId) {
      let id = '';
      while (i < rest.length && !['.', '#', '[', ':'].includes(rest[i])) {
        id += rest[i];
        i += 1;
      }
      i -= 1;
      expectId = false;
      if (element.id !== id) return false;
      continue;
    }
    if (ch === '#') {
      expectId = true;
      continue;
    }
    if (ch === '.') {
      expectClass = true;
      continue;
    }
    if (ch === '[') {
      expectAttrName = true;
      attrBracket = true;
      continue;
    }
    if (ch === ':') {
      if (rest.slice(i, i + 5) === ':not(') {
        inNot = true;
        notContent = '';
        notDepth = 0;
        i += 4;
        continue;
      }
      if (rest.slice(i, i + 8) === ':checked') {
        if (!element.checked) return false;
        i += 7;
        continue;
      }
      return false;
    }
    if (!matchedTag && !expectTag) {
      // Tag name before a delimiter.
      let tagName = '';
      while (i < rest.length && !['.', '#', '[', ':'].includes(rest[i])) {
        tagName += rest[i];
        i += 1;
      }
      i -= 1;
      const wanted = tagName.trim().toUpperCase();
      if (wanted && wanted !== '*' && element.tagName.toUpperCase() !== wanted) return false;
      matchedTag = true;
      expectTag = false;
      continue;
    }
  }
  if (expectClass || expectId || expectAttrName || attrBracket) return false;
  return true;
}

function checkAttr(element, name, operator, value) {
  const actual = attributeValue(element, name);
  if (operator === null) return actual !== null;
  if (operator === '=') return actual === value;
  if (operator === '*') return actual !== null && String(actual).includes(String(value));
  return actual === value;
}

const SELECTOR_CACHE = new Map();

function parseSelector(selector) {
  if (SELECTOR_CACHE.has(selector)) return SELECTOR_CACHE.get(selector);
  const groups = [];
  let current = '';
  let bracketDepth = 0;
  let parenDepth = 0;
  for (const ch of selector) {
    if (ch === '[') bracketDepth += 1;
    if (ch === ']') bracketDepth -= 1;
    if (ch === '(') parenDepth += 1;
    if (ch === ')') parenDepth -= 1;
    if (ch === ',' && bracketDepth === 0 && parenDepth === 0) {
      groups.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  if (current.trim()) groups.push(current.trim());
  const parsed = groups.map((group) => group.split(/\s+/).filter(Boolean));
  SELECTOR_CACHE.set(selector, parsed);
  return parsed;
}

export function matchesSelector(element, selector) {
  if (!element || typeof selector !== 'string') return false;
  const groups = parseSelector(selector);
  return groups.some((parts) => {
    if (parts.length === 0) return false;
    if (!matchSimpleSelector(element, parts[parts.length - 1])) return false;
    let ancestor = element.parentNode;
    for (let index = parts.length - 2; index >= 0; index -= 1) {
      while (ancestor && !matchSimpleSelector(ancestor, parts[index])) {
        ancestor = ancestor.parentNode;
      }
      if (!ancestor) return false;
      ancestor = ancestor.parentNode;
    }
    return true;
  });
}

export class FakeElement {
  constructor(tagName = 'div', env = null) {
    this.env = env;
    this.tagName = String(tagName || 'div').toUpperCase();
    this.id = '';
    this.value = '';
    this.checked = false;
    this.type = '';
    this.role = '';
    this.textContent = '';
    this.innerHTML = '';
    this.hidden = false;
    this.disabled = false;
    this.dataset = {};
    this.style = {};
    this.attributes = new Map();
    this.classList = new FakeClassList(this);
    this.children = [];
    this.parentNode = null;
    this.files = [];
    this.href = '';
    this.download = '';
    this.focusCount = 0;
    this.clickCount = 0;
    this.scrolledIntoView = [];
    this.listeners = new Map();
    this.removed = false;
    this.selected = false;
    this.cssText = '';
    this.ownerDocument = env?.document || null;
    this.isConnected = true;
  }

  setAttribute(name, value) {
    const key = String(name);
    const text = String(value);
    this.attributes.set(key, text);
    if (key === 'id') this.id = text;
    if (key === 'type') this.type = text;
    if (key === 'role') this.role = text;
    if (key === 'value') this.value = text;
    if (key === 'class') {
      this.className = text;
      for (const token of text.split(/\s+/).filter(Boolean)) this.classList.add(token);
    }
    if (key.startsWith('data-')) {
      this.dataset[camelCaseData(key)] = text;
    }
  }

  getAttribute(name) {
    const key = String(name);
    if (this.attributes.has(key)) return this.attributes.get(key);
    if (key === 'aria-expanded' && this.ariaExpanded !== undefined) return String(this.ariaExpanded);
    return null;
  }

  removeAttribute(name) {
    const key = String(name);
    this.attributes.delete(key);
    if (key.startsWith('data-')) {
      delete this.dataset[camelCaseData(key)];
    }
  }

  getAttributeNames() {
    return [...this.attributes.keys()];
  }

  hasAttribute(name) {
    const key = String(name);
    if (this.attributes.has(key)) return true;
    if (key === 'aria-expanded' && this.ariaExpanded !== undefined) return true;
    return false;
  }

  matches(selector) {
    return matchesSelector(this, selector);
  }

  closest(selector) {
    let current = this;
    while (current) {
      if (current.matches(selector)) return current;
      current = current.parentNode;
    }
    return null;
  }

  querySelectorAll(selector) {
    const found = [];
    const walk = (node) => {
      for (const child of node.children) {
        if (matchesSelector(child, selector)) found.push(child);
        walk(child);
      }
    };
    walk(this);
    return found;
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }

  appendChild(child) {
    if (!child) return child;
    if (child.parentNode && child.parentNode !== this) {
      const index = child.parentNode.children.indexOf(child);
      if (index >= 0) child.parentNode.children.splice(index, 1);
    }
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  remove() {
    if (this.parentNode) {
      const index = this.parentNode.children.indexOf(this);
      if (index >= 0) this.parentNode.children.splice(index, 1);
    }
    this.parentNode = null;
    this.removed = true;
  }

  contains(node) {
    if (!node) return false;
    if (node === this) return true;
    return this.children.some((child) => child.contains(node));
  }

  addEventListener(type, listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(listener);
  }

  removeEventListener(type, listener) {
    const list = this.listeners.get(type);
    if (!list) return;
    const index = list.indexOf(listener);
    if (index >= 0) list.splice(index, 1);
  }

  dispatchEvent(event) {
    const type = event?.type;
    const list = this.listeners.get(type) || [];
    for (const listener of list) listener(event);
    return true;
  }

  focus(options) {
    this.focusCount += 1;
    this.lastFocusOptions = options;
    if (this.env?.document) this.env.document.activeElement = this;
    if (typeof this.onFocus === 'function') this.onFocus(options);
  }

  blur() {
    if (this.env?.document?.activeElement === this) {
      this.env.document.activeElement = this.env.document.body;
    }
  }

  click() {
    this.clickCount += 1;
    this.lastClickEvent = { target: this, preventDefault() {} };
    this.dispatchEvent({ type: 'click', target: this, preventDefault() {} });
  }

  select() {
    this.selected = true;
    this.selectionStart = 0;
    this.selectionEnd = String(this.value).length;
  }

  scrollIntoView(options) {
    this.scrolledIntoView.push(options || {});
  }

  getClientRects() {
    return [];
  }
}

export class FakeHTMLElement extends FakeElement {}

export class FakeFormElement extends FakeHTMLElement {}

function createElementFactory(env) {
  return function createElement(tagName, options = {}) {
    const tag = String(tagName || 'div');
    const Ctor = tag.toLowerCase() === 'form' ? FakeFormElement : FakeHTMLElement;
    const element = new Ctor(tag, env);
    applyElementOptions(element, options);
    env.allElements.push(element);
    env.created.push(element);
    return element;
  };
}

function applyElementOptions(element, options = {}) {
  if (!options || typeof options !== 'object') return element;
  const skip = new Set(['tagName', 'parent', 'parentId', 'dataset', 'style', 'attributes', 'classList']);
  for (const [key, value] of Object.entries(options)) {
    if (skip.has(key)) continue;
    if (key === 'innerHTML') {
      element.innerHTML = value;
      continue;
    }
    element[key] = value;
  }
  if (options.dataset && typeof options.dataset === 'object') {
    for (const [key, value] of Object.entries(options.dataset)) {
      element.dataset[key] = value === null || value === undefined ? value : String(value);
    }
  }
  if (options.style && typeof options.style === 'object') {
    Object.assign(element.style, options.style);
  }
  if (options.classList) {
    const names = Array.isArray(options.classList)
      ? options.classList
      : String(options.classList).split(/\s+/);
    for (const name of names) {
      if (name) element.classList.add(name);
    }
  }
  if (options.attributes && typeof options.attributes === 'object') {
    for (const [name, value] of Object.entries(options.attributes)) {
      element.setAttribute(name, value);
    }
  }
  if (options.id) element.id = String(options.id);
  if (options.tagName) element.tagName = String(options.tagName).toUpperCase();
  return element;
}

function normalizeEvent(event, type) {
  const result = { type, defaultPrevented: false, ...event };
  if (typeof result.preventDefault !== 'function') {
    result.preventDefault = function preventDefault() {
      result.defaultPrevented = true;
    };
  }
  if (typeof result.stopPropagation !== 'function') {
    result.stopPropagation = function stopPropagation() {
      result.propagationStopped = true;
    };
  }
  return result;
}

export function createDomEnvironment(options = {}) {
  const env = {
    created: [],
    allElements: [],
    documentListeners: new Map(),
    windowListeners: new Map(),
    createdUrls: [],
    revokedUrls: [],
    clipboardCalls: [],
    execCommandCalls: [],
    fetchCalls: [],
    scrollCalls: [],
    reloadCount: 0,
    execCommandResult: true,
    fetchImpl: options.fetchImpl || null,
    uninstall: null,
  };
  env.createElement = createElementFactory(env);
  env.register = (id, elementOptions = {}) => {
    const existing = env.document?.getElementById(id) || null;
    let element = existing;
    if (!element) {
      element = env.createElement(elementOptions.tagName || 'div', { ...elementOptions, id });
    } else {
      applyElementOptions(element, { ...elementOptions, id });
    }
    env.elementRegistry.set(String(id), element);
    return element;
  };
  env.elementRegistry = new Map();
  env.setClipboard = (writeText) => {
    if (!writeText) {
      delete env.navigator.clipboard;
      return;
    }
    env.navigator.clipboard = {
      writeText: async (text) => {
        env.clipboardCalls.push(text);
        return writeText(text, env);
      },
    };
  };
  env.setExecCommandResult = (result) => {
    env.execCommandResult = result;
  };
  env.fireDocument = (type, event = {}) => {
    const normalized = normalizeEvent(event, type);
    const listeners = env.documentListeners.get(type) || [];
    for (const listener of [...listeners]) listener(normalized);
    return normalized;
  };
  env.fireWindow = (type, event = {}) => {
    const normalized = normalizeEvent(event, type);
    const listeners = env.windowListeners.get(type) || [];
    for (const listener of [...listeners]) listener(normalized);
    return normalized;
  };

  const documentElement = new FakeHTMLElement('html', env);
  const body = new FakeHTMLElement('body', env);
  documentElement.appendChild(body);
  env.allElements.push(documentElement, body);

  env.document = {
    title: '',
    visibilityState: options.visibilityState || 'visible',
    activeElement: body,
    documentElement,
    body,
    head: new FakeHTMLElement('head', env),
    getElementById: (id) => env.elementRegistry.get(String(id)) || null,
    createElement: (tagName) => env.createElement(tagName),
    querySelector: (selector) => env.document.querySelectorAll(selector)[0] || null,
    querySelectorAll: (selector) =>
      env.allElements.filter((element) => !element.removed && matchesSelector(element, selector)),
    addEventListener: (type, listener) => {
      if (!env.documentListeners.has(type)) env.documentListeners.set(type, []);
      env.documentListeners.get(type).push(listener);
    },
    removeEventListener: (type, listener) => {
      const list = env.documentListeners.get(type);
      if (!list) return;
      const index = list.indexOf(listener);
      if (index >= 0) list.splice(index, 1);
    },
    execCommand: (command) => {
      env.execCommandCalls.push(String(command));
      return Boolean(env.execCommandResult);
    },
  };
  documentElement.ownerDocument = env.document;
  body.ownerDocument = env.document;

  env.window = {
    document: env.document,
    location: {
      search: '',
      reload: () => {
        env.reloadCount += 1;
      },
    },
    addEventListener: (type, listener) => {
      if (!env.windowListeners.has(type)) env.windowListeners.set(type, []);
      env.windowListeners.get(type).push(listener);
    },
    removeEventListener: (type, listener) => {
      const list = env.windowListeners.get(type);
      if (!list) return;
      const index = list.indexOf(listener);
      if (index >= 0) list.splice(index, 1);
    },
    scrollTo: (args) => {
      env.scrollCalls.push(args);
    },
  };

  env.navigator = {
    onLine: true,
    userAgent: 'NodeTestAgent',
    platform: 'NodeTest',
    maxTouchPoints: 0,
    serviceWorker: undefined,
  };
  if (options.clipboard) env.setClipboard(options.clipboard);
  if (options.visibilityState) env.document.visibilityState = options.visibilityState;

  env.registeredNames = [];
  const elements = options.elements || {};
  for (const [id, elementOptions] of Object.entries(elements)) {
    const opts = typeof elementOptions === 'function' ? elementOptions(env) : elementOptions;
    env.register(id, opts || {});
    env.registeredNames.push(id);
  }
  for (const [id, elementOptions] of Object.entries(elements)) {
    const opts = typeof elementOptions === 'function' ? elementOptions(env) : elementOptions;
    if (!opts) continue;
    if (opts.parentId) {
      const child = env.document.getElementById(id);
      const parent = env.document.getElementById(opts.parentId);
      if (child && parent) parent.appendChild(child);
    } else if (opts.parent && opts.parent.appendChild) {
      const child = env.document.getElementById(id);
      if (child) opts.parent.appendChild(child);
    }
  }

  env.install = (target = globalThis) => {
    if (env.uninstall) return env;
    const savedDescriptors = new Map();
    const setGlobal = (name, value) => {
      if (!savedDescriptors.has(name)) {
        savedDescriptors.set(name, Object.getOwnPropertyDescriptor(target, name));
      }
      Object.defineProperty(target, name, {
        configurable: true,
        writable: true,
        enumerable: true,
        value,
      });
    };
    setGlobal('document', env.document);
    setGlobal('window', env.window);
    setGlobal('navigator', env.navigator);
    setGlobal('HTMLElement', FakeHTMLElement);
    setGlobal('HTMLFormElement', FakeFormElement);
    setGlobal('Element', FakeElement);
    setGlobal('Node', FakeElement);
    setGlobal('requestAnimationFrame', (callback) => {
      callback();
      return 1;
    });
    setGlobal('cancelAnimationFrame', () => {});
    const fetchStub = async (url, init) => {
      env.fetchCalls.push({ url: String(url), init });
      if (env.fetchImpl) return env.fetchImpl(url, init);
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ currentTime: '2026-12-23T06:30:00.000Z' }),
      };
    };
    setGlobal('fetch', fetchStub);

    let savedUrl = null;
    if (target.URL) {
      savedUrl = {
        create: Object.getOwnPropertyDescriptor(target.URL, 'createObjectURL'),
        revoke: Object.getOwnPropertyDescriptor(target.URL, 'revokeObjectURL'),
      };
      target.URL.createObjectURL = (blob) => {
        const url = `blob:stub-${env.createdUrls.length + 1}`;
        env.createdUrls.push({ url, blob });
        return url;
      };
      target.URL.revokeObjectURL = (url) => {
        env.revokedUrls.push(url);
      };
    }

    env.uninstall = () => {
      for (const [name, descriptor] of savedDescriptors.entries()) {
        if (descriptor) Object.defineProperty(target, name, descriptor);
        else delete target[name];
      }
      if (target.URL && savedUrl) {
        if (savedUrl.create) Object.defineProperty(target.URL, 'createObjectURL', savedUrl.create);
        else delete target.URL.createObjectURL;
        if (savedUrl.revoke) Object.defineProperty(target.URL, 'revokeObjectURL', savedUrl.revoke);
        else delete target.URL.revokeObjectURL;
      }
      env.uninstall = null;
    };
    return env;
  };

  env.restore = () => {
    env.uninstall?.();
  };

  return env;
}

export function installDomStubsGlobals(env, target = globalThis) {
  return env.install(target);
}
