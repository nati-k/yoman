import { FIREBASE_CONFIG, FIREBASE_SDK_URL } from '../config.js';
import { getAccessToken } from '../google/auth.js';

// Firebase is loaded on demand from Google's CDN, so the journal never waits for it and keeps working
// when it is not configured, blocked, or offline.
let sdk = null;
let auth = null;
let db = null;
let session = null;
let initializing = null;

export const isEnabled = () => Boolean(FIREBASE_CONFIG.apiKey && FIREBASE_CONFIG.projectId);
export const getSession = () => session;

async function init() {
    if (sdk) return;
    if (initializing) return initializing;
    initializing = (async () => {
        const [app, authSdk, firestore] = await Promise.all(['app', 'auth', 'firestore'].map(name => import(`${FIREBASE_SDK_URL}/firebase-${name}.js`)));
        const firebaseApp = app.initializeApp(FIREBASE_CONFIG);
        // No popup resolver: sign-in reuses the Google token the app already has, so nothing extra is loaded.
        auth = authSdk.initializeAuth(firebaseApp, { persistence: [authSdk.indexedDBLocalPersistence, authSdk.browserLocalPersistence] });
        db = firestore.initializeFirestore(firebaseApp, { localCache: firestore.persistentLocalCache({ tabManager: firestore.persistentMultipleTabManager() }) });
        sdk = { ...authSdk, ...firestore };
    })();
    try {
        await initializing;
    } finally {
        initializing = null;
    }
}

// Signs in to Firebase as the Google account that opened the journal, without showing anything to the user.
export async function connect(email) {
    if (!isEnabled()) return null;
    await init();
    await auth.authStateReady();
    let user = auth.currentUser;
    if (!user || (email && user.email?.toLowerCase() !== email.toLowerCase())) {
        const token = getAccessToken();
        if (!token) return null;
        ({ user } = await sdk.signInWithCredential(auth, sdk.GoogleAuthProvider.credential(null, token)));
    }
    session = { sdk, db, uid: user.uid, email: user.email || email || '' };
    return session;
}

export async function disconnect() {
    session = null;
    if (auth) await sdk.signOut(auth);
}
