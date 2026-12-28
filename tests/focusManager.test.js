import { describe, expect, it, vi } from 'vitest';
import { createFocusManager, getFocusableElements } from '../src/app/focusManager.js';

function createFakeElement(tag, { id = '', attrs = {}, focusable = true, rects = 1 } = {}) {
  const element = {
    tagName: tag.toUpperCase(),
    id,
    attrs: { ...attrs },
    children: [],
    focusCalls: 0,
    connect: true,
    focusable,
    rects,
    get isConnected() {
      return this.connect;
    },
    append(child) {
      child.parent = element;
      this.children.push(child);
      return child;
    },
    contains(node) {
      if (node === element) return true;
      return this.children.some((child) => child.contains(node));
    },
    closest() {
      return null;
    },
    getClientRects() {
      return Array.from({ length: this.rects });
    },
    hasAttribute(name) {
      return Object.prototype.hasOwnProperty.call(this.attrs, name);
    },
    getAttribute(name) {
      return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null;
    },
    setAttribute(name, value) {
      this.attrs[name] = String(value);
    },
    removeAttribute(name) {
      delete this.attrs[name];
    },
    focus() {
      this.focusCalls += 1;
      if (element.ownerDocument) element.ownerDocument.activeElement = element;
    },
    querySelectorAll() {
      return this.children;
    },
    querySelector(selector) {
      if (selector === '[data-autofocus]') {
        return this.children.find((child) => child.hasAttribute('data-autofocus')) || null;
      }
      return null;
    },
  };
  return element;
}

function setup() {
  const listeners = new Map();
  const byId = new Map();
  const doc = {
    body: createFakeElement('body'),
    activeElement: null,
    addEventListener(type, handler) {
      listeners.set(type, handler);
    },
    removeEventListener(type, handler) {
      if (listeners.get(type) === handler) listeners.delete(type);
    },
    getElementById(id) {
      return byId.get(id) || null;
    },
    dispatch(type, event) {
      const handler = listeners.get(type);
      if (handler) handler(event);
    },
    listeners,
  };
  const add = (tag, options = {}) => {
    const el = createFakeElement(tag, options);
    el.ownerDocument = doc;
    if (options.id) byId.set(options.id, el);
    return el;
  };

  const header = add('header', { id: 'app-header' });
  const view = add('main', { id: 'view-root' });
  const nav = add('nav', { id: 'bottom-nav' });
  const toast = add('div', { id: 'toast-root' });
  const modalRoot = add('div', { id: 'modal-root' });
  const sheetRoot = add('div', { id: 'sheet-root' });
  const trigger = add('button', { id: 'add-stock' });
  doc.activeElement = trigger;

  const dialog = add('div', { id: 'stock-dialog', attrs: { role: 'dialog' } });
  modalRoot.append(dialog);
  const closeButton = add('button', { id: 'close-modal', attrs: { 'aria-label': 'بستن' } });
  const autoInput = add('input', { id: 'stock-symbol', attrs: { 'data-autofocus': '' } });
  const submitButton = add('button', { id: 'submit-stock' });
  dialog.append(closeButton);
  dialog.append(autoInput);
  dialog.append(submitButton);
  dialog.querySelectorAll = () => [closeButton, autoInput, submitButton];

  const manager = createFocusManager({ documentRef: doc });
  return {
    doc,
    manager,
    elements: {
      header,
      view,
      nav,
      toast,
      modalRoot,
      sheetRoot,
      trigger,
      dialog,
      closeButton,
      autoInput,
      submitButton,
    },
  };
}

