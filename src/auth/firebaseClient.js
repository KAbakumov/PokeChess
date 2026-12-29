/**
 * Browser Firebase Auth client wrapper (Google Sign-In via popup only).
 * Loads public Firebase web config at runtime from /api/firebase-config
 * (populated via Cloud Run environment variables) so no API keys are ever
 * committed to the public repository or embedded in static bundles.
 */

import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  getAuth,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
} from 'firebase/auth';

let authInstance = null;
let authInitPromise = null;
let firebaseAuthUnsub = null;
let lastFirebaseUser = null;
let testAuthUser = null;
const authListeners = new Set();

function isLocalhostHost() {
  if (typeof window === 'undefined') return false;
  return window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost';
}

function makeTestToken(u) {
  return `test-token:${encodeURIComponent(u.uid)}:${encodeURIComponent(u.email || `${u.uid}@test.local`)}:${encodeURIComponent(u.displayName || u.uid)}`;
}

function toAppUser(fbUser) {
  if (!fbUser) return null;
  return {
    uid: fbUser.uid,
    email: fbUser.email || '',
    displayName: fbUser.displayName || '',
    photoURL: fbUser.photoURL || '',
    isTest: false,
  };
}

function notifyListeners(user) {
  for (const cb of authListeners) {
    try { cb(user); } catch {}
  }
}

async function ensureFirebaseAuth() {
  if (authInstance) return authInstance;
  if (authInitPromise) return authInitPromise;

  authInitPromise = (async () => {
    try {
      const res = await fetch('/api/firebase-config', { cache: 'no-store' });
      if (!res.ok) return null;
      const data = await res.json();
      if (!data?.configured || !data.config?.apiKey) return null;

      const fbApp = getApps().length ? getApp() : initializeApp(data.config);
      authInstance = getAuth(fbApp);

      if (!firebaseAuthUnsub) {
        firebaseAuthUnsub = onAuthStateChanged(authInstance, (fbUser) => {
          lastFirebaseUser = toAppUser(fbUser);
          if (!testAuthUser) {
            notifyListeners(lastFirebaseUser);
          }
        });
      }
      return authInstance;
    } catch {
      return null;
    } finally {
      if (!authInstance) authInitPromise = null;
    }
  })();

  return authInitPromise;
}

export function observeAuth(callback) {
  authListeners.add(callback);
  if (testAuthUser) {
    queueMicrotask(() => {
      try { callback(testAuthUser); } catch {}
    });
  } else {
    void ensureFirebaseAuth().then((auth) => {
      if (!auth && !testAuthUser) {
        try { callback(null); } catch {}
      } else if (auth && !testAuthUser && lastFirebaseUser !== undefined) {
        try { callback(lastFirebaseUser); } catch {}
      }
    });
  }
  return () => {
    authListeners.delete(callback);
  };
}

export async function getFreshIdToken() {
  if (testAuthUser && isLocalhostHost()) {
    return makeTestToken(testAuthUser);
  }
  const auth = await ensureFirebaseAuth();
  if (!auth?.currentUser) return null;
  try {
    return await auth.currentUser.getIdToken();
  } catch {
    return null;
  }
}

export async function signInWithGoogle() {
  const standaloneUrl = new URL(window.location.href);
  if (standaloneUrl.hostname === '127.0.0.1') {
    standaloneUrl.hostname = 'localhost';
    window.location.replace(standaloneUrl.toString());
    return { ok: false, errorCode: 'redirecting_localhost', standaloneUrl: standaloneUrl.toString() };
  }

  const auth = await ensureFirebaseAuth();
  if (!auth) {
    return {
      ok: false,
      errorCode: 'auth/not-configured',
      standaloneUrl: standaloneUrl.toString(),
      message: 'Google Sign-In is not configured in this environment.',
    };
  }

  try {
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    const cred = await signInWithPopup(auth, provider);
    return {
      ok: true,
      user: toAppUser(cred.user),
    };
  } catch (err) {
    const code = err?.code || 'unknown';
    return {
      ok: false,
      errorCode: code,
      standaloneUrl: standaloneUrl.toString(),
      message: err?.message || 'Sign-in failed',
    };
  }
}

export async function signOutGoogle() {
  if (testAuthUser) {
    testAuthUser = null;
    notifyListeners(null);
  }
  try {
    const auth = authInstance;
    if (auth?.currentUser) await signOut(auth);
  } catch {}
}

// Localhost-only test hook for Playwright automated E2E suites (never enabled on deployed domains)
if (typeof window !== 'undefined' && isLocalhostHost()) {
  window.__POKECHESS_TEST_AUTH__ = {
    setTestUser({ uid, email = '', displayName = '' }) {
      testAuthUser = {
        uid: String(uid),
        email: String(email || `${uid}@test.local`),
        displayName: String(displayName || uid),
        photoURL: '',
        isTest: true,
      };
      notifyListeners(testAuthUser);
    },
    clearTestUser() {
      testAuthUser = null;
      notifyListeners(null);
    },
  };
}
