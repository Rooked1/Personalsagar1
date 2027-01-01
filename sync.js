// The only file that talks to Firebase. Loaded once someone signs in on this device.
import * as fb from './vendor/firebase-13.5.1.js';

export function connect(config, on) {
  const app = fb.initializeApp(config);
  const auth = fb.initializeAuth(app, { persistence: [fb.indexedDBLocalPersistence, fb.browserLocalPersistence] });
  // app.js keeps its own copy and its own queue of unsent changes, so Firestore only needs memory.
  const db = fb.initializeFirestore(app, { localCache: fb.memoryLocalCache() });
  if (config.emulator) { // tests only
    fb.connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
    fb.connectFirestoreEmulator(db, '127.0.0.1', 8080);
  }
  let stop = null;
  const listen = () => {
    stop = fb.onSnapshot(fb.collection(db, 'shared'), { includeMetadataChanges: true }, s => {
      if (s.metadata.fromCache) on.offline(); // not confirmed by the server, so never treat it as the full list
      else on.docs(new Map(s.docs.map(d => [d.id, d.data()])));
    }, e => { stop = null; on.error(e); });
  };
  fb.onAuthStateChanged(auth, u => { stop?.(); stop = null; if (u) listen(); on.user(u); });
  return {
    signIn: (email, password) => fb.signInWithEmailAndPassword(auth, email, password),
    signOut: () => fb.signOut(auth),
    retry: () => { if (auth.currentUser && !stop) listen(); },
    send(op) {
      const ref = fb.doc(db, 'shared', op.id);
      if (op.type === 'delete') return fb.deleteDoc(ref);
      if (op.type === 'set') return fb.setDoc(ref, op.doc);
      return fb.updateDoc(ref, Object.fromEntries(Object.entries(op.fields).map(([k, v]) => [k, v === null ? fb.deleteField() : v])));
    }
  };
}
