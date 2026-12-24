import { useEffect, useRef } from 'react';
import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';

interface LayerEntry {
  id: string;
  close: () => void;
  pushedHistory: boolean;
}

const layerStack: LayerEntry[] = [];
let nextLayerSeq = 1;
let ignoreNextPopCount = 0;
let listenersInitialized = false;
let fallbackHandler: (() => boolean) | null = null;

/**
 * Closes the topmost open overlay layer (modal, drawer, More menu, editor, etc.).
 * Returns true if a layer was closed, false otherwise.
 */
export function closeTopBackLayer(fromPopState = false): boolean {
  const top = layerStack.pop();
  if (!top) return false;

  if (!fromPopState && top.pushedHistory) {
    // Only pop the browser history entry if it belongs to this layer
    const state = window.history.state;
    if (state && state.__aarambhLayerId === top.id) {
      ignoreNextPopCount += 1;
      window.history.back();
    }
  }

  top.close();
  return true;
}

function handlePopState() {
  if (ignoreNextPopCount > 0) {
    ignoreNextPopCount -= 1;
    return;
  }

  if (layerStack.length > 0) {
    closeTopBackLayer(true);
    return;
  }

  // If no modal/drawer/editor layer is open, run the app-level fallback (e.g. switch tab -> Dashboard)
  if (fallbackHandler) {
    const handled = fallbackHandler();
    if (handled) {
      // Keep the user inside the SPA when returning to Dashboard
      window.history.pushState({ __aarambhRoot: true }, '');
    }
  }
}

export function setBackButtonFallback(handler: (() => boolean) | null): () => void {
  fallbackHandler = handler;
  ensureGlobalBackListeners();
  return () => {
    if (fallbackHandler === handler) {
      fallbackHandler = null;
    }
  };
}

export function ensureGlobalBackListeners() {
  if (listenersInitialized || typeof window === 'undefined') return;
  listenersInitialized = true;

  window.addEventListener('popstate', handlePopState);

  if (Capacitor.isNativePlatform()) {
    void CapApp.addListener('backButton', () => {
      // 1. Close topmost open modal, drawer, More sheet, or Invoice Editor
      if (closeTopBackLayer(false)) {
        return;
      }
      // 2. If on a non-Dashboard tab, navigate back to Dashboard
      if (fallbackHandler && fallbackHandler()) {
        return;
      }
      // 3. Only exit the native app when already on Dashboard with no overlays open
      void CapApp.exitApp();
    });
  }
}

/**
 * Registers an open modal, drawer, sheet, or sub-view on the global Back button stack.
 * Handles both browser/gesture popstate and Capacitor native Android backButton events.
 */
export function useBackLayer(isOpen: boolean, onClose: () => void) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!isOpen) return;
    ensureGlobalBackListeners();

    const id = `layer_${nextLayerSeq++}`;
    let pushedHistory = false;
    try {
      window.history.pushState({ __aarambhLayerId: id, layer: 'modal' }, '');
      pushedHistory = true;
    } catch {
      pushedHistory = false;
    }

    const entry: LayerEntry = {
      id,
      pushedHistory,
      close: () => onCloseRef.current(),
    };
    layerStack.push(entry);

    return () => {
      const idx = layerStack.findIndex((item) => item.id === id);
      if (idx !== -1) {
        const [removed] = layerStack.splice(idx, 1);
        if (removed.pushedHistory) {
          const state = window.history.state;
          if (state && state.__aarambhLayerId === removed.id) {
            ignoreNextPopCount += 1;
            window.history.back();
          }
        }
      }
    };
  }, [isOpen]);
}
