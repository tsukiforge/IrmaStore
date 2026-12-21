import fs from 'fs';
import path from 'path';
import { applicationDefault, cert, getApp, getApps, initializeApp, type App } from 'firebase-admin/app';
import { type Firestore, getFirestore } from 'firebase-admin/firestore';

interface AppletConfigFile {
  projectId?: string;
  firestoreDatabaseId?: string;
}

let cachedConfig: AppletConfigFile | null = null;
let cachedDb: Firestore | null = null;

function readAppletConfig(): AppletConfigFile {
  if (cachedConfig) return cachedConfig;
  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(configPath)) {
      const raw = fs.readFileSync(configPath, 'utf-8');
      cachedConfig = JSON.parse(raw) as AppletConfigFile;
      return cachedConfig;
    }
  } catch {
    // Ignore missing config file in external deployments (Vercel uses env vars)
  }
  cachedConfig = {};
  return cachedConfig;
}

export function getFirebaseAdminApp(): App {
  if (getApps().length > 0) {
    return getApp();
  }

  const appletCfg = readAppletConfig();
  const projectId =
    process.env.FIREBASE_PROJECT_ID ||
    process.env.GOOGLE_CLOUD_PROJECT ||
    appletCfg.projectId;

  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL?.trim();
  const privateKey = process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n');

  if (clientEmail && privateKey) {
    return initializeApp({
      credential: cert({
        projectId,
        clientEmail,
        privateKey,
      }),
      projectId,
    });
  }

  return initializeApp({
    credential: applicationDefault(),
    ...(projectId ? { projectId } : {}),
  });
}

export function getAdminDb(): Firestore {
  if (cachedDb) return cachedDb;

  const appletCfg = readAppletConfig();
  const databaseId =
    process.env.FIREBASE_DATABASE_ID?.trim() ||
    appletCfg.firestoreDatabaseId?.trim() ||
    '(default)';

  const app = getFirebaseAdminApp();
  cachedDb = databaseId === '(default)' ? getFirestore(app) : getFirestore(app, databaseId);
  return cachedDb;
}

export function getConfiguredDatabaseId(): string {
  const appletCfg = readAppletConfig();
  return (
    process.env.FIREBASE_DATABASE_ID?.trim() ||
    appletCfg.firestoreDatabaseId?.trim() ||
    '(default)'
  );
}