describe('focusManager', () => {
  it('moves initial focus into the dialog, marks background inert and restores focus on close', () => {
    const { doc, manager, elements } = setup();
    manager.sync({ root: elements.dialog });
    expect(manager.isActive()).toBe(true);
    expect(doc.activeElement).toBe(elements.autoInput);
    expect(elements.header.hasAttribute('inert')).toBe(true);
    expect(elements.view.getAttribute('aria-hidden')).toBe('true');
    expect(elements.nav.hasAttribute('inert')).toBe(true);
    expect(elements.sheetRoot.hasAttribute('inert')).toBe(true);
    expect(elements.modalRoot.hasAttribute('inert')).toBe(false);
    expect(elements.trigger.hasAttribute('inert')).toBe(false);

    manager.sync({ root: null });
    expect(manager.isActive()).toBe(false);
    expect(doc.activeElement).toBe(elements.trigger);
    expect(elements.header.hasAttribute('inert')).toBe(false);
    expect(elements.view.getAttribute('aria-hidden')).toBeNull();
    expect(elements.sheetRoot.hasAttribute('inert')).toBe(false);
  });

  it('prefers preferredFocusId when re-rendering an open overlay and still clears inert on close', () => {
    const { doc, manager, elements } = setup();
    manager.sync({ root: elements.dialog });
    manager.sync({ root: elements.dialog, preferredFocusId: 'submit-stock' });
    expect(doc.activeElement).toBe(elements.submitButton);
    manager.sync({ root: null });
    expect(elements.header.hasAttribute('inert')).toBe(false);
    expect(elements.nav.hasAttribute('inert')).toBe(false);
    expect(doc.activeElement).toBe(elements.trigger);
  });

  it('traps Tab and Shift+Tab inside the dialog', () => {
    const { doc, manager, elements } = setup();
    manager.sync({ root: elements.dialog });
    expect(doc.activeElement).toBe(elements.autoInput);
    doc.activeElement = elements.submitButton;
    const forward = { key: 'Tab', shiftKey: false, preventDefault: vi.fn() };
    doc.dispatch('keydown', forward);
    expect(forward.preventDefault).toHaveBeenCalled();
    expect(doc.activeElement).toBe(elements.closeButton);

    const backward = { key: 'Tab', shiftKey: true, preventDefault: vi.fn() };
    doc.dispatch('keydown', backward);
    expect(backward.preventDefault).toHaveBeenCalled();
    expect(doc.activeElement).toBe(elements.submitButton);

    const middle = { key: 'Tab', shiftKey: false, preventDefault: vi.fn() };
    doc.activeElement = elements.closeButton;
    doc.dispatch('keydown', middle);
    expect(middle.preventDefault).not.toHaveBeenCalled();

    const otherKey = { key: 'Enter', preventDefault: vi.fn() };
    doc.dispatch('keydown', otherKey);
    expect(otherKey.preventDefault).not.toHaveBeenCalled();
  });

  it('handles dialogs without focusable controls and keeps focus inside on re-render', () => {
    const { doc, manager, elements } = setup();
    const emptyDialog = createFakeElement('div', { id: 'empty-dialog' });
    emptyDialog.ownerDocument = doc;
    emptyDialog.querySelectorAll = () => [];
    elements.modalRoot.append(emptyDialog);
    manager.sync({ root: emptyDialog });
    expect(emptyDialog.getAttribute('tabindex')).toBe('-1');
    expect(doc.activeElement).toBe(emptyDialog);
    const tabEvent = { key: 'Tab', shiftKey: false, preventDefault: vi.fn() };
    doc.dispatch('keydown', tabEvent);
    expect(tabEvent.preventDefault).toHaveBeenCalled();
    expect(doc.activeElement).toBe(emptyDialog);

    // Re-render with a new dialog node moves focus into the new root.
    doc.activeElement = doc.body;
    const newDialog = createFakeElement('div', { id: 'new-dialog' });
    const newButton = createFakeElement('button', { id: 'new-button' });
    newDialog.ownerDocument = doc;
    newButton.ownerDocument = doc;
    newDialog.append(newButton);
    newDialog.querySelectorAll = () => [newButton];
    manager.sync({ root: newDialog });
    expect(doc.activeElement).toBe(newButton);
    manager.sync({ root: null });
    expect(manager.isActive()).toBe(false);
  });

  it('reset removes listeners and inert markers without focus restore', () => {
    const { doc, manager, elements } = setup();
    manager.sync({ root: elements.dialog });
    expect(doc.listeners.has('keydown')).toBe(true);
    manager.reset();
    expect(doc.listeners.has('keydown')).toBe(false);
    expect(manager.isActive()).toBe(false);
    expect(elements.header.hasAttribute('inert')).toBe(false);
    expect(doc.activeElement).not.toBe(elements.trigger);
  });

  it('filters hidden, aria-hidden, disconnected and zero-rect focusables', () => {
    const hidden = createFakeElement('button', { attrs: { hidden: '' } });
    const ariaHidden = createFakeElement('button', { attrs: { 'aria-hidden': 'true' } });
    const zeroRect = createFakeElement('button', { rects: 0 });
    const insideHidden = createFakeElement('button');
    insideHidden.closest = (selector) => (selector === '[hidden]' ? {} : null);
    const visible = createFakeElement('button');
    const root = { querySelectorAll: () => [hidden, ariaHidden, zeroRect, insideHidden, visible] };
    expect(getFocusableElements(root)).toEqual([visible]);
    expect(getFocusableElements(null)).toEqual([]);
  });
});
